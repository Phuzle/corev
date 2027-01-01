import { notifyCiFinished } from "../ci";
import { getWorkspace } from "../config";
import { EDITION } from "../edition";
import { enterprise } from "../edition-ext";
import { resolveAll } from "../policy/resolve";
import { changeComments, openChanges, parseWebhook, providerFor, replyTo } from "../providers";
import type { ProviderId } from "../providers/types";
import { isFollowing, type Job, postReview, resumeReviews, settleReview, startReview } from "../review";
import type { TriggerHost } from "../shared/triggers";
import { inWorker, policyLayers, tenant } from "../worker/context";
import { hostMember, installHostHook, refreshHostMembers } from "../auth/hosts";
import type { Actor } from "../auth/rbac";
import { runAs, SYSTEM_ACTOR } from "../auth/worker";
import { apply, describe } from "../describe/service";
import { describedRepos } from "../describe/settings";
import { HttpError } from "../exec";
import type { Waiting } from "../worker/queue";
import type { HostUser } from "./command";
import { replyWhenFixed } from "./fixed";
import { type PollDeps, startPoller } from "./poller";
import { TriggerStore } from "./store";
import type { WebhookDeps } from "./webhook";

export { handleWebhook } from "./webhook";
export { pollRepo } from "./poller";
export { TriggerStore } from "./store";

// Triggers in a tenant worker: the poller, auto-post for runs that asked for it, and
// "looks fixed" replies after follow-up runs. Started once, when the worker
// installs its handlers (src/api/triggers.ts).

export const triggerStore = () => new TriggerStore(tenant().store);

async function values(repo?: string): Promise<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(resolveAll(await policyLayers(repo))).map(([k, v]) => [k, v.value]));
}

export function workerDeps(): PollDeps & WebhookDeps {
  const ws = tenant().id;
  const w = () => getWorkspace(ws);
  return {
    now: () => Date.now(),
    refresh: () => refreshHostMembers(),
    async start(ref, options) {
      const before = Date.now();
      // Triggered runs are corev's (an admin set the trigger up); a comment command's run is its author's.
      const { by, ...opts } = options;
      // Asked again now: they may have lost access since the list was read.
      if (by) await refreshHostMembers(true);
      const who = by ? hostMember(by) : SYSTEM_ACTOR;
      if (!who) throw new HttpError(403, `${by!.login} isn't a member any more`);
      const job = await runAs(who, () => startReview(ws, [ref], { ...opts }));
      return { id: job.id, fresh: job.created >= before };
    },
    open: async (provider, repo, opts) => openChanges(await w(), provider, repo, opts),
    comments: async (ref, since) => changeComments(await w(), ref, since),
    parse: (provider, headers, body, secret) => parseWebhook(provider, headers, body, secret),
    async self(provider: TriggerHost, ref: string) {
      const p = providerFor(provider as ProviderId, ref);
      return (await p?.whoami(await w()).catch(() => null))?.login ?? null;
    },
    allow: () => triggerStore().allow(),
    ciFinished: (ref, sha) => notifyCiFinished(ws, ref, sha),
    heard: (key) => enterprise()?.approvals.heard(key),
    describer: {
      repos: () => describedRepos(tenant().store),
      describe: (ref, cause, by, at) => runAs(by ? commenter(by) : SYSTEM_ACTOR, () => describe(ref, cause, { at })),
      apply: async (ref, by, at) => {
        const who = commenter(by);
        await runAs(who, () => apply(ref, who.kind === "system" ? `${by.provider}:${by.login}` : who.name, undefined, at));
      },
    },
  };
}

/** Who a comment command acts as: its author's account here, or corev in Personal, where the allowlist let them in. */
function commenter(by: HostUser): Actor {
  if (EDITION !== "enterprise") return SYSTEM_ACTOR;
  const who = hostMember(by);
  if (!who) throw new HttpError(403, `${by.login} isn't a member any more`);
  return who;
}

/** After a run finishes: auto-post it if that was asked for, then reply under comments it found fixed. */
async function afterRun(id: string) {
  // Only a review that finished here, or was left by another replica: not an old one someone edits.
  if (!isFollowing(id)) return;
  const notes: string[] = [];
  try {
    await follow(id, notes);
  } finally {
    await settleReview(id, notes);
  }
}

/** Reviews an earlier worker left behind (src/worker/queue.ts). */
export const takeOver = (waiting: Waiting[]) =>
  resumeReviews(tenant().id, waiting, (id) => {
    done.add(id);
    void afterRun(id).catch((e) => console.error("[triggers] after run:", (e as Error).message));
  });

/** Finished reviews already acted on: each is saved again when it's posted or edited. */
const done = new Set<string>();

/** `notes` collects what the people reading the review should know: a post that didn't go out. */
async function follow(id: string, notes: string[]) {
  const t = tenant();
  const job = await t.store.review<Job>(id);
  if (!job || job.state !== "done") return;
  // Each change of a bundle is a pull request of its own: one that can't be posted doesn't stop the others.
  for (const [change, c] of job.post_when_done ? job.changes.entries() : []) {
    if (c.posted) continue;
    const findings = job.findings.filter((f) => f.change === change && f.state !== "rejected").map((f) => ({ id: f.id, body: f.body }));
    const key = `${c.provider}:${c.repo}`;
    const summary = c.summary || job.summary;
    try {
      if (!c.can_post) throw new Error("this change can't be posted");
      if (!findings.length && !summary.trim()) throw new Error("nothing to post");
      await postReview(t.id, id, { change, summary, findings }, { auto: true });
      await triggerStore().log({ repo: key, source: "manual", kind: "autopost", ref: c.ref, outcome: "started", review_id: id, detail: `auto-posted ${findings.length} ${findings.length === 1 ? "finding" : "findings"}` });
    } catch (e) {
      await triggerStore().log({ repo: key, source: "manual", kind: "autopost", ref: c.ref, outcome: "skipped", review_id: id, detail: `not auto-posted: ${(e as Error).message}` });
      notes.push(`Not posted to ${c.ref} by itself: ${(e as Error).message}`);
    }
  }
  const latest = (await t.store.review<Job>(id)) ?? job;
  await replyWhenFixed(t.store, latest, { reply: async (ref, commentId, body) => replyTo(await getWorkspace(t.id), ref, commentId, body), policy: values });
}

let wired = false;

/** Taps finished reviews and starts the poller. Called once per worker. */
export function wireTriggers() {
  if (wired || !inWorker()) return;
  wired = true;
  installHostHook();
  const c = tenant();
  const emit = c.emit;
  c.emit = (name, data) => {
    emit(name, data);
    if (name !== "review") return;
    const r = data as { id: string; state: string };
    if (r.state !== "done" || done.has(r.id)) return;
    done.add(r.id);
    if (done.size > 5000) done.delete(done.values().next().value!);
    setTimeout(() => void afterRun(r.id).catch((e) => console.error("[triggers] after run:", (e as Error).message)), 0);
  };
  startPoller(triggerStore(), workerDeps());
}
