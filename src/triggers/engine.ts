import { EDITION } from "../edition";
import { HttpError } from "../exec";
import type { RepoTriggers, TriggerHost, TriggerOutcome, TriggerSource } from "../shared/triggers";
import type { Describer } from "../describe/triggers";
import { canRun, type HostUser, parseCommand } from "./command";
import type { TriggerStore } from "./store";

// One decision per host event, the same for polling and webhooks: start a review,
// skip it (and say why), or deny it. Every decision goes in the trigger log.

/** A host event as triggers see it, from a poll or a webhook. */
export interface TriggerInput {
  kind: "pr.opened" | "pr.updated" | "pr.comment" | "pr.labeled";
  ref: string;
  draft?: boolean;
  label?: string;
  comment?: { body: string; author: string; at?: string };
  /** The PR's author, for the log. */
  author?: string;
}

export interface RunChoice {
  group?: string;
  effort?: string;
  mode: "review" | "approve" | "autopost";
  /** What started the run (RunOptions.trigger): poll, webhook, comment or label. CI waits read it. */
  trigger?: TriggerSource;
  /** A comment command's author: in Enterprise the run is theirs (their teams' grants and budgets). */
  by?: HostUser;
}

export type Decision =
  | { start: true; source: TriggerSource; actor: string | null; options: RunChoice; detail: string }
  | { start: false; source: TriggerSource; actor: string | null; outcome: Exclude<TriggerOutcome, "started" | "error">; detail: string };

/**
 * Pure: what to do with one event. Null when it isn't a decision at all (a comment
 * without a command, a label nobody asked for, corev's own comment).
 */
export function decide(cfg: RepoTriggers, ev: TriggerInput, ctx: { provider: TriggerHost; allow: string[]; self: string | null; repo?: string }): Decision | null {
  const run: RunChoice = { ...(cfg.run.group ? { group: cfg.run.group } : {}), ...(cfg.run.effort ? { effort: cfg.run.effort } : {}), mode: cfg.run.mode };
  const actor = ev.comment?.author ?? ev.author ?? null;
  switch (ev.kind) {
    case "pr.opened":
    case "pr.updated": {
      const on = ev.kind === "pr.opened" ? cfg.on_open : cfg.on_push;
      const what = ev.kind === "pr.opened" ? "PR opened" : "new commits";
      if (!on) return { start: false, source: "poll", actor, outcome: "skipped", detail: `${what}, but this trigger is off for the repo` };
      if (ev.draft && !cfg.drafts) return { start: false, source: "poll", actor, outcome: "skipped", detail: `${what} on a draft PR; drafts are skipped` };
      return { start: true, source: "poll", actor, options: run, detail: what };
    }
    case "pr.comment": {
      if (!ev.comment) return null;
      const cmd = parseCommand(ev.comment.body);
      if (!cmd) return null;
      const author = ev.comment.author;
      if (ctx.self && author.toLowerCase() === ctx.self.toLowerCase()) return null;
      if (!cfg.comment) return { start: false, source: "comment", actor: author, outcome: "skipped", detail: "@corev review, but comment commands are off for this repo" };
      if (!canRun({ provider: ctx.provider, login: author }, ctx.allow, ctx.repo)) return { start: false, source: "comment", actor: author, outcome: "denied", detail: `${author} isn't allowed to run reviews (${EDITION === "enterprise" ? `link their ${ctx.provider} account to a member who may review this repo` : `add ${ctx.provider}:${author} to the allowlist`})` };
      const by = EDITION === "enterprise" ? { by: { provider: ctx.provider, login: author } } : {};
      return { start: true, source: "comment", actor: author, options: { ...run, ...(cmd.group ? { group: cmd.group } : {}), ...by }, detail: `@corev review${cmd.group ? ` ${cmd.group}` : ""}` };
    }
    case "pr.labeled": {
      if (!cfg.label || !ev.label || ev.label.toLowerCase() !== cfg.label.toLowerCase()) return null;
      return { start: true, source: "label", actor, options: run, detail: `label "${ev.label}"` };
    }
  }
}

/** What the engine needs from the worker; tests replace it. */
export interface StartDeps {
  /** Starts a review; `fresh` is false when one of this PR was already running. */
  start(ref: string, options: RunChoice): Promise<{ id: string; fresh: boolean }>;
  now(): number;
  /** Enterprise: reloads who may run comment commands before deciding. */
  refresh?(): Promise<void>;
  /** PR descriptions (src/describe/): the same events, with their own per-repo setting. */
  describer?: Describer;
}

/**
 * Carries out a decision and logs it. `source` overrides the decision's own for
 * poll/webhook deliveries (comments and labels keep theirs).
 */
export async function act(
  store: TriggerStore,
  deps: StartDeps,
  key: string,
  ev: TriggerInput,
  d: Decision,
  delivery: "poll" | "webhook",
): Promise<{ outcome: TriggerOutcome; review_id?: string; detail: string }> {
  const source: TriggerSource = d.source === "poll" ? delivery : d.source;
  const base = { repo: key, source, kind: ev.kind, ref: ev.ref, actor: d.actor };
  if (!d.start) {
    await store.log({ ...base, outcome: d.outcome, detail: d.detail });
    return { outcome: d.outcome, detail: d.detail };
  }
  try {
    const r = await deps.start(ev.ref, { ...d.options, trigger: source });
    if (!r.fresh) {
      // startReview hands back the running job; one waiting for CI moves its wait to the new head.
      const detail = `${d.detail}: a review of this PR is already running (one waiting for CI now waits on the new head)`;
      await store.log({ ...base, outcome: "skipped", review_id: r.id, detail });
      return { outcome: "skipped", review_id: r.id, detail };
    }
    await store.markStarted(key, ev.ref, deps.now());
    const detail = `${d.detail}${d.options.group ? ` · ${d.options.group}` : ""}${d.options.mode !== "review" ? ` · ${d.options.mode === "autopost" ? "auto-post" : "post after approval"}` : ""}`;
    await store.log({ ...base, outcome: "started", review_id: r.id, detail });
    return { outcome: "started", review_id: r.id, detail };
  } catch (e) {
    // Limits (429) and policy (403) are decisions too: the review was skipped, not broken.
    const status = e instanceof HttpError ? e.status : 0;
    const outcome: TriggerOutcome = status === 429 || status === 403 ? "skipped" : "error";
    const detail = `${d.detail}: ${(e as Error).message}`;
    await store.log({ ...base, outcome, detail });
    return { outcome, detail };
  }
}
