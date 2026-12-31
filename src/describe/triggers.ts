import { EDITION } from "../edition";
import { HttpError } from "../exec";
import { DESCRIBE_LABEL, type DescribeConfig } from "../shared/describe";
import type { TriggerHost, TriggerOutcome, TriggerSource } from "../shared/triggers";
import { canRun, type CommandPerm, type HostUser, parseDescribeCommand } from "../triggers/command";
import type { TriggerInput } from "../triggers/engine";
import type { TriggerStore } from "../triggers/store";
import type { Cause } from "./machine";

// PR descriptions from host events: the same polls, webhooks, comments and labels that start
// reviews (src/triggers/), with a decision of their own. A repo can have descriptions on and
// reviews off, or the other way round.

/** What descriptions need from the worker; tests replace it. */
export interface Describer {
  /** Every repo where corev writes descriptions, by repo key. */
  repos(): Promise<Map<string, DescribeConfig>>;
  /** Starts a draft. `why` says why not, when it didn't. `at` is when a comment asked for it. */
  describe(ref: string, cause: Cause, by?: HostUser, at?: number): Promise<{ started: true } | { started: false; why: string }>;
  /** Puts the waiting draft on the PR, unless it is newer than the comment that asked. */
  apply(ref: string, by: HostUser, at?: number): Promise<void>;
}

export type DescribeDecision = { source: TriggerSource; actor: string | null; detail: string } & (
  | { do: "describe"; cause: Cause; by?: HostUser }
  | { do: "apply"; by: HostUser }
  | { do: "nothing"; outcome: "skipped" | "denied" }
);

/** Must PR comments be read for this repo? */
export const readsComments = (c: DescribeConfig | undefined) => !!c && c.mode !== "off" && (c.comment || c.mode === "approval");

/** Pure: what one event means for the PR's description. Null when it means nothing. */
export function decideDescribe(cfg: DescribeConfig | undefined, ev: TriggerInput, ctx: { provider: TriggerHost; allow: string[]; self: string | null; repo: string }): DescribeDecision | null {
  if (!cfg || cfg.mode === "off") return null;
  switch (ev.kind) {
    case "pr.opened":
    case "pr.updated": {
      const opened = ev.kind === "pr.opened";
      if (!(opened ? cfg.on_open : cfg.on_push)) return null;
      const base = { source: "poll" as const, actor: ev.author ?? null };
      const what = opened ? "PR opened" : "new commits";
      if (ev.draft) return { ...base, do: "nothing", outcome: "skipped", detail: `description: ${what} on a draft PR; drafts are skipped` };
      return { ...base, do: "describe", cause: opened ? "open" : "push", detail: `description: ${what}` };
    }
    case "pr.labeled":
      if (!cfg.label || ev.label?.toLowerCase() !== DESCRIBE_LABEL) return null;
      return { source: "label", actor: ev.author ?? null, do: "describe", cause: "label", detail: `description: label "${DESCRIBE_LABEL}"` };
    case "pr.comment": {
      const cmd = ev.comment && parseDescribeCommand(ev.comment.body);
      if (!cmd) return null;
      const author = ev.comment!.author;
      if (ctx.self && author.toLowerCase() === ctx.self.toLowerCase()) return null;
      const base = { source: "comment" as const, actor: author };
      if (cmd === "describe" && !cfg.comment) return { ...base, do: "nothing", outcome: "skipped", detail: "@corev describe, but that command is off for this repo" };
      const by: HostUser = { provider: ctx.provider, login: author };
      const perm: CommandPerm = cmd === "apply" ? "review.edit_description" : "review.run";
      if (!canRun(by, ctx.allow, ctx.repo, perm)) {
        const how = EDITION === "enterprise" ? `link their ${ctx.provider} account to a member with ${perm} on this repo` : `add ${ctx.provider}:${author} to the allowlist`;
        return { ...base, do: "nothing", outcome: "denied", detail: `${author} isn't allowed to use @corev ${cmd} (${how})` };
      }
      return cmd === "apply" ? { ...base, do: "apply", by, detail: "@corev apply" } : { ...base, do: "describe", cause: "comment", by, detail: "@corev describe" };
    }
  }
}

/** Carries out a decision and writes it in the trigger log. */
export async function actDescribe(store: TriggerStore, d: Describer, key: string, ev: TriggerInput, is: DescribeDecision, delivery: "poll" | "webhook"): Promise<{ outcome: TriggerOutcome; detail: string }> {
  const log = async (outcome: TriggerOutcome, detail: string) => {
    await store.log({ repo: key, source: is.source === "poll" ? delivery : is.source, kind: ev.kind, ref: ev.ref, actor: is.actor, outcome, detail });
    return { outcome, detail };
  };
  if (is.do === "nothing") return log(is.outcome, is.detail);
  // The same comment can come by webhook and again from a poll, long after it was answered.
  const written = Date.parse(ev.comment?.at ?? "");
  const at = Number.isNaN(written) ? undefined : written;
  try {
    if (is.do === "apply") {
      await d.apply(ev.ref, is.by, at);
      return await log("started", `${is.detail}: the description is on the PR`);
    }
    const r = await d.describe(ev.ref, is.cause, is.by, at);
    return await log(r.started ? "started" : "skipped", r.started ? is.detail : `${is.detail}: ${r.why}`);
  } catch (e) {
    // Policy, limits and a draft that moved on are answers, not faults.
    const status = e instanceof HttpError ? e.status : 0;
    return log([403, 404, 409, 429].includes(status) ? "skipped" : "error", `${is.detail}: ${(e as Error).message}`);
  }
}
