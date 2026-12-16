import { run } from "../exec";
import { parseLocalRef, repoRoot } from "../providers/local";
import type { Change } from "../providers/types";
import type { TenantStore } from "../store/tenant";
import { type MemoryEntry, parseRepoMemory } from "../memory";
import type { RedactOptions } from "../policy/redact";
import { loadRepoSkills, type Skill } from "./skills";
import { applyProposal, type Catalog, detectStack, diffProfiles, type Proposal, type ProfileChange, proposeSetup, type RepoSetup, type StackInput, type StackProfile } from "./stack";
import type { AgentDef, RunOptions } from "./types";

// Repo setup (plan §5c): what corev detected about a repo from its base branch,
// what it proposed, and the settings in force. Kept per repo in the tenant's kv.

export interface RepoState {
  key: string;
  profile: StackProfile;
  /** Base commit the profile was read at. */
  base_sha: string;
  detected_at: number;
  setup: RepoSetup;
  /** Keys a person changed: later proposals never overwrite them. */
  edited: string[];
  /** Proposal items not applied yet (suggest mode, later changes, marketplace skills). */
  pending: Proposal["items"];
  /** What changed in the stack since the last detection. */
  changes: ProfileChange[];
}

const EMPTY: RepoSetup = { agents: {}, skills: {}, routes: {}, never_send: [], rule_imports: {} };
const MAX_FILES = 50_000;
const MAX_READ = 512 * 1024;

export const repoKey = (c: Pick<Change, "provider" | "repo" | "ref">) => (c.provider === "local" ? `local:${parseLocalRef(c.ref)?.path ?? c.repo}` : `${c.provider}:${c.repo}`);
const kvKey = (key: string) => `repo_setup:${key}`;

export async function repoState(store: TenantStore, key: string): Promise<RepoState | null> {
  return (await store.get<RepoState>(kvKey(key))) ?? null;
}

async function saveState(store: TenantStore, s: RepoState) {
  await store.set(kvKey(s.key), s);
}

/** The base tree of a local repo at `rev`, read with git (never the working copy, so uncommitted edits can't steer setup). */
export async function localBaseTree(path: string, rev: string): Promise<StackInput> {
  const repo = await repoRoot(path);
  const r = await run(["git", "-C", repo, "ls-tree", "-r", "-l", "-z", "--full-tree", rev], { timeoutMs: 30_000 });
  if (!r.ok) throw new Error(`git ls-tree failed: ${r.stderr.trim().slice(0, 200)}`);
  const files: string[] = [];
  const sizes: Record<string, number> = {};
  for (const rec of r.stdout.split("\0")) {
    const tab = rec.indexOf("\t");
    if (tab < 0) continue;
    const [, type, , size] = rec.slice(0, tab).split(/\s+/);
    if (type !== "blob") continue;
    const p = rec.slice(tab + 1);
    files.push(p);
    sizes[p] = Number(size) || 0;
    if (files.length >= MAX_FILES) break;
  }
  return {
    files,
    sizes,
    async read(p) {
      if (!(p in sizes) || sizes[p] > MAX_READ) return null;
      const x = await run(["git", "-C", repo, "show", `${rev}:${p}`], { timeoutMs: 15_000 });
      return x.ok ? x.stdout : null;
    },
  };
}

/**
 * The base tree of any change: a local repo through git, a hosted one through the
 * host's `baseTree` (M5). Null when the host can't list its base branch. Never the
 * head, so a PR can't steer what corev reads about its repo.
 */
export async function baseInput(c: Change): Promise<StackInput | null> {
  if (c.provider === "local") return localBaseTree(parseLocalRef(c.ref)!.path, c.base_sha || "HEAD");
  const tree = c.baseTree ? await c.baseTree() : null;
  if (!tree) return null;
  const files = tree.files.slice(0, MAX_FILES);
  const known = new Set(files);
  const sizes = tree.sizes;
  return {
    files,
    sizes,
    async read(p) {
      if (!known.has(p) || (sizes?.[p] ?? 0) > MAX_READ) return null;
      const text = await c.readBase(p).catch(() => null);
      return text !== null && text.length <= MAX_READ && !text.includes("\u0000") ? text : null;
    },
  };
}

/** Where repo memory and repo skills live; read from the base branch only. */
const REPO_DIRS = [".corev/memory/", ".corev/skills/", ".claude/skills/"];
const REPO_FILES_MAX = 300;
const REPO_BYTES_MAX = 2 * 1024 * 1024;
const baseCache = new Map<string, Record<string, string>>();

/** `.corev/memory/*.md`, `.corev/skills/**` and `.claude/skills/**` at the base commit, cached per repo and base. */
export async function repoBaseFiles(c: Change, input?: StackInput | null): Promise<Record<string, string> | null> {
  const cacheKey = c.base_sha ? `${repoKey(c)}@${c.base_sha}` : "";
  if (cacheKey && baseCache.has(cacheKey)) return baseCache.get(cacheKey)!;
  const tree = input === undefined ? await baseInput(c) : input;
  if (!tree) return null;
  const out: Record<string, string> = {};
  let bytes = 0;
  const wanted = tree.files.filter((p) => REPO_DIRS.some((d) => p.startsWith(d))).slice(0, REPO_FILES_MAX);
  for (const p of wanted) {
    if (tree.sizes?.[p] !== undefined && bytes + tree.sizes[p] > REPO_BYTES_MAX) continue;
    const text = await tree.read(p);
    if (text === null || bytes + text.length > REPO_BYTES_MAX) continue;
    bytes += text.length;
    out[p] = text;
  }
  if (cacheKey) {
    baseCache.set(cacheKey, out);
    if (baseCache.size > 50) baseCache.delete(baseCache.keys().next().value!);
  }
  return out;
}

/** The repo's own memory notes and skills, from the base branch, for one run. */
export async function repoExtras(c: Change, redact: RedactOptions): Promise<{ memoryScope: string; memory: MemoryEntry[]; skills: Skill[]; notes: string[] }> {
  const memoryScope = c.provider === "local" ? `repo:local:${c.repo.replace(/[^\w.:/@~+-]/g, "-").slice(0, 280) || "repo"}` : `repo:${c.provider}:${c.repo}`;
  const files = await repoBaseFiles(c);
  if (!files) return { memoryScope, memory: [], skills: [], notes: [`${c.provider} can't list the base branch yet, so repo memory and repo skills were not read.`] };
  const notes: string[] = [];
  const mem = parseRepoMemory(files, memoryScope, { redact });
  for (const p of mem.problems.slice(0, 3)) notes.push(`Repo memory ${p.path}: ${p.message}`);
  const sk = loadRepoSkills(files);
  for (const e of sk.errors.slice(0, 3)) notes.push(`Repo skill ${e.origin}: ${e.message}`);
  return { memoryScope, memory: mem.entries, skills: sk.skills, notes };
}

export function catalog(agents: Map<string, AgentDef>, groups: string[], skills: Skill[]): Catalog {
  return {
    agents: [...agents.values()].filter((a) => a.enabled).map((a) => ({ id: a.id, languages: a.languages, paths: a.paths })),
    groups,
    skills: skills.map((s) => ({ name: s.name, languages: s.languages, paths: s.paths })),
  };
}

/**
 * Detect the stack when the repo is new or its base moved. The first time, in
 * `apply` mode, the proposal is applied; otherwise (suggest mode, or a later
 * change) it waits in `pending`. Settings a person edited are never touched.
 */
export async function ensureSetup(
  store: TenantStore,
  c: Change,
  input: { mode: "apply" | "suggest" | "off"; catalog: Catalog; locked: string[]; force?: boolean; tree?: StackInput },
): Promise<RepoState | null> {
  const key = repoKey(c);
  const prev = await repoState(store, key);
  if (input.mode === "off" && !input.force) return prev;
  if (prev && prev.base_sha === c.base_sha && !input.force) return prev;
  let tree = input.tree;
  if (!tree) {
    tree = (await baseInput(c)) ?? undefined;
    if (!tree) return prev; // this host can't list its base branch (yet)
  }
  const profile = await detectStack(tree);
  const proposal = proposeSetup(profile, input.catalog);
  const changes = prev ? diffProfiles(prev.profile, profile) : [];
  const state: RepoState = { key, profile, base_sha: c.base_sha, detected_at: Date.now(), setup: prev?.setup ?? EMPTY, edited: prev?.edited ?? [], pending: [], changes };
  if (!prev && input.mode === "apply") {
    // Automatic setup only adds: turning a reviewer off waits for a person, since the base
    // branch can miss what a PR brings (a first Python file, a first migration).
    const offs = proposal.items.filter((i) => i.kind === "agent" && !i.enabled);
    const res = applyProposal({ items: proposal.items.filter((i) => !offs.includes(i)) }, state.setup, state.edited, input.locked);
    state.setup = res.settings;
    state.pending = [...res.pending, ...offs];
  } else if (!prev || changes.length || input.force) {
    // Suggest: everything not already in force waits for a person.
    const res = applyProposal(proposal, state.setup, state.edited, input.locked);
    state.pending = proposal.items.filter((i) => res.applied.includes(i.key) || res.pending.some((p) => p.key === i.key));
  } else {
    state.pending = prev.pending;
  }
  await saveState(store, state);
  return state;
}

/** Apply some pending items (by key), as a person accepting suggestions. */
export async function acceptPending(store: TenantStore, key: string, keys: string[], locked: string[]): Promise<RepoState> {
  const s = await repoState(store, key);
  if (!s) throw new Error("this repo has no setup yet");
  const chosen = s.pending.filter((i) => keys.includes(i.key) && i.kind !== "marketplace");
  const res = applyProposal({ items: chosen }, s.setup, [], locked);
  s.setup = res.settings;
  s.pending = s.pending.filter((i) => !res.applied.includes(i.key) && !(keys.includes(i.key) && res.skipped.some((x) => x.key === i.key)));
  await saveState(store, s);
  return s;
}

/** A person's own edit of the setup: the keys they touch are theirs from now on. */
export async function editSetup(store: TenantStore, key: string, setup: RepoSetup, editedKeys: string[]): Promise<RepoState> {
  const s = await repoState(store, key);
  if (!s) throw new Error("this repo has no setup yet");
  s.setup = { ...EMPTY, ...setup };
  s.edited = [...new Set([...s.edited, ...editedKeys])];
  s.pending = s.pending.filter((i) => !editedKeys.includes(i.key));
  await saveState(store, s);
  return s;
}

/** The setup's effect on one run: defaults for options, plus never-send paths and agents/skills turned off. */
export function setupForRun(setup: RepoSetup | undefined, options: RunOptions, values: Record<string, unknown>, disabledSkills: string[]) {
  if (!setup) return { options, values, disabledSkills };
  const blocked = Object.entries(setup.agents).filter(([, on]) => !on).map(([id]) => id);
  const skillsOn = Object.entries(setup.skills).filter(([, on]) => on).map(([n]) => n);
  const skillsOff = Object.entries(setup.skills).filter(([, on]) => !on).map(([n]) => n);
  const union = (a: unknown, b: string[]) => [...new Set([...((a as string[] | undefined) ?? []), ...b])];
  return {
    options: {
      ...options,
      group: options.group ?? setup.group,
      effort: options.effort ?? setup.effort,
      skills: options.skills ?? (skillsOn.length ? skillsOn : undefined),
    },
    values: {
      ...values,
      "review.agents.blocked": union(values["review.agents.blocked"], blocked.filter((a) => !((values["review.agents.required"] as string[] | undefined) ?? []).includes(a))),
      "guardrails.never_send_paths": union(values["guardrails.never_send_paths"], setup.never_send),
    },
    disabledSkills: [...new Set([...disabledSkills, ...skillsOff])],
  };
}
