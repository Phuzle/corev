import { createHash } from "node:crypto";
import { changeRepoKey, refRepoKey } from "../auth/repo";
import { allowed, requireOn, runAs, SYSTEM_ACTOR } from "../auth/worker";
import { CiHistory, ciSettings, hostFor, waitForCi } from "../ci";
import { getWorkspace, type Workspace } from "../config";
import { addUsage, type Effort, type Usage } from "../connectors";
import { costOf, DESCRIBE_AGENT, type Price } from "../engine/history";
import { prepareChanges, redactFromPolicy } from "../engine/run";
import { outboundFetch } from "../engine/models";
import type { AgentRun } from "../engine/types";
import { HttpError } from "../exec";
import { checkPost, orgInstruction } from "../policy/guardrails";
import { type Resolved, resolveAll } from "../policy/resolve";
import { priceLookup } from "../prices/lookup";
import { changeChecks, fetchChange, providerFor } from "../providers";
import { noQuickActions } from "../providers/quick-actions";
import type { Change } from "../providers/types";
import { checkLimits, picker } from "../review";
import type { DescribeConfig, DescribePolicy, DescriptionListItem, DescriptionView } from "../shared/describe";
import type { TriggerHost } from "../shared/triggers";
import { holdBackground } from "../worker/background";
import { policyLayers, tenant } from "../worker/context";
import { LimitReached, writeDescription } from "./agent";
import { blockOf, dropBlock, onlyPart, putBlock, roomFor, sameText, signature, splitBody, withoutMarkers } from "./block";
import { byHand, type Cause, type DescriptionState, heldBy } from "./machine";
import { describeConfig } from "./settings";
import { findSkill, findTemplate } from "./sources";
import { type DescriptionData, type DescriptionRow, DescriptionStore, refKey } from "./store";
import { closed, DRAFT_MAX, fit, HOST_LIMIT, HOST_NAME } from "./text";

// corev's part of a PR's description (T-22): drafted with a team's skill, then put on the PR by
// a person, or by corev itself where the repo's setting and the policy both allow it.
//
// What keeps the author's words safe: corev writes only between its two markers, and only over
// text whose signature it knows. Anything else there means a person changed it, so corev stops
// and asks. Everything that reads or changes one PR's row here runs one at a time per PR.

const store = () => new DescriptionStore(tenant().store);

const locks = new Map<string, Promise<unknown>>();
async function locked<T>(ref: string, fn: () => Promise<T>): Promise<T> {
  const k = refKey(ref);
  const before = locks.get(k) ?? Promise.resolve();
  const mine = before.catch(() => {}).then(fn);
  locks.set(k, mine);
  try {
    return await mine;
  } finally {
    if (locks.get(k) === mine) locks.delete(k);
  }
}

/** Drafts being written in this worker. */
const writing = new Map<string, Promise<void>>();
/** Tests and shutdown: waits for every draft under way. */
export const settled = async () => {
  while (writing.size) await Promise.all(writing.values());
};

const emit = (row: DescriptionRow) => tenant().emit("description", { ref: row.data.ref, state: row.state, updated_at: row.updated_at, repos: [row.repo] });

// ---------------------------------------------------------------- policy

export interface Gate {
  values: Record<string, unknown>;
  layers: Record<string, Resolved>;
  edit: DescribePolicy;
  auto: DescribePolicy;
  /** Why corev may not touch this repo's PRs, when posting is off or the repo is out of scope. */
  blocked: string | null;
}

const repoOf = (key: string) => key.slice(key.indexOf(":") + 1);

/** What policy says about descriptions in one repo. Asked again before every change to a PR. */
export async function gateOf(key: string): Promise<Gate> {
  const repo = repoOf(key);
  const layers = resolveAll(await policyLayers(repo));
  const values = Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.value]));
  const post = checkPost({ repo, approved: true, findings: [], policy: values });
  const of = (k: string): DescribePolicy => {
    const l = layers[k]!;
    return { allowed: l.value === true, lock: l.locked_by ? { layer: l.locked_by.layer, by: l.locked_by.by ?? null } : null };
  };
  return { values, layers, edit: of("review.edit_description"), auto: of("review.auto_description"), blocked: post.allowed ? null : `policy keeps corev from posting to ${repo} (${post.blocked_by})` };
}

function assertMayEdit(g: Gate) {
  if (g.blocked) throw new HttpError(403, g.blocked);
  if (!g.edit.allowed) throw new HttpError(403, "changing descriptions is off: an admin can allow it with the review.edit_description setting");
}

// ---------------------------------------------------------------- what stands on the PR

/** Is what stands in corev's place on the PR what corev left there? */
function standing(body: string, row: DescriptionRow | null): "ours" | "edited" | "gone" {
  const now = signature(body);
  if (now === (row?.data.sig ?? "none") || (row?.data.writing_sig && now === row.data.writing_sig)) return "ours";
  return now === "none" ? "gone" : "edited";
}

const around = (body: string) => {
  const s = splitBody(body);
  return s.kind === "block" ? { before: s.before.trimEnd(), after: s.after.trim(), inner: s.inner.trim() } : { before: withoutMarkers(body).trim(), after: "", inner: s.kind === "broken" ? body.trim() : "" };
};

const facts = (c: Change) => ({ ref: c.ref, provider: c.provider as TriggerHost, number: c.number, title: c.title, url: c.url, base_label: c.base_label, before: around(c.body).before, after: around(c.body).after });

function blank(c: Change, cfg: DescribeConfig, cause: Cause): DescriptionData {
  return {
    ...facts(c), head_sha: c.head_sha, skill: cfg.skill, mode: cfg.mode, cap_usd: cfg.cap_usd, cause, attempts: 0, model: null, spent_guess: false,
    body: "", left_out: "", hand_edited: false, text: "", shortened: null, refreshed: false, sig: "none", writing_sig: null, writing_by: null, replacing: false, over: null, decided_at: 0, on_pr: null, error: null, edit_kind: null, found: "",
  };
}

/** A person changed corev's part: stop here, and keep what they wrote to show it. */
async function stop(row: DescriptionRow | null, c: Change, how: "edited" | "gone", cfg: DescribeConfig, key: string): Promise<DescriptionRow> {
  const patch = { ...facts(c), ...before(row?.data), edit_kind: how, found: around(c.body).inner, writing_sig: null, error: null };
  const next = row ? await store().move(row, "edited", patch) : await store().create(c.ref, key, "edited", { ...blank(c, cfg, "person"), ...patch });
  await tenant().store.audit({ actor: "system", action: "description.edited_by_person", target: c.ref, detail: { how } });
  emit(next);
  return next;
}

/** What a row knew before a draft that was to replace a person's words: corev's own text, never theirs. */
const before = (d: DescriptionData | undefined): Partial<DescriptionData> => (d?.over ? { sig: d.over.sig, replacing: false, over: null } : {});

/** Ends a draft that didn't get anywhere. Over a person's words it goes back to asking them what to do. */
function giveUp(row: DescriptionRow, to: "skipped" | "limit" | "failed" | "dismissed", error: string | null): Promise<DescriptionRow> {
  const o = row.data.over;
  if (!o) return store().move(row, to, { error });
  return store().move(row, "edited", { ...before(row.data), found: o.found, edit_kind: o.edit_kind, error });
}

const EDITED = "someone edited corev's part of this description, so corev left it alone";

/** Reads the PR again, and checks corev may write there. */
async function read(w: Workspace, ref: string): Promise<Change> {
  const c = await fetchChange(w, ref);
  if (c.provider === "local" || !c.can_post || !providerFor(c.provider, c.ref)?.updateDescription) throw new HttpError(400, "corev can't change the description of this change");
  return c;
}

// ---------------------------------------------------------------- drafting

export type Started = { started: true } | { started: false; state: DescriptionState | null; why: string };

export interface Ask {
  /** Replace what a person wrote in corev's place. */
  replace?: boolean;
  /** A draft a stopped worker left: how often it was tried. */
  attempt?: number;
  /** When it was asked for, if that isn't now: a comment that is only read later. */
  at?: number;
}

/** Starts a draft for one PR, when its repo's setting asks for one. The draft is written in the background. */
export function describe(ref: string, cause: Cause, o: Ask = {}): Promise<Started> {
  return locked(ref, () => begin(ref, cause, o));
}

async function begin(ref: string, cause: Cause, o: Ask): Promise<Started> {
  const t = tenant();
  const w = await getWorkspace(t.id);
  requireOn("review.run", refRepoKey(w, ref));
  const row = await store().get(ref);
  const held = heldBy(row?.state, cause);
  if (held) return { started: false, state: row!.state, why: held };
  if (row && o.at !== undefined && o.at <= row.data.decided_at) return { started: false, state: row.state, why: "someone asked for a draft or decided on one after that" };
  if (row?.state === "writing" && o.attempt === undefined) return { started: false, state: "writing", why: "corev is writing it now, and looks for new commits when it's done" };

  const c = await read(w, ref);
  // Asked for by link or short form: the PR's own ref names its row and its lock.
  if (refKey(c.ref) !== refKey(ref)) return describe(c.ref, cause, o);
  const key = changeRepoKey(c);
  requireOn("review.run", key);
  const cfg = await describeConfig(t.store, key);
  if (cfg.mode === "off" || !cfg.skill) throw new HttpError(409, "corev doesn't write descriptions for this repo: turn it on under Repositories");
  assertMayEdit(await gateOf(key));
  if (row && !byHand(cause) && o.attempt === undefined && row.data.head_sha === c.head_sha && row.state !== "failed") return { started: false, state: row.state, why: "there is nothing new since the last draft" };

  const stands = standing(c.body, row);
  const asked = o.replace || (byHand(cause) && !!row && (row.state === "edited" || row.state === "kept" || row.state === "removed"));
  if (stands !== "ours" && !asked) {
    await stop(row, c, stands, cfg, key);
    return { started: false, state: "edited", why: EDITED };
  }
  await checkLimits(t.id, "description");

  const landed = !!row?.data.writing_sig && signature(c.body) === row.data.writing_sig;
  const was = row?.data;
  const patch: Partial<DescriptionData> = {
    ...facts(c), head_sha: c.head_sha, skill: cfg.skill, mode: cfg.mode, cap_usd: cfg.cap_usd, cause, attempts: o.attempt ?? 0, error: null, edit_kind: null, found: "", writing_sig: null,
    sig: signature(c.body), writing_by: null, decided_at: Date.now(),
    replacing: stands !== "ours" || !!was?.replacing,
    // The first words it replaces, unless they changed again meanwhile.
    over: stands !== "ours" ? { sig: was?.over?.sig ?? was?.sig ?? "none", found: around(c.body).inner, edit_kind: stands } : (was?.over ?? null),
    refreshed: !!was?.body && was.head_sha !== c.head_sha,
    ...(landed ? { on_pr: { at: row!.updated_at, by: "corev", auto: was!.mode === "auto", body: was!.body, text: was!.text, head_sha: was!.head_sha } } : stands === "gone" ? { on_pr: null } : {}),
  };
  const next = row ? await store().move(row, "writing", patch) : await store().create(c.ref, key, "writing", { ...blank(c, cfg, cause), ...patch });
  emit(next);
  const k = refKey(c.ref);
  const job = work(next, c, cfg).finally(() => {
    writing.delete(k);
    holdBackground("describe", writing.size > 0);
  });
  writing.set(k, job);
  holdBackground("describe", true);
  return { started: true };
}

type Draft =
  | { to: "written"; patch: Partial<DescriptionData> }
  | { to: "skipped" | "limit" | "failed"; error: string };

/** How often one draft starts again because commits arrived while it was written. */
const ROUNDS = 3;

/** Writes the draft and settles it. Never throws: whatever goes wrong becomes the row's state. */
async function work(row: DescriptionRow, first: Change, cfg: DescribeConfig): Promise<void> {
  const ref = first.ref;
  let c = first;
  try {
    for (let round = 1; ; round++) {
      const d = await draft(row, c, cfg).catch((e): Draft => {
        if (e instanceof LimitReached) return { to: "limit", error: `It reached the $${cfg.cap_usd.toFixed(2)} limit for this PR.` };
        return { to: "failed", error: plain(e) };
      });
      const next = await locked(ref, () => finish(ref, c, d, cfg, round < ROUNDS));
      if (!next) return;
      ({ row, c } = next);
    }
  } catch (e) {
    console.error(`[describe] ${ref}:`, (e as Error).message);
    await locked(ref, async () => {
      const now = await store().get(ref);
      if (now?.state === "writing") emit(await giveUp(now, "failed", plain(e)));
    }).catch((x) => console.error(`[describe] ${ref}:`, (x as Error).message));
  }
}

const plain = (e: unknown) => ((e as Error).message || "something went wrong").slice(0, 400);

/** For a model without a price: high enough that the limit still means something. */
const GUESS: Price = { input: 15, output: 75, cache_read: 15, cache_write: 15 };
const usd = (u: Usage, p: Price) => costOf({ input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_tokens, cache_write: u.cache_write_tokens }, p);

/** The line every one of corev's parts starts with. */
const headerOf = (d: Pick<DescriptionData, "model" | "head_sha" | "hand_edited">) =>
  `🤖 _Written by an AI model (${(d.model ?? "unknown").replace(/[_*`[\]<>]/g, "")}) with [corev](https://github.com/phuzle/corev) from commit ${d.head_sha.slice(0, 7)}${d.hand_edited ? ", then edited by a person" : ""}._`;
/** The most the header takes, whatever the model is called. */
const HEADER_ROOM = 300;

async function draft(row: DescriptionRow, first: Change, cfg: DescribeConfig): Promise<Draft> {
  const t = tenant();
  const w = await getWorkspace(t.id);
  const { values, layers } = await gateOf(row.repo);
  const rules = (values["guardrails.never_send_paths"] as string[] | undefined) ?? [];
  const redact = redactFromPolicy(values);

  // First, so a PR that corev won't describe doesn't wait for its CI.
  const found = await findSkill(first, cfg.skill!, t.store, rules, redact);
  if (found.kind === "own") return { to: "skipped", error: found.why };
  if (found.kind === "missing") return { to: "failed", error: found.why };

  const ci = ciSettings(values, { triggered: !byHand(row.data.cause), locked: !!layers["ci.wait"]?.locked_by });
  if (ci.wait) await waitForCi([first], { ws: t.id, host: hostFor(w), history: new CiHistory(t.store.orm), settings: ci });
  const c = ci.wait ? await read(w, first.ref) : first;

  const left = cfg.cap_usd - ((await store().get(c.ref))?.spent_usd ?? 0);
  if (left <= 0) throw new LimitReached();
  const limit = HOST_LIMIT[c.provider as TriggerHost];
  const room = roomFor(c.body, limit) - HEADER_ROOM;
  if (room < 400) return { to: "failed", error: `There is no room left: the author's text uses nearly all of the ${limit.toLocaleString("en-US")} characters ${HOST_NAME[c.provider as TriggerHost]} takes.` };

  const { prepared, texts } = prepareChanges([{ ...c, body: around(c.body).before + (around(c.body).after ? `\n\n${around(c.body).after}` : "") }], rules, redact);
  const [template, checks] = await Promise.all([findTemplate(c, rules, redact), changeChecks(w, c.ref, c.head_sha).catch(() => [])]);
  const choice = (await picker(w, values))([(values["models.default"] as string) ?? ""]);
  const known = (await priceLookup(t.store))(choice.ref);
  const price = known ?? GUESS;
  const effort = ((values["review.effort"] as Effort | undefined) ?? "high") as Effort;
  const previous = !row.data.replacing && row.data.on_pr ? row.data.on_pr.body : null;

  const started = Date.now();
  let usage: Usage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 };
  let spent = 0;
  const record = (state: "done" | "failed", tool_calls: number) => {
    const files = prepared[0]!.annotated.files;
    const run: AgentRun = {
      node: "describe", agent: DESCRIBE_AGENT, task: "summarize", state, model: choice.ref, started, finished: Date.now(), usage, cost_usd: known ? spent : null, tool_calls, findings: 0,
      files: files.length, lines: files.reduce((n, f) => n + f.additions + f.deletions, 0), languages: [], effort,
    };
    return t.store.history.record(`desc-${createHash("sha256").update(refKey(c.ref)).digest("hex").slice(0, 24)}`, c.repo, [run], new Map(), new Map());
  };
  try {
    const d = await writeDescription(
      { skill: found.skill, template, title: texts[0]!.title, author: texts[0]!.body, previous, change: prepared[0]!, checks, neverSend: rules, redact, orgInstruction: orgInstruction(values), maxChars: Math.min(DRAFT_MAX, room), tight: room < DRAFT_MAX },
      {
        cfg: choice.cfg, model: choice.model, effort, tools: choice.capabilities.tools, fetch: outboundFetch(values), left_usd: left, costOf: (u) => usd(u, price),
        onSpent: async (u, cost) => {
          usage = addUsage(usage, u);
          spent += cost;
          await store().spend(c.ref, cost);
        },
      },
    );
    await record("done", d.tool_calls);
    return { to: "written", patch: { ...facts(c), head_sha: c.head_sha, body: d.body, left_out: d.left_out, model: d.model, spent_guess: !known, hand_edited: false } };
  } catch (e) {
    if (usage.input_tokens + usage.output_tokens) await record("failed", 0);
    throw e;
  }
}

/** Settles a finished draft. Returns the change to write again for when commits arrived meanwhile. */
async function finish(ref: string, seen: Change, d: Draft, cfg: DescribeConfig, more: boolean): Promise<{ row: DescriptionRow; c: Change } | null> {
  const row = await store().get(ref);
  if (row?.state !== "writing") return null;
  if (d.to !== "written") {
    emit(await giveUp(row, d.to, d.error));
    return null;
  }
  // The setting may have changed while it was written.
  const mode = (await describeConfig(tenant().store, row.repo)).mode;
  if (mode === "off") {
    emit(await giveUp(row, "skipped", "Descriptions were turned off for this repo while it was written."));
    return null;
  }
  const c = await read(await getWorkspace(tenant().id), ref);
  if (more && cfg.on_push && c.head_sha !== d.patch.head_sha) {
    return { row: await store().move(row, "writing", { ...facts(c), head_sha: c.head_sha }), c };
  }
  const stands = standing(c.body, row);
  if (stands !== "ours") {
    await stop(row, c, stands, cfg, row.repo);
    return null;
  }
  const next = { ...row, data: { ...row.data, ...d.patch, ...facts(c) } as DescriptionData };
  const on = next.data.on_pr;
  if (on && !next.data.replacing && sameText(on.body, next.data.body)) {
    // The new commits change nothing it says: the PR stays as it is.
    emit(await store().move(row, "applied", { ...d.patch, ...facts(c), text: on.text, body: on.body, shortened: row.data.shortened }));
    return null;
  }
  const fitted = fitTo(next.data, c);
  const gate = await gateOf(row.repo);
  if (mode === "auto" && gate.auto.allowed && gate.edit.allowed && !gate.blocked && !next.data.replacing) {
    try {
      await put(row, c, { ...d.patch, ...facts(c), ...fitted }, "corev", true);
    } catch (e) {
      const now = (await store().get(ref))!;
      emit(await store().move(now, "failed", { error: `The draft is ready, but ${HOST_NAME[next.data.provider]} didn't take it: ${plain(e)}` }));
    }
    return null;
  }
  emit(await store().move(row, "waiting", { ...d.patch, ...facts(c), ...fitted }));
  return null;
}

function fitTo(d: DescriptionData, c: Change): Pick<DescriptionData, "text" | "shortened"> {
  const limit = HOST_LIMIT[d.provider];
  const f = fit({ body: d.body, header: headerOf(d), left_out: d.left_out, room: roomFor(c.body, limit), host: d.provider });
  if (!f) throw new HttpError(409, `the author's text leaves no room for corev's part: ${HOST_NAME[d.provider]} takes ${limit.toLocaleString("en-US")} characters`);
  return { text: f.text, shortened: f.left_out ? { left_out: f.left_out, limit } : null };
}

/** Puts corev's part on the PR. The one place, with remove(), where a PR changes. Throws when the host refuses. */
async function put(from: DescriptionRow, c: Change, patch: Partial<DescriptionData>, by: string, auto: boolean): Promise<DescriptionRow> {
  const d = { ...from.data, ...patch } as DescriptionData;
  if (d.text.includes("«redacted:")) throw new HttpError(409, "the text still has a «redacted:…» placeholder: replace it or remove it first");
  const body = putBlock(c.body, d.text, { repair: d.replacing });
  if (body.length > HOST_LIMIT[d.provider]) throw new HttpError(409, `the description would be ${body.length} characters; ${HOST_NAME[d.provider]} takes ${HOST_LIMIT[d.provider]}`);
  if (!onlyPart(c.body, body, d.text)) throw new HttpError(409, "the draft can't be placed without touching the author's text: write a new one");
  const was = around(c.body).inner;
  // Stored first: if corev stops right after the host took it, it still knows its own text.
  let row = await store().move(from, from.state, { ...patch, writing_sig: signature(blockOf(d.text)), writing_by: by });
  tenant().current?.();
  await providerFor(c.provider, c.ref)!.updateDescription!(await getWorkspace(tenant().id), c.ref, { body });
  row = await store().move(row, "applied", { sig: signature(body), writing_sig: null, writing_by: null, replacing: false, over: null, decided_at: Date.now(), error: null, on_pr: { at: Date.now(), by, auto, body: d.body, text: d.text, head_sha: d.head_sha }, ...around2(body) });
  await tenant().store.audit({ actor: by, action: "description.applied", target: c.ref, detail: { repo: from.repo, auto, before: was, after: d.text } });
  emit(row);
  return row;
}
const around2 = (body: string) => ({ before: around(body).before, after: around(body).after });

// ---------------------------------------------------------------- what people do with it

/** The PR's row, for someone who may change its description. */
async function mine(ref: string): Promise<{ row: DescriptionRow; w: Workspace }> {
  const w = await getWorkspace(tenant().id);
  const row = await store().get(ref);
  if (!row || !allowed("review.view", row.repo)) throw new HttpError(404, "corev has nothing on this PR's description");
  requireOn("review.edit_description", row.repo);
  return { row, w };
}

const need = (row: DescriptionRow, ...states: DescriptionState[]) => {
  if (!states.includes(row.state)) throw new HttpError(409, row.state === "writing" ? "corev is writing a new draft" : `this description is ${row.state} now: look at it again`);
};

/**
 * A person's click, comment or chat button. `seen` is the draft they looked at, `at` when they
 * wrote the comment: a newer draft isn't applied unread.
 */
export const apply = (ref: string, by: string, seen?: number, at?: number) =>
  locked(ref, async () => {
    const { row, w } = await mine(ref);
    need(row, "waiting");
    if ((seen !== undefined && seen !== row.updated_at) || (at !== undefined && at < row.updated_at)) throw new HttpError(409, "there is a newer draft: look at it before you apply it");
    if ((await describeConfig(tenant().store, row.repo)).mode === "off") throw new HttpError(409, "PR descriptions are off for this repo: turn them on under Repositories");
    assertMayEdit(await gateOf(row.repo));
    const c = await read(w, row.data.ref);
    const stands = standing(c.body, row);
    if (stands !== "ours") {
      await stop(row, c, stands, await describeConfig(tenant().store, row.repo), row.repo);
      throw new HttpError(409, EDITED);
    }
    return put(row, c, { ...facts(c), ...fitTo({ ...row.data, ...facts(c) }, c) }, by, false);
  });

/** Changes the waiting draft. The words are theirs: only what the host would run as a command, and corev's markers, come out. */
export const edit = (ref: string, text: string, by: string, seen?: number) =>
  locked(ref, async () => {
    const { row } = await mine(ref);
    need(row, "waiting");
    if (seen !== undefined && seen !== row.updated_at) throw new HttpError(409, "there is a newer draft: look at it before you change it");
    // Trimmed first: a space at the very start is what keeps a line from being a command.
    const body = closed(noQuickActions(withoutMarkers(text).trim()));
    if (!body) throw new HttpError(400, "the text is empty: dismiss the draft instead");
    if (body.length > HOST_LIMIT[row.data.provider]) throw new HttpError(400, `the text is longer than ${HOST_NAME[row.data.provider]} takes`);
    const d = { ...row.data, body, hand_edited: true, left_out: "" };
    const next = await store().move(row, "waiting", { body, hand_edited: true, left_out: "", ...fitTo(d, { body: [d.before, d.after].filter(Boolean).join("\n\n") } as Change) });
    await tenant().store.audit({ actor: by, action: "description.draft_edited", target: row.data.ref });
    emit(next);
    return next;
  });

const step = (from: DescriptionState, to: DescriptionState, action: string, patch: Partial<DescriptionData> = {}) => (ref: string, by: string) =>
  locked(ref, async () => {
    const { row } = await mine(ref);
    need(row, from);
    const next = row.data.over && to === "dismissed" ? await giveUp(row, to, null) : await store().move(row, to, { ...patch, decided_at: Date.now() });
    await tenant().store.audit({ actor: by, action, target: row.data.ref });
    emit(next);
    return next;
  });

export const dismiss = step("waiting", "dismissed", "description.dismissed");
export const restore = step("dismissed", "waiting", "description.restored");
/** Their words stay, and corev leaves this PR alone until someone asks for a draft by hand. */
export const keep = step("edited", "kept", "description.kept");

/** A new draft in place of what a person wrote. It waits for someone to apply it, whatever the mode. */
export async function replace(ref: string): Promise<Started> {
  const { row } = await mine(ref);
  need(row, "edited", "kept");
  return describe(row.data.ref, "person", { replace: true });
}

/** Takes corev's part out of the PR. */
export const remove = (ref: string, by: string) =>
  locked(ref, async () => {
    const { row, w } = await mine(ref);
    if (!row.data.on_pr || row.data.replacing) throw new HttpError(409, "corev has nothing of its own on this PR");
    need(row, "applied", "dismissed", "skipped", "failed", "limit");
    assertMayEdit(await gateOf(row.repo));
    const c = await read(w, row.data.ref);
    const stands = standing(c.body, row);
    if (stands !== "ours") {
      await stop(row, c, stands, await describeConfig(tenant().store, row.repo), row.repo);
      throw new HttpError(409, EDITED);
    }
    const body = dropBlock(c.body);
    const was = around(c.body).inner;
    tenant().current?.();
    await providerFor(c.provider, c.ref)!.updateDescription!(w, c.ref, { body });
    const next = await store().move(row, "removed", { ...facts(c), ...around2(body), sig: signature(body), writing_sig: null, writing_by: null, decided_at: Date.now(), on_pr: null, error: null });
    await tenant().store.audit({ actor: by, action: "description.removed", target: c.ref, detail: { repo: row.repo, before: was, after: "" } });
    emit(next);
    return next;
  });

/** A worker stopped between the host taking a draft and corev noting it: the PR says which it was. */
async function settle(ref: string): Promise<void> {
  await locked(ref, async () => {
    const row = await store().get(ref);
    if (row?.state !== "waiting" || !row.data.writing_sig) return;
    const c = await read(await getWorkspace(tenant().id), row.data.ref);
    const d = row.data;
    if (signature(c.body) !== d.writing_sig) return void (await store().move(row, "waiting", { writing_sig: null, writing_by: null }));
    const by = d.writing_by ?? "corev";
    const next = await store().move(row, "applied", { ...facts(c), sig: signature(c.body), writing_sig: null, writing_by: null, replacing: false, over: null, error: null, on_pr: { at: row.updated_at, by, auto: false, body: d.body, text: d.text, head_sha: d.head_sha } });
    await tenant().store.audit({ actor: by, action: "description.applied", target: c.ref, detail: { repo: row.repo, auto: false, after: d.text, recovered: true } });
    emit(next);
  });
}

/** What a stopped worker left: writes half-done on a PR, then drafts, once more before it says so. */
export async function recover(): Promise<void> {
  for (const row of await store().inState("waiting")) {
    if (row.data.writing_sig) await runAs(SYSTEM_ACTOR, () => settle(row.ref)).catch((e) => console.error(`[describe] ${row.ref}:`, (e as Error).message));
  }
  for (const row of await store().inState("writing")) {
    if (writing.has(row.ref)) continue;
    const attempt = row.data.attempts + 1;
    try {
      if (attempt > 1) throw new Error("corev stopped twice while it wrote this. Try again.");
      const r = await runAs(SYSTEM_ACTOR, () => describe(row.data.ref, row.data.cause, { attempt, replace: row.data.replacing }));
      if (!r.started) continue;
    } catch (e) {
      await locked(row.ref, async () => {
        const now = await store().get(row.ref);
        if (now?.state === "writing") emit(await giveUp(now, "failed", plain(e)));
      });
    }
  }
}

// ---------------------------------------------------------------- reading

export async function view(ref: string): Promise<DescriptionView> {
  const row = await store().get(ref);
  if (!row || !allowed("review.view", row.repo)) throw new HttpError(404, "corev has nothing on this PR's description");
  return viewOf(row);
}

export async function viewOf(row: DescriptionRow): Promise<DescriptionView> {
  const { data: d } = row;
  const gate = await gateOf(row.repo);
  const theirs = row.state === "edited" || row.state === "kept";
  // Over a person's words, what stands on the PR is theirs, not corev's last text.
  const writingOver = row.state === "writing" && !!d.over;
  const old = !!d.on_pr && !d.replacing && (row.state === "limit" || row.state === "skipped" || row.state === "failed" || row.state === "writing" || row.state === "applied");
  return {
    ref: d.ref, provider: d.provider, key: row.repo, number: d.number, title: d.title, url: d.url, state: row.state, updated_at: row.updated_at,
    skill: d.skill, base_label: d.base_label, head_sha: d.head_sha, model: d.model, spent_usd: row.spent_usd, cap_usd: d.cap_usd, spent_guess: d.spent_guess,
    before: d.before, text: theirs ? d.found : writingOver ? d.over!.found : old ? d.on_pr!.text : d.text, after: d.after, body: d.body,
    shortened: theirs ? null : d.shortened, refreshed: d.refreshed, replacing: d.replacing, on_pr: d.on_pr && !d.replacing ? { at: d.on_pr.at, by: d.on_pr.by, auto: d.on_pr.auto } : null,
    error: d.error, edit_kind: d.edit_kind, mode: (await describeConfig(tenant().store, row.repo)).mode,
    edit_allowed: gate.edit.allowed && !gate.blocked && allowed("review.edit_description", row.repo),
  };
}

export async function list(): Promise<DescriptionListItem[]> {
  return (await store().list())
    .filter((r) => allowed("review.view", r.repo))
    .map((r) => ({ ref: r.data.ref, provider: r.data.provider, key: r.repo, number: r.data.number, title: r.data.title, url: r.data.url, state: r.state, updated_at: r.updated_at, spent_usd: r.spent_usd, cap_usd: r.data.cap_usd }));
}
