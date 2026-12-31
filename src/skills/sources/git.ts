import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { SKILL_LIMITS } from "../../engine/skills";
import { run } from "../../exec";
import { checkOutboundResolved, type OutboundPolicy } from "../../policy/outbound";
import { readZip } from "../zip";
import { LEFT_OUT, stripTopFolder, textFiles } from "./discover";
import { type Fetch, SourceError, sourceFetch } from "./fetch";

// Git sources. https goes through instanceFetch wherever the host has an archive API
// (github.com, gitlab.com): the ref is resolved to a commit, and that commit's zip is
// downloaded. Other hosts, and every ssh URL, use the git program, which can't go through
// instanceFetch, so the address is checked against the outbound policy first and git runs
// boxed in: https and ssh only, one commit (depth 1), no tags, no submodules, no hooks, no LFS,
// no redirects, no config from the tenant's home, and ssh only with a host key someone trusted.

export type { RefKind } from "../../shared/skill-sources";
import type { RefKind } from "../../shared/skill-sources";

export interface GitUrl {
  scheme: "https" | "ssh";
  host: string;
  port: number | null;
  /** owner/repo (or a deeper group path on GitLab), without .git. */
  path: string;
  /** The URL as git gets it. */
  url: string;
}

const SHA_RE = /^[0-9a-f]{40}$/;
const REF_RE = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._/+-]{1,200}(?<!\.lock)(?<![/.])$/;

/** A branch, tag or commit as a user typed it. Refuses anything git would read as an option or a range. */
export function checkRef(ref: string): string {
  const r = ref.trim();
  if (!REF_RE.test(r)) throw new SourceError(400, `"${r.slice(0, 100)}" isn't a branch, tag or commit`);
  return r;
}

/**
 * Parses a git URL: https://host/owner/repo(.git) or ssh (git@host:owner/repo.git,
 * ssh://git@host:port/owner/repo.git). Everything else is refused: http, git://, file:, ext::,
 * local paths, options (a leading -) and URLs with a password in them.
 */
export function parseGitUrl(raw: string): GitUrl {
  const s = raw.trim();
  if (!s || s.startsWith("-") || /\s/.test(s)) throw new SourceError(400, "give the repo's https or ssh URL");
  const scp = /^([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):(?!\/)([A-Za-z0-9._~/-]+)$/.exec(s);
  if (scp) return gitUrl("ssh", scp[2], null, scp[3], scp[1]);
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new SourceError(400, "give the repo's https or ssh URL");
  }
  if (u.password) throw new SourceError(400, "take the password out of the URL and use the sign-in fields instead");
  if (u.protocol === "https:") {
    if (u.username) throw new SourceError(400, "leave the user name out of an https URL; use the sign-in fields instead");
    return gitUrl("https", u.hostname, u.port ? Number(u.port) : null, decodeURIComponent(u.pathname), null);
  }
  if (u.protocol === "ssh:") return gitUrl("ssh", u.hostname, u.port ? Number(u.port) : null, decodeURIComponent(u.pathname), u.username || "git");
  throw new SourceError(400, `git sources use https or ssh, not ${u.protocol.replace(/:$/, "")}`);
}

function gitUrl(scheme: "https" | "ssh", host: string, port: number | null, rawPath: string, user: string | null): GitUrl {
  const path = rawPath.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
  const parts = path.split("/");
  if (!/^[A-Za-z0-9.-]+$/.test(host) || host.startsWith("-")) throw new SourceError(400, "the URL's host isn't valid");
  if (parts.length < 2 || parts.some((p) => !p || p === "." || p === ".." || !/^[A-Za-z0-9._~-]+$/.test(p) || p.startsWith("-"))) throw new SourceError(400, "the URL must name a repo: host/owner/repo");
  const hostPort = port ? `${host}:${port}` : host;
  const url = scheme === "https" ? `https://${hostPort}/${path}.git` : port ? `ssh://${user}@${hostPort}/${path}.git` : `${user}@${host}:${path}.git`;
  return { scheme, host: host.toLowerCase(), port, path, url };
}

/** What a git source signs in with, already opened from the vault. */
export type GitAuth =
  | { kind: "none" }
  | { kind: "token"; token: string; username?: string }
  | { kind: "deploy-key"; privateKey: string; knownHosts: string | null };

export interface Snapshot {
  commit: string;
  kind: RefKind;
  /** Text files of the commit, by path from the repo root. */
  files: Record<string, string>;
  /** The files as bytes, binary ones too: what an index.json's checksums are made of. */
  raw: Map<string, Uint8Array>;
  /** Files left out of `files`: links, files too large and files that aren't text. */
  skipped: Skipped[];
}

type Skipped = { path: string; why: string };

export interface GitDeps {
  fetch?: Fetch;
  outbound: OutboundPolicy;
  /** Runs git and ssh-keyscan; the sandboxed run() otherwise. */
  run?: typeof run;
}

const ARCHIVE_MAX = 64 * 1024 * 1024;
const TREE_FILES_MAX = 20_000;
const TREE_BYTES_MAX = 64 * 1024 * 1024;

/** Which archive API a host has, if any. */
function archiveApi(g: GitUrl): "github" | "gitlab" | null {
  if (g.scheme !== "https" || g.port) return null;
  if (g.host === "github.com") return "github";
  if (g.host === "gitlab.com") return "gitlab";
  return null;
}

const LINK = "links are not allowed; it was skipped";

/** Keep a file of the repo: text-sized, not in .git. */
const wanted = (path: string, size: number) => size <= SKILL_LIMITS.fileBytes && !path.split("/").includes(".git");

/** Splits what was read into text files and what isn't text, added to `skipped`. */
function split(raw: Map<string, Uint8Array>, skipped: Skipped[]): Pick<Snapshot, "files" | "raw" | "skipped"> {
  const files = textFiles(raw);
  return { files, raw, skipped: [...skipped, ...[...raw.keys()].filter((p) => !Object.hasOwn(files, p)).map((path) => ({ path, why: LEFT_OUT.binary }))] };
}

/** Resolves `ref` and returns that commit's files. */
export async function gitSnapshot(g: GitUrl, ref: string, auth: GitAuth, deps: GitDeps): Promise<Snapshot> {
  checkRef(ref);
  const api = archiveApi(g);
  if (api && auth.kind !== "deploy-key") return archiveSnapshot(api, g, ref, auth, deps);
  return cloneSnapshot(g, ref, auth, deps);
}

// ---------------------------------------------------------------- archive APIs

async function archiveSnapshot(api: "github" | "gitlab", g: GitUrl, ref: string, auth: GitAuth, deps: GitDeps): Promise<Snapshot> {
  const token = auth.kind === "token" ? auth.token : null;
  const apiHost = api === "github" ? "api.github.com" : g.host;
  const auth_: Record<string, string> | undefined = token ? (api === "github" ? { authorization: `Bearer ${token}` } : { "private-token": token }) : undefined;
  const req = { host: apiHost, fetch: deps.fetch, auth: auth_ };
  const json = async (url: string) => JSON.parse(new TextDecoder().decode((await sourceFetch(url, { ...req, maxBytes: 1024 * 1024, headers: { accept: "application/json" } })).bytes));
  const exists = async (url: string) => {
    try {
      await sourceFetch(url, { ...req, maxBytes: 1024 * 1024 });
      return true;
    } catch (e) {
      if (e instanceof SourceError && e.status === 404) return false;
      throw e;
    }
  };
  let commit: string;
  let kind: RefKind;
  let zipUrl: string;
  if (api === "github") {
    const base = `https://api.github.com/repos/${g.path.split("/").map(encodeURIComponent).join("/")}`;
    // Only the id: the JSON answer carries the commit's whole diff, which passes the size cap when
    // the newest commit is large.
    const { bytes: sha } = await sourceFetch(`${base}/commits/${encodeURIComponent(ref)}`, { ...req, maxBytes: 1024, headers: { accept: "application/vnd.github.sha" } });
    commit = new TextDecoder().decode(sha).trim();
    kind = SHA_RE.test(ref) ? "commit" : (await exists(`${base}/git/ref/tags/${encodeURIComponent(ref)}`)) ? "tag" : (await exists(`${base}/git/ref/heads/${encodeURIComponent(ref)}`)) ? "branch" : "commit";
    // Redirects to codeload.github.com: the token stays behind (sourceFetch drops it off-host).
    zipUrl = `${base}/zipball/${commit}`;
  } else {
    const base = `https://${g.host}/api/v4/projects/${encodeURIComponent(g.path)}/repository`;
    commit = String((await json(`${base}/commits/${encodeURIComponent(ref)}`)).id ?? "");
    kind = SHA_RE.test(ref) ? "commit" : (await exists(`${base}/tags/${encodeURIComponent(ref)}`)) ? "tag" : (await exists(`${base}/branches/${encodeURIComponent(ref)}`)) ? "branch" : "commit";
    zipUrl = `${base}/archive.zip?sha=${commit}`;
  }
  if (!SHA_RE.test(commit)) throw new SourceError(502, `${g.host} didn't return a commit for ${ref}`);
  const { bytes } = await sourceFetch(zipUrl, { ...req, maxBytes: ARCHIVE_MAX, timeoutMs: 120_000 });
  const skippedLinks: string[] = [];
  const large: string[] = [];
  const include = (n: string, size: number) => {
    if (size > SKILL_LIMITS.fileBytes) large.push(n);
    return wanted(n, size);
  };
  const raw = stripTopFolder(readZip(bytes, { maxEntries: 50_000, maxFileBytes: SKILL_LIMITS.fileBytes, maxTotalBytes: TREE_BYTES_MAX }, { include, links: "skip", skippedLinks }));
  const at = (p: string) => p.replace(/^[^/]+\//, "");
  return { commit, kind, ...split(raw, [...skippedLinks.map((p) => ({ path: at(p), why: LINK })), ...large.map((p) => ({ path: at(p), why: LEFT_OUT.large }))]) };
}

// ---------------------------------------------------------------- git program

const NULL_FILE = "corev-empty";

/** Checks the host against the outbound policy before git or ssh connects to it. */
async function checkHost(g: GitUrl, outbound: OutboundPolicy) {
  // The scheme only matters to the http check; git itself is limited to https and ssh below.
  await checkOutboundResolved(`https://${g.host}/`, { ...outbound, allowHttp: true });
}

/** Git's -c options for every call: nothing but https and ssh, no hooks, submodules, LFS or redirects. */
export function gitConfigArgs(hooksDir: string): string[] {
  const c = {
    "protocol.allow": "never",
    "protocol.https.allow": "always",
    "protocol.ssh.allow": "always",
    "core.hooksPath": hooksDir,
    "core.fsmonitor": "false",
    "core.askPass": "",
    "credential.helper": "",
    "submodule.recurse": "false",
    "fetch.recurseSubmodules": "false",
    "http.followRedirects": "false",
    "transfer.fsckObjects": "true",
    "filter.lfs.smudge": "",
    "filter.lfs.process": "",
    "filter.lfs.required": "false",
    "init.defaultBranch": "main",
    "advice.detachedHead": "false",
  };
  return Object.entries(c).flatMap(([k, v]) => ["-c", `${k}=${v}`]);
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The environment for one git call: an empty global config, no prompts, and the sign-in. */
function gitEnv(g: GitUrl, auth: GitAuth, work: string): Record<string, string> {
  const empty = join(work, NULL_FILE);
  const env: Record<string, string> = {
    GIT_CONFIG_GLOBAL: empty,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
  };
  if (g.scheme === "https" && auth.kind === "token") {
    // Scoped to this host's URL, so git sends it nowhere else (and redirects are off anyway).
    // In the environment, not on the command line, so it doesn't show in a process list.
    const user = auth.username || (g.host.includes("bitbucket") ? "x-token-auth" : "x-access-token");
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = `http.https://${g.port ? `${g.host}:${g.port}` : g.host}/.extraHeader`;
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`${user}:${auth.token}`).toString("base64")}`;
  }
  if (g.scheme === "ssh") {
    const known = join(work, "known_hosts");
    writeFileSync(known, auth.kind === "deploy-key" && auth.knownHosts ? `${auth.knownHosts.trim()}\n` : "", { mode: 0o600 });
    const opts = ["-F", shq(empty), "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", `UserKnownHostsFile=${shq(known)}`, "-o", `GlobalKnownHostsFile=${shq(empty)}`, "-o", "ConnectTimeout=20", "-o", "IdentitiesOnly=yes"];
    if (auth.kind === "deploy-key") {
      const key = join(work, "id");
      writeFileSync(key, auth.privateKey.endsWith("\n") ? auth.privateKey : `${auth.privateKey}\n`, { mode: 0o600 });
      opts.push("-i", shq(key));
    } else {
      opts.push("-o", "PasswordAuthentication=no");
    }
    env.GIT_SSH_COMMAND = `ssh ${opts.join(" ")}`;
    env.GIT_SSH_VARIANT = "ssh";
  }
  return env;
}

/** Parses `git ls-remote` output for one ref: the commit and whether it's a branch or tag. */
export function parseLsRemote(out: string, ref: string): { commit: string; kind: RefKind } | null {
  const lines = out
    .trim()
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length === 2);
  const find = (name: string) => lines.find(([, n]) => n === name)?.[0];
  const peeled = find(`refs/tags/${ref}^{}`);
  const tag = peeled ?? find(`refs/tags/${ref}`);
  if (tag) return { commit: tag, kind: "tag" };
  const head = find(`refs/heads/${ref}`);
  if (head) return { commit: head, kind: "branch" };
  return null;
}

async function cloneSnapshot(g: GitUrl, ref: string, auth: GitAuth, deps: GitDeps): Promise<Snapshot> {
  const exec = deps.run ?? run;
  if (g.scheme === "ssh" && (auth.kind !== "deploy-key" || !auth.knownHosts)) {
    throw new SourceError(400, auth.kind === "deploy-key" ? `trust ${g.host}'s host key before corev connects over ssh` : "an ssh URL needs a deploy key");
  }
  await checkHost(g, deps.outbound);
  const work = mkdtempSync(join(tmpdir(), "corev-src-"));
  try {
    writeFileSync(join(work, NULL_FILE), "");
    const hooks = join(work, "hooks");
    mkdirSync(hooks);
    const repo = join(work, "repo");
    const env = gitEnv(g, auth, work);
    const git = async (args: string[], cwd?: string, timeoutMs = 60_000) => {
      const r = await exec(["git", ...gitConfigArgs(hooks), ...args], { cwd, env, timeoutMs });
      if (!r.ok) throw new SourceError(r.code === 127 ? 501 : 502, `git ${args[0]}: ${scrub((r.stderr || r.stdout).trim()).slice(0, 400)}`);
      return r.stdout;
    };
    let target = ref;
    let kind: RefKind = "commit";
    if (!SHA_RE.test(ref)) {
      const found = parseLsRemote(await git(["ls-remote", "--", g.url, `refs/heads/${ref}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`]), ref);
      if (found) ({ commit: target, kind } = found);
      else if (!/^[0-9a-f]{7,39}$/.test(ref)) throw new SourceError(404, `no branch or tag "${ref}" in ${g.path}`);
    }
    await git(["init", "-q", repo]);
    await git(["fetch", "-q", "--depth=1", "--no-tags", "--no-recurse-submodules", "--", g.url, target], repo, 120_000);
    const commit = (await git(["rev-parse", "FETCH_HEAD^{commit}"], repo)).trim();
    await git(["checkout", "-q", "--detach", "FETCH_HEAD"], repo);
    if (SHA_RE.test(target) && commit !== target) throw new SourceError(502, `${g.host} sent ${commit}, not ${target}`);
    return { commit, kind, ...readTree(repo) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Removes anything that looks like a credential from git's error output. */
function scrub(s: string) {
  return s.replace(/(authorization:\s*)\S+(\s+\S+)?/gi, "$1[hidden]").replace(/https:\/\/[^@\s/]+@/g, "https://");
}

/** A checked-out tree's text files. Links are refused, never followed; .git is left out. */
export function readTree(dir: string): Pick<Snapshot, "files" | "raw" | "skipped"> {
  const bytes = new Map<string, Uint8Array>();
  const skipped: Skipped[] = [];
  let count = 0;
  let total = 0;
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      if (n === ".git") continue;
      const p = join(d, n);
      const rel = relative(dir, p).split("\\").join("/");
      const st = lstatSync(p);
      if (st.isSymbolicLink()) skipped.push({ path: rel, why: LINK });
      else if (st.isDirectory()) walk(p);
      else if (st.isFile()) {
        if (++count > TREE_FILES_MAX) throw new SourceError(413, `the repo has more than ${TREE_FILES_MAX} files`);
        if (!wanted(rel, st.size)) {
          skipped.push({ path: rel, why: LEFT_OUT.large });
          continue;
        }
        total += st.size;
        if (total > TREE_BYTES_MAX) throw new SourceError(413, "the repo's text files add up to more than 64 MB");
        bytes.set(rel, readFileSync(p));
      }
    }
  };
  walk(dir);
  return split(bytes, skipped);
}

// ---------------------------------------------------------------- ssh host keys and deploy keys

export interface HostKey {
  type: string;
  /** SHA256:… as ssh-keygen -l prints it. */
  fingerprint: string;
  /** The known_hosts line corev stores once someone trusts it. */
  line: string;
}

/** SHA256 fingerprint of a base64 public key blob, as OpenSSH prints it. */
export function fingerprint(blobBase64: string): string {
  return `SHA256:${createHash("sha256").update(Buffer.from(blobBase64, "base64")).digest("base64").replace(/=+$/, "")}`;
}

/** Parses ssh-keyscan output into host keys, for someone to compare and trust. */
export function parseKeyscan(out: string): HostKey[] {
  const keys: HostKey[] = [];
  for (const line of out.split("\n")) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const [host, type, blob] = l.split(/\s+/);
    if (!host || !type || !blob || !/^(ssh-ed25519|ecdsa-sha2-nistp\d+|ssh-rsa)$/.test(type) || !/^[A-Za-z0-9+/=]+$/.test(blob)) continue;
    keys.push({ type, fingerprint: fingerprint(blob), line: `${host} ${type} ${blob}` });
  }
  return keys;
}

/** Asks an ssh host for its keys. Nothing is trusted until someone compares the fingerprint. */
export async function scanHostKeys(g: GitUrl, deps: GitDeps): Promise<HostKey[]> {
  if (g.scheme !== "ssh") return [];
  await checkHost(g, deps.outbound);
  const r = await (deps.run ?? run)(["ssh-keyscan", "-T", "10", "-t", "ed25519,ecdsa,rsa", ...(g.port ? ["-p", String(g.port)] : []), "--", g.host], { timeoutMs: 20_000 });
  const keys = parseKeyscan(r.stdout);
  if (!keys.length) throw new SourceError(502, `${g.host} didn't answer with an ssh host key`);
  return keys;
}

/** A new ed25519 deploy key: the private half is sealed by the caller, the public half goes on the repo. */
export async function newDeployKey(deps: Pick<GitDeps, "run"> = {}): Promise<{ privateKey: string; publicKey: string }> {
  const dir = mkdtempSync(join(tmpdir(), "corev-key-"));
  try {
    const file = join(dir, "key");
    const r = await (deps.run ?? run)(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "corev-skills", "-f", file], { timeoutMs: 20_000 });
    if (!r.ok) throw new SourceError(r.code === 127 ? 501 : 500, `ssh-keygen failed: ${r.stderr.trim().slice(0, 200)}`);
    return { privateKey: readFileSync(file, "utf8"), publicKey: readFileSync(`${file}.pub`, "utf8").trim() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
