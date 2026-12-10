// Cori's state: the user's settings (persisted in localStorage `corev-cori`),
// the org policy (Enterprise; mocked in the same store), and the session-only
// panel state and conversation. One external store so Settings, the header
// trigger and the panel all change together.
import { useSyncExternalStore } from "react";
import { type Edition, type ModelConnector, type ModelInfo, modelConnectors, runLocks } from "../data";
import { demoThread, freshThread, type Message, replyTo, type RunCard } from "./thread";

export const avatarIds = ["sparkles", "wand", "lightbulb", "compass", "feather", "cat", "bird", "rocket"] as const;
export type CoriAvatarId = (typeof avatarIds)[number];

export interface CoriConfig {
  enabled: boolean;
  /** What the user calls it. Shown in the trigger, the panel and the footer. */
  name: string;
  avatar: CoriAvatarId;
  /** "connector/model", e.g. "anthropic/claude-haiku-5-5"; null = no model. */
  model: string | null;
}

/** Enterprise only: an org admin can turn Cori off for everyone or limit its connectors. */
export interface CoriOrgPolicy {
  allowed: boolean;
  connectors: string[];
}

export const DEFAULT_NAME = "Cori";
export const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
export const ORG_DEFAULT_CONNECTORS = ["anthropic", "bedrock", "ollama"];
/** Who set the org policy, for lock tooltips. */
export const orgLock = runLocks.enterprise.models;

const defaultConfig: CoriConfig = { enabled: true, name: DEFAULT_NAME, avatar: "sparkles", model: DEFAULT_MODEL };
const defaultOrg: CoriOrgPolicy = { allowed: true, connectors: ORG_DEFAULT_CONNECTORS };

/** Mockup screens (cori, cori-off) force a state without touching what's saved. */
export interface CoriOverride {
  config?: Partial<CoriConfig>;
  org?: Partial<CoriOrgPolicy>;
}

interface State {
  config: CoriConfig;
  org: CoriOrgPolicy;
  override: CoriOverride | null;
  open: boolean;
  messages: Message[];
}

const KEY = "corev-cori";
const isAvatar = (v: unknown): v is CoriAvatarId => typeof v === "string" && (avatarIds as readonly string[]).includes(v);

function load(): Pick<State, "config" | "org"> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as { config?: Partial<CoriConfig>; org?: Partial<CoriOrgPolicy> } | null;
    const c = raw?.config ?? {};
    const o = raw?.org ?? {};
    return {
      config: {
        enabled: typeof c.enabled === "boolean" ? c.enabled : defaultConfig.enabled,
        name: typeof c.name === "string" && c.name.trim() ? c.name : defaultConfig.name,
        avatar: isAvatar(c.avatar) ? c.avatar : defaultConfig.avatar,
        model: c.model === null || typeof c.model === "string" ? c.model : defaultConfig.model,
      },
      org: {
        allowed: typeof o.allowed === "boolean" ? o.allowed : defaultOrg.allowed,
        connectors: Array.isArray(o.connectors) ? o.connectors.filter((x): x is string => typeof x === "string") : defaultOrg.connectors,
      },
    };
  } catch {
    return { config: defaultConfig, org: defaultOrg };
  }
}

let state: State = { ...load(), override: null, open: false, messages: freshThread() };
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ config: state.config, org: state.org }));
  } catch {
    /* private mode */
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) set(load());
  };
  addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    removeEventListener("storage", onStorage);
  };
}

const getState = () => state;

// ── settings ───────────────────────────────────────────────────────────────

export function setConfig(patch: Partial<CoriConfig>) {
  set({ config: { ...state.config, ...patch } });
  persist();
}

export function setOrgPolicy(patch: Partial<CoriOrgPolicy>) {
  set({ org: { ...state.org, ...patch } });
  persist();
}

export function setOverride(override: CoriOverride | null) {
  set({ override });
}

// ── panel ──────────────────────────────────────────────────────────────────

export function setOpen(open: boolean) {
  if (open !== state.open) set({ open });
}

export function toggleOpen() {
  set({ open: !state.open });
}

// ── conversation ───────────────────────────────────────────────────────────

let seq = 0;
const nextId = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;
let pending: ReturnType<typeof setTimeout> | undefined;

export function newChat() {
  clearTimeout(pending);
  set({ messages: freshThread() });
}

export function seedDemo() {
  clearTimeout(pending);
  set({ messages: demoThread() });
}

/** Adds the user's message, a short "thinking" line, then a canned reply. */
export function send(text: string) {
  const t = text.trim();
  if (!t) return;
  clearTimeout(pending);
  const thinking: Message = { id: nextId(), from: "cori", kind: "thinking" };
  set({ messages: [...state.messages.filter((m) => m.kind !== "thinking"), { id: nextId(), from: "user", kind: "text", text: t }, thinking] });
  pending = setTimeout(() => {
    set({ messages: state.messages.map((m) => (m.id === thinking.id ? { ...replyTo(t), id: thinking.id } : m)) });
  }, 900);
}

/** Answers a clarifying question: marks the choice, then the conversation continues. */
export function answer(messageId: string, choice: string) {
  const q = state.messages.find((m) => m.id === messageId);
  if (!q || q.kind !== "question" || q.answer) return;
  clearTimeout(pending);
  const thinking: Message = { id: nextId(), from: "cori", kind: "thinking" };
  set({
    messages: [...state.messages.filter((m) => m.kind !== "thinking").map((m) => (m.id === messageId && m.kind === "question" ? { ...m, answer: choice } : m)), { id: nextId(), from: "user", kind: "text", text: choice }, thinking],
  });
  pending = setTimeout(() => {
    set({ messages: state.messages.map((m) => (m.id === thinking.id ? { ...q.followUp(choice), id: thinking.id } : m)) });
  }, 700);
}

export function setDiscarded(messageId: string, discarded: boolean) {
  set({ messages: state.messages.map((m) => (m.id === messageId && m.kind === "draft" ? { ...m, discarded } : m)) });
}

export type { Message, RunCard };

// ── availability ───────────────────────────────────────────────────────────

export interface ModelRef {
  connector: ModelConnector;
  model: ModelInfo;
}

export function findModel(value: string | null): ModelRef | undefined {
  if (!value) return undefined;
  const i = value.indexOf("/");
  const connector = modelConnectors.find((c) => c.id === value.slice(0, i));
  const model = connector?.models.find((m) => m.id === value.slice(i + 1));
  return connector && model ? { connector, model } : undefined;
}

export type CoriStatus =
  | ({ kind: "ready" } & ModelRef)
  | { kind: "org-off" }
  | { kind: "off" }
  | { kind: "no-model" }
  | ({ kind: "blocked" } & ModelRef)
  | ({ kind: "unreachable" } & ModelRef);

export function coriStatus(config: CoriConfig, org: CoriOrgPolicy, edition: Edition): CoriStatus {
  if (edition === "enterprise" && !org.allowed) return { kind: "org-off" };
  if (!config.enabled) return { kind: "off" };
  const ref = findModel(config.model);
  if (!ref) return { kind: "no-model" };
  if (edition === "enterprise" && !org.connectors.includes(ref.connector.id)) return { kind: "blocked", ...ref };
  if (ref.connector.status === "error") return { kind: "unreachable", ...ref };
  return { kind: "ready", ...ref };
}

// ── hooks ──────────────────────────────────────────────────────────────────

/** Saved settings, as Settings edits them (no mockup override). */
export function useCoriSaved() {
  const s = useSyncExternalStore(subscribe, getState, getState);
  return { config: s.config, org: s.org };
}

/** What the panel and trigger use: saved settings with the mockup override on top. */
export function useCori(edition: Edition) {
  const s = useSyncExternalStore(subscribe, getState, getState);
  const merged = { ...s.config, ...s.override?.config };
  const config = { ...merged, name: merged.name.trim() || DEFAULT_NAME };
  const org = { ...s.org, ...s.override?.org };
  return { config, org, status: coriStatus(config, org, edition), open: s.open, messages: s.messages };
}
