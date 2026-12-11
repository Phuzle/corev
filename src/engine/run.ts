import { type DoctorCheck, runDoctor } from "../ci/doctor";
import type { CiSuggestion } from "../shared/ci";
import { addUsage, type ChatMessage, chatJson, ConnectorError, type Effort, emptyUsage, toolLoop, type Usage } from "../connectors";
import { annotateDiff } from "../diff";
import { HttpError } from "../exec";
import { orgInstruction, type PolicyValues } from "../policy/guardrails";
import { neverSend, stripNeverSend } from "../policy/never-send";
import { type RedactOptions, redactDiff, redactText } from "../policy/redact";
import type { Change } from "../providers/types";
import { detectLanguage, type LanguageId } from "./languages";
import type { ModelChoice } from "./models";
import {
  agentSystem,
  FINDINGS_SCHEMA,
  PLAN_SCHEMA,
  PLAN_SYSTEM,
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM,
  VERIFY_SCHEMA,
  VERIFY_SYSTEM,
} from "./prompts";
import { matchGlob, packSkills, type RoutedSkill, routeSkills, type Skill, skillIndex } from "./skills";
import { type PreparedChange, splitAnnotated, type ToolEnv, toolHandlers } from "./tools";
import type { AgentDef, AgentRun, Finding, GroupDef, GroupNode, RunEvent, RunOptions } from "./types";
import { agree, applyDecisions, type Decision, dedupe, reanchor, sortFindings, stripForbidden } from "./verify";

// Runs one review: guardrails on the input, then the group's DAG of tasks
// (plan → review agents and language agents in parallel → verify → summary),
// under the run's budget. Pure apart from model calls and file reads through
// the changes, so tests drive it with the mock connector and fake changes.

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
const TURNS: Record<Effort, number> = { low: 6, medium: 10, high: 16, xhigh: 24, max: 32 };
/** Changed lines per fan-out copy before another copy is worth it. */
const CHUNK_LINES = 400;
/** Diff text put straight into an agent's first message; the rest it reads with get_diff. */
const INLINE_DIFF_CHARS = 60_000;
/** Without tool calling, the whole review has to fit in one prompt. */
const PACKED_DIFF_CHARS = 300_000;
const VERIFY_BATCH = 40;

export interface EngineInput {
  review: string;
  changes: Change[];
  options: RunOptions;
  /** Resolved policy values for the (first) repo, without the run layer. */
  policy: PolicyValues;
  agents: Map<string, AgentDef>;
  groups: GroupDef[];
  skills: Skill[];
  /** Skill names the tenant turned off. */
  disabledSkills?: string[];
  pick(refs: string[]): ModelChoice;
  memory?: string;
  followup?: string;
  signal?: AbortSignal;
  /** The fetch model calls use: the outbound URL guard in a worker. */
  fetch?: typeof fetch;
  emit?(e: RunEvent): void;
  /** CI on the head commits (plan §4a): a section for the review agents and the failed checks for the CI doctor. */
  ci?: { block: string; doctor: DoctorCheck[] };
}

export interface EngineResult {
  prepared: PreparedChange[];
  /** Redacted title and description per change, as the agents saw them. */
  texts: { title: string; body: string }[];
  group: string;
  effort: Effort;
  findings: Finding[];
  dropped: { finding: Finding; reason: string; by: string }[];
  summary: string;
  changeSummaries: string[];
  runs: AgentRun[];
  usage: Usage;
  models: string[];
  notes: string[];
  stopped?: "budget" | "cancelled";
  redactions: number;
  /** The CI doctor's output, when the group has a `ci` node and it ran. */
  ci?: { summary: string; suggestions: (CiSuggestion & { change: number })[]; model: string };
}

const total = (u: Usage) => u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_write_tokens;

function policyValue<T>(policy: PolicyValues, key: string, fallback: T): T {
  return (key in policy ? policy[key] : fallback) as T;
}

export function clampEffort(e: Effort, min: Effort, max: Effort): Effort {
  const i = Math.min(Math.max(EFFORTS.indexOf(e), EFFORTS.indexOf(min)), EFFORTS.indexOf(max));
  return EFFORTS[i];
}

/** Never-send first, then redaction, then line numbers, as the guardrails require. */
export function prepareChanges(changes: Change[], neverSendPaths: readonly string[], redact: RedactOptions): { prepared: PreparedChange[]; texts: { title: string; body: string }[]; redactions: number } {
  let redactions = 0;
  const texts: { title: string; body: string }[] = [];
  const prepared = changes.map((change, index) => {
    const stripped = stripNeverSend(change.diff, neverSendPaths);
    const red = redactDiff(stripped.diff, redact);
    redactions += red.hits.length;
    const annotated = annotateDiff(red.text);
    const title = redactText(change.title, redact);
    const body = redactText(change.body ?? "", redact);
    redactions += title.hits.length + body.hits.length;
    texts.push({ title: title.text, body: body.text });
    return {
      index,
      change,
      annotated,
      fileDiffs: splitAnnotated(annotated.text),
      leftOut: new Map(stripped.left_out.map((l) => [l.path, l.pattern])),
    } satisfies PreparedChange;
  });
  return { prepared, texts, redactions };
}

interface WorkFile {
  change: number;
  path: string;
  lines: number;
  language: LanguageId | null;
}

/** Splits files into at most `max` chunks of roughly CHUNK_LINES changed lines, keeping a file whole. */
export function chunkFiles(files: WorkFile[], max: number): WorkFile[][] {
  const lines = files.reduce((n, f) => n + f.lines, 0);
  const n = Math.max(1, Math.min(max, Math.ceil(lines / CHUNK_LINES), files.length));
  if (n === 1) return [files];
  const chunks: WorkFile[][] = Array.from({ length: n }, () => []);
  const size = new Array(n).fill(0);
  for (const f of [...files].sort((a, b) => b.lines - a.lines)) {
    const i = size.indexOf(Math.min(...size));
    chunks[i].push(f);
    size[i] += f.lines;
  }
  return chunks.filter((c) => c.length);
}

function filesFor(agent: AgentDef, work: WorkFile[]): WorkFile[] {
  return work.filter(
    (f) =>
      (!agent.languages.length || (f.language && agent.languages.includes(f.language))) &&
      (!agent.paths.length || agent.paths.some((g) => matchGlob(g, f.path))),
  );
}

/** The files agents review: not binary, not never-send, within the run's include/exclude filters. */
export function workFiles(prepared: PreparedChange[], policy: PolicyValues, options: RunOptions): WorkFile[] {
  const neverSendPaths = policyValue<string[]>(policy, "guardrails.never_send_paths", []);
  const exclude = [...policyValue<string[]>(policy, "review.exclude_paths", []), ...(options.exclude ?? [])];
  const include = options.include ?? [];
  return prepared.flatMap((c) =>
    c.annotated.files
      .filter((f) => !f.binary && !c.leftOut.has(f.path) && !neverSend(f.path, neverSendPaths))
      .filter((f) => !exclude.some((g) => matchGlob(g, f.path)) && (!include.length || include.some((g) => matchGlob(g, f.path))))
      .map((f) => ({ change: c.index, path: f.path, lines: f.additions + f.deletions, language: detectLanguage(f.path) })),
  );
}

export interface ForecastRun {
  node: string;
  agent: string;
  task: AgentRun["task"];
  files: number;
  lines: number;
  languages: string[];
  effort: Effort;
}

/**
 * The agent runs a review would make, without calling a model: for the
 * estimate in the run dialog. The lead's plan may skip some specialists, so
 * this is an upper bound on review runs.
 */
export function forecast(input: Pick<EngineInput, "changes" | "options" | "policy" | "agents" | "groups">): { group: string; effort: Effort; files: number; lines: number; runs: ForecastRun[] } {
  const p = input.policy;
  const { prepared } = prepareChanges(input.changes, policyValue<string[]>(p, "guardrails.never_send_paths", []), { secrets: false });
  const work = workFiles(prepared, p, input.options);
  const group = effectiveGroup(input);
  const min = policyValue<Effort>(p, "review.effort.min", "low");
  const max = policyValue<Effort>(p, "review.effort.max", "max");
  const effortOf = (a?: AgentDef) => clampEffort(input.options.effort ?? (a?.effort || undefined) ?? group.effort ?? policyValue<Effort>(p, "review.effort", "high"), min, max);
  const all = { files: work.length, lines: work.reduce((n, f) => n + f.lines, 0), languages: [...new Set(work.map((f) => f.language).filter((l): l is LanguageId => !!l))] };
  const runs: ForecastRun[] = [];
  const reviewer = (nodeId: string, a: AgentDef) => {
    const files = filesFor(a, work);
    if (!files.length || (!a.enabled && !(input.options.agents ?? []).includes(a.id))) return;
    const chunks = a.fanout.mode === "chunk" ? chunkFiles(files, a.fanout.max) : [files];
    chunks.forEach((c, i) =>
      runs.push({ node: chunks.length > 1 ? `${nodeId}#${i + 1}` : nodeId, agent: a.id, task: "review", files: c.length, lines: c.reduce((n, f) => n + f.lines, 0), languages: [...new Set(c.map((f) => f.language).filter((l): l is LanguageId => !!l))], effort: effortOf(a) }),
    );
  };
  const blocked = new Set(policyValue<string[]>(p, "review.agents.blocked", []));
  for (const n of group.nodes) {
    const a = n.agent ? input.agents.get(n.agent) : undefined;
    if (n.task === "review" && a) reviewer(n.id, a);
    else if (n.task === "router") {
      for (const la of input.agents.values()) if (la.id.startsWith("lang-") && !blocked.has(la.id)) reviewer(`${n.id}/${la.id}`, la);
    } else if (a && n.task !== "ci") runs.push({ node: n.id, agent: a.id, task: n.task, ...all, effort: n.task === "verify" ? effortOf(a) : "low" });
    // The CI doctor runs only when checks failed, which isn't known before the run.
  }
  const effort = clampEffort(input.options.effort ?? group.effort ?? policyValue<Effort>(p, "review.effort", "high"), min, max);
  return { group: group.id, effort, files: all.files, lines: all.lines, runs };
}

/** The group to run after options and policies: a custom agent set, required agents added, blocked ones removed. */
export function effectiveGroup(input: { options: RunOptions; policy: PolicyValues; groups: GroupDef[]; agents: Map<string, AgentDef> }): GroupDef {
  const { options, policy, groups, agents } = input;
  const required = policyValue<string[]>(policy, "review.agents.required", []);
  const blocked = new Set(policyValue<string[]>(policy, "review.agents.blocked", []));
  let group: GroupDef;
  if (options.agents?.length) {
    const picked = options.agents.filter((a) => agents.has(a));
    group = {
      id: "custom",
      name: "Custom",
      description: "Agents picked for this run.",
      builtin: false,
      version: 1,
      nodes: [
        ...picked.map((a) => ({ id: a, task: "review" as const, agent: a, after: [] })),
        { id: "verify", task: "verify", agent: "verifier", after: picked },
        { id: "summary", task: "summarize", agent: "lead", after: ["verify"] },
      ],
    };
  } else {
    const id = options.group || policyValue<string>(policy, "review.group", "standard");
    const found = groups.find((g) => g.id === id);
    if (!found) throw new HttpError(400, `no agent group "${id}"`);
    group = structuredClone(found);
  }
  const reviewIds = new Set(group.nodes.filter((n) => n.task === "review").map((n) => n.agent));
  const firstAfter = group.nodes.find((n) => n.task === "review")?.after ?? [];
  const verifiers = group.nodes.filter((n) => n.task === "verify" || n.task === "summarize");
  for (const a of required) {
    if (reviewIds.has(a) || !agents.has(a) || blocked.has(a)) continue;
    group.nodes.splice(group.nodes.findIndex((n) => n.task === "verify" || n.task === "summarize"), 0, { id: a, task: "review", agent: a, after: [...firstAfter] });
    const target = verifiers.find((v) => v.task === "verify") ?? verifiers[0];
    target?.after.push(a);
  }
  const removed = new Set(group.nodes.filter((n) => n.agent && blocked.has(n.agent) && n.task === "review").map((n) => n.id));
  group.nodes = group.nodes.filter((n) => !removed.has(n.id)).map((n) => ({ ...n, after: n.after.filter((d) => !removed.has(d)) }));
  return group;
}

interface Ctx {
  input: EngineInput;
  prepared: PreparedChange[];
  texts: { title: string; body: string }[];
  work: WorkFile[];
  effort: Effort;
  group: GroupDef;
  runs: AgentRun[];
  usage: Usage;
  budget: number | null;
  abort: AbortController;
  stopped?: "budget" | "cancelled";
  models: Set<string>;
  notes: string[];
  cache: ToolEnv["cache"];
  nextId: number;
  redactions: number;
  redact: RedactOptions;
  neverSend: string[];
  org: string;
  plan: { skip: Map<string, string>; focus: Map<string, string> };
  agentCount: number;
  maxAgents: number | null;
}

function emitRun(ctx: Ctx, run: AgentRun) {
  ctx.input.emit?.({ type: "node", review: ctx.input.review, run: { ...run } });
}

function addTokens(ctx: Ctx, u: Usage) {
  ctx.usage = addUsage(ctx.usage, u);
  ctx.input.emit?.({ type: "usage", review: ctx.input.review, tokens: total(ctx.usage), budget: ctx.budget });
  if (ctx.budget !== null && total(ctx.usage) >= ctx.budget && !ctx.stopped) {
    ctx.stopped = "budget";
    ctx.notes.push(`Stopped at the budget of ${ctx.budget.toLocaleString()} tokens; the findings so far are kept.`);
    ctx.abort.abort();
  }
}

function newRun(ctx: Ctx, node: string, agent: string, task: AgentRun["task"], files: WorkFile[] | number, effort = ""): AgentRun {
  const list = typeof files === "number" ? [] : files;
  const run: AgentRun = {
    node, agent, task, state: "queued", model: "", usage: emptyUsage(), tool_calls: 0, findings: 0,
    files: typeof files === "number" ? files : files.length,
    lines: list.reduce((n, f) => n + f.lines, 0),
    languages: [...new Set(list.map((f) => f.language).filter((l): l is LanguageId => !!l))],
    effort,
  };
  ctx.runs.push(run);
  emitRun(ctx, run);
  return run;
}

function effortFor(ctx: Ctx, agent: AgentDef): Effort {
  const p = ctx.input.policy;
  const wanted = ctx.input.options.effort ?? (agent.effort || undefined) ?? ctx.group.effort ?? policyValue<Effort>(p, "review.effort", "high");
  return clampEffort(wanted, policyValue<Effort>(p, "review.effort.min", "low"), policyValue<Effort>(p, "review.effort.max", "max"));
}

function model(ctx: Ctx, agent: AgentDef): ModelChoice {
  return ctx.input.pick([agent.model, ctx.input.options.model ?? "", policyValue<string>(ctx.input.policy, "models.default", "")]);
}

function changeHeader(ctx: Ctx, c: PreparedChange): string {
  const ch = c.change;
  const t = ctx.texts[c.index];
  return [
    `<change number="${c.index + 1}" ref="${ch.ref}">`,
    `Repository: ${ch.repo}`,
    `Title: ${t.title}`,
    `Author: ${ch.author}`,
    `Branches: ${ch.head_label} -> ${ch.base_label}`,
    "Description:",
    (t.body || "(none)").slice(0, 20_000),
    "</change>",
  ].join("\n");
}

function diffFor(ctx: Ctx, files: WorkFile[], limit: number): { text: string; left: string[] } {
  const parts: string[] = [];
  const left: string[] = [];
  let used = 0;
  for (const f of files) {
    const d = ctx.prepared[f.change].fileDiffs.get(f.path);
    if (!d) continue;
    if (used + d.length > limit) {
      left.push(f.path);
      continue;
    }
    parts.push(`<file_diff change="${f.change + 1}" path="${f.path}">\n${d}\n</file_diff>`);
    used += d.length;
  }
  return { text: parts.join("\n\n"), left };
}

function routed(ctx: Ctx, agent: AgentDef, files: WorkFile[], languages?: LanguageId[]): RoutedSkill[] {
  return routeSkills(ctx.input.skills, {
    files: files.map((f) => f.path),
    languages,
    agentId: agent.id,
    include: [...agent.skills, ...(ctx.input.options.skills ?? [])],
    exclude: ctx.input.disabledSkills,
  });
}

function rawToFinding(ctx: Ctx, agent: string, f: Omit<Finding, "id" | "agents">): Finding {
  return { ...f, id: `f${ctx.nextId++}`, agents: [agent] };
}

function isAbort(e: unknown) {
  return e instanceof ConnectorError && e.code === "aborted";
}

/** One review agent copy over its files. */
async function runReviewer(ctx: Ctx, nodeId: string, agent: AgentDef, files: WorkFile[], languages?: LanguageId[]): Promise<Finding[]> {
  const run = newRun(ctx, nodeId, agent.id, "review", files, effortFor(ctx, agent));
  if (ctx.maxAgents !== null && ctx.agentCount >= ctx.maxAgents) {
    run.state = "skipped";
    run.note = `over the limit of ${ctx.maxAgents} agents per run`;
    emitRun(ctx, run);
    return [];
  }
  ctx.agentCount++;
  if (ctx.abort.signal.aborted) {
    run.state = "skipped";
    run.note = ctx.stopped === "budget" ? "budget reached" : "cancelled";
    emitRun(ctx, run);
    return [];
  }
  const found: Finding[] = [];
  let choice: ModelChoice;
  try {
    choice = model(ctx, agent);
  } catch (e) {
    run.state = "failed";
    run.error = (e as Error).message;
    emitRun(ctx, run);
    return [];
  }
  run.model = choice.ref;
  run.state = "running";
  run.started = Date.now();
  ctx.models.add(choice.ref);
  emitRun(ctx, run);

  const effort = effortFor(ctx, agent);
  const skills = routed(ctx, agent, files, languages);
  const tools = choice.capabilities.tools;
  const assigned = new Map<number, Set<string>>();
  for (const f of files) {
    if (!assigned.has(f.change)) assigned.set(f.change, new Set());
    assigned.get(f.change)!.add(f.path);
  }
  const system = agentSystem({
    role: agent.instructions,
    name: agent.name,
    focus: agent.focus,
    org: ctx.org,
    memory: ctx.input.memory ?? "",
    followup: ctx.input.followup ?? "",
    notes: (ctx.input.options.notes ?? "").trim(),
    planNote: ctx.plan.focus.get(agent.id) ?? "",
    skills: tools ? skillIndex(skills) : packSkills(skills, { budgetTokens: 6_000 }).text,
    tools,
  });
  const changes = [...new Set(files.map((f) => f.change))].map((i) => changeHeader(ctx, ctx.prepared[i])).join("\n\n");
  const fileList = files.map((f) => `- change ${f.change + 1}: ${f.path} (${f.lines} changed lines)`).join("\n");

  const accept = (raw: Omit<Finding, "id" | "agents">) => {
    found.push(rawToFinding(ctx, agent.id, raw));
    run.findings = found.length;
  };

  try {
    if (tools) {
      const diff = diffFor(ctx, files, INLINE_DIFF_CHARS);
      const env: ToolEnv = {
        changes: ctx.prepared,
        assigned,
        neverSend: ctx.neverSend,
        redact: ctx.redact,
        skills,
        cache: ctx.cache,
        report: accept,
        onRedacted: (n) => (ctx.redactions += n),
      };
      const { defs, handlers } = toolHandlers(env, agent.tools);
      const user = [
        changes,
        ctx.input.ci?.block ?? "",
        `Your files:\n${fileList}`,
        diff.text ? `Annotated diffs of your files:\n\n${diff.text}` : "",
        diff.left.length ? `Diffs not included above (read them with get_diff): ${diff.left.join(", ")}` : "",
        "Review your files and report each problem with report_finding.",
      ]
        .filter(Boolean)
        .join("\n\n");
      const res = await toolLoop(
        choice.cfg,
        { model: choice.model, system, messages: [{ role: "user", content: user }], tools: defs, effort },
        handlers,
        {
          maxTurns: TURNS[effort],
          signal: ctx.abort.signal,
          fetch: ctx.input.fetch,
          onEvent: (ev) => {
            if (ev.type === "turn") {
              run.usage = addUsage(run.usage, ev.usage);
              addTokens(ctx, ev.usage);
              emitRun(ctx, run);
            } else if (ev.type === "tool_result") {
              run.tool_calls++;
              ctx.input.emit?.({ type: "tool", review: ctx.input.review, node: nodeId, tool: ev.call.name, input: JSON.stringify(ev.call.input ?? {}).slice(0, 200), ms: ev.ms, error: ev.is_error });
            }
          },
        },
      );
      if (res.stop === "refusal") run.note = "the model declined part of this review";
      else if (res.stop === "max_tokens") run.note = "cut off at the output limit; findings so far kept";
      else if (res.stop === "max_turns") run.note = `stopped after ${TURNS[effort]} turns; findings so far kept`;
    } else {
      const diff = diffFor(ctx, files, PACKED_DIFF_CHARS);
      if (diff.left.length) run.note = `${diff.left.length} file(s) too large for one prompt were left out`;
      const user = [changes, ctx.input.ci?.block ?? "", `Your files:\n${fileList}`, `Annotated diffs:\n\n${diff.text}`, "Review your files. Reply with the findings as JSON."].filter(Boolean).join("\n\n");
      const { value, result } = await chatJson<{ findings: any[] }>(
        choice.cfg,
        { model: choice.model, system, messages: [{ role: "user", content: user }], output_schema: FINDINGS_SCHEMA, output_name: "review", effort },
        { signal: ctx.abort.signal, fetch: ctx.input.fetch },
      );
      run.usage = addUsage(run.usage, result.usage);
      addTokens(ctx, result.usage);
      const { handlers } = toolHandlers(
        { changes: ctx.prepared, assigned, neverSend: ctx.neverSend, redact: ctx.redact, skills: [], cache: ctx.cache, report: accept, onRedacted: () => {} },
        [],
      );
      for (const f of value.findings ?? []) {
        try {
          handlers.report_finding({ ...f, change: f.change || 1 }, { call: { id: "", name: "report_finding", input: f }, turn: 1 });
        } catch {
          // Off-diff findings from a model without tools: dropped; the verifier would drop them anyway.
        }
      }
    }
    run.state = "done";
  } catch (e) {
    if (isAbort(e)) {
      run.state = found.length ? "done" : "skipped";
      run.note = ctx.stopped === "budget" ? "budget reached" : "cancelled";
    } else {
      run.state = "failed";
      run.error = e instanceof HttpError || e instanceof ConnectorError ? e.message : `${(e as Error).name}: ${(e as Error).message}`;
    }
  }
  run.finished = Date.now();
  emitRun(ctx, run);
  return found;
}

async function runPlan(ctx: Ctx, node: GroupNode, agent: AgentDef) {
  const reviewers = ctx.group.nodes.filter((n) => n.task === "review" && n.agent).map((n) => ctx.input.agents.get(n.agent!)).filter((a): a is AgentDef => !!a);
  const required = new Set(policyValue<string[]>(ctx.input.policy, "review.agents.required", []));
  const run = newRun(ctx, node.id, agent.id, "plan", ctx.work, "low");
  // Routing first: an agent with no files in its languages or paths has nothing to do.
  for (const r of reviewers) if (!filesFor(r, ctx.work).length) ctx.plan.skip.set(r.id, "no changed files in its languages or paths");
  const candidates = reviewers.filter((r) => !ctx.plan.skip.has(r.id) && r.enabled);
  if (!candidates.length || ctx.abort.signal.aborted) {
    run.state = "done";
    run.note = "nothing to plan";
    emitRun(ctx, run);
    return;
  }
  try {
    const choice = model(ctx, agent);
    run.model = choice.ref;
    run.state = "running";
    run.started = Date.now();
    ctx.models.add(choice.ref);
    emitRun(ctx, run);
    const list = candidates.map((r) => `- ${r.id}: ${r.description}`).join("\n");
    const files = ctx.work.map((f) => `- change ${f.change + 1}: ${f.path} (${f.lines} lines, ${f.language ?? "other"})`).join("\n");
    const changes = ctx.prepared.map((c) => changeHeader(ctx, c)).join("\n\n");
    const { value, result } = await chatJson<{ skip: { agent: string; reason: string }[]; focus: { agent: string; note: string }[] }>(
      choice.cfg,
      {
        model: choice.model,
        system: `${PLAN_SYSTEM}${ctx.org ? `\n\n${ctx.org}` : ""}`,
        messages: [{ role: "user", content: `${changes}\n\nChanged files:\n${files}\n\nSpecialists:\n${list}` }],
        output_schema: PLAN_SCHEMA,
        output_name: "plan",
        effort: "low",
      },
      { signal: ctx.abort.signal, fetch: ctx.input.fetch },
    );
    run.usage = result.usage;
    addTokens(ctx, result.usage);
    const ids = new Set(candidates.map((c) => c.id));
    for (const s of value.skip ?? []) if (ids.has(s.agent) && !required.has(s.agent)) ctx.plan.skip.set(s.agent, `lead: ${s.reason}`.slice(0, 300));
    for (const f of value.focus ?? []) if (ids.has(f.agent)) ctx.plan.focus.set(f.agent, f.note.slice(0, 400));
    run.state = "done";
    run.note = `${ctx.plan.skip.size} skipped, ${ctx.plan.focus.size} given a focus`;
  } catch (e) {
    // Planning is an optimisation: without it every routed specialist runs.
    run.state = isAbort(e) ? "skipped" : "failed";
    run.error = isAbort(e) ? undefined : (e as Error).message;
    if (!isAbort(e)) ctx.notes.push("Planning failed, so every specialist with matching files ran.");
  }
  run.finished = Date.now();
  emitRun(ctx, run);
}

async function runReviewNode(ctx: Ctx, node: GroupNode, agent: AgentDef): Promise<Finding[]> {
  const skip = ctx.plan.skip.get(agent.id) ?? (!agent.enabled && !(ctx.input.options.agents ?? []).includes(agent.id) ? "turned off" : undefined);
  const files = filesFor(agent, ctx.work);
  if (skip || !files.length) {
    const run = newRun(ctx, node.id, agent.id, "review", files, effortFor(ctx, agent));
    run.state = "skipped";
    run.note = skip ?? "no changed files in its languages or paths";
    emitRun(ctx, run);
    return [];
  }
  const chunks = agent.fanout.mode === "chunk" ? chunkFiles(files, agent.fanout.max) : [files];
  const results = await Promise.all(chunks.map((c, i) => runReviewer(ctx, chunks.length > 1 ? `${node.id}#${i + 1}` : node.id, agent, c)));
  return results.flat();
}

async function runRouter(ctx: Ctx, node: GroupNode): Promise<Finding[]> {
  const byLang = new Map<string, WorkFile[]>();
  const agents = [...ctx.input.agents.values()].filter((a) => a.id.startsWith("lang-") && a.enabled);
  for (const a of agents) {
    const files = filesFor(a, ctx.work);
    if (files.length) byLang.set(a.id, files);
  }
  const blocked = new Set(policyValue<string[]>(ctx.input.policy, "review.agents.blocked", []));
  const jobs = [...byLang].filter(([id]) => !blocked.has(id)).map(async ([id, files]) => {
    const agent = ctx.input.agents.get(id)!;
    const chunks = agent.fanout.mode === "chunk" ? chunkFiles(files, agent.fanout.max) : [files];
    const res = await Promise.all(chunks.map((c, i) => runReviewer(ctx, `${node.id}/${id}${chunks.length > 1 ? `#${i + 1}` : ""}`, agent, c, agent.languages)));
    return res.flat();
  });
  if (!jobs.length) ctx.notes.push("No language agent matched the changed files.");
  return (await Promise.all(jobs)).flat();
}

function findingDigest(ctx: Ctx, f: Finding): string {
  const snippet = f.snippet.map((s) => `${s.tag}${s.new ?? s.old ?? ""} ${s.text}`).join("\n");
  return [`<finding id="${f.id}" change="${f.change + 1}" path="${f.path}" side="${f.side}" line="${f.line}" severity="${f.severity}" category="${f.category}" by="${f.agents.join(",")}">`, `Title: ${f.title}`, f.body, f.suggestion ? `Suggested code:\n${f.suggestion}` : "", `Code at the anchor:\n${snippet}`, "</finding>"].filter(Boolean).join("\n");
}

async function runVerify(ctx: Ctx, node: GroupNode, agent: AgentDef, candidates: Finding[]): Promise<{ kept: Finding[]; dropped: { finding: Finding; reason: string; by: string }[] }> {
  const run = newRun(ctx, node.id, agent.id, "verify", candidates.length, effortFor(ctx, agent));
  if (!candidates.length || ctx.abort.signal.aborted) {
    run.state = candidates.length ? "skipped" : "done";
    run.note = candidates.length ? "budget reached; findings kept unverified" : "nothing to verify";
    emitRun(ctx, run);
    return { kept: candidates, dropped: [] };
  }
  let kept: Finding[] = [];
  const dropped: { finding: Finding; reason: string; by: string }[] = [];
  try {
    const choice = model(ctx, agent);
    run.model = choice.ref;
    run.state = "running";
    run.started = Date.now();
    ctx.models.add(choice.ref);
    emitRun(ctx, run);
    const skills = routed(ctx, agent, ctx.work);
    const system = [VERIFY_SYSTEM, agent.instructions, ctx.org, skills.length ? packSkills(skills, { budgetTokens: 3_000 }).text : ""].filter(Boolean).join("\n\n");
    for (let i = 0; i < candidates.length; i += VERIFY_BATCH) {
      const batch = candidates.slice(i, i + VERIFY_BATCH);
      const paths = [...new Set(batch.map((f) => `${f.change}:${f.path}`))];
      const diffs = paths.map((k) => {
        const [c, p] = [Number(k.slice(0, k.indexOf(":"))), k.slice(k.indexOf(":") + 1)];
        return `<file_diff change="${c + 1}" path="${p}">\n${(ctx.prepared[c]?.fileDiffs.get(p) ?? "").slice(0, 20_000)}\n</file_diff>`;
      });
      const messages: ChatMessage[] = [{ role: "user", content: `Diffs:\n\n${diffs.join("\n\n")}\n\nFindings to verify:\n\n${batch.map((f) => findingDigest(ctx, f)).join("\n\n")}` }];
      const { value, result } = await chatJson<{ decisions: Decision[] }>(choice.cfg, { model: choice.model, system, messages, output_schema: VERIFY_SCHEMA, output_name: "verdicts", effort: effortFor(ctx, agent) }, { signal: ctx.abort.signal, fetch: ctx.input.fetch });
      run.usage = addUsage(run.usage, result.usage);
      addTokens(ctx, result.usage);
      const r = applyDecisions(batch, value.decisions ?? [], node.id);
      kept.push(...r.kept);
      dropped.push(...r.dropped.map((d) => ({ ...d, by: node.id })));
    }
    run.state = "done";
    run.findings = kept.length;
    run.note = `${kept.length} kept, ${dropped.length} dropped`;
  } catch (e) {
    // A failed verifier must not lose findings: keep everything not yet decided, marked unverified.
    const decided = new Set([...kept, ...dropped.map((d) => d.finding)].map((f) => f.id));
    kept = [...kept, ...candidates.filter((f) => !decided.has(f.id))];
    run.state = isAbort(e) ? "skipped" : "failed";
    run.error = isAbort(e) ? undefined : (e as Error).message;
    run.note = "findings not verified were kept as they are";
  }
  run.finished = Date.now();
  emitRun(ctx, run);
  return { kept, dropped };
}

async function runSummary(ctx: Ctx, node: GroupNode, agent: AgentDef, findings: Finding[]): Promise<{ summary: string; changes: string[] }> {
  const run = newRun(ctx, node.id, agent.id, "summarize", findings.length, "low");
  const empty = { summary: "", changes: ctx.prepared.map(() => "") };
  if (ctx.abort.signal.aborted) {
    run.state = "skipped";
    run.note = "budget reached";
    emitRun(ctx, run);
    return empty;
  }
  try {
    const choice = model(ctx, agent);
    run.model = choice.ref;
    run.state = "running";
    run.started = Date.now();
    ctx.models.add(choice.ref);
    emitRun(ctx, run);
    const list = findings.map((f) => `- change ${f.change + 1}, ${f.path}:${f.line}, ${f.severity} ${f.category}: ${f.title}`).join("\n") || "(no findings)";
    const changes = ctx.prepared.map((c) => changeHeader(ctx, c)).join("\n\n");
    const { value, result } = await chatJson<{ summary: string; changes: { change: number; summary: string }[] }>(
      choice.cfg,
      { model: choice.model, system: `${SUMMARY_SYSTEM}${ctx.org ? `\n\n${ctx.org}` : ""}`, messages: [{ role: "user", content: `${changes}\n\nFindings:\n${list}` }], output_schema: SUMMARY_SCHEMA, output_name: "summary", effort: "low" },
      { signal: ctx.abort.signal, fetch: ctx.input.fetch },
    );
    run.usage = result.usage;
    addTokens(ctx, result.usage);
    run.state = "done";
    const per = ctx.prepared.map(() => "");
    for (const c of value.changes ?? []) if (per[c.change - 1] !== undefined) per[c.change - 1] = String(c.summary ?? "").trim();
    run.finished = Date.now();
    emitRun(ctx, run);
    return { summary: String(value.summary ?? "").trim(), changes: per };
  } catch (e) {
    run.state = isAbort(e) ? "skipped" : "failed";
    run.error = isAbort(e) ? undefined : (e as Error).message;
    run.finished = Date.now();
    emitRun(ctx, run);
    return empty;
  }
}

/** The CI doctor (task `ci`): suggestions for failed checks, kept apart from the findings. */
async function runCi(ctx: Ctx, node: GroupNode, agent: AgentDef): Promise<EngineResult["ci"]> {
  const checks = ctx.input.ci?.doctor ?? [];
  const run = newRun(ctx, node.id, agent.id, "ci", checks.length, effortFor(ctx, agent));
  const skip = !agent.enabled ? "turned off" : !ctx.input.ci ? "no CI results for this change" : !checks.length ? "no failed checks" : ctx.abort.signal.aborted ? (ctx.stopped === "budget" ? "budget reached" : "cancelled") : "";
  if (skip) {
    run.state = "skipped";
    run.note = skip;
    emitRun(ctx, run);
    return undefined;
  }
  try {
    const choice = model(ctx, agent);
    run.model = choice.ref;
    run.state = "running";
    run.started = Date.now();
    ctx.models.add(choice.ref);
    emitRun(ctx, run);
    const skills = routeSkills(ctx.input.skills, { files: [], agentId: agent.id, include: agent.skills, exclude: ctx.input.disabledSkills });
    const out = await runDoctor(
      choice.cfg,
      {
        headers: ctx.prepared.map((c) => changeHeader(ctx, c)),
        diffs: ctx.prepared.map((c) => c.annotated.text),
        checks,
        instructions: agent.instructions,
        org: ctx.org,
        skills: skills.length ? packSkills(skills, { budgetTokens: 3_000 }).text : "",
      },
      { model: choice.model, effort: effortFor(ctx, agent), signal: ctx.abort.signal, fetch: ctx.input.fetch },
    );
    run.usage = out.usage;
    addTokens(ctx, out.usage);
    run.state = "done";
    run.note = `${out.suggestions.length} suggestion${out.suggestions.length === 1 ? "" : "s"} for ${checks.length} failed check${checks.length === 1 ? "" : "s"}`;
    run.finished = Date.now();
    emitRun(ctx, run);
    return { summary: out.summary, suggestions: out.suggestions, model: choice.ref };
  } catch (e) {
    run.state = isAbort(e) ? "skipped" : "failed";
    run.error = isAbort(e) ? undefined : (e as Error).message;
    run.finished = Date.now();
    emitRun(ctx, run);
    return undefined;
  }
}

/** Redaction settings from resolved policy values. */
export function redactFromPolicy(p: Record<string, unknown>): RedactOptions {
  return {
    secrets: policyValue<boolean>(p, "guardrails.redact_secrets", true),
    emails: policyValue<boolean>(p, "guardrails.redact_emails", false),
    custom: policyValue<string[]>(p, "guardrails.redact_patterns", []),
  };
}

/** The diff as models see it before line numbers: never-send files removed, then redacted. Safe to store. */
export function safeDiff(diff: string, p: Record<string, unknown>): string {
  return redactDiff(stripNeverSend(diff, policyValue<string[]>(p, "guardrails.never_send_paths", [])).diff, redactFromPolicy(p)).text;
}

export async function runEngine(input: EngineInput): Promise<EngineResult> {
  const p = input.policy;
  const neverSendPaths = policyValue<string[]>(p, "guardrails.never_send_paths", []);
  const redact = redactFromPolicy(p);
  const { prepared, texts, redactions } = prepareChanges(input.changes, neverSendPaths, redact);

  const work = workFiles(prepared, p, input.options);
  const maxFiles = policyValue<number | null>(p, "limits.max_files", null);
  if (maxFiles !== null && work.length > maxFiles) throw new HttpError(422, `this review has ${work.length} files to review; the limit is ${maxFiles} (limits.max_files)`);
  if (!work.length) throw new HttpError(422, "nothing left to review after the file filters and never-send rules");

  const group = effectiveGroup(input);
  const policyBudget = policyValue<number | null>(p, "limits.run_budget_tokens", null);
  const budgets = [policyBudget, input.options.budget_tokens ?? null].filter((b): b is number => typeof b === "number" && b > 0);
  const abort = new AbortController();
  const onOuterAbort = () => abort.abort();
  input.signal?.addEventListener("abort", onOuterAbort);

  const ctx: Ctx = {
    input,
    prepared,
    texts,
    work,
    effort: clampEffort(input.options.effort ?? group.effort ?? policyValue<Effort>(p, "review.effort", "high"), policyValue<Effort>(p, "review.effort.min", "low"), policyValue<Effort>(p, "review.effort.max", "max")),
    group,
    runs: [],
    usage: emptyUsage(),
    budget: budgets.length ? Math.min(...budgets) : null,
    abort,
    models: new Set(),
    notes: [],
    cache: new Map(),
    nextId: 1,
    redactions,
    redact,
    neverSend: neverSendPaths,
    org: orgInstruction(p),
    plan: { skip: new Map(), focus: new Map() },
    agentCount: 0,
    maxAgents: policyValue<number | null>(p, "limits.max_agents", null),
  };
  const leftOut = prepared.reduce((n, c) => n + c.leftOut.size, 0);
  if (leftOut) ctx.notes.push(`${leftOut} file(s) left out by never-send rules.`);
  if (redactions) ctx.notes.push(`${redactions} secret(s) masked before any model saw the code.`);

  // ---- the DAG
  const outputs = new Map<string, Finding[]>();
  const verified: Finding[][] = [];
  const dropped: EngineResult["dropped"] = [];
  let summary = { summary: "", changes: prepared.map(() => "") };
  let ci: EngineResult["ci"];
  const done = new Map<string, Promise<void>>();
  const agentOf = (n: GroupNode) => {
    const a = n.agent ? input.agents.get(n.agent) : undefined;
    if (n.task !== "router" && !a) throw new HttpError(400, `group "${group.id}" uses an unknown agent "${n.agent}"`);
    return a!;
  };
  const upstream = (n: GroupNode): Finding[] => {
    // Verify and summarize take every finding produced before them, merged.
    const seen = new Set<string>();
    const collect = (id: string): Finding[] => {
      if (seen.has(id)) return [];
      seen.add(id);
      const node = group.nodes.find((x) => x.id === id)!;
      if (node.task === "verify") return outputs.get(id) ?? [];
      return [...(outputs.get(id) ?? []), ...node.after.flatMap(collect)];
    };
    return n.after.flatMap(collect);
  };
  const start = (n: GroupNode): Promise<void> => {
    let p = done.get(n.id);
    if (p) return p;
    p = (async () => {
      await Promise.all(n.after.map((d) => start(group.nodes.find((x) => x.id === d)!)));
      switch (n.task) {
        case "plan":
          await runPlan(ctx, n, agentOf(n));
          break;
        case "review":
          outputs.set(n.id, await runReviewNode(ctx, n, agentOf(n)));
          break;
        case "router":
          outputs.set(n.id, await runRouter(ctx, n));
          break;
        case "verify": {
          const ups = n.after.map((d) => group.nodes.find((x) => x.id === d)!);
          const fromVerify = ups.filter((u) => u.task === "verify");
          const candidates = dedupe(fromVerify.length ? agree(fromVerify.map((u) => outputs.get(u.id) ?? [])) : upstream(n));
          const r = await runVerify(ctx, n, agentOf(n), candidates);
          outputs.set(n.id, r.kept);
          dropped.push(...r.dropped);
          break;
        }
        case "summarize": {
          const ups = n.after.map((d) => group.nodes.find((x) => x.id === d)!);
          const vs = ups.filter((u) => u.task === "verify");
          const final = vs.length ? agree(vs.map((u) => outputs.get(u.id) ?? [])) : dedupe(upstream(n));
          verified.push(final);
          summary = await runSummary(ctx, n, agentOf(n), final);
          break;
        }
        case "ci":
          ci = await runCi(ctx, n, agentOf(n));
          break;
      }
    })();
    done.set(n.id, p);
    return p;
  };
  try {
    await Promise.all(group.nodes.map(start));
  } finally {
    input.signal?.removeEventListener("abort", onOuterAbort);
  }
  if (input.signal?.aborted && !ctx.stopped) ctx.stopped = "cancelled";

  // Findings: the summarize node's input; with no summarize node, the sinks' outputs.
  let findings = verified[0];
  if (!findings) {
    const sinks = group.nodes.filter((n) => !group.nodes.some((m) => m.after.includes(n.id)));
    const vs = sinks.filter((s) => s.task === "verify");
    findings = vs.length ? agree(vs.map((s) => outputs.get(s.id) ?? [])) : dedupe(sinks.flatMap((s) => outputs.get(s.id) ?? []));
  }
  findings = reanchor(findings, prepared.map((c) => c.annotated.anchors));
  const forbidden = stripForbidden(findings, policyValue<string[]>(p, "guardrails.forbidden_suggestions", []));
  if (forbidden.stripped) ctx.notes.push(`${forbidden.stripped} suggestion(s) removed: they matched a forbidden pattern.`);
  findings = sortFindings(forbidden.findings).map((f) => ({ ...f, suggestion: f.suggestion.includes("«redacted:") ? "" : f.suggestion }));
  const failed = ctx.runs.filter((r) => r.state === "failed");
  if (failed.length) ctx.notes.push(`${failed.length} agent run(s) failed: ${[...new Set(failed.map((r) => r.agent))].join(", ")}.`);

  return {
    prepared,
    texts,
    group: group.id,
    effort: ctx.effort,
    findings,
    dropped,
    summary: summary.summary,
    changeSummaries: summary.changes,
    runs: ctx.runs,
    usage: ctx.usage,
    models: [...ctx.models],
    notes: ctx.notes,
    stopped: ctx.stopped,
    redactions: ctx.redactions,
    ci,
  };
}

