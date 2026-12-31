import type { Workspace } from "../config";
import { annotateDiff } from "../diff";
import { baseInput, repoBaseFiles } from "../engine/setup";
import { loadRepoSkills, REPO_SKILL_DIRS, type Skill } from "../engine/skills";
import { HttpError } from "../exec";
import { neverSend } from "../policy/never-send";
import { type RedactOptions, redactText } from "../policy/redact";
import { fetchChange, openChanges } from "../providers";
import type { Change, ProviderId } from "../providers/types";
import type { DescribeSkill } from "../shared/describe";
import { librarySkills, type SkillHost } from "../skills/store";

// What the writer goes by: the skill and the repo's PR template. Both come from the base
// branch (or the library), never from the PR, so a PR can't write its own instructions.

export type FoundSkill = { kind: "ok"; skill: Skill } | { kind: "own"; why: string } | { kind: "missing"; why: string };

/** Never-send rules and redaction hold for a skill as for any other file. */
export function safeSkill(s: Skill, rules: readonly string[], redact: RedactOptions): Skill {
  const dir = s.origin.replace(/\/?SKILL\.md$/, "");
  const files = Object.entries(s.files).filter(([p]) => !neverSend(`${dir}/${p}`, rules));
  return { ...s, body: redactText(s.body, redact).text, files: Object.fromEntries(files.map(([p, t]) => [p, redactText(t, redact).text])) };
}

export async function findSkill(c: Change, want: DescribeSkill, library: SkillHost, rules: readonly string[], redact: RedactOptions): Promise<FoundSkill> {
  if (want.source === "library") {
    const skill = (await librarySkills(library)).find((s) => s.ref === want.name);
    return skill ? { kind: "ok", skill: safeSkill(skill, rules, redact) } : { kind: "missing", why: `The skill "${want.name}" isn't in the library, or it's off.` };
  }
  const dirs = REPO_SKILL_DIRS.map((d) => `${d}/${want.name}/`);
  const touched = annotateDiff(c.diff).files.flatMap((f) => [f.path, f.old_path]);
  if (touched.some((p) => dirs.some((d) => p?.startsWith(d)))) return { kind: "own", why: `This PR changes the skill "${want.name}", so corev doesn't use it here.` };
  const files = await repoBaseFiles(c);
  if (!files) return { kind: "missing", why: "The host can't list the base branch, so corev can't read the repo's skills. Pick one from the library." };
  const skill = loadRepoSkills(files).skills.find((s) => s.name === want.name);
  if (!skill) return { kind: "missing", why: `The skill "${want.name}" isn't on ${c.base_label}, or it can't be read there.` };
  if (neverSend(skill.origin, rules)) return { kind: "missing", why: `Never-send rules keep ${skill.origin} away from models.` };
  return { kind: "ok", skill: safeSkill(skill, rules, redact) };
}

const TEMPLATES = [
  ".github/pull_request_template.md",
  ".github/pull_request_template/pull_request_template.md",
  "pull_request_template.md",
  "docs/pull_request_template.md",
  ".gitlab/merge_request_templates/default.md",
  ".gitea/pull_request_template.md",
  ".forgejo/pull_request_template.md",
  ".azuredevops/pull_request_template.md",
  ".vsts/pull_request_template.md",
];

/** The repo's PR template on the base branch, or null. */
export async function findTemplate(c: Change, rules: readonly string[], redact: RedactOptions): Promise<{ path: string; text: string } | null> {
  const tree = await baseInput(c).catch(() => null);
  if (!tree) return null;
  const by = new Map(tree.files.map((p) => [p.toLowerCase(), p]));
  for (const t of TEMPLATES) {
    const path = by.get(t);
    if (!path || neverSend(path, rules)) continue;
    const text = await tree.read(path);
    if (text?.trim()) return { path, text: redactText(text, redact).text };
  }
  return null;
}

/**
 * The names of the repo's own skills, for the setting. Hosts list a base branch only through a PR,
 * so corev looks at the newest open one.
 */
export async function repoSkillNames(w: Workspace, provider: ProviderId, repo: string): Promise<{ names: string[]; base: string | null; note: string | null }> {
  try {
    const { items } = await openChanges(w, provider, repo);
    if (!items[0]) return { names: [], base: null, note: "corev reads the repo's skills through an open PR, and there is none now." };
    const c = await fetchChange(w, items[0].ref);
    const files = await repoBaseFiles(c);
    if (!files) return { names: [], base: c.base_label, note: "This host can't list the base branch, so corev can't read the repo's skills." };
    return { names: loadRepoSkills(files).skills.map((s) => s.name).sort(), base: c.base_label, note: null };
  } catch (e) {
    return { names: [], base: null, note: `The repo's skills couldn't be read: ${e instanceof HttpError ? e.message : "the host didn't answer as expected"}` };
  }
}
