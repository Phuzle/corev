// Fake run history for the agent and group history screens (agent-history.tsx). Nothing here talks to the API.
// Runs are generated from a seed, so every load shows the same numbers. Today is 10 Dec 2026.

import { type AgentGroup, agentGroups, type Edition, type Effort, efforts, type HostId, type Repo, repos, type TaskType } from "./data";

// Runs are generated once per agent or group from a fixed seed, so every load shows
// the same history. "Now" is Dec 10, 2026, 14:10 UTC, like the rest of the mockups.
// Org-scale counts match data.ts (Security: ~300 runs in 30 days); Personal keeps
// about a quarter of them, as the usage screen does.

export type RunStatus = "done" | "timeout" | "error";

export interface StageCost {
  name: string;
  task: TaskType;
  tokens: number;
  seconds: number;
  cost: number;
  failed: boolean;
}

export interface AgentYield {
  name: string;
  found: number;
  kept: number;
  dismissed: number;
}

export interface HistoryRun {
  id: string;
  at: number;
  repo: string;
  host: HostId;
  team?: string;
  ref: string;
  title: string;
  langs: string[];
  model: string;
  effort: Effort;
  tokens: number;
  seconds: number;
  cost: number;
  found: number;
  kept: number;
  dismissed: number;
  status: RunStatus;
  reason?: string;
  stages?: StageCost[];
  agents?: AgentYield[];
  /** newest runs that match other screens; Personal always keeps them */
  pinned?: boolean;
}

export interface Change {
  n: number;
  at: number;
  kind: "model" | "prompt";
  title: string;
  detail: string;
  model?: string;
  by: Record<Edition, string>;
}

export interface StageDef {
  name: string;
  task: TaskType;
  who: string;
  nodes: number;
}

export interface Subject {
  key: string;
  slug: string;
  kind: "agent" | "group";
  name: string;
  limit: number;
  runs: HistoryRun[];
  changes: Change[];
  stages: StageDef[];
  group?: AgentGroup;
}

export const NOW = Date.UTC(2026, 11, 10, 14, 10);
export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const dayOf = (t: number) => t - (t % DAY);
export const TODAY = dayOf(NOW);
export const SPAN = 180; // days of history: enough for 90 days plus the 90 before
export const on = (month: number, day: number, hour = 10) => Date.UTC(2026, month - 1, day, hour);

export const SONNET = "anthropic/claude-sonnet-5-5";
export const OPUS = "anthropic/claude-opus-5-5";
export const BEDROCK = "bedrock/anthropic.claude-sonnet-5-5";
export const QWEN = "ollama/qwen3-coder:30b";
export const GEMINI = "openrouter/google/gemini-3-pro";

/** Anthropic returned 529s for most of Nov 12. */
export const INCIDENT = [on(11, 12, 9), on(11, 12, 21)] as const;

export type Rand = () => number;

/** mulberry32 */
export function seeded(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const gauss = (r: Rand) => Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(2 * Math.PI * r());
export function poisson(r: Rand, m: number) {
  const L = Math.exp(-m);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L);
  return k - 1;
}
export const binom = (r: Rand, n: number, p: number) => {
  let k = 0;
  for (let i = 0; i < n; i++) if (r() < p) k++;
  return k;
};
export function pickW<T>(r: Rand, items: readonly (readonly [T, number])[]): T {
  let x = r() * items.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of items) {
    x -= w;
    if (x < 0) return v;
  }
  return items[items.length - 1][0];
}
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export const modelFx: Record<string, { price: number; keep: number; seconds: number; fail: number }> = {
  [SONNET]: { price: 1, keep: 0, seconds: 1, fail: 1 },
  [OPUS]: { price: 1.8, keep: 0.1, seconds: 1.25, fail: 1.3 },
  [BEDROCK]: { price: 1, keep: 0, seconds: 1.1, fail: 1.4 },
  [QWEN]: { price: 0, keep: -0.12, seconds: 1.7, fail: 2.5 },
};

export const effortFx: Record<Effort, { tokens: number; seconds: number; findings: number; keep: number }> = {
  low: { tokens: 0.5, seconds: 0.55, findings: 0.6, keep: 0.03 },
  medium: { tokens: 0.72, seconds: 0.75, findings: 0.8, keep: 0.01 },
  high: { tokens: 1, seconds: 1, findings: 1, keep: 0 },
  max: { tokens: 1.6, seconds: 1.5, findings: 1.2, keep: -0.03 },
};

export interface Effect {
  from: number;
  tokens?: number;
  seconds?: number;
  cost?: number;
  findings?: number;
  keep?: number;
  /** keep applies to this agent only (groups) */
  agent?: string;
}

export type ChangeSpec = Omit<Change, "n"> & { effect?: Omit<Effect, "from"> };

export const errorReasons: [string, number][] = [
  ["Model returned invalid JSON twice", 3],
  ["Git host 502 while fetching the diff", 2],
  ["Rate limited · 429 after 3 retries", 2],
  ["Budget cap hit · $2.00 per review", 1],
];

export const prs: Record<string, { from: number; to: number; titles: string[] }> = {
  "acme/payments": {
    from: 318,
    to: 482,
    titles: ["Store refunds in minor units", "Add partial capture support", "Batch payout reconciliation job", "Stripe dispute webhooks", "Lock ledger rows during settlement", "Expire stale payment intents", "Currency rounding for JPY", "Signed URLs for receipts"],
  },
  "acme/web": {
    from: 1904,
    to: 2231,
    titles: ["Move session cookie to SameSite=Lax", "Add a CSP report-only header", "Paginate the orders table", "Sign in with passkeys", "Fix open redirect on /login?next=", "Debounce search requests", "Sanitize markdown in comments", "Rate-limit the password reset form"],
  },
  "platform/infra": {
    from: 141,
    to: 218,
    titles: ["Tighten the S3 bucket policy for exports", "Move secrets to the external secrets operator", "Bump the EKS node group to 1.33", "Add WAF rules for the public API", "Split the network module", "Restrict egress from build runners"],
  },
  "acme/mobile": {
    from: 812,
    to: 904,
    titles: ["Store the refresh token in the Keychain", "Certificate pinning for the API client", "Deep links for receipts", "Biometric unlock on Android", "Crash on rotation in the scanner"],
  },
  "tools/cli": { from: 41, to: 77, titles: ["Read the token from the keyring", "Shell completions for zsh", "Respect HTTPS_PROXY", "Redact tokens in --verbose logs"] },
  "data/pipelines": { from: 19, to: 45, titles: ["Mask emails in the export job", "Parameterize the cohort SQL", "Retry S3 uploads", "Drop PII columns from the staging copy"] },
  "Acme/Platform/orders": { from: 1188, to: 1312, titles: ["Validate currency codes on import", "Index order lookups by customer", "Idempotent order creation", "Encrypt shipping notes at rest"] },
  "~/code/corev": { from: 0, to: 0, titles: ["feat/agents", "feat/skills", "fix/anchors", "feat/history"] },
};

/** PRs that appear elsewhere in the mockups keep their titles. */
export const knownTitles: Record<string, string> = {
  "acme/payments#482": "Retry webhook deliveries with idempotency keys",
  "acme/payments#479": "Ledger: reject negative refunds",
  "acme/payments#476": "Webhook signing secret rotation",
  "acme/web#2231": "Checkout: new address form with autocomplete",
  "acme/web#2228": "Lazy-load the account settings pages",
  "platform/infra!215": "Pin GitHub Actions to commit SHAs",
  "platform/infra!218": "Rotate the NAT gateway EIPs",
  "acme/mobile#904": "Offline queue for card scans",
  "tools/cli#77": "Add --json output to `status`",
  "tools/cli#75": "Respect NO_COLOR",
  "data/pipelines#45": "Backfill order_events partitions for 2025",
  "data/pipelines#43": "Move to Polars for daily rollups",
  "Acme/Platform/orders!1312": "Store order totals in minor units",
};

export function prFor(repo: Repo, r: Rand, daysBack: number) {
  const p = prs[repo.name];
  if (repo.host === "local") {
    const branch = p.titles[Math.floor(r() * p.titles.length)];
    return { ref: `main…${branch}`, title: `Compare main with ${branch}` };
  }
  const n = Math.max(p.from, Math.round(p.from + (p.to - p.from) * (1 - daysBack / SPAN)) - Math.floor(r() * 4));
  const ref = `${repo.host === "gitlab" || repo.host === "azure" ? "!" : "#"}${n}`;
  return { ref, title: knownTitles[`${repo.name}${ref}`] ?? p.titles[n % p.titles.length] };
}

export interface Spec {
  seed: number;
  perDay: number; // weekday runs at org scale
  repoMix: (readonly [string, number])[];
  effort: (repo: Repo, r: Rand) => Effort;
  baseModel: (t: number) => string;
  overrides: [string, number][];
  tokens: number;
  seconds: number;
  findings: number;
  keep: number;
  pricePerM: number; // blended $ per 1M tokens on claude-sonnet-5-5, cache hits included
  limit: number;
  effects: Effect[];
  group?: AgentGroup;
  stages?: StageDef[];
  yields?: string[];
}

/** Share of findings each agent tends to produce, and how often people keep them. */
export const agentYield: Record<string, { weight: number; keep: number }> = {
  Lead: { weight: 1, keep: 0.72 },
  Correctness: { weight: 1.3, keep: 0.8 },
  Security: { weight: 1, keep: 0.79 },
  Performance: { weight: 0.55, keep: 0.62 },
  Tests: { weight: 0.6, keep: 0.7 },
  "Payments invariants": { weight: 0.9, keep: 0.82 },
  "API & contracts": { weight: 0.45, keep: 0.74 },
  "Data & migrations": { weight: 0.4, keep: 0.83 },
  "Infra/CI": { weight: 0.5, keep: 0.78 },
  "Language agents": { weight: 0.8, keep: 0.64 },
};

export const stageShare: Record<TaskType, [tokens: number, seconds: number]> = {
  plan: [0.09, 0.07],
  review: [0.68, 0.6],
  router: [0.68, 0.6],
  verify: [0.17, 0.23],
  summarize: [0.06, 0.1],
};

export function effectsAt(effects: Effect[], t: number) {
  const fx = { tokens: 1, seconds: 1, cost: 1, findings: 0, keep: 0 };
  const byAgent: Record<string, number> = {};
  for (const e of effects) {
    if (t < e.from) continue;
    fx.tokens *= e.tokens ?? 1;
    fx.seconds *= e.seconds ?? 1;
    fx.cost *= e.cost ?? 1;
    fx.findings += e.findings ?? 0;
    if (e.agent) byAgent[e.agent] = (byAgent[e.agent] ?? 0) + (e.keep ?? 0);
    else fx.keep += e.keep ?? 0;
  }
  return { ...fx, byAgent };
}

/**
 * Kept counts use error diffusion per agent: each run adds decided × p to a running total and
 * keeps the whole part. Aggregates then follow the keep rate closely, so a change reads clearly.
 */
export function keepOf(acc: Record<string, number>, key: string, decided: number, p: number) {
  const before = acc[key] ?? 0;
  acc[key] = before + decided * p;
  return Math.min(decided, Math.floor(acc[key]) - Math.floor(before));
}

export function makeRun(spec: Spec, r: Rand, t: number, daysBack: number, keepAcc: Record<string, number>): HistoryRun {
  const repoName = pickW(r, spec.repoMix);
  const repo = repos.find((x) => x.name === repoName)!;
  const primary = r() < 0.7 ? repo.languages[0] : repo.languages[Math.floor(r() * repo.languages.length)];
  const second = repo.languages.find((l) => l !== primary);
  const langs = second && r() < 0.4 ? [primary, second] : [primary];
  const { ref, title } = prFor(repo, r, daysBack);

  let model = spec.baseModel(t);
  const roll = r();
  let acc = 0;
  for (const [m, share] of spec.overrides) {
    acc += share;
    if (roll < acc) {
      model = m;
      break;
    }
  }
  const effort = spec.effort(repo, r);
  const mf = modelFx[model] ?? modelFx[SONNET];
  const ef = effortFx[effort];
  const fx = effectsAt(spec.effects, t);
  const size = Math.exp(0.32 * gauss(r)); // how big the PR is

  let tokens = spec.tokens * ef.tokens * fx.tokens * size;
  let seconds = spec.seconds * ef.seconds * mf.seconds * fx.seconds * size ** 0.6 * Math.exp(0.15 * gauss(r));
  let cost = (tokens / 1e6) * spec.pricePerM * mf.price * fx.cost;

  const incident = t >= INCIDENT[0] && t < INCIDENT[1] && model !== QWEN ? 0.16 : 0;
  const pTimeout = 0.013 * mf.fail * (effort === "max" ? 1.8 : 1);
  const pError = 0.009 * mf.fail + incident;
  const fate = r();
  const status: RunStatus = fate < pTimeout ? "timeout" : fate < pTimeout + pError ? "error" : "done";
  let reason: string | undefined;
  if (status === "timeout") {
    seconds = spec.limit;
    tokens *= 0.7;
    cost *= 0.7;
    reason = `Stopped at the ${spec.limit / 60} min limit`;
  } else if (status === "error") {
    const part = 0.15 + r() * 0.4;
    seconds *= part;
    tokens *= part;
    cost *= part;
    reason = incident ? "Anthropic 529 · overloaded" : pickW(r, errorReasons);
  }

  const found = status === "done" ? poisson(r, Math.max(0.2, (spec.findings + fx.findings) * ef.findings * Math.sqrt(size))) : 0;
  const decidedShare = t > NOW - 6 * HOUR ? 0.25 : t > NOW - 2 * DAY ? 0.75 : 1;

  let kept = 0;
  let dismissed = 0;
  let agentsOut: AgentYield[] | undefined;
  let stagesOut: StageCost[] | undefined;

  if (spec.yields && spec.stages) {
    // Findings split across the group's reviewers; each has its own keep rate.
    const names = spec.yields;
    agentsOut = names.map((name) => ({ name, found: 0, kept: 0, dismissed: 0 }));
    const weights = names.map((name, i) => [i, agentYield[name]?.weight ?? 0.5] as const);
    for (let i = 0; i < found; i++) agentsOut[pickW(r, weights)].found++;
    for (const a of agentsOut) {
      const p = clamp((agentYield[a.name]?.keep ?? 0.7) + mf.keep + ef.keep + fx.keep + (fx.byAgent[a.name] ?? 0) + 0.04 * gauss(r), 0.3, 0.97);
      const decided = binom(r, a.found, decidedShare);
      a.kept = keepOf(keepAcc, a.name, decided, p);
      a.dismissed = decided - a.kept;
      kept += a.kept;
      dismissed += a.dismissed;
    }

    const defs = spec.stages;
    const wT = defs.map((s) => stageShare[s.task][0] * (s.task === "verify" ? s.nodes ** 0.7 : 1));
    const wS = defs.map((s) => stageShare[s.task][1] * (s.task === "verify" ? s.nodes ** 0.5 : 1));
    const sumT = wT.reduce((a, x) => a + x, 0);
    const sumS = wS.reduce((a, x) => a + x, 0);
    const reviewAt = Math.max(0, defs.findIndex((s) => s.task === "review"));
    const verifyAt = defs.findIndex((s) => s.task === "verify");
    const failedAt = status === "timeout" ? (verifyAt >= 0 && r() < 0.3 ? verifyAt : reviewAt) : status === "error" ? Math.floor(r() * defs.length) : -1;
    stagesOut = defs.map((s, i) => {
      if (failedAt >= 0 && i > failedAt) return { name: s.name, task: s.task, tokens: 0, seconds: 0, cost: 0, failed: false };
      const j = 0.85 + 0.3 * r();
      return { name: s.name, task: s.task, tokens: Math.round(((tokens * wT[i]) / sumT) * j), seconds: ((seconds * wS[i]) / sumS) * j, cost: ((cost * wT[i]) / sumT) * j, failed: i === failedAt };
    });
    tokens = stagesOut.reduce((a, s) => a + s.tokens, 0);
    seconds = stagesOut.reduce((a, s) => a + s.seconds, 0);
    cost = stagesOut.reduce((a, s) => a + s.cost, 0);
  } else {
    const p = clamp(spec.keep + mf.keep + ef.keep + fx.keep + 0.04 * gauss(r), 0.3, 0.97);
    const decided = binom(r, found, decidedShare);
    kept = keepOf(keepAcc, "run", decided, p);
    dismissed = decided - kept;
  }

  return {
    id: `run_${Math.floor(t / 1000).toString(16).slice(-7)}`,
    at: t,
    repo: repo.name,
    host: repo.host,
    team: repo.team,
    ref,
    title,
    langs,
    model,
    effort,
    tokens: Math.round(tokens),
    seconds,
    cost,
    found,
    kept,
    dismissed,
    status,
    reason,
    stages: stagesOut,
    agents: agentsOut,
  };
}

export function generate(spec: Spec): HistoryRun[] {
  const r = seeded(spec.seed);
  const acc: Record<string, number> = {};
  let carry = 0;
  const out: HistoryRun[] = [];
  for (let d = SPAN - 1; d >= 0; d--) {
    const day = TODAY - d * DAY;
    const dow = new Date(day).getUTCDay();
    const growth = 0.72 + 0.28 * (1 - d / SPAN);
    // Busy and quiet days, without the long drifts plain random counts give.
    carry += Math.max(0, spec.perDay * growth * (dow === 0 || dow === 6 ? 0.35 : 1) * (1 + 0.3 * gauss(r)));
    const count = Math.floor(carry);
    carry -= count;
    for (let k = 0; k < count; k++) {
      const t = day + Math.floor((7 + r() * 12) * HOUR);
      if (t > NOW - 15 * 60_000) continue;
      out.push(makeRun(spec, r, t, d, acc));
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

export interface Curated {
  ago: number; // minutes
  repo: string;
  ref: string;
  status?: RunStatus;
  effort?: Effort;
  model?: string;
  tokens?: number;
  seconds?: number;
  cost?: number;
  found?: number;
  pending?: boolean;
}

/** The newest runs match the reviews shown on the queue, review and alert screens. */
export function curate(runs: HistoryRun[], list: Curated[], limit: number) {
  list.forEach((c, i) => {
    const run = runs[i];
    const repo = repos.find((x) => x.name === c.repo)!;
    Object.assign(run, { pinned: true, at: NOW - c.ago * 60_000, repo: repo.name, host: repo.host, team: repo.team, ref: c.ref, title: knownTitles[`${repo.name}${c.ref}`] ?? run.title, langs: repo.languages.slice(0, 2) });
    if (c.effort) run.effort = c.effort;
    if (c.model) run.model = c.model;
    if (c.tokens) run.tokens = c.tokens;
    if (c.seconds) run.seconds = c.seconds;
    if (c.cost) run.cost = c.cost;
    if (c.found !== undefined && !run.agents) run.found = c.found;
    if (c.status === "timeout") {
      Object.assign(run, { status: "timeout", seconds: limit, found: 0, kept: 0, dismissed: 0, reason: `Stopped at the ${limit / 60} min limit` });
      run.agents?.forEach((a) => Object.assign(a, { found: 0, kept: 0, dismissed: 0 }));
    } else if (c.status === "done" && run.status !== "done") {
      Object.assign(run, { status: "done", reason: undefined });
      run.stages?.forEach((s) => (s.failed = false));
    }
    if (c.pending) {
      run.kept = 0;
      run.dismissed = 0;
      run.agents?.forEach((a) => Object.assign(a, { kept: 0, dismissed: 0 }));
    }
  });
  runs.sort((a, b) => b.at - a.at);
}

export function numbered(list: ChangeSpec[]): Change[] {
  return [...list].sort((a, b) => a.at - b.at).map(({ effect: _effect, ...c }, i) => ({ ...c, n: i + 1 }));
}

export const subjects = new Map<string, Subject>();

export function defaultEffort(repo: Repo, r: Rand): Effort {
  const base = agentGroups.find((g) => g.name === repo.defaultGroup)?.effort ?? "high";
  const x = r();
  if (x < 0.08) return "medium";
  if (x < 0.12) return "max";
  return base === "medium" || base === "low" ? "high" : base;
}

export function agentSubject(): Subject {
  const cached = subjects.get("agent:security");
  if (cached) return cached;
  const changes: ChangeSpec[] = [
    { at: on(9, 30, 9), kind: "prompt", title: "Built-in update v2.0.1", detail: "Fewer false positives on test fixtures and mocks", by: { personal: "corev", enterprise: "corev" }, effect: { tokens: 0.9, keep: 0.04 } },
    { at: on(11, 24, 10), kind: "model", model: OPUS, title: "Model → claude-opus-5-5", detail: "Was the default, claude-sonnet-5-5", by: { personal: "you", enterprise: "Maya Chen" } },
    { at: on(12, 2, 15), kind: "prompt", title: "Role instructions edited", detail: "Added Sessions & tokens to the focus list", by: { personal: "you", enterprise: "Sofia Rossi" }, effect: { findings: 0.35, keep: -0.03 } },
  ];
  const spec: Spec = {
    seed: 4821,
    perDay: 12.9,
    repoMix: [
      ["acme/web", 91],
      ["acme/payments", 64],
      ["platform/infra", 27],
      ["acme/mobile", 19],
      ["Acme/Platform/orders", 11],
      ["data/pipelines", 6],
      ["~/code/corev", 5],
      ["tools/cli", 3],
    ],
    effort: defaultEffort,
    baseModel: (t) => (t >= on(11, 24, 10) ? OPUS : SONNET),
    overrides: [
      [BEDROCK, 0.04],
      [QWEN, 0.03],
    ],
    tokens: 46_000,
    seconds: 86,
    findings: 1.45,
    keep: 0.71,
    pricePerM: 1.45,
    limit: 600,
    effects: changes.filter((c) => c.effect).map((c) => ({ from: c.at, ...c.effect })),
  };
  const runs = generate(spec);
  curate(
    runs,
    [
      { ago: 4, repo: "acme/payments", ref: "#479", status: "done", model: OPUS, found: 1, pending: true },
      { ago: 29, repo: "platform/infra", ref: "!218", status: "timeout", effort: "max" },
      { ago: 38, repo: "acme/web", ref: "#2228", status: "done" },
      { ago: 71, repo: "platform/infra", ref: "!215", status: "done", effort: "max" },
      { ago: 126, repo: "acme/payments", ref: "#482", status: "done", model: OPUS, effort: "high", tokens: 47_000, seconds: 109, cost: 0.09, found: 2, pending: true },
      { ago: 188, repo: "acme/payments", ref: "#476", status: "done", model: OPUS, found: 3 },
    ],
    spec.limit,
  );
  const subject: Subject = { key: "agent:security", slug: "security", kind: "agent", name: "Security", limit: spec.limit, runs, changes: numbered(changes), stages: [] };
  subjects.set(subject.key, subject);
  return subject;
}

export const groupChanges: Record<string, ChangeSpec[]> = {
  "payments-strict": [
    {
      at: on(10, 21, 11),
      kind: "prompt",
      title: "Payments invariants edited",
      detail: "Added the rule that refunds never exceed captures",
      by: { personal: "you", enterprise: "Arjun Mehta" },
      effect: { agent: "Payments invariants", keep: 0.12 },
    },
    {
      at: on(11, 24, 10),
      kind: "model",
      model: OPUS,
      title: "Security node → claude-opus-5-5",
      detail: "The other nodes stay on claude-sonnet-5-5",
      by: { personal: "you", enterprise: "Maya Chen" },
      effect: { cost: 1.25, seconds: 1.06, agent: "Security", keep: 0.12 },
    },
    {
      at: on(12, 8, 16),
      kind: "prompt",
      title: "Payments invariants edited",
      detail: "Checks integer minor units in SQL migrations too",
      by: { personal: "you", enterprise: "Sofia Rossi" },
      effect: { findings: 0.5, agent: "Payments invariants", keep: 0.03 },
    },
  ],
  standard: [{ at: on(10, 6, 9), kind: "prompt", title: "Built-in prompts v2.0.0", detail: "Lead, Correctness and Verify updated", by: { personal: "corev", enterprise: "corev" }, effect: { keep: 0.05, tokens: 0.9 } }],
  deep: [
    {
      at: on(11, 3, 10),
      kind: "model",
      model: GEMINI,
      title: "Verify B → gemini-3-pro",
      detail: "A second model family checks Verify A",
      by: { personal: "you", enterprise: "Kenji Tanaka" },
      effect: { cost: 1.2, keep: 0.06, seconds: 1.1 },
    },
  ],
  quick: [],
};

export const groupExtraRepos: Record<string, [string, number][]> = {
  "payments-strict": [["Acme/Platform/orders", 12]],
  deep: [["acme/payments", 6]],
  quick: [["acme/web", 10]],
  standard: [],
};

export function parseTime(s: string) {
  const m = s.match(/(?:(\d+)m)?\s*(?:(\d+)s)?/);
  return Number(m?.[1] ?? 0) * 60 + Number(m?.[2] ?? 0);
}

export function groupSubject(id?: string): Subject {
  const g = agentGroups.find((x) => x.id === id) ?? agentGroups.find((x) => x.id === "payments-strict")!;
  const key = `group:${g.id}`;
  const cached = subjects.get(key);
  if (cached) return cached;

  const stages: StageDef[] = g.stages.map((s) => {
    const task: TaskType = s.nodes.some((n) => n.task === "review" || n.task === "router") ? "review" : (s.nodes[0]?.task ?? "review");
    const names = [...new Set(s.nodes.map((n) => n.agent))];
    return { name: s.name, task, nodes: s.nodes.length, who: names.length <= 2 ? names.join(" and ") : `${names.length} agents in parallel` };
  });
  const yields = [...new Set(g.stages.flatMap((s) => s.nodes).filter((n) => n.task === "review" || n.task === "router").map((n) => (n.task === "router" ? "Language agents" : n.agent)))];
  const own = repos.filter((x) => x.defaultGroup === g.name);
  const changes = groupChanges[g.id] ?? [];
  const repoMix = [...own.map((x) => [x.name, x.reviews30d] as const), ...(groupExtraRepos[g.id] ?? [])];
  // data.ts gives the group's averages at its own effort; the generator adds effort, size and override effects back.
  const ef = effortFx[g.effort];
  const avgCost = Number(g.avgCost.replace("$", "")) / 1.2;
  const spec: Spec = {
    seed: 9000 + g.id.length * 131 + g.stages.length,
    perDay: Math.max(0.4, (repoMix.reduce((a, [, w]) => a + w, 0) * 1.15) / 24.4),
    repoMix,
    effort: (_repo, r) => {
      const x = r();
      const i = efforts.indexOf(g.effort);
      return x < 0.06 && i > 0 ? efforts[i - 1] : x < 0.1 && i < efforts.length - 1 ? efforts[i + 1] : g.effort;
    },
    baseModel: () => SONNET,
    overrides: [
      [OPUS, 0.08],
      [BEDROCK, 0.03],
    ],
    tokens: avgCost / 2.3e-6 / ef.tokens,
    seconds: parseTime(g.avgTime) / ef.seconds,
    findings: (1.5 + 0.7 * yields.length) / ef.findings,
    keep: 0.75,
    pricePerM: 2.3,
    limit: 900,
    effects: changes.filter((c) => c.effect).map((c) => ({ from: c.at, ...c.effect })),
    group: g,
    stages,
    yields,
  };
  const runs = generate(spec);
  if (g.id === "payments-strict")
    curate(
      runs,
      [
        { ago: 4, repo: "acme/payments", ref: "#479", status: "done", cost: 0.54, pending: true },
        { ago: 126, repo: "acme/payments", ref: "#482", status: "done", tokens: 191_800, seconds: 192, cost: 0.42, model: SONNET, effort: "high", pending: true },
        { ago: 188, repo: "acme/payments", ref: "#476", status: "done", cost: 1.12, pending: true },
      ],
      spec.limit,
    );
  const subject: Subject = { key, slug: g.id, kind: "group", name: g.name, limit: spec.limit, runs, changes: numbered(changes), stages, group: g };
  subjects.set(key, subject);
  return subject;
}

export function editionRuns(s: Subject, edition: Edition) {
  // Local git is a Personal-only connector; Personal keeps about a quarter of the org's runs.
  return edition === "enterprise" ? s.runs.filter((r) => r.host !== "local") : s.runs.filter((r, i) => r.pinned || i % 4 === 0);
}
