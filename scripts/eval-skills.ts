// Scores the built-in skills against their eval fixtures (src/skills/builtin/fixtures/phuzle/<skill>/<case>.json, from corev-skills).
//
//   bun run eval:skills                          all skills, mock model (checks the wiring, scores mean nothing)
//   bun run eval:skills -- --model anthropic/claude-opus-5-5 security ui
//   bun run eval:skills -- --group standard --effort high --json out.json
//
// Each case runs one review with the skill attached. A finding counts as a hit
// when it is on the expected file, within 3 lines, and mentions one of the
// expected words. Findings on clean cases, and unmatched ones, are false.
// Real models need a key in the environment (ANTHROPIC_API_KEY, OPENAI_API_KEY…)
// and cost money: the script prints the token count at the end.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addUsage, defaultCapabilities, type ConnectorConfig, type Effort, emptyUsage, type PresetId } from "../src/connectors";
import { BUILTIN_AGENTS, BUILTIN_GROUPS } from "../src/engine/agents";
import type { ModelChoice } from "../src/engine/models";
import { runEngine } from "../src/engine/run";
import { builtinSkills } from "../src/engine/skills";
import type { Finding } from "../src/engine/types";
import type { Change } from "../src/providers/types";

interface Fixture {
  description: string;
  language: string;
  diff: string;
  clean: boolean;
  expect: { path: string; line?: number; mentions: string[] }[];
}

const KEY_ENV: Partial<Record<PresetId, string>> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
  mistral: "MISTRAL_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

function args() {
  const a = process.argv.slice(2);
  const opt = (name: string) => {
    const i = a.indexOf(`--${name}`);
    if (i < 0) return undefined;
    const v = a[i + 1];
    a.splice(i, 2);
    return v;
  };
  const model = opt("model") ?? "mock/mock";
  const group = opt("group") ?? "quick";
  const effort = opt("effort") as Effort | undefined;
  const json = opt("json");
  return { model, group, effort, json, skills: a.filter((x) => !x.startsWith("-")) };
}

function choice(ref: string): ModelChoice {
  const slash = ref.indexOf("/");
  const type = (slash < 0 ? ref : ref.slice(0, slash)) as PresetId;
  const model = slash < 0 ? "mock" : ref.slice(slash + 1);
  const cfg: ConnectorConfig = { id: type, type, name: type };
  if (type !== "mock") {
    const env = KEY_ENV[type];
    const key = env ? process.env[env] : undefined;
    if (env && !key) throw new Error(`set ${env} to run ${ref}`);
    cfg.api_key = key;
    if (process.env.EVAL_BASE_URL) cfg.base_url = process.env.EVAL_BASE_URL;
  }
  return { cfg, model, capabilities: defaultCapabilities(cfg), ref: `${type}/${model}` };
}

function change(name: string, f: Fixture): Change {
  return {
    ref: `eval/${name}#1`, provider: "github", owner: "eval", repo: "eval/fixture", number: 1,
    title: f.description.slice(0, 70), body: "", author: "eval", url: null,
    base_label: "main", head_label: "change", head_sha: "b".repeat(40), base_sha: "a".repeat(40),
    diff: f.diff, can_post: false, readHead: async () => null, readBase: async () => null,
  } as Change;
}

function hit(f: Finding, e: Fixture["expect"][number]): boolean {
  if (f.path !== e.path) return false;
  if (e.line !== undefined && (e.line < (f.start_line || f.line) - 3 || e.line > f.line + 3)) return false;
  const text = `${f.title} ${f.body}`.toLowerCase();
  return e.mentions.some((m) => text.includes(m.toLowerCase()));
}

const root = join(import.meta.dir, "..", "src", "skills", "builtin", "fixtures", "phuzle");
const opts = args();
const pick = choice(opts.model);
const skills = builtinSkills();
const agents = new Map(BUILTIN_AGENTS.map((a) => [a.id, a]));
const names = readdirSync(root).filter((d) => !opts.skills.length || opts.skills.includes(d)).sort();
let usage = emptyUsage();
const rows: { skill: string; case: string; expected: number; found: number; false_findings: number; error?: string }[] = [];

for (const skill of names) {
  for (const file of readdirSync(join(root, skill)).filter((f) => f.endsWith(".json")).sort()) {
    const fx = JSON.parse(readFileSync(join(root, skill, file), "utf8")) as Fixture;
    const name = file.replace(/\.json$/, "");
    try {
      const res = await runEngine({
        review: `eval-${skill}-${name}`,
        changes: [change(name, fx)],
        options: { group: opts.group, effort: opts.effort, skills: [skill] },
        policy: {},
        agents,
        groups: BUILTIN_GROUPS,
        skills,
        pick: () => pick,
      });
      usage = addUsage(usage, res.usage);
      const matched = new Set<Finding>();
      let found = 0;
      for (const e of fx.expect) {
        const f = res.findings.find((x) => !matched.has(x) && hit(x, e));
        if (f) {
          matched.add(f);
          found++;
        }
      }
      rows.push({ skill, case: name, expected: fx.expect.length, found, false_findings: res.findings.length - matched.size });
    } catch (e) {
      rows.push({ skill, case: name, expected: fx.expect.length, found: 0, false_findings: 0, error: (e as Error).message });
    }
    const r = rows[rows.length - 1];
    console.log(`${r.error ? "ERR " : r.found === r.expected && !r.false_findings ? "ok  " : "miss"} ${skill}/${name}: ${r.found}/${r.expected} found, ${r.false_findings} false${r.error ? ` (${r.error})` : ""}`);
  }
}

const sum = (k: "expected" | "found" | "false_findings") => rows.reduce((n, r) => n + r[k], 0);
console.log(`\n${opts.model} · group ${opts.group}: ${sum("found")}/${sum("expected")} found (${sum("expected") ? Math.round((100 * sum("found")) / sum("expected")) : 0}%), ${sum("false_findings")} false findings, ${rows.filter((r) => r.error).length} errors`);
console.log(`tokens: ${usage.input_tokens.toLocaleString()} in, ${usage.output_tokens.toLocaleString()} out`);
if (opts.model.startsWith("mock")) console.log("(mock model: this checks the wiring only; scores need a real model)");
if (opts.json) writeFileSync(opts.json, JSON.stringify({ model: opts.model, group: opts.group, rows, usage }, null, 2));
process.exit(rows.some((r) => r.error) ? 1 : 0);
