// The alert event catalogue (plan §7 "Alerts"). Every event a tenant can be
// alerted about is listed here, with a label, a default severity and the shape
// of its `data`. Events never carry secrets: tokens, keys and passwords are
// referred to by name only (render.ts also scrubs anything that slips through).

import { randomBytes } from "node:crypto";

export const SEVERITIES = ["info", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

const RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };
export const severityRank = (s: Severity) => RANK[s];
export const isSeverity = (s: unknown): s is Severity => typeof s === "string" && s in RANK;

/** Who did it. `name` is what people see; `id` is the user or token id. */
export interface Actor {
  id?: string;
  name: string;
  email?: string;
  kind?: "user" | "token" | "system" | "slack";
  ip?: string;
}

type Scope = "tenant" | "team" | "member";
type BudgetData = {
  scope: Scope;
  /** The team or member the budget belongs to (absent for the whole tenant). */
  name?: string;
  metric: "tokens" | "cost";
  period: "day" | "month";
  used: number;
  limit: number;
};

/** The `data` of each event type. */
export interface EventDataMap {
  // Sign-in and access
  "auth.signin.new_device": { user: string; ip?: string; device?: string; method?: string };
  "auth.signin.failed": { user?: string; ip?: string; method?: string; reason: string; count?: number };
  "auth.member.joined": { member: string; role: string; via?: "invite" | "auto_join" | "admin" };
  "auth.member.removed": { member: string };
  "auth.role.changed": { member: string; from: string; to: string };
  "auth.token.created": { name: string; scopes?: string[]; expires_at?: string };
  "auth.settings.changed": { setting: string; summary?: string };
  "auth.vault.unlocked": { ip?: string };
  // Agents
  "agents.run.failed": { agent: string; review_id?: string; error: string };
  "agents.run.timeout": { agent: string; review_id?: string; after_ms: number };
  "agents.connector.error": { connector: string; model?: string; error: string };
  "agents.config.changed": { kind: "agent" | "group" | "skill" | "policy"; name: string; change: "created" | "updated" | "deleted" };
  /** `source` and `host` name where it comes from; never a URL, which can hold a token. */
  "agents.skill.needs_approval": { kind: "skill" | "source"; change: "new" | "changed"; skills?: string[]; source: string; host?: string; pin?: string };
  "agents.skill.publish_asked": { skill: string; reason?: string };
  // Reviews
  "review.started": { review_id: string; title?: string; url?: string; changes?: number; agents?: number };
  "review.finished": {
    review_id: string;
    title?: string;
    url?: string;
    findings: { critical?: number; major?: number; minor?: number; nit?: number };
    duration_ms?: number;
  };
  "review.failed": { review_id: string; title?: string; url?: string; error: string };
  "review.critical_finding": { review_id: string; title?: string; url?: string; finding: string; path?: string; line?: number; category?: string };
  "review.posted": { review_id: string; title?: string; url?: string; comments: number };
  "review.post_blocked": { review_id: string; title?: string; url?: string; reason: string; policy?: string };
  // Limits and guardrails
  "limits.budget.80": BudgetData;
  "limits.budget.100": BudgetData;
  "limits.guardrail.triggered": { guardrail: string; action: string; detail?: string; count?: number; review_id?: string };
  "limits.rate_limited": { limit: string; scope?: string; retry_after_s?: number };
  // System
  "system.worker.crashed": { worker?: string; code?: number | null; signal?: string | null; restarted: boolean };
  "system.migration.ran": { db: string; from: number; to: number };
  "system.update.available": { current: string; latest: string; url?: string };
}

export type EventType = keyof EventDataMap;

export const GROUPS = {
  auth: "Sign-in and access",
  agents: "Agents",
  review: "Reviews",
  limits: "Limits and guardrails",
  system: "System",
} as const;
export type EventGroup = keyof typeof GROUPS;

export interface EventInfo {
  label: string;
  severity: Severity;
  group: EventGroup;
}

export const EVENTS: { readonly [K in EventType]: EventInfo } = {
  "auth.signin.new_device": { group: "auth", severity: "warning", label: "Sign-in from a new device" },
  "auth.signin.failed": { group: "auth", severity: "warning", label: "Failed sign-in" },
  "auth.member.joined": { group: "auth", severity: "info", label: "Member joined" },
  "auth.member.removed": { group: "auth", severity: "info", label: "Member removed" },
  "auth.role.changed": { group: "auth", severity: "warning", label: "Role changed" },
  "auth.token.created": { group: "auth", severity: "warning", label: "API token created" },
  "auth.settings.changed": { group: "auth", severity: "warning", label: "Sign-in settings changed" },
  "auth.vault.unlocked": { group: "auth", severity: "info", label: "Vault unlocked" },
  "agents.run.failed": { group: "agents", severity: "warning", label: "Agent run failed" },
  "agents.run.timeout": { group: "agents", severity: "warning", label: "Agent run timed out" },
  "agents.connector.error": { group: "agents", severity: "warning", label: "Model connector error" },
  "agents.config.changed": { group: "agents", severity: "info", label: "Agent configuration changed" },
  "agents.skill.needs_approval": { group: "agents", severity: "warning", label: "Skill or source needs approval" },
  "agents.skill.publish_asked": { group: "agents", severity: "info", label: "Someone asks to publish a skill" },
  "review.started": { group: "review", severity: "info", label: "Review started" },
  "review.finished": { group: "review", severity: "info", label: "Review finished" },
  "review.failed": { group: "review", severity: "warning", label: "Review failed" },
  "review.critical_finding": { group: "review", severity: "critical", label: "Critical finding" },
  "review.posted": { group: "review", severity: "info", label: "Review posted" },
  "review.post_blocked": { group: "review", severity: "warning", label: "Post blocked by policy" },
  "limits.budget.80": { group: "limits", severity: "warning", label: "Budget at 80%" },
  "limits.budget.100": { group: "limits", severity: "critical", label: "Budget reached" },
  "limits.guardrail.triggered": { group: "limits", severity: "warning", label: "Guardrail triggered" },
  "limits.rate_limited": { group: "limits", severity: "warning", label: "Rate limit hit" },
  "system.worker.crashed": { group: "system", severity: "critical", label: "Worker crashed" },
  "system.migration.ran": { group: "system", severity: "info", label: "Database migrated" },
  "system.update.available": { group: "system", severity: "info", label: "Update available" },
};

export const EVENT_TYPES = Object.keys(EVENTS) as EventType[];
export const isEventType = (t: unknown): t is EventType => typeof t === "string" && Object.hasOwn(EVENTS, t);
export const groupOf = (t: EventType): EventGroup => EVENTS[t].group;

interface EventBase<T extends EventType> {
  type: T;
  severity: Severity;
  tenant: string;
  /** ISO 8601 time the thing happened. */
  at: string;
  actor?: Actor;
  /** "owner/repo" (or a GitLab path) when the event concerns one repo. */
  repo?: string;
  data: EventDataMap[T];
  /** Optional caller-chosen id, used to dedupe; the bus makes one if absent. */
  id?: string;
}

/** An alert event. Narrow on `type` to get a typed `data`. */
export type AlertEvent<T extends EventType = EventType> = { [K in T]: EventBase<K> }[T];

export interface EventInit<T extends EventType> {
  tenant: string;
  data: EventDataMap[T];
  severity?: Severity;
  actor?: Actor;
  repo?: string;
  at?: string | Date;
  id?: string;
}

/** Builds an event with its catalogue severity (unless overridden) and the current time. */
export function createEvent<T extends EventType>(type: T, init: EventInit<T>, now: () => number = Date.now): AlertEvent<T> {
  if (!isEventType(type)) throw new Error(`unknown alert event "${String(type)}"`);
  const at = init.at instanceof Date ? init.at.toISOString() : (init.at ?? new Date(now()).toISOString());
  const e = {
    type,
    severity: init.severity ?? EVENTS[type].severity,
    tenant: init.tenant,
    at,
    data: init.data,
    ...(init.actor ? { actor: init.actor } : {}),
    ...(init.repo ? { repo: init.repo } : {}),
    ...(init.id ? { id: init.id } : {}),
  };
  return e as unknown as AlertEvent<T>;
}

/** Checks an event from outside the type system (e.g. a worker message). Throws on a bad one. */
export function assertEvent(e: unknown): asserts e is AlertEvent {
  const x = e as Partial<AlertEvent> | null;
  if (!x || typeof x !== "object") throw new Error("alert event must be an object");
  if (!isEventType(x.type)) throw new Error(`unknown alert event "${String(x.type)}"`);
  if (!isSeverity(x.severity)) throw new Error(`alert event ${x.type}: bad severity "${String(x.severity)}"`);
  if (typeof x.tenant !== "string" || !x.tenant) throw new Error(`alert event ${x.type}: tenant is required`);
  if (typeof x.at !== "string" || Number.isNaN(Date.parse(x.at))) throw new Error(`alert event ${x.type}: "at" must be an ISO time`);
  if (!x.data || typeof x.data !== "object") throw new Error(`alert event ${x.type}: data must be an object`);
  if (x.repo !== undefined && typeof x.repo !== "string") throw new Error(`alert event ${x.type}: repo must be a string`);
}

export const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString("base64url")}`;
