import { EDITION } from "../../edition";
import { actorFromParams, type Actor, can, PERSONAL_ACTOR } from "../../auth/rbac";
import { changeRepoKey, refRepoKey } from "../../auth/repo";
import { DEFAULT_PORT, getWorkspace } from "../../config";
import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import { getJob, type Job, listJobs, postReview, startReview } from "../../review";
import { inWorker, policy, tenant } from "../../worker/context";
import type { IntegrationRecord } from "../types";
import { CHAT_HELP, type ChatCommand, parseChatCommand } from "./commands";
import { chatConfig, expandShortRefs } from "./config";
import { type DescriptionChat, descriptionReply, inChannels, workerDescriptions } from "./descriptions";
import { type ChatThread, ChatThreadStore } from "./threads";
import type { ChatAction, ChatActionEvent, ChatAdapter, ChatPlace, ChatReply, ChatReviewCard, ChatUser } from "./types";

// The shared chat runtime (plan §7, §7a), used by every chat app. An adapter (Slack,
// later Teams, Discord, Google Chat, Mattermost) turns its events into
// `message(record, user, place, text)` and `action(...)` calls and renders the
// platform-neutral ChatReply it gets back through its ChatAdapter.
//
// Who: Enterprise maps the chat user to an org member through main (a linked identity
// in control.db, or a verified email when the integration allows it) and every review
// runs as that member (`runAs`), so RBAC, team repo scopes, limits and policies apply.
// Personal has no members: an allowlist of chat user ids in the integration's config.
//
// Progress: a started review is stored in chat_threads; as the worker reports the
// review (tenant().emit "review" / "review.run"), the bot's message is edited, at most
// every couple of seconds, until it's done. Then it shows counts, the summary, tokens,
// a link, and a Post to PR button whose permission is checked again on click.

/** What the runtime needs from the worker; tests pass fakes. */
export interface ChatDeps {
  edition: "personal" | "enterprise";
  /** Enterprise: the member behind a chat user, or null. */
  member(user: ChatUser, matchEmail: boolean): Promise<Actor | null>;
  /** Starts a review as `who`; throws an HttpError with the reason when refused. */
  start(who: Actor, refs: string[], options: { group?: string }): Promise<Job>;
  /** A review as corev sees it (not filtered by any member), or undefined. */
  review(id: string): Job | undefined | Promise<Job | undefined>;
  /** Reviews `who` may see that are still running. */
  running(who: Actor): { id: string; title: string; state: string }[] | Promise<{ id: string; title: string; state: string }[]>;
  /** May `who` post this review (review.post on every repo)? Decides whether the Post button shows. */
  mayPost(who: Actor, job: Job): boolean | Promise<boolean>;
  /** Why `who` may not post this review when it's done (null: they may). */
  postBlocked(who: Actor, job: Job): Promise<string | null>;
  /** Posts every change of a finished review that isn't posted yet, as `who`. Returns the URLs. */
  post(who: Actor, reviewId: string): Promise<string[]>;
  /** Enterprise: a one-time link that connects this chat account to the member who opens it. */
  link(user: ChatUser): Promise<{ url: string; expires_at: number }>;
  /** Enterprise: removes the account links made from chat; how many went. */
  unlink(user: ChatUser): Promise<number>;
  /** A link to a page of corev ("/w/acme/reviews/…" → "https://corev.acme.dev/w/acme/reviews/…"). */
  url(path: string): string | Promise<string>;
  /** The tenant id, for links. */
  ws(): string;
  audit(actor: string, action: string, target?: string, detail?: unknown): void | Promise<void>;
  /** Drafted PR descriptions (src/describe/). */
  descriptions?: DescriptionChat;
}

export interface ChatRuntimeOptions {
  /** Least time between two progress edits of one message. */
  editEveryMs?: number;
  /** Commands per chat user per window. */
  rate?: { count: number; windowMs: number };
  /** How long the app's answer about someone's email is reused. */
  emailTtlMs?: number;
}

const ACTIVE = new Set(["queued", "fetching", "waiting_ci", "reviewing"]);
const FINAL = new Set(["done", "error", "cancelled"]);
const APP_NAME: Record<ChatUser["provider"], string> = { slack: "Slack", teams: "Microsoft Teams", discord: "Discord", googlechat: "Google Chat", mattermost: "Mattermost" };

/** The chat id as main stores it in control.db identities / chat_links. */
export const chatSubject = (u: Pick<ChatUser, "id" | "team">) => (u.team ? `${u.team}:${u.id}` : u.id);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- rendering

function stateOf(j: Job): ChatReviewCard["state"] {
  switch (j.state) {
    case "queued":
      return "queued";
    case "waiting_ci":
      return "waiting_ci";
    case "fetching":
    case "reviewing":
      return "running";
    case "done":
      return "done";
    case "cancelled":
      return "cancelled";
    default:
      return "failed";
  }
}

/** One lane per agent: fan-out copies of one agent are summed ("running 2/3"). */
function lanesOf(j: Job): ChatReviewCard["lanes"] {
  const by = new Map<string, { total: number; done: number; running: number; failed: number; skipped: number }>();
  for (const r of j.runs ?? []) {
    const l = by.get(r.agent) ?? { total: 0, done: 0, running: 0, failed: 0, skipped: 0 };
    l.total++;
    if (r.state === "done") l.done++;
    else if (r.state === "running") l.running++;
    else if (r.state === "failed") l.failed++;
    else if (r.state === "skipped") l.skipped++;
    by.set(r.agent, l);
  }
  return [...by].slice(0, 12).map(([agent, l]) => {
    const n = l.total > 1 ? ` ${l.done}/${l.total}` : "";
    const state = l.failed ? `failed${n}` : l.running ? `running${n}` : l.done + l.skipped === l.total ? (l.done ? "done" : "skipped") : `queued${n}`;
    return { agent, state };
  });
}

export function cardOf(j: Job, url: string): ChatReviewCard {
  const live = j.findings.filter((f) => f.state !== "rejected");
  const sev = { critical: 0, major: 0, minor: 0, nit: 0 };
  for (const f of live) if (f.severity in sev) sev[f.severity as keyof typeof sev]++;
  const done = j.state === "done";
  const tokens = j.usage ? j.usage.input_tokens + j.usage.output_tokens : 0;
  return {
    id: j.id,
    url,
    title: j.title,
    state: stateOf(j),
    ...(j.runs?.length ? { lanes: lanesOf(j) } : {}),
    ...(done ? { findings: { critical: sev.critical, high: sev.major, medium: sev.minor, low: sev.nit, info: 0 }, severities: sev } : {}),
    ...(done && j.summary.trim() ? { summary: j.summary.trim().slice(0, 1500) } : {}),
    ...(tokens ? { tokens } : {}),
    ...(j.changes.length > 1 ? { changes: j.changes.length } : {}),
    posted: j.changes.some((c) => c.posted),
    ...(j.state === "error" && j.error ? { error: j.error.slice(0, 300) } : j.stopped === "budget" ? { error: "stopped at the token budget" } : {}),
  };
}

const postable = (j: Job) => j.state === "done" && j.changes.some((c) => c.can_post && !c.posted);

function countsText(c: ChatReviewCard) {
  const s = c.severities;
  if (!s) return "";
  const parts = (["critical", "major", "minor", "nit"] as const).filter((k) => s[k]).map((k) => `${s[k]} ${k}`);
  return parts.length ? parts.join(", ") : "no findings";
}

/** The reply that shows a review: the card, a text fallback and its buttons. */
export function reviewReply(j: Job, url: string, opts: { mayPost?: boolean; note?: string } = {}): ChatReply {
  const card = cardOf(j, url);
  const actions: ChatAction[] = [];
  if (opts.mayPost !== false && postable(j)) actions.push({ kind: "post", label: "Post to PR", review_id: j.id });
  actions.push({ kind: "link", label: "Open in corev", url });
  const head =
    card.state === "done"
      ? `Review done: ${j.title} (${countsText(card)})`
      : card.state === "failed"
        ? `Review failed: ${j.title}${card.error ? ` (${card.error})` : ""}`
        : card.state === "cancelled"
          ? `Review cancelled: ${j.title}`
          : card.state === "waiting_ci"
            ? `Waiting for CI before reviewing ${j.title}`
            : card.state === "queued"
              ? `Review queued: ${j.title}`
              : `Reviewing ${j.title}${j.runs?.length ? ` (${j.runs.filter((r) => r.state === "done" || r.state === "skipped").length} of ${j.runs.length} agents done)` : ""}`;
  const text = [head, opts.note, url].filter(Boolean).join("\n");
  return { text, review: { ...card, ...(opts.note ? { summary: [card.summary, `_${opts.note}_`].filter(Boolean).join("\n\n") } : {}) }, actions };
}

// ---------------------------------------------------------------- the runtime

export class ChatRuntime {
  private adapters = new Map<string, { record: IntegrationRecord; adapter: ChatAdapter }>();
  private hits = new Map<string, number[]>();
  private emails = new Map<string, { found: { email: string; verified: boolean } | null; at: number }>();
  /** Review ids with a chat message to keep current, loaded once from chat_threads. */
  private tracked: Promise<Set<string>> | null = null;
  /** changed() calls still working out what to do; settle() waits for them. */
  private pending = new Set<Promise<void>>();
  private lastEdit = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private chains = new Map<string, Promise<void>>();
  private opts: Required<ChatRuntimeOptions>;

  constructor(
    private deps: ChatDeps,
    private threads: () => ChatThreadStore,
    opts: ChatRuntimeOptions = {},
  ) {
    this.opts = { editEveryMs: opts.editEveryMs ?? 2000, rate: opts.rate ?? { count: 8, windowMs: 60_000 }, emailTtlMs: opts.emailTtlMs ?? 30_000 };
  }

  /** A running connection's adapter; returns the detach function (call it on stop). */
  attach(record: IntegrationRecord, adapter: ChatAdapter): () => void {
    this.adapters.set(record.id, { record, adapter });
    // Reviews that finished while the connection was down still get their final edit.
    setTimeout(() => {
      this.watch(this.track().then((ids) => [...ids].forEach((id) => this.changed(id))));
    }, 0);
    return () => {
      if (this.adapters.get(record.id)?.adapter === adapter) this.adapters.delete(record.id);
    };
  }

  /** A message to the bot: a mention, a DM or a slash command, with the bot's name stripped or not. */
  async message(record: IntegrationRecord, user: ChatUser, place: ChatPlace, text: string): Promise<void> {
    const adapter = this.adapters.get(record.id)?.adapter;
    if (!adapter) return;
    const say = (reply: ChatReply) => adapter.send(place, reply, user).catch((e) => console.error(`[chat] ${record.id}: reply failed:`, message(e)));
    const tell = (text: string) => say({ text, private: true });
    try {
      const wait = this.limited(record.id, user.id);
      if (wait) return void (await tell(`Slow down a little: try again in ${wait} s.`));
      const cfg = chatConfig(record.config);
      const channel = place.direct ? undefined : cfg.channels[place.conversation];
      const cmd = parseChatCommand(expandShortRefs(text, channel));
      await this.run(record, adapter, user, place, cmd, { say, tell, group: channel?.group, repos: channel?.repos });
    } catch (e) {
      console.error(`[chat] ${record.id}:`, message(e));
      await tell(`Something went wrong: ${message(e)}`);
    }
  }

  private async run(
    record: IntegrationRecord,
    adapter: ChatAdapter,
    user: ChatUser,
    place: ChatPlace,
    cmd: ChatCommand,
    ctx: { say: (r: ChatReply) => Promise<string | null | void>; tell: (t: string) => Promise<unknown>; group?: string; repos?: string[] },
  ) {
    const app = APP_NAME[user.provider];
    const ent = this.deps.edition === "enterprise";
    switch (cmd.cmd) {
      case "help": {
        const lines = [
          cmd.unknown ? `I don't know "${cmd.unknown.slice(0, 40)}". Here's what I can do:` : "Here's what I can do:",
          CHAT_HELP,
          ...(ent ? ["`@corev unlink`: disconnect this chat account from corev."] : []),
          ...(ctx.repos?.length ? [`In this channel, \`#123\` means \`${ctx.repos[0]}#123\`.`] : []),
        ];
        return void (await ctx.tell(lines.join("\n")));
      }
      case "link":
      case "unlink": {
        if (!ent) return void (await ctx.tell(`This corev doesn't link accounts: it lets in the ${app} user IDs on its allowlist (corev → Integrations → ${app}). Yours is \`${user.id}\`.`));
        if (cmd.cmd === "unlink") {
          const n = await this.deps.unlink(user);
          await this.deps.audit(`${user.provider}:${chatSubject(user)}`, "chat.unlinked", record.id, { removed: n });
          return void (await ctx.tell(n ? `Done: this ${app} account is no longer linked to corev.` : `This ${app} account has no link made from chat. If you signed in to corev with ${app}, that sign-in still identifies you.`));
        }
        const l = await this.deps.link(user);
        const mins = Math.max(1, Math.round((l.expires_at - Date.now()) / 60_000));
        return void (await ctx.say({
          text: `Open this link in the next ${mins} minutes, signed in to corev, to connect this ${app} account to your corev account: ${l.url}\nOnly you can see this message: don't share the link.`,
          actions: [{ kind: "link", label: "Connect my account", url: l.url }],
          private: true,
        }));
      }
      default:
        break;
    }

    const found = await this.who(record, adapter, user);
    if ("refuse" in found) {
      await this.deps.audit(`${user.provider}:${chatSubject(user)}`, "chat.command_refused", record.id, { cmd: cmd.cmd, reason: "unknown user" });
      return void (await ctx.tell(found.refuse));
    }
    const who = found.who;

    if (cmd.cmd === "status") {
      const list = (await this.deps.running(who)).slice(0, 10);
      if (!list.length) return void (await ctx.tell("Nothing is running right now."));
      const lines = await Promise.all(list.map(async (r) => `• ${r.title} (${r.state.replace("_", " ")}): ${await this.deps.url(`/w/${this.deps.ws()}/reviews/${encodeURIComponent(r.id)}`)}`));
      return void (await ctx.tell([`Running now (${list.length}):`, ...lines].join("\n")));
    }

    // review
    if (cmd.cmd !== "review") return;
    if (!cmd.refs.length) {
      const hint = ctx.repos?.length ? `\`@corev review #123\` (that's \`${ctx.repos[0]}#123\` here) or a PR link` : "a PR link, or `owner/repo#123`";
      return void (await ctx.tell(`Which pull request? Give me ${hint}.`));
    }
    let job: Job;
    try {
      job = await this.deps.start(who, cmd.refs, { ...((cmd.group ?? ctx.group) ? { group: cmd.group ?? ctx.group } : {}) });
    } catch (e) {
      await this.deps.audit(who.name, "chat.command_refused", record.id, { cmd: "review", refs: cmd.refs, reason: message(e) });
      return void (await ctx.tell(`I can't start that review: ${message(e)}`));
    }
    const mayPost = await this.deps.mayPost(who, job);
    let post = cmd.post;
    let note: string | undefined;
    if (post) {
      const why = await this.deps.postBlocked(who, job).catch((e) => message(e));
      if (why) {
        post = false;
        note = `Won't post when done: ${why}`;
      } else note = "Posts to the PR when done.";
    }
    const url = await this.reviewUrl(job.id);
    const id = await adapter.send(place, reviewReply(job, url, { mayPost, note }), user);
    await this.deps.audit(who.name, "chat.review_started", job.id, { integration: record.id, refs: cmd.refs, post });
    if (!id) return;
    await this.threads().add({ integration: record.id, place, message: id, review_id: job.id, user, ...(post ? { post: true } : {}), ...(note ? { note } : {}), ...(mayPost ? {} : { may_post: false }) });
    (await this.track()).add(job.id);
    // It may have finished (or been running) already: show where it is now.
    this.changed(job.id);
  }

  /** A button press: "Post to PR". The presser's permission is checked now, not when the message was sent. */
  async action(record: IntegrationRecord, user: ChatUser, place: ChatPlace, ev: ChatActionEvent): Promise<void> {
    const adapter = this.adapters.get(record.id)?.adapter;
    if (!adapter) return;
    const tell = (text: string) => adapter.send(place, { text, private: true }, user).catch((e) => console.error(`[chat] ${record.id}: reply failed:`, message(e)));
    try {
      const wait = this.limited(record.id, user.id);
      if (wait) return void (await tell(`Slow down a little: try again in ${wait} s.`));
      const found = await this.who(record, adapter, user);
      if ("refuse" in found) return void (await tell(found.refuse));
      if (ev.kind === "describe") {
        try {
          if (!this.deps.descriptions) throw new Error("this corev has no descriptions");
          await this.deps.descriptions.apply(found.who, ev.ref, ev.seen);
        } catch (e) {
          await this.deps.audit(found.who.name, "chat.describe_refused", ev.ref, { integration: record.id, reason: message(e) });
          return void (await tell(`I can't apply that description: ${message(e)}`));
        }
        return void (await adapter.send(place, { text: `Applied to the PR by ${user.name ?? found.who.name}.` }, user).catch(() => {}));
      }
      let urls: string[];
      try {
        urls = await this.deps.post(found.who, ev.review_id);
      } catch (e) {
        await this.deps.audit(found.who.name, "chat.post_refused", ev.review_id, { integration: record.id, reason: message(e) });
        return void (await tell(`I can't post that review: ${message(e)}`));
      }
      await this.render(ev.review_id, { force: true });
      await adapter.send(place, { text: `Posted to the PR by ${user.name ?? found.who.name}${urls.length ? `: ${urls.join(" ")}` : "."}` }, user).catch(() => {});
    } catch (e) {
      console.error(`[chat] ${record.id}:`, message(e));
      await tell(`Something went wrong: ${message(e)}`);
    }
  }

  /** The worker saved or advanced a review: edit the chat messages that follow it. */
  changed(reviewId: string) {
    this.watch(this.onChange(reviewId));
  }

  /**
   * A PR's description moved on: a waiting draft goes to the Slack channels linked to its repo,
   * with a button, and is kept current there until someone decides.
   */
  described(ref: string) {
    const key = `describe:${ref.toLowerCase()}`;
    const next = (this.chains.get(key) ?? Promise.resolve()).then(() => this.showDescription(ref)).catch((e) => console.error("[chat] description:", message(e)));
    this.chains.set(key, next);
    void next.then(() => {
      if (this.chains.get(key) === next) this.chains.delete(key);
    });
  }

  private async showDescription(ref: string) {
    const src = this.deps.descriptions;
    const d = await src?.get(ref);
    if (!src || !d || d.state === "writing") return;
    const reply = descriptionReply(d, await this.deps.url(`/w/${encodeURIComponent(this.deps.ws())}/prs/description?ref=${encodeURIComponent(d.ref)}`));
    const sent = await src.messages(ref);
    if (sent.length || d.state !== "waiting") {
      for (const m of sent) {
        await this.adapters
          .get(m.integration)
          ?.adapter.edit(m.place, m.message, reply)
          .catch((e) => console.error(`[chat] ${m.integration}: edit failed:`, message(e)));
      }
      // Decided: the next draft gets a message of its own.
      if (sent.length && d.state !== "waiting") await src.setMessages(ref, []);
      return;
    }
    const out: { integration: string; place: ChatPlace; message: string }[] = [];
    for (const { record, adapter } of this.adapters.values()) {
      // The other chat apps have no such button.
      if (record.kind !== "slack") continue;
      for (const conversation of inChannels(chatConfig(record.config).channels, d)) {
        const place: ChatPlace = { conversation, thread: "" };
        const id = await adapter.send(place, reply, { provider: "slack", id: "" }).catch((e) => (console.error(`[chat] ${record.id}: description not sent:`, message(e)), null));
        if (id) out.push({ integration: record.id, place, message: id });
      }
    }
    if (out.length) await src.setMessages(ref, out);
  }

  private watch(p: Promise<unknown>) {
    const done: Promise<void> = p.then(
      () => {},
      (e) => console.error("[chat] update:", message(e)),
    );
    this.pending.add(done);
    void done.then(() => this.pending.delete(done));
  }

  private async onChange(reviewId: string) {
    if (!(await this.track()).has(reviewId)) return;
    const job = await this.deps.review(reviewId);
    if (!job) return;
    if (FINAL.has(job.state)) {
      const t = this.timers.get(reviewId);
      if (t) clearTimeout(t);
      this.timers.delete(reviewId);
      void this.render(reviewId, { final: true });
      return;
    }
    if (this.timers.has(reviewId)) return;
    const wait = Math.max(0, (this.lastEdit.get(reviewId) ?? 0) + this.opts.editEveryMs - Date.now());
    this.timers.set(
      reviewId,
      setTimeout(() => {
        this.timers.delete(reviewId);
        void this.render(reviewId, {});
      }, wait),
    );
  }

  /** Waits for every pending edit (tests, shutdown). */
  async settle() {
    while (this.timers.size || this.chains.size || this.pending.size) {
      await Promise.all([...this.pending, ...this.chains.values()]);
      if (this.timers.size) await Bun.sleep(5);
    }
  }

  // Renders run one at a time per review, so a late progress edit never lands after the final one.
  private render(reviewId: string, o: { final?: boolean; force?: boolean }): Promise<void> {
    const prev = this.chains.get(reviewId) ?? Promise.resolve();
    const next = prev.then(() => this.renderNow(reviewId, o)).catch((e) => console.error("[chat] edit:", message(e)));
    this.chains.set(reviewId, next);
    void next.then(() => {
      if (this.chains.get(reviewId) === next) this.chains.delete(reviewId);
    });
    return next;
  }

  private async renderNow(reviewId: string, o: { final?: boolean; force?: boolean }) {
    const job = await this.deps.review(reviewId);
    if (!job) return;
    const final = FINAL.has(job.state);
    const rows = (await this.threads().byReview(reviewId)).filter((t) => o.force || !t.finished);
    for (const t of rows) {
      const a = this.adapters.get(t.integration);
      if (!a) continue;
      let note = t.note;
      let latest = job;
      if (final && !t.finished && t.post && job.state === "done") {
        note = await this.autopost(a.record, a.adapter, t, job);
        latest = (await this.deps.review(reviewId)) ?? job;
      }
      await a.adapter.edit(t.place, t.message, reviewReply(latest, await this.reviewUrl(reviewId), { mayPost: t.may_post !== false, note })).catch((e) => console.error(`[chat] ${t.integration}: edit failed:`, message(e)));
      if (final && !t.finished) await this.threads().update(t, { finished: true, ...(note ? { note } : {}) });
    }
    this.lastEdit.set(reviewId, Date.now());
    if (final) {
      (await this.track()).delete(reviewId);
      this.lastEdit.delete(reviewId);
    }
  }

  /** The asker said "post": post as them if they still may, and say what happened. */
  private async autopost(record: IntegrationRecord, adapter: ChatAdapter, t: ChatThread, job: Job): Promise<string> {
    try {
      const found = await this.who(record, adapter, t.user);
      if ("refuse" in found) return "Not posted: I couldn't tell who asked any more.";
      const why = await this.deps.postBlocked(found.who, job);
      if (why) return `Not posted: ${why}`;
      if (!postable(job)) return "Nothing to post: every change is posted already or can't be posted.";
      const urls = await this.deps.post(found.who, job.id);
      return `Posted to the PR${urls.length ? `: ${urls.join(" ")}` : "."}`;
    } catch (e) {
      return `Not posted: ${message(e)}`;
    }
  }

  private async reviewUrl(id: string): Promise<string> {
    return await this.deps.url(`/w/${encodeURIComponent(this.deps.ws())}/reviews/${encodeURIComponent(id)}`);
  }

  private track(): Promise<Set<string>> {
    this.tracked ??= this.threads()
      .open()
      .then((ids) => new Set(ids));
    return this.tracked;
  }

  /** Seconds to wait when `user` has sent too many commands, else 0. */
  private limited(integration: string, user: string): number {
    const k = `${integration}|${user}`;
    const now = Date.now();
    const { count, windowMs } = this.opts.rate;
    const hits = (this.hits.get(k) ?? []).filter((t) => t > now - windowMs);
    if (hits.length >= count) {
      this.hits.set(k, hits);
      return Math.max(1, Math.ceil((hits[0]! + windowMs - now) / 1000));
    }
    hits.push(now);
    this.hits.set(k, hits);
    if (this.hits.size > 5000) this.hits.delete(this.hits.keys().next().value!);
    return 0;
  }

  private async who(record: IntegrationRecord, adapter: ChatAdapter, user: ChatUser): Promise<{ who: Actor } | { refuse: string }> {
    const app = APP_NAME[user.provider];
    const cfg = chatConfig(record.config);
    if (this.deps.edition !== "enterprise") {
      if (cfg.allow.some((a) => a.toLowerCase() === user.id.toLowerCase())) return { who: PERSONAL_ACTOR };
      return { refuse: `You're not on this bot's allowlist. Ask whoever runs corev to add your ${app} user ID \`${user.id}\` in corev → Integrations → ${app}.` };
    }
    // Who they are is asked every time: a changed role, a suspension or a turned-off account counts at once.
    // Only the app's answer about their email is kept a moment.
    let u = user;
    if (cfg.match_email && !u.email && adapter.email) {
      const k = `${record.id}|${user.id}`;
      let hit = this.emails.get(k);
      if (!hit || hit.at <= Date.now() - this.opts.emailTtlMs) {
        hit = { found: await adapter.email(u).catch(() => null), at: Date.now() };
        this.emails.set(k, hit);
        if (this.emails.size > 5000) this.emails.delete(this.emails.keys().next().value!);
      }
      if (hit.found) u = { ...u, email: hit.found.email, emailVerified: hit.found.verified };
    }
    const who = await this.deps.member(u, cfg.match_email);
    if (who) return { who };
    return {
      refuse: `I don't know who you are in corev yet. Say \`@corev link\` and open the link I send you to connect your ${app} account${cfg.match_email ? ", or use the same verified email in both" : ""}.`,
    };
  }
}

// ---------------------------------------------------------------- the worker's runtime

const BASE_URL_KEY = "alerts.base_url";

export function workerChatDeps(): ChatDeps {
  const ws = () => tenant().id;
  /** A change's repo key; a queued change has no repo yet, so its ref says. */
  const keysOf = async (job: Job) => {
    const w = job.changes.some((c) => !c.repo) ? await getWorkspace(ws()) : null;
    return job.changes.map((c) => {
      if (c.repo) return changeRepoKey(c);
      try {
        if (w) return refRepoKey(w, c.ref);
      } catch {}
      return `?:${c.ref}`;
    });
  };
  // Everything runs as a named actor: a socket's callbacks may otherwise inherit whoever's
  // call started the connection (async context flows into them).
  const sys = <T>(fn: () => T) => runAs(SYSTEM_ACTOR, fn);
  const url = async (path: string) => {
    const base = (await tenant().store.get<string>(BASE_URL_KEY)) ?? `http://corev.localhost:${DEFAULT_PORT}`;
    return `${base.replace(/\/+$/, "")}${path}`;
  };
  return {
    edition: EDITION,
    async member(user, matchEmail) {
      const r = await tenant().main.call<{ who: unknown }>(
        "chat.member",
        { provider: user.provider, id: user.id, team: user.team, ...(matchEmail && user.email ? { email: user.email, email_verified: user.emailVerified === true } : {}), match_email: matchEmail },
        10_000,
      );
      return actorFromParams(r);
    },
    start: (who, refs, options) => runAs(who, () => startReview(ws(), refs, options)),
    review: (id) =>
      sys(async () => {
        try {
          // The running copy first: agent progress isn't saved on every step.
          return await getJob(ws(), id);
        } catch {
          return undefined;
        }
      }),
    running: (who) => runAs(who, async () => (await listJobs(ws())).filter((j) => ACTIVE.has(j.state) && !j.private).map((j) => ({ id: j.id, title: j.title, state: j.state }))),
    mayPost: async (who, job) => EDITION !== "enterprise" || (await keysOf(job)).every((k) => can(who, "review.post", k)),
    postBlocked: (who, job) =>
      runAs(who, async () => {
        const keys = await keysOf(job);
        for (const k of keys) if (EDITION === "enterprise" && !can(who, "review.post", k)) return who.perms.includes("review.post") ? `${k} isn't in your teams' repos` : "you need the review.post permission";
        if (!(await policy<boolean>("posting.enabled"))) return "posting is turned off by policy";
        for (const c of job.changes) if (!(await policy<boolean>("posting.autopost_allowed", c.repo || undefined))) return "posting without a person approving it isn't allowed by policy (posting.autopost_allowed): use the Post to PR button when it's done";
        return null;
      }),
    post: (who, id) =>
      runAs(who, async () => {
        // getJob as the member: a review of a repo outside their teams is "not there".
        const job = await getJob(ws(), id);
        if (job.state !== "done") throw new Error("this review isn't finished");
        if (!postable(job)) throw new Error("nothing left to post: every change is posted already or can't be posted");
        const urls: string[] = [];
        for (const [i, c] of job.changes.entries()) {
          if (!c.can_post || c.posted) continue;
          const findings = job.findings.filter((f) => f.change === i && f.state !== "rejected").map((f) => ({ id: f.id, body: f.body }));
          const r = await postReview(ws(), id, { change: i, summary: c.summary || job.summary, findings });
          if (r.url) urls.push(r.url);
        }
        return urls;
      }),
    async link(user) {
      const r = await tenant().main.call<{ token: string; expires_at: number }>("chat.link.create", { provider: user.provider, id: user.id, team: user.team, display: user.name ?? user.id }, 10_000);
      return { url: await url(`/w/${encodeURIComponent(ws())}/link/chat/${r.token}`), expires_at: r.expires_at };
    },
    async unlink(user) {
      const r = await tenant().main.call<{ removed: number }>("chat.unlink", { provider: user.provider, id: user.id, team: user.team }, 10_000);
      return r.removed;
    },
    url,
    ws,
    descriptions: workerDescriptions(),
    audit: (actor, action, target, detail) => tenant().store.audit({ actor, action, target, detail }),
  };
}

let current: ChatRuntime | null = null;

/** This worker's chat runtime; the first call taps the worker's review events. */
export function chatRuntime(): ChatRuntime {
  if (current) return current;
  const rt = new ChatRuntime(workerChatDeps(), () => new ChatThreadStore(tenant().store));
  current = rt;
  if (inWorker()) {
    const c = tenant();
    const emit = c.emit;
    c.emit = (name, data) => {
      emit(name, data);
      if (name === "description") rt.described((data as { ref: string }).ref);
      if (name !== "review" && name !== "review.run") return;
      const id = name === "review" ? (data as { id?: string }).id : (data as { review?: string }).review;
      if (id) rt.changed(id);
    };
    // Threads older than a month are long finished.
    const prune = () => {
      new ChatThreadStore(c.store).prune(Date.now() - 30 * 86_400_000).catch((e) => console.error("[chat] prune:", message(e)));
    };
    prune();
    setInterval(prune, 86_400_000).unref();
  }
  return rt;
}
