import { createHash } from "node:crypto";
import { HttpError } from "../exec";
import { actDescribe, decideDescribe } from "../describe/triggers";
import type { WebhookEvent } from "../providers/types";
import type { TriggerHost } from "../shared/triggers";
import { refInRepo, repoOfRef } from "./command";
import { act, decide, type StartDeps } from "./engine";
import { anyOn, isHost, type TriggerStore } from "./store";

// Webhook deliveries (POST /hooks/:ws/:provider → worker "triggers.webhook").
// The URL names no repo, so the delivery is checked against the secret of each
// repo that takes webhooks from that host (the one the payload names first) until
// one verifies. Only then is the delivery id remembered, so unsigned requests
// can't use up ids, and the event must be about that same repo.

export interface WebhookDeps extends StartDeps {
  parse(provider: TriggerHost, headers: Record<string, string>, body: string, secret: string): WebhookEvent | null;
  self(provider: TriggerHost, ref: string): Promise<string | null>;
  allow(): string[] | Promise<string[]>;
  ciFinished(ref: string, sha: string): Promise<void> | void;
  /** A pull request or a review of one changed in this repo (GitHub). */
  heard?(key: string): void;
}

export interface WebhookResult {
  status: number;
  outcome: string;
}

/** Most repos one delivery is checked against; more than this and the payload must name the repo. */
const MAX_CANDIDATES = 200;

const DELIVERY_HEADERS = ["x-github-delivery", "x-gitlab-event-uuid", "x-gitea-delivery", "x-forgejo-delivery", "x-gogs-delivery", "x-request-uuid", "x-hook-uuid", "x-vss-activityid"];

/** The host's delivery id, or a hash of the body when it sends none (a redelivery is then the same body). */
export function deliveryId(headers: Record<string, string>, body: string): string {
  for (const h of DELIVERY_HEADERS) {
    const v = headers[h]?.trim();
    if (v && v.length <= 200) return `${h}:${v}`;
  }
  return `sha256:${createHash("sha256").update(body).digest("hex")}`;
}

/** The repo a payload says it is about, unverified: only used to try that repo's secret first. */
export function guessRepo(body: string): string | null {
  try {
    const p = JSON.parse(body);
    return p?.repository?.full_name ?? p?.project?.path_with_namespace ?? p?.resource?.repository?.name ?? null;
  } catch {
    return null;
  }
}

const chains = new Map<string, Promise<unknown>>();
async function noting<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const mine = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
  chains.set(key, mine);
  try {
    return await mine;
  } finally {
    if (chains.get(key) === mine) chains.delete(key);
  }
}

/** Some hosts shorten a commit's id in one place and not in another. */
const sameCommit = (a: string, b: string) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

export async function handleWebhook(store: TriggerStore, deps: WebhookDeps, input: { provider: unknown; headers: Record<string, string>; body: string }): Promise<WebhookResult> {
  const provider = input.provider;
  if (!isHost(provider)) return { status: 404, outcome: "unknown host" };
  const headers = Object.fromEntries(Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const guess = guessRepo(input.body)?.toLowerCase();
  const named = (repo: string) => !!guess && (repo.toLowerCase() === guess || repo.toLowerCase().endsWith(`/${guess}`));
  const withSecret = [];
  for (const r of await store.list()) if (r.provider === provider && r.config.webhook && (await store.hasSecret(r.key))) withSecret.push(r);
  const candidates = withSecret
    .sort((a, b) => Number(named(b.repo)) - Number(named(a.repo)))
    .slice(0, MAX_CANDIDATES);
  if (!candidates.length) return { status: 404, outcome: `no repo here takes webhooks from ${provider}` };

  let event: WebhookEvent | null = null;
  let match: (typeof candidates)[number] | null = null;
  for (const c of candidates) {
    try {
      event = deps.parse(provider, headers, input.body, (await store.secret(c.key))!);
      match = c;
      break;
    } catch (e) {
      if (e instanceof HttpError && e.status === 501) return { status: 501, outcome: e.message };
      // A bad signature for this repo's secret: try the next repo.
    }
  }
  if (!match) {
    const known = candidates.find((c) => named(c.repo));
    await store.log({ repo: known?.key ?? "", source: "webhook", kind: "webhook", outcome: "denied", detail: "the signature didn't match any repo's webhook secret" });
    return { status: 401, outcome: "bad signature" };
  }

  if (!await store.firstDelivery(`${provider}:${deliveryId(headers, input.body)}`, deps.now())) return { status: 200, outcome: "duplicate delivery" };
  if (/^pull_request(_review)?$/.test(headers["x-github-event"] ?? "")) deps.heard?.(match.key);
  if (!event) return { status: 202, outcome: "ignored: not an event corev acts on" };

  if (!refInRepo(event.ref, match.repo)) {
    await store.log({ repo: match.key, source: "webhook", kind: event.kind, ref: event.ref, outcome: "denied", detail: `the delivery is about ${repoOfRef(event.ref)?.repo ?? "another repo"}, not ${match.repo}` });
    return { status: 403, outcome: "this secret belongs to another repo" };
  }

  if (event.kind === "ci.finished") {
    const sha = (event as WebhookEvent & { sha?: string }).sha ?? "";
    try {
      await deps.ciFinished(event.ref, sha);
      return { status: 202, outcome: "ci noted" };
    } catch (e) {
      await store.log({ repo: match.key, source: "webhook", kind: event.kind, ref: event.ref, outcome: "error", detail: (e as Error).message });
      return { status: 202, outcome: "ci noted with an error" };
    }
  }

  // One webhook at a time per repo here: a second one must see what the first noted.
  const was = await noting(match.key, () => store.note(match.key, event.ref, deps.now(), { head: event.head, ...(event.kind === "pr.opened" || event.kind === "pr.updated" ? { draft: !!event.draft } : {}), label: event.kind === "pr.labeled" ? event.label : undefined, comment_at: event.comment?.at }));
  let kind = event.kind;
  if (kind === "pr.updated" && (event.edited || (event.head && was && sameCommit(was.head, event.head)))) {
    // A new title or description, corev's own included. A draft made ready counts as opened.
    if (!was?.draft || event.draft) return { status: 202, outcome: "ignored: no new commits" };
    kind = "pr.opened";
  }

  const self = kind === "pr.comment" ? await deps.self(provider, event.ref).catch(() => null) : null;
  const ev = { kind, ref: event.ref, label: event.label, comment: event.comment, draft: event.draft };
  if (ev.kind === "pr.comment") await deps.refresh?.().catch(() => {});
  const ctx = { provider, allow: await deps.allow(), self, repo: match.key };
  const said: string[] = [];
  const text = deps.describer && decideDescribe((await deps.describer.repos()).get(match.key), ev, ctx);
  if (text) {
    const out = await actDescribe(store, deps.describer!, match.key, ev, text, "webhook");
    said.push(`${out.outcome}: ${out.detail}`);
  }
  // With no review trigger on, the event was for the description alone.
  const d = text && !anyOn(match.config) ? null : decide(match.config, ev, ctx);
  if (d) {
    const out = await act(store, deps, match.key, ev, d, "webhook");
    said.push(out.outcome === "started" ? `started review ${out.review_id}` : `${out.outcome}: ${out.detail}`);
  }
  return { status: 202, outcome: said.join("; ") || "ignored" };
}
