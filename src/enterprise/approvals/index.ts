import { personOf } from "../../accounts/person";
import { type ApiArea, str } from "../../api/types";
import { allowed, visible } from "../../auth/worker";
import { getWorkspace } from "../../config";
import type { Approvals } from "../../edition-ext";
import { HttpError } from "../../exec";
import { fixture, prRepos, readRefs } from "../../prs/source";
import type { ApprovalRule, ApprovalRulesResponse } from "../../shared/approvals";
import type { PanelPart } from "../../shared/prs";
import { tenant } from "../../worker/context";
import { body, newId } from "../org-util";
import { enforcements, lookSoon, startWatching } from "./check";
import { type Counted, countRef, countSeeded, keepOwn } from "./count";
import { applyEnforce, listEnforced, needsApp, previewEnforce, stopEnforce } from "./enforce";
import { people } from "./people";
import { dropRule, fromText, getRule, listRules, MAX_RULES, problemOf, putRule, readRule } from "./rules";

// Approval rules (T-21): the worker's API for them, and what core asks about them (src/edition-ext.ts).

const SLOW = 120_000;

/** Repos a rule can name: what corev reads, and what is enforced. */
async function repoKeys(): Promise<{ key: string; name: string }[]> {
  const out = new Map((await prRepos()).map((r) => [r.key, r.repo]));
  for (const e of await enforcements()) if (![...out.keys()].some((k) => k.toLowerCase() === e.key.toLowerCase())) out.set(e.key, e.key.slice(e.key.indexOf(":") + 1));
  for (const r of await listRules()) if (r.layer === "repo" && !out.has(r.scope)) out.set(r.scope, r.scope.slice(r.scope.indexOf(":") + 1));
  return [...out].map(([key, name]) => ({ key, name })).filter((r) => visible(r.key)).sort((a, b) => a.name.localeCompare(b.name));
}

async function rulesResponse(): Promise<ApprovalRulesResponse> {
  const w = await getWorkspace(tenant().id);
  const [who, repos] = await Promise.all([people(w), repoKeys()]);
  const scopeName = (r: ApprovalRule) => (r.layer === "org" ? w.name : r.layer === "team" ? (who.teams.find((t) => t.id === r.scope)?.name ?? "A deleted team") : r.scope.slice(r.scope.indexOf(":") + 1));
  const rules = (await listRules())
    .filter((r) => r.layer !== "repo" || visible(r.scope))
    .map((r) => {
      const problem = r.on ? problemOf(r, who) : undefined;
      return { ...r, scope_name: scopeName(r), from: fromText(r.who, who), ...(problem ? { problem } : {}) };
    });
  return { rules, org: w.name, people: who.people.map(({ id, name }) => ({ id, name })), teams: who.teams.map((t) => ({ id: t.id, name: t.name, members: t.members, repos: t.repos.length > 0 })), repos };
}

const audit = (actor: string, action: string, r: ApprovalRule, detail: Record<string, unknown> = {}) => tenant().store.audit({ actor, action, target: r.name, detail: { id: r.id, ...detail } });

function changedRules() {
  panel.clear();
  lookSoon();
}

export const approvalsArea: ApiArea = {
  routes(app, call) {
    const at = "/api/w/:ws/approvals";
    app.get(`${at}/rules`, async (c) => c.json(await call(c, "approvals.rules")));
    app.post(`${at}/rules`, async (c) => c.json(await call(c, "approvals.rule.save", { rule: await body<unknown>(c) }), 201));
    app.post(`${at}/rules/bulk`, async (c) => {
      const { ids, action } = await body<{ ids?: unknown; action?: unknown }>(c);
      return c.json(await call(c, "approvals.rules.bulk", { ids, action }));
    });
    app.put(`${at}/rules/:id`, async (c) => c.json(await call(c, "approvals.rule.save", { id: c.req.param("id"), rule: await body<unknown>(c) })));
    app.get(`${at}/enforce`, async (c) => c.json(await call(c, "approvals.enforce.list", {}, SLOW)));
    for (const m of ["preview", "apply", "stop"] as const)
      app.post(`${at}/enforce/${m}`, async (c) => {
        const { repos, hash, forget } = await body<{ repos?: unknown; hash?: unknown; forget?: unknown }>(c);
        return c.json(await call(c, `approvals.enforce.${m}`, { repos, hash, forget }, SLOW));
      });
  },

  handlers() {
    startWatching();
    return {
      "approvals.rules": () => rulesResponse(),

      "approvals.rule.save": async (p) => {
        const me = personOf(p, "change approval rules");
        const id = str(p.id);
        const was = id ? await getRule(id) : undefined;
        if (id && !was) throw new HttpError(404, "this rule doesn't exist any more");
        if (!was && (await listRules()).length >= MAX_RULES) throw new HttpError(409, `corev keeps at most ${MAX_RULES} approval rules`);
        const who = await people(await getWorkspace(tenant().id), true);
        const rule: ApprovalRule = { ...readRule((p.rule ?? {}) as Record<string, unknown>, who, new Set((await repoKeys()).map((r) => r.key))), id: was?.id ?? newId("rule"), by: me.name, updated_at: Date.now() };
        await putRule(rule);
        const { id: _i, by: _b, updated_at: _u, name: _n, ...detail } = rule;
        await audit(me.name, was ? "approval_rule.updated" : "approval_rule.created", rule, detail);
        changedRules();
        return { id: rule.id };
      },

      "approvals.rules.bulk": async (p) => {
        const me = personOf(p, "change approval rules");
        const action = str(p.action);
        if (!["on", "off", "delete"].includes(action)) throw new HttpError(400, "action is on, off or delete");
        const ids = Array.isArray(p.ids) ? [...new Set<string>(p.ids.map(String))].slice(0, MAX_RULES) : [];
        let done = 0;
        for (const id of ids) {
          const r = await getRule(id);
          if (!r || (action !== "delete" && r.on === (action === "on"))) continue;
          if (action === "delete") await dropRule(id);
          else await putRule({ ...r, on: action === "on", by: me.name, updated_at: Date.now() });
          await audit(me.name, { on: "approval_rule.turned_on", off: "approval_rule.turned_off", delete: "approval_rule.deleted" }[action]!, r);
          done++;
        }
        if (done) changedRules();
        return { done };
      },

      "approvals.enforce.list": () => listEnforced(),
      "approvals.enforce.preview": (p) => {
        personOf(p, "change the rules on GitHub");
        return previewEnforce(p.repos);
      },
      "approvals.enforce.apply": (p) => applyEnforce(p.repos, str(p.hash), personOf(p, "change the rules on GitHub").name),
      "approvals.enforce.stop": (p) => stopEnforce(p.repos, personOf(p, "change the rules on GitHub").name, p.forget === true),
    };
  },
};

// ---------------------------------------------------------------- for the review panel

type Progress = { part: PanelPart<Counted[]>; own_counts: boolean } | null;
const panel = new Map<string, { at: number; read: Promise<Progress> }>();
const PANEL_MS = 30_000;

async function progress(pr: { ref: string; key: string }): Promise<Progress> {
  if (!pr.key.startsWith("github:")) return null;
  let counted: Counted[];
  const seeded = (await fixture())?.panels?.[pr.ref];
  if (seeded) {
    const info = (await readRefs([pr.ref])).found.get(pr.ref.toLowerCase());
    if (info?.state !== "open") return null;
    counted = await countSeeded(info, seeded.people.state === "ok" ? seeded.people.data.items : []);
  } else {
    counted = (await countRef(pr.ref, pr.key))?.counted ?? [];
  }
  if (!counted.length) return null;
  return { part: { state: "ok", data: counted }, own_counts: counted.some((c) => c.author_asked) };
}

export const approvals: Approvals = {
  async progress(pr, refresh) {
    const k = pr.ref.toLowerCase();
    const hit = panel.get(k);
    if (!refresh && hit && Date.now() - hit.at < PANEL_MS) return strip(await hit.read);
    const read = progress(pr).catch((e): Progress => {
      panel.delete(k);
      return { part: { state: "failed", why: (e as Error).message }, own_counts: false };
    });
    if (panel.size > 500) panel.clear();
    panel.set(k, { at: Date.now(), read });
    return strip(await read);
  },
  async approveOwn(pr, by) {
    if (!allowed("review.act", pr.key)) throw new HttpError(403, "you need the review.act permission");
    const now = await countRef(pr.ref, pr.key);
    if (!now?.counted.some((c) => c.author_asked) || now.pull.author.id !== by.github_id) throw new HttpError(409, "GitHub doesn't allow this on your own pull request, and no approval rule here counts your own approval");
    if (now.pull.head_sha !== by.sha) throw new HttpError(412, "new commits came since you opened this");
    await keepOwn(pr.ref.toLowerCase(), by.person, { sha: by.sha, base: now.pull.base, login: by.login, github_id: by.github_id });
  },
  changed(pr) {
    panel.delete(pr.ref.toLowerCase());
    lookSoon(pr.key, Number(pr.ref.match(/\d+$/)?.[0]) || undefined);
  },
  heard: (key) => lookSoon(key),
  needsApp,
};

/** What the page needs, without the ids corev counts by. */
function strip(p: Progress) {
  if (p?.part.state !== "ok") return p as Awaited<ReturnType<Approvals["progress"]>>;
  return { ...p, part: { state: "ok" as const, data: p.part.data.map(({ rule: _r, author: _a, author_asked: _q, ...x }) => x) } };
}
