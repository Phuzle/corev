// Puts the corev-skills release pinned in skills.lock into src/skills/builtin, then
// regenerates src/skills/builtin.gen.ts.
//
//   bun run skills            download it unless the folder already holds that release
//   bun run skills --force    download it again, replacing the folder
//   bun run skills --check    exit 1 unless the folder matches skills.lock and index.json
//   bun run skills --link ../corev-skills   use a local clone instead (a link git ignores)
//   bun run skills --unlink                 back to the release in skills.lock
//
// While Phuzle/corev-skills is private, set COREV_SKILLS_TOKEN (or GH_TOKEN / GITHUB_TOKEN)
// to a token that can read it. The token is sent to api.github.com only.
//
// While src/skills/builtin is a link to a corev-skills clone, this script leaves it alone and
// only checks it. As long as the folder is still committed to corev, --link marks its files
// skip-worktree, so the link doesn't show up as a change; --unlink undoes that.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { DEFAULT_PUBLISHER, parseMarketIndex, skillChecksum } from "../src/skills/market";
import { readZip } from "../src/skills/zip";

const root = join(import.meta.dir, "..");
const dir = join(root, "src", "skills", "builtin");
/** Written into the folder after a download, so a later run knows which release it holds. */
const STAMP = ".skills-lock.json";

export interface SkillsLock {
  repo: string;
  tag: string;
  asset: string;
  sha256: string;
}

export function readLock(): SkillsLock {
  const lock = JSON.parse(readFileSync(join(root, "skills.lock"), "utf8")) as SkillsLock;
  if (!/^[\w.-]+\/[\w.-]+$/.test(lock.repo) || !/^v\d+\.\d+\.\d+$/.test(lock.tag) || !/^[\w.-]+\.zip$/.test(lock.asset) || !/^[0-9a-f]{64}$/.test(lock.sha256)) {
    throw new Error("skills.lock needs repo (owner/name), tag (vX.Y.Z), asset (a .zip file name) and sha256 (64 hex digits)");
  }
  return lock;
}

const isLink = (p: string) => existsSync(p) && lstatSync(p).isSymbolicLink();

function walk(d: string, base = d): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const n of readdirSync(d).sort()) {
    const p = join(d, n);
    const st = lstatSync(p);
    if (st.isDirectory()) Object.assign(out, walk(p, base));
    else if (st.isFile()) out[relative(base, p).split("\\").join("/")] = readFileSync(p);
  }
  return out;
}

/** Problems with a skills folder: index.json missing or bad, or a skill whose files don't match its checksum. */
export function checkFolder(folder: string, opts: { onlyPreinstalled?: boolean } = {}): string[] {
  const indexPath = join(folder, "index.json");
  if (!existsSync(indexPath)) return [`${relative(root, indexPath)} is missing: run bun run skills`];
  let index;
  try {
    index = parseMarketIndex(readFileSync(indexPath, "utf8"));
  } catch (e) {
    return [(e as Error).message];
  }
  const out: string[] = [];
  for (const e of index.skills) {
    if (opts.onlyPreinstalled && !e.preinstalled) continue;
    if (e.preinstalled && e.publisher !== DEFAULT_PUBLISHER) out.push(`${e.publisher}/${e.name}: only Phuzle's skills can be preinstalled`);
    const skillDir = join(folder, "skills", e.publisher, e.name);
    if (!existsSync(join(skillDir, "SKILL.md"))) {
      out.push(`${e.publisher}/${e.name}: skills/${e.publisher}/${e.name}/SKILL.md is missing`);
      continue;
    }
    if (skillChecksum(walk(skillDir)) !== e.checksum) out.push(`${e.publisher}/${e.name}: its files don't match the checksum in index.json`);
  }
  return out;
}

function token(): string | null {
  return process.env.COREV_SKILLS_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null;
}

/** Downloads the pinned zip. With a token it goes through the API (works for a private repo). */
async function download(lock: SkillsLock): Promise<Uint8Array> {
  const tok = token();
  let res: Response;
  if (tok) {
    const headers = { Authorization: `Bearer ${tok}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "corev-skills-fetch" };
    const rel = await fetch(`https://api.github.com/repos/${lock.repo}/releases/tags/${lock.tag}`, { headers: { ...headers, Accept: "application/vnd.github+json" } });
    if (!rel.ok) throw new Error(`GitHub answered ${rel.status} for release ${lock.tag} of ${lock.repo}${rel.status === 404 ? " (wrong token, or no access to the repo?)" : ""}`);
    const asset = ((await rel.json()) as { assets: { name: string; url: string }[] }).assets.find((a) => a.name === lock.asset);
    if (!asset) throw new Error(`release ${lock.tag} of ${lock.repo} has no ${lock.asset}`);
    // The API redirects to a signed storage URL; follow it ourselves so the token isn't sent there.
    const first = await fetch(asset.url, { headers: { ...headers, Accept: "application/octet-stream" }, redirect: "manual" });
    const to = first.headers.get("location");
    res = first.status >= 300 && first.status < 400 && to ? await fetch(to, { headers: { "User-Agent": "corev-skills-fetch" } }) : first;
  } else {
    res = await fetch(`https://github.com/${lock.repo}/releases/download/${lock.tag}/${lock.asset}`, { headers: { "User-Agent": "corev-skills-fetch" } });
    if (res.status === 404) throw new Error(`${lock.repo} release ${lock.tag} isn't public: set COREV_SKILLS_TOKEN to a token that can read the repo`);
  }
  if (!res.ok) throw new Error(`downloading ${lock.asset} failed: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Unpacks a verified release zip into `folder`, replacing it. */
export function install(zip: Uint8Array, lock: SkillsLock, folder = dir) {
  const sum = new Bun.CryptoHasher("sha256").update(zip).digest("hex");
  if (sum !== lock.sha256) throw new Error(`${lock.asset} has sha256 ${sum}, but skills.lock pins ${lock.sha256}`);
  const files = readZip(zip);
  const tmp = join(dirname(folder), `.builtin-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  try {
    for (const [p, bytes] of files) {
      mkdirSync(dirname(join(tmp, p)), { recursive: true });
      writeFileSync(join(tmp, p), bytes);
    }
    const problems = checkFolder(tmp);
    if (problems.length) throw new Error(`the release doesn't match its own index.json:\n  ${problems.join("\n  ")}`);
    writeFileSync(join(tmp, STAMP), JSON.stringify(lock, null, 2) + "\n");
    const old = join(dirname(folder), `.builtin-old-${process.pid}`);
    if (existsSync(folder)) renameSync(folder, old);
    renameSync(tmp, folder);
    rmSync(old, { recursive: true, force: true });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function stampMatches(lock: SkillsLock): boolean {
  try {
    const s = JSON.parse(readFileSync(join(dir, STAMP), "utf8")) as SkillsLock;
    return s.repo === lock.repo && s.tag === lock.tag && s.sha256 === lock.sha256;
  } catch {
    return false;
  }
}

function git(...args: string[]): string {
  const p = Bun.spawnSync(["git", ...args], { cwd: root });
  if (p.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${p.stderr.toString().trim()}`);
  return p.stdout.toString();
}

/** The folder's files that git tracks (empty once the folder is ignored). */
const tracked = () => git("ls-files", "-z", "src/skills/builtin").split("\0").filter(Boolean);

function setSkipWorktree(on: boolean) {
  const files = tracked();
  for (let i = 0; i < files.length; i += 200) git("update-index", on ? "--skip-worktree" : "--no-skip-worktree", "--", ...files.slice(i, i + 200));
}

function link(target: string) {
  const abs = resolve(process.cwd(), target);
  if (!existsSync(join(abs, "index.json")) || !existsSync(join(abs, "skills"))) throw new Error(`${target} isn't a corev-skills clone (no index.json and skills/)`);
  if (isLink(dir)) unlinkSync(dir);
  else if (existsSync(dir)) {
    setSkipWorktree(true);
    rmSync(dir, { recursive: true, force: true });
  }
  // A junction on Windows needs no special rights; elsewhere a relative link survives moving both folders.
  if (process.platform === "win32") symlinkSync(abs, dir, "junction");
  else symlinkSync(relative(dirname(dir), abs), dir);
}

async function unlink(lock: SkillsLock) {
  if (!isLink(dir)) throw new Error(`${relative(root, dir)} is not a link`);
  unlinkSync(dir);
  if (tracked().length) {
    setSkipWorktree(false);
    git("checkout", "--", "src/skills/builtin");
  } else install(await download(lock), lock);
}

async function main() {
  const args = process.argv.slice(2);
  const lock = readLock();
  const rel = relative(root, dir);
  const at = args.indexOf("--link");
  const linking = at >= 0 || args.includes("--unlink");
  if (linking) {
    if (at >= 0) {
      if (!args[at + 1]) throw new Error("--link needs the path of a corev-skills clone");
      link(args[at + 1]);
      console.log(`${rel} links to ${readlinkSync(dir)}`);
      const problems = checkFolder(dir);
      if (problems.length) console.warn(`  run bun run index in the clone:\n  ${problems.join("\n  ")}`);
    } else {
      await unlink(lock);
      console.log(`${rel}: back to ${lock.repo} ${lock.tag}`);
    }
  } else if (args.includes("--check")) {
    if (isLink(dir)) {
      const problems = checkFolder(dir);
      console.log(`${rel} links to ${readlinkSync(dir)}: not checking it against skills.lock`);
      if (problems.length) console.warn(`  run bun run index in the clone:\n  ${problems.join("\n  ")}`);
      return;
    }
    const problems = [...(stampMatches(lock) ? [] : [`${rel} doesn't hold ${lock.repo} ${lock.tag}: run bun run skills`]), ...checkFolder(dir)];
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(`${rel} holds ${lock.repo} ${lock.tag}`);
    return;
  }
  if (linking) {
    // done above; only the embed below is left
  } else if (isLink(dir)) {
    console.log(`${rel} links to ${readlinkSync(dir)} (a local corev-skills clone): left alone. Remove the link to get ${lock.tag}.`);
  } else if (!args.includes("--force") && stampMatches(lock) && !checkFolder(dir).length) {
    console.log(`${rel} already holds ${lock.repo} ${lock.tag}`);
  } else {
    install(await download(lock), lock);
    console.log(`${rel}: ${lock.repo} ${lock.tag}`);
  }
  const { renderBuiltinSkills } = await import("./embed-skills");
  const out = join(root, "src", "skills", "builtin.gen.ts");
  const text = renderBuiltinSkills();
  if (!existsSync(out) || readFileSync(out, "utf8") !== text) writeFileSync(out, text);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`bun run skills: ${(e as Error).message}`);
    process.exit(1);
  });
}
