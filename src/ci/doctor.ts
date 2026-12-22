import { chatJson, type ChatOptions, type ConnectorConfig, type Effort, type JsonSchema, type Usage } from "../connectors";
import type { CheckClass, CiCheck, CiSuggestion } from "../shared/ci";
import { CLASS_ORDER } from "./classify";
import { DATA_NOTE, DOCTOR_TAIL_CHARS, tail } from "./context";

// The CI doctor (plan §4a, task `ci`): for each check the change broke, what is
// breaking and how to fix it, with file and line when the log and diff show them;
// one line for known-failing checks. Its output is not findings: it is shown on the
// review's CI tab and posted, if at all, as its own PR comment.

/** `output_name` of the doctor's request; the mock connector keys its replies on it. */
export const CI_OUTPUT = "ci_doctor";
/** Characters of annotated diff sent with the logs. */
const DIFF_CHARS = 40_000;
const MAX_CHECKS = 12;

export const CI_SYSTEM = `You are the CI doctor in corev, an AI code review system. CI ran on the head commit of a pull request and some checks failed. For each failed check, say what is breaking and how to fix it.

Rules:
- One entry per failed check you are given, using its exact name.
- cause: what is breaking, in one or two sentences, quoting the failing test, error or file from the log.
- fix: the change that would make it pass, specific enough to act on (Markdown, a short code block when it helps). Empty when the log doesn't show the cause.
- path and line: the file and new-side line (R<n> in the diff) to change, when the log or the diff points at one; otherwise null.
- For a check marked known_failing (it fails on the base branch too), write cause as one line saying it already fails on the base branch and why if the log shows it; suggest a fix only if the log shows one. The change isn't to blame.
- For a check marked failing_on_base (its latest run on the base branch failed too, but there are few runs to go by), start cause by saying it also fails on the base branch. Don't say the change broke it or count it as caused by the change; suggest a fix if the log shows one.
- For a check marked flaky, say what looks nondeterministic (timing, ordering, network) when the log shows it.
- summary: one short paragraph for the author: which failures this change caused and what to do first.
- Don't invent failures, tests or files that aren't in the log or the diff.
- ${DATA_NOTE}`;

export const CI_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "checks"],
  properties: {
    summary: { type: "string" },
    checks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["check", "cause", "fix", "path", "line", "confidence"],
        properties: {
          check: { type: "string", description: "The failed check's exact name." },
          cause: { type: "string" },
          fix: { type: "string" },
          path: { type: ["string", "null"] },
          line: { type: ["integer", "null"] },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
        },
      },
    },
  },
};

export interface DoctorCheck {
  change: number;
  check: CiCheck;
  /** The redacted log tail, or "" when the host had none. */
  log: string;
}

export interface DoctorInput {
  /** Each change's header (repository, title, branches), as the other agents see it. */
  headers: string[];
  /** Each change's annotated diff. */
  diffs: string[];
  checks: DoctorCheck[];
  instructions?: string;
  org?: string;
  skills?: string;
}

export interface DoctorOutput {
  summary: string;
  suggestions: (CiSuggestion & { change: number })[];
  usage: Usage;
  model: string;
}

export interface DoctorOptions extends ChatOptions {
  model: string;
  effort?: Effort;
}

/** Failed checks worth a doctor's look, newest-in-this-change first. */
export function doctorChecks(changes: { index: number; checks: CiCheck[]; logs: { check: string; text: string }[] }[]): DoctorCheck[] {
  return changes
    .flatMap((c) => c.checks.filter((x) => x.state === "failed").map((check) => ({ change: c.index, check, log: c.logs.find((l) => l.check === check.name)?.text ?? "" })))
    .sort((a, b) => CLASS_ORDER[a.check.class ?? "new"] - CLASS_ORDER[b.check.class ?? "new"])
    .slice(0, MAX_CHECKS);
}

export function doctorPrompt(input: DoctorInput): { system: string; user: string } {
  const system = [CI_SYSTEM, input.instructions ? `Your role: ${input.instructions}` : "", input.org ?? "", input.skills ?? ""].filter(Boolean).join("\n\n");
  let budget = DIFF_CHARS;
  const diffs = input.diffs.map((d, i) => {
    const part = d.slice(0, Math.max(0, budget));
    budget -= part.length;
    return part ? `<change_diff change="${i + 1}">\n${part}${part.length < d.length ? "\n… (diff cut here)" : ""}\n</change_diff>` : "";
  });
  const checks = input.checks.map(
    (c) =>
      `<ci_check change="${c.change + 1}" name="${c.check.name.replace(/"/g, "'")}" class="${c.check.class ?? "new"}"${c.check.why ? ` why="${c.check.why.replace(/"/g, "'")}"` : ""}>\n<log_tail>\n${c.log ? tail(c.log, DOCTOR_TAIL_CHARS) : "(no log available)"}\n</log_tail>\n</ci_check>`,
  );
  const user = [input.headers.join("\n\n"), DATA_NOTE, `Failed checks:\n\n${checks.join("\n\n")}`, diffs.filter(Boolean).join("\n\n"), "Reply with one entry per failed check, as JSON."].filter(Boolean).join("\n\n");
  return { system, user };
}

/** Keeps the model's entries that name a check it was given, one per check, in input order. */
export function finishDoctor(raw: { summary?: unknown; checks?: unknown }, input: DoctorInput): { summary: string; suggestions: (CiSuggestion & { change: number })[] } {
  const entries = Array.isArray(raw.checks) ? (raw.checks as any[]) : [];
  const out: (CiSuggestion & { change: number })[] = [];
  for (const c of input.checks) {
    const e = entries.find((x) => typeof x?.check === "string" && x.check.trim() === c.check.name);
    if (!e) continue;
    const line = Number.isInteger(e.line) && e.line > 0 ? e.line : null;
    out.push({
      change: c.change,
      check: c.check.name,
      class: c.check.class ?? "new",
      cause: String(e.cause ?? "").trim().slice(0, 2_000),
      fix: String(e.fix ?? "").trim().slice(0, 6_000),
      path: typeof e.path === "string" && e.path.trim() ? e.path.trim().slice(0, 500) : null,
      line: typeof e.path === "string" && e.path.trim() ? line : null,
      confidence: ["high", "medium", "low"].includes(e.confidence) ? e.confidence : "medium",
    });
  }
  return { summary: String(raw.summary ?? "").trim().slice(0, 4_000), suggestions: out.filter((s) => s.cause || s.fix) };
}

export async function runDoctor(cfg: ConnectorConfig, input: DoctorInput, opts: DoctorOptions): Promise<DoctorOutput> {
  const p = doctorPrompt(input);
  const { model, effort, ...chatOpts } = opts;
  const { value, result } = await chatJson<{ summary: string; checks: unknown[] }>(
    cfg,
    { model, system: p.system, messages: [{ role: "user", content: p.user }], output_schema: CI_SCHEMA, output_name: CI_OUTPUT, effort: effort ?? "medium", max_tokens: 6_000 },
    chatOpts,
  );
  return { ...finishDoctor(value, input), usage: result.usage, model: result.model };
}

// ---------------------------------------------------------------- the PR comment

const CLASS_TEXT: Record<CheckClass, string> = { new: "broken by this change", failing_on_base: "also failing on the base branch", known_failing: "already failing on the base branch", flaky: "flaky" };

/** The CI comment: its own thread on the PR, apart from the review, with the AI header. */
export function ciComment(r: { summary: string; suggestions: CiSuggestion[]; checks: CiCheck[] }, by: string, model: string): string {
  const parts = [
    `🤖 **AI agent CI suggestions**: written by an AI model (${model}) acting as corev's CI doctor agent, with [corev](https://github.com/phuzle/corev), and posted by ${by}. It only leaves comments; it never approves or requests changes.`,
    "### CI suggestions",
  ];
  if (r.summary.trim()) parts.push(r.summary.trim());
  for (const s of r.suggestions) {
    const url = r.checks.find((c) => c.name === s.check)?.url;
    const name = url ? `[${s.check}](${url})` : `\`${s.check}\``;
    const where = s.path ? ` · \`${s.path}${s.line ? `:${s.line}` : ""}\`` : "";
    const lines = [`**${name}** (${CLASS_TEXT[s.class]})${where}`, s.cause];
    if (s.fix) lines.push(s.class === "known_failing" ? `<details>\n<summary>Possible fix</summary>\n\n${s.fix.replace(/<\/details>/gi, "&lt;/details>")}\n\n</details>` : `**Suggested fix:** ${s.fix}`);
    parts.push(lines.join("\n\n"));
  }
  return parts.join("\n\n");
}
