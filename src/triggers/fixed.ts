import type { Job } from "../review";
import type { TenantStore } from "../store/tenant";

// Reply when fixed (plan §5a, policy review.reply_when_fixed, off by default): when a
// follow-up run finds an earlier finding fixed, reply "Looks fixed in <sha>" under the
// inline comment corev posted for it. Still only a comment. Never twice for one comment.

export interface FixedDeps {
  reply(ref: string, commentId: string, body: string): Promise<{ url: string | null }>;
  policy(repo: string): Promise<Record<string, unknown>>;
}

const ledgerKey = (thread: string) => `triggers.replied_fixed:${thread}`;

export function fixedReply(sha: string) {
  return `🤖 **AI agent (corev)**: looks fixed in \`${sha.slice(0, 7)}\`. A later review found this no longer applies. Resolve the thread if you agree.`;
}

/** Threads with replies in flight: two runs finishing together can't both reply. */
const busy = new Set<string>();

/**
 * Replies under corev's own comments for findings this run found fixed. Returns
 * how many replies went out. Comment ids come from earlier posts of the same PR
 * (`posted.ids`, keyed by finding id, checked against the finding's title).
 */
export async function replyWhenFixed(store: TenantStore, job: Job, deps: FixedDeps): Promise<number> {
  const fixed = (job.followup?.resolved ?? []).filter((r) => r.status === "fixed");
  const c = job.changes[0];
  if (job.state !== "done" || job.private_to || !job.thread || !fixed.length || !c?.can_post || job.changes.length !== 1) return 0;
  const values = await deps.policy(c.repo);
  if (values["review.reply_when_fixed"] !== true || values["posting.enabled"] === false) return 0;
  if (busy.has(job.thread)) return 0;
  busy.add(job.thread);
  try {
    const history = (await store.thread<Job>(job.thread, 50)).filter((j) => j.id !== job.id && j.created <= job.created);
    const replied = new Set((await store.get<string[]>(ledgerKey(job.thread))) ?? []);
    let n = 0;
    for (const r of fixed) {
      let commentId: string | undefined;
      for (const j of history) {
        const id = j.changes[0]?.posted?.ids?.[r.finding.id];
        if (id && j.findings.some((f) => f.id === r.finding.id && f.title === r.finding.title)) {
          commentId = id;
          break;
        }
      }
      if (!commentId || replied.has(commentId)) continue;
      // Noted before it goes out: if corev stops in between, a missing reply is better than a second one.
      replied.add(commentId);
      await store.set(ledgerKey(job.thread), [...replied].slice(-2000));
      try {
        await deps.reply(c.ref, commentId, fixedReply(c.head_sha));
      } catch (e) {
        replied.delete(commentId);
        await store.set(ledgerKey(job.thread), [...replied].slice(-2000));
        await store.audit({ actor: "corev", action: "review.reply_fixed_failed", target: job.id, detail: { finding: r.finding.id, error: (e as Error).message.slice(0, 200) } });
        continue;
      }
      await store.audit({ actor: "corev", action: "review.replied_fixed", target: job.id, detail: { finding: r.finding.id, comment: commentId } });
      n++;
    }
    return n;
  } finally {
    busy.delete(job.thread);
  }
}
