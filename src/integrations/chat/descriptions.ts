import { apply } from "../../describe/service";
import { DescriptionStore, refKey } from "../../describe/store";
import type { Actor } from "../../auth/rbac";
import { runAs } from "../../auth/worker";
import { refInRepo, repoOfRef } from "../../triggers/command";
import { tenant } from "../../worker/context";
import type { ChatChannel, ChatPlace, ChatReply } from "./types";

// Drafted PR descriptions in chat: what a message shows, which channels get it, and which
// messages show it now (in the tenant's kv, so a restart doesn't lose them).

export interface ChatDescription {
  ref: string;
  provider: string;
  state: string;
  title: string;
  url: string | null;
  /** corev's part, as it goes on the PR. */
  text: string;
  updated_at: number;
  /** It would take the place of what a person wrote. */
  replacing: boolean;
  /** Who applied it, once it's on the PR. */
  by: string | null;
}

export interface SentMessage {
  integration: string;
  place: ChatPlace;
  message: string;
}

export interface DescriptionChat {
  get(ref: string): Promise<ChatDescription | null>;
  apply(who: Actor, ref: string, seen: number): Promise<unknown>;
  messages(ref: string): Promise<SentMessage[]>;
  setMessages(ref: string, m: SentMessage[]): Promise<unknown>;
}

const MAX_TEXT = 2400;

export function descriptionReply(d: ChatDescription, url: string): ChatReply {
  const head = `${d.title} (${repoOfRef(d.ref)?.repo ?? ""}${/[#!]\d+$/.exec(d.ref)?.[0] ?? ""})`;
  const link = { kind: "link" as const, label: "Open in corev", url };
  if (d.state !== "waiting") {
    const what = d.state === "applied" ? `Description applied${d.by ? ` by ${d.by}` : ""}` : d.state === "dismissed" ? "Description dismissed" : "This description draft is no longer waiting";
    return { text: `${what}: ${head}`, actions: [link] };
  }
  const text = d.text.length > MAX_TEXT ? `${d.text.slice(0, MAX_TEXT)}…\n(cut here: open it in corev to read the rest)` : d.text;
  const over = d.replacing ? "\nSomeone changed corev's part of this description. This draft would replace what they left." : "";
  return { text: `Description draft for ${head}${over}\n\n${text}`, actions: [{ kind: "describe", label: "Apply to the PR", ref: d.ref, seen: d.updated_at, replaces: d.replacing }, link] };
}

/** The channels whose repos include this PR's. A name without a host is GitHub's, as in commands. */
export const inChannels = (channels: Record<string, ChatChannel>, d: Pick<ChatDescription, "ref" | "provider">) =>
  Object.entries(channels)
    .filter(([, c]) => c.repos?.some((r) => (d.provider === "github" || r.slice(0, r.indexOf("/")).includes(".")) && refInRepo(d.ref, r)))
    .map(([id]) => id);

const KEY = "describe_chat:";

export function workerDescriptions(): DescriptionChat {
  return {
    async get(ref) {
      const row = await new DescriptionStore(tenant().store).get(ref);
      return row && { ref: row.data.ref, provider: row.data.provider, state: row.state, title: row.data.title, url: row.data.url, text: row.data.text, updated_at: row.updated_at, replacing: row.data.replacing, by: row.data.on_pr?.by ?? null };
    },
    apply: (who, ref, seen) => runAs(who, () => apply(ref, who.name, seen)),
    messages: async (ref) => (await tenant().store.get<SentMessage[]>(KEY + refKey(ref))) ?? [],
    setMessages: (ref, m) => (m.length ? tenant().store.set(KEY + refKey(ref), m) : tenant().store.delete(KEY + refKey(ref))),
  };
}
