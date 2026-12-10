// Cori's conversation: message shapes, the demo thread for the `cori` screen,
// and the canned replies used when you type. Nothing here talks to a model.
import { type Effort, type HostId, queue, repos } from "../data";
import type { Params } from "../lib/nav";
import type { RunPrefill } from "../lib/run-prefill";
import { pr412, webhookRetriesDraft } from "../data";

export interface Link {
  label: string;
  to: string;
  params?: Params;
}

/** A run Cori prepared: shown as a card, opened in the New review dialog. Cori never starts it. */
export interface RunCard {
  host: HostId;
  change: string;
  title: string;
  group: string;
  effort: Effort;
  mode: "review-only" | "approve";
  estimate: string;
  prefill: RunPrefill;
}

/** A skill Cori drafted: not saved anywhere until you save it in the skill editor. */
export interface SkillDraft {
  name: string;
  description: string;
  excerpt: string;
}

type Base = { id: string };
export type Message = Base &
  (
    | { from: "user"; kind: "text"; text: string }
    | { from: "cori"; kind: "text"; text: string; link?: Link }
    | { from: "cori"; kind: "thinking" }
    | { from: "cori"; kind: "updates"; since: string }
    | { from: "cori"; kind: "run"; text: string; run: RunCard }
    | { from: "cori"; kind: "draft"; text: string; draft: SkillDraft; discarded?: boolean }
    | { from: "cori"; kind: "question"; text: string; choices: string[]; answer?: string; followUp: (choice: string) => Message }
    | { from: "cori"; kind: "refusal"; text: string; link: Link }
  );

export const suggestions = ["What changed since yesterday?", "Review acme/web#2231", "Why was #476 blocked?", "Which skills ran on #482?"];

const openReview: Link = { label: "Open acme/payments#482", to: "review" };

export function freshThread(): Message[] {
  return [{ id: "u0", from: "cori", kind: "updates", since: "yesterday at 18:40" }];
}

export function demoThread(): Message[] {
  return [
    { id: "d1", from: "cori", kind: "updates", since: "yesterday at 18:40" },
    { id: "d2", from: "user", kind: "text", text: "deep review of payments#412, don't post" },
    {
      id: "d3",
      from: "cori",
      kind: "run",
      text: "Here's the run, ready to check. Nothing starts until you press Start review in the dialog.",
      run: {
        host: "github",
        change: "acme/payments#412",
        title: pr412.title,
        group: "Payments strict",
        effort: "max",
        mode: "review-only",
        estimate: "≈ $0.95–1.40 · ~7 min",
        prefill: {
          source: "cori",
          change: "acme/payments#412",
          group: "Payments strict",
          effort: "max",
          mode: "review-only",
          notes: "Deep review asked for in Cori. Don't post. Focus on partial refunds: refunds never exceed captures, and every ledger write stays balanced.",
        },
      },
    },
    { id: "d4", from: "user", kind: "text", text: "write a skill for our webhook retries" },
    {
      id: "d5",
      from: "cori",
      kind: "draft",
      text: "Here's a first draft, based on src/webhooks/retry.ts in acme/payments and the webhook-delivery skill you have installed. It isn't saved anywhere yet.",
      draft: webhookRetriesDraft,
    },
    {
      id: "d6",
      from: "cori",
      kind: "question",
      text: "Which repo should webhook-retries attach to?",
      choices: ["acme/payments", "acme/ledger", "Both"],
      followUp: (choice) => ({
        id: "",
        from: "cori",
        kind: "text",
        text: `Updated the draft: it attaches to **/webhooks/** in ${choice === "Both" ? "acme/payments and acme/ledger" : choice}. It's still not saved; open it in the skill editor to save it.`,
        link: { label: "Open in skill editor", to: "skill-editor", params: { draft: "webhook-retries" } },
      }),
    },
    { id: "d7", from: "user", kind: "text", text: "post the findings on payments#482" },
    { id: "d8", from: "cori", kind: "refusal", text: "I can't post to PRs. Open the review to post.", link: openReview },
  ];
}

/** Canned replies for typed messages. Simple and honest: this is a mockup. */
export function replyTo(text: string): Message {
  const t = text.toLowerCase();
  if (/\b(settings?|polic(y|ies)|turn (on|off)|enable|disable|limits?)\b/.test(t)) {
    return { id: "", from: "cori", kind: "refusal", text: "I can't change settings or policies. Open Settings to change them yourself.", link: { label: "Open Settings", to: "settings" } };
  }
  if (/\b(post|publish|approve|merge)\b/.test(t) && !/(don'?t|do not|no|without) post/.test(t)) {
    return { id: "", from: "cori", kind: "refusal", text: "I can't post to PRs, approve or merge them. Open the review to post.", link: openReview };
  }
  if (/\b(secrets?|tokens?|keys?|passwords?|credentials?)\b/.test(t)) {
    return { id: "", from: "cori", kind: "refusal", text: "I can't see secrets, API keys or tokens. They stay encrypted and are never sent to me.", link: { label: "Open Connectors", to: "connectors" } };
  }
  if (/blocked/.test(t)) {
    return {
      id: "",
      from: "cori",
      kind: "text",
      text: "acme/payments#476 has a critical finding, and the repo's policy needs a Maintainer to approve before a critical finding is posted. Sofia Rossi can approve it.",
      link: { label: "Open acme/payments#476", to: "review" },
    };
  }
  if (/skills?/.test(t)) {
    return {
      id: "",
      from: "cori",
      kind: "text",
      text: "On acme/payments#482: formal-verification, error-handling, acme-money and payments-ledger, attached by path, plus security and unslop, which always run.",
      link: openReview,
    };
  }
  if (/\b(changed|new|updates?|since)\b/.test(t)) {
    return { id: "", from: "cori", kind: "updates", since: "yesterday at 18:40" };
  }
  const pr = /(?:([\w.-]+\/[\w.-]+))?([#!]\d+)/.exec(text);
  if (pr && /\b(review|check|look)\b/.test(t)) {
    const change = `${pr[1] ?? "acme/payments"}${pr[2]}`;
    const known = queue.find((q) => `${q.repo}${q.ref}` === change);
    const group = repos.find((r) => r.name === (pr[1] ?? "acme/payments"))?.defaultGroup ?? "Standard";
    const quiet = /don'?t post|no post|review only/.test(t);
    return {
      id: "",
      from: "cori",
      kind: "run",
      text: "Here's the run with the repo's defaults. Change anything in the dialog; nothing starts until you press Start review.",
      run: {
        host: known?.host ?? "github",
        change,
        title: known?.title ?? "Not in your queue; the dialog checks the link.",
        group,
        effort: "high",
        mode: quiet ? "review-only" : "approve",
        estimate: "≈ $0.30–0.55 · ~4 min",
        prefill: { source: "cori", change, group, effort: "high", mode: quiet ? "review-only" : "approve" },
      },
    };
  }
  return {
    id: "",
    from: "cori",
    kind: "text",
    text: "This is a mockup, so I only have a few canned answers. In corev I'd answer from your reviews, queue, skills and settings, and open things for you to confirm.",
  };
}
