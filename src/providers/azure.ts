import { timingSafeEqual } from "node:crypto";
import { HttpError } from "../exec";
import { type Fetch, type HostAccount, type HostProvider, type HostRef, MAX_BRANCH_COMMITS, MAX_TREE_FILES, pool, readTail, repoIdOf, type WebhookEvent, writtenAt } from "./host";
import { ciOf, isBot } from "../prs/next";
import type { PrInfo, PrReviewer } from "../shared/prs";
import { azurePanel } from "./azure-panel";
import type { BaseTree, Change, ChangeComment, CheckRun, DescriptionUpdate, ListItem, OpenChange, PostComment, PostInput, PostResult } from "./types";

/**
 * Azure DevOps Services (dev.azure.com, <org>.visualstudio.com) and Azure DevOps
 * Server, over REST api-version 7.1.
 *
 * Auth: a personal access token (`token`), sent as basic auth with an empty
 * user name. PAT scopes: "Code (Read)" to fetch and list, "Code (Read & write)"
 * to post threads.
 *
 * `api_base` is the organization or collection URL (`https://dev.azure.com/acme`,
 * `https://tfs.example.com/tfs/DefaultCollection`). It's needed for the lists
 * and for whoami on Azure DevOps Server; PR refs carry their own organization.
 *
 * Azure has no unified PR diff, so corev builds one: the last iteration's
 * changes, each file's base and head blobs, diffed here (capped, with a note).
 * Posting makes one thread per inline comment plus a summary thread. corev never
 * sets a reviewer vote.
 */

const NAME = "Azure DevOps";
const TIMEOUT_MS = 60_000;
const MAX_JSON = 10 << 20;
/** readHead/readBase answer null past this: guideline files are small. */
const MAX_FILE = 1 << 20;
export const API = "api-version=7.1";
const AI_TAG = "🤖 _AI agent comment (corev)_";
export const SCOPE = {
  read: `the "Code (Read)" scope (vso.code)`,
  write: `the "Code (Read & write)" scope (vso.code_write)`,
  profile: `the "User Profile (Read)" scope (vso.profile)`,
  build: `the "Build (Read)" scope (vso.build)`,
  status: `the "Code (Status)" or "Code (Read)" scope`,
};
/** Open PRs read per poll: 5 pages of 100. */
const OPEN_PAGES = 5;

/** Diff limits: files beyond these are named in the diff with a note instead of their content. */
export const AZURE_LIMITS = { files: 300, fileBytes: 512 * 1024, diffBytes: 3 * 1024 * 1024 };
const CHANGES_PAGE = 1000;
/** Azure DevOps refuses pull request descriptions over 4,000 characters. */
const MAX_DESCRIPTION = 4000;

export const enc = encodeURIComponent;
const encSegs = (p: string) => p.split("/").map(enc).join("/");
const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** "." and ".." in a path could resolve outside the repo (also as %2e). */
const dotSegment = (s: string) => /^(\.|%2e){1,2}$/i.test(s);
const isCloud = (h: string) => h.toLowerCase() === "dev.azure.com";
const isVs = (h: string) => /^[a-z0-9-]+\.visualstudio\.com$/i.test(h);

/**
 * The canonical ref: `dev.azure.com/org/project/repo#42`,
 * `org.visualstudio.com/project/repo#42`, or for Azure DevOps Server
 * `host/<collection path>/project/repo#42`.
 */
export function azureRef(host: string, org: string, project: string, repo: string, n: number): string {
  return isVs(host) ? `${host}/${project}/${repo}#${n}` : `${host}/${org}/${project}/${repo}#${n}`;
}

/** `owner` is `<org or collection path>/<project>`. */
export function splitOwner(owner: string): { org: string; project: string } {
  const i = owner.lastIndexOf("/");
  return { org: owner.slice(0, i), project: owner.slice(i + 1) };
}

function mkRef(host: string, org: string, project: string, repo: string, n: number): HostRef | null {
  if (!org || !project || !repo || !Number.isSafeInteger(n) || n < 1) return null;
  if ([...org.split("/"), project, repo].some(dotSegment)) return null;
  const h = host.toLowerCase();
  return { kind: "azure", host: h, owner: `${org}/${project}`, repo, number: n, ref: azureRef(h, org, project, repo, n) };
}

/** Path segments of an account's collection URL (Azure DevOps Server), e.g. ["tfs", "DefaultCollection"]. */
function collectionSegs(accounts: HostAccount[], host: string): string[] | null {
  for (const a of accounts) {
    if (a.kind !== "azure" || a.host.toLowerCase() !== host || !a.api_base) continue;
    try {
      return new URL(a.api_base).pathname.split("/").filter(Boolean).map(dec);
    } catch {}
  }
  return null;
}

/** Splits the path before `_git` (URL) or before the repo (short form) into org and project. */
function fromSegs(host: string, segs: string[], repo: string, n: number, url: boolean, accounts: HostAccount[]): HostRef | null {
  if (isVs(host)) {
    const s = segs[0]?.toLowerCase() === "defaultcollection" ? segs.slice(1) : segs;
    if (s.length > 1) return null;
    // A repo named like its project has links without the project: …/_git/repo.
    const project = s[0] ?? (url ? repo : "");
    return mkRef(host, host.split(".")[0], project, repo, n);
  }
  if (isCloud(host)) {
    if (!segs.length || segs.length > 2 || (segs.length === 1 && !url)) return null;
    return mkRef(host, segs[0], segs[1] ?? repo, repo, n);
  }
  // Azure DevOps Server: <collection path…>/<project>.
  const coll = collectionSegs(accounts, host);
  if (coll?.length && coll.every((c, i) => segs[i]?.toLowerCase() === c.toLowerCase())) {
    const rest = segs.slice(coll.length);
    if (rest.length > 1) return null;
    const project = rest[0] ?? (url ? repo : "");
    return mkRef(host, segs.slice(0, coll.length).join("/"), project, repo, n);
  }
  if (!segs.length) return null;
  if (segs.length === 1) return url ? mkRef(host, segs[0], repo, repo, n) : null;
  return mkRef(host, segs.slice(0, -1).join("/"), segs.at(-1)!, repo, n);
}

/**
 * `https://dev.azure.com/org/project/_git/repo/pullrequest/42`,
 * `https://org.visualstudio.com/[DefaultCollection/]project/_git/repo/pullrequest/42`,
 * Azure DevOps Server links, or the short forms `azureRef` makes (the host must
 * be dev.azure.com, *.visualstudio.com or an Azure account's host).
 */
export function parseAzureRef(input: string, accounts: HostAccount[] = []): HostRef | null {
  const s = input.trim();
  let m = s.match(/^https?:\/\/(?:[^@/\s]+@)?([^/\s]+)\/(?:(\S+?)\/)?_git\/([^/?#\s]+)\/pullrequest\/(\d+)(?:[/?#]\S*)?$/i);
  if (m) {
    const host = m[1].toLowerCase();
    const segs = (m[2] ?? "").split("/").filter(Boolean).map(dec);
    return fromSegs(host, segs, dec(m[3]), Number(m[4]), true, accounts);
  }
  m = s.match(/^([^/\s]+)\/(.+)\/([^/#]+)#(\d+)$/);
  if (m) {
    const host = m[1].toLowerCase();
    if (!isCloud(host) && !isVs(host) && !accounts.some((a) => a.kind === "azure" && a.host.toLowerCase() === host)) return null;
    return fromSegs(host, m[2].split("/").filter(Boolean), m[3], Number(m[4]), false, accounts);
  }
  return null;
}

/** When several Azure accounts share dev.azure.com, the one whose organization URL matches the ref. */
export function azureAccountFor(accounts: HostAccount[], ref: HostRef): HostAccount | undefined {
  const same = accounts.filter((a) => a.kind === "azure" && a.host.toLowerCase() === ref.host);
  const { org } = splitOwner(ref.owner);
  return same.find((a) => a.api_base && orgOf(a)?.toLowerCase() === org.toLowerCase()) ?? same[0];
}

/** The organization / collection URL API calls for this ref go to. */
function collectionFor(acc: HostAccount, r: HostRef): string {
  const { org } = splitOwner(r.owner);
  if (isVs(r.host)) return `https://${r.host}`;
  if (isCloud(r.host)) return `https://dev.azure.com/${enc(org)}`;
  let root = `https://${r.host}`;
  if (acc.api_base) {
    try {
      root = new URL(acc.api_base).origin;
    } catch {}
  }
  return `${root}/${encSegs(org)}`;
}

/** The account's own organization URL, for calls that aren't about one PR. */
function orgUrl(acc: HostAccount): string | null {
  if (acc.api_base) return acc.api_base.replace(/\/+$/, "");
  if (isVs(acc.host)) return `https://${acc.host.toLowerCase()}`;
  return null;
}

function orgOf(acc: HostAccount): string | null {
  if (isVs(acc.host) && !acc.api_base) return acc.host.split(".")[0].toLowerCase();
  const u = orgUrl(acc);
  if (!u) return null;
  try {
    const url = new URL(u);
    if (isVs(url.host)) return url.host.split(".")[0];
    return url.pathname.split("/").filter(Boolean).map(dec).join("/") || null;
  } catch {
    return null;
  }
}

function authorization(acc: HostAccount): string {
  const pair = acc.auth.type === "token" ? `:${acc.auth.token}` : `${acc.auth.username}:${acc.auth.password}`;
  return `Basic ${Buffer.from(pair).toString("base64")}`;
}

// ---------------------------------------------------------------- HTTP

interface Req {
  method?: string;
  body?: unknown;
  /** Ask for raw bytes (blobs, items). */
  bytes?: boolean;
  /** Ask for plain text (build logs). */
  text?: boolean;
  scope: string;
  what: string;
}

/** At most `max` bytes of the body; null when it's longer. */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length") || 0) > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

async function reason(res: Response): Promise<string> {
  const bytes = await readCapped(res, 64 << 10).catch(() => null);
  const t = bytes ? new TextDecoder().decode(bytes).trim() : "";
  if (!t || t.startsWith("<")) return "";
  try {
    return String(JSON.parse(t).message ?? "").slice(0, 300);
  } catch {
    return t.slice(0, 300);
  }
}

/** One request. GETs follow redirects only on the same origin; errors become HttpErrors that name what's missing. */
async function send(acc: HostAccount, f: Fetch, url: string, o: Req): Promise<Response> {
  const method = o.method ?? "GET";
  const p = new URL(url).pathname;
  const headers: Record<string, string> = {
    Authorization: authorization(acc),
    Accept: o.bytes ? "application/octet-stream" : o.text ? "text/plain" : "application/json",
    "User-Agent": "corev",
  };
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  for (let hop = 0; ; hop++) {
    try {
      res = await f(url, {
        method,
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const err = e as Error;
      if (err?.name === "TimeoutError" || err?.name === "AbortError") throw new HttpError(504, `${NAME} (${acc.host}) didn't answer within 60s`);
      throw new HttpError(502, `can't reach ${NAME} at ${acc.host}: ${err?.message ?? String(e)}`);
    }
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) break;
    const next = new URL(loc, url);
    // Azure sends a PAT it doesn't accept to its sign-in page.
    if (/^(app\.vssps\.visualstudio\.com|login\.microsoftonline\.com)$/i.test(next.host) || /_signin/i.test(next.pathname)) {
      throw new HttpError(401, `${NAME} (${acc.host}) sent corev to its sign-in page: the personal access token wasn't accepted (it may be wrong, expired, or for another organization)`);
    }
    if (method !== "GET" || hop >= 3 || next.origin !== new URL(url).origin) {
      throw new HttpError(502, `${NAME} redirected ${method} ${p} to ${next.host}: corev only follows redirects on the same host`);
    }
    url = next.toString();
  }
  // Or answers with the sign-in page itself (203, HTML) instead of a 401.
  const html = /text\/html/i.test(res.headers.get("content-type") ?? "");
  if (res.status === 203 || (res.ok && html && !o.bytes && !o.text)) {
    throw new HttpError(401, `${NAME} (${acc.host}) answered with its sign-in page: the personal access token wasn't accepted (it may be wrong, expired, or for another organization)`);
  }
  if (res.ok) return res;
  const why = await reason(res);
  const tail = why ? `: ${why}` : "";
  if (res.status === 401) throw new HttpError(401, `${NAME} (${acc.host}) rejected the personal access token (401): check it's right, hasn't expired, and is for this organization${tail}`);
  if (res.status === 403) throw new HttpError(403, `${NAME} (${acc.host}) refused ${method} ${p} (403): the token is missing a permission; it needs ${o.scope}${tail}`);
  if (res.status === 404) throw new HttpError(404, `${NAME} (${acc.host}): ${o.what} wasn't found, or the token can't see it (404)`);
  if (res.status === 429) throw new HttpError(429, `${NAME} (${acc.host}) is rate-limiting corev (429): try again later`);
  throw new HttpError(502, `${NAME} ${method} ${p} failed (${res.status})${tail}`);
}

export async function call(acc: HostAccount, f: Fetch, url: string, o: Req): Promise<any> {
  const res = await send(acc, f, url, o);
  const p = new URL(url).pathname;
  const bytes = await readCapped(res, MAX_JSON);
  if (!bytes) throw new HttpError(502, `${NAME} ${o.method ?? "GET"} ${p}: the answer is over ${MAX_JSON >> 20} MB`);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(502, `${NAME} ${o.method ?? "GET"} ${p}: the answer wasn't JSON`);
  }
}

// ---------------------------------------------------------------- line diff

type Op = 0 | 1 | 2; // keep, delete (old side), insert (new side)

/** Myers' O(ND) line diff. Null when the edit distance passes `maxD` (the caller then replaces the block). */
function myers(a: string[], b: string[], maxD: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  if (!n) return Array<Op>(m).fill(2);
  if (!m) return Array<Op>(n).fill(1);
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] keeps v[-d..d] after step d: O(D²) memory, not O(D·(N+M)).
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    if (d > maxD) return null;
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d - 1];
    const at = (k: number) => prev[k + d - 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const pk = down ? k + 1 : k - 1;
    const px = at(pk);
    const py = px - pk;
    const mx = down ? px : px + 1;
    const my = down ? py + 1 : py;
    while (x > mx && y > my) {
      ops.push(0);
      x--;
      y--;
    }
    ops.push(down ? 2 : 1);
    x = px;
    y = py;
  }
  while (x > 0 && y > 0) {
    ops.push(0);
    x--;
    y--;
  }
  return ops.reverse();
}

function diffOps(a: string[], b: string[]): Op[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const mid = myers(A, B, 2000) ?? [...Array<Op>(A.length).fill(1), ...Array<Op>(B.length).fill(2)];
  return [...Array<Op>(pre).fill(0), ...mid, ...Array<Op>(suf).fill(0)];
}

/** Marks a last line with no newline, so "x" and "x\n" differ, and prints git's note after it. */
const NO_EOL = "\u0000no-eol";

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  else lines[lines.length - 1] += NO_EOL;
  return lines;
}

/** Unified-diff hunks (git's format, 3 lines of context) turning `before` into `after`. "" when equal. */
export function unifiedHunks(before: string, after: string, context = 3): string {
  const a = splitLines(before);
  const b = splitLines(after);
  const ops = diffOps(a, b);
  const rows: { op: Op; ai: number; bi: number }[] = [];
  let ai = 0;
  let bi = 0;
  for (const op of ops) {
    rows.push({ op, ai, bi });
    if (op !== 2) ai++;
    if (op !== 1) bi++;
  }
  const changed = rows.flatMap((r, i) => (r.op ? [i] : []));
  const out: string[] = [];
  const line = (tag: string, text: string) => {
    if (text.endsWith(NO_EOL)) out.push(tag + text.slice(0, -NO_EOL.length), "\\ No newline at end of file");
    else out.push(tag + text);
  };
  for (let i = 0; i < changed.length; ) {
    let j = i;
    while (j + 1 < changed.length && changed[j + 1] - changed[j] <= 2 * context + 1) j++;
    const s = Math.max(0, changed[i] - context);
    const e = Math.min(rows.length - 1, changed[j] + context);
    let oc = 0;
    let nc = 0;
    for (let k = s; k <= e; k++) {
      if (rows[k].op !== 2) oc++;
      if (rows[k].op !== 1) nc++;
    }
    const os = oc ? rows[s].ai + 1 : rows[s].ai;
    const ns = nc ? rows[s].bi + 1 : rows[s].bi;
    out.push(`@@ -${os}${oc === 1 ? "" : `,${oc}`} +${ns}${nc === 1 ? "" : `,${nc}`} @@`);
    for (let k = s; k <= e; k++) {
      const r = rows[k];
      if (r.op === 0) line(" ", a[r.ai]);
      else if (r.op === 1) line("-", a[r.ai]);
      else line("+", b[r.bi]);
    }
    i = j + 1;
  }
  return out.length ? out.join("\n") + "\n" : "";
}

// ---------------------------------------------------------------- PR diff

interface FileChange {
  path: string;
  old_path: string;
  add: boolean;
  del: boolean;
  rename: boolean;
  baseBlob: string | null;
  headBlob: string | null;
}

const stripSlash = (p: string) => p.replace(/^\/+/, "");

function fileChanges(entries: any[]): FileChange[] {
  const out: FileChange[] = [];
  for (const c of entries) {
    const item = c.item ?? {};
    if (item.isFolder || item.gitObjectType === "tree") continue;
    const type = String(c.changeType ?? "edit").toLowerCase();
    const add = /\badd\b/.test(type);
    const del = /\bdelete\b/.test(type);
    const path = stripSlash(item.path ?? "");
    if (!path) continue;
    const old = stripSlash(c.originalPath ?? c.sourceServerItem ?? item.path);
    out.push({
      path,
      old_path: add ? path : old,
      add,
      del,
      rename: !add && !del && old !== path,
      baseBlob: add ? null : (item.originalObjectId ?? (del ? item.objectId : null) ?? null),
      headBlob: del ? null : (item.objectId ?? null),
    });
  }
  return out;
}

type Content = { text: string } | { binary: true } | { big: number } | null;


/** A blob's content, read up to the per-file limit. */
async function decode(res: Response): Promise<Content> {
  const bytes = await readCapped(res, AZURE_LIMITS.fileBytes);
  if (!bytes) return { big: Number(res.headers.get("content-length") || 0) };
  if (bytes.subarray(0, 8000).includes(0)) return { binary: true };
  return { text: new TextDecoder().decode(bytes) };
}

const kb = (n: number) => `${Math.round(n / 1024)} KB`;

function fileDiff(c: FileChange, a: Content, b: Content): string {
  const A = c.add ? "/dev/null" : `a/${c.old_path}`;
  const B = c.del ? "/dev/null" : `b/${c.path}`;
  let head = `diff --git a/${c.old_path} b/${c.path}\n`;
  if (c.rename) head += `rename from ${c.old_path}\nrename to ${c.path}\n`;
  const big = [a, b].find((x): x is { big: number } => !!x && "big" in x);
  if (big) {
    const size = big.big ? `${kb(big.big)} is` : "it's";
    return `${head}--- ${A}\n+++ ${B}\n# corev: left out of the diff: ${size} over the ${kb(AZURE_LIMITS.fileBytes)} per-file limit\n`;
  }
  if ([a, b].some((x) => !!x && "binary" in x)) return `${head}Binary files ${A} and ${B} differ\n`;
  const before = a && "text" in a ? a.text : "";
  const after = b && "text" in b ? b.text : "";
  if ((!c.add && !a) || (!c.del && !b)) return `${head}--- ${A}\n+++ ${B}\n# corev: left out of the diff: Azure DevOps didn't return this file's content\n`;
  const hunks = unifiedHunks(before, after);
  if (!hunks) return c.rename ? head : "";
  return `${head}--- ${A}\n+++ ${B}\n${hunks}`;
}

// ---------------------------------------------------------------- provider

const tagged = (body: string) => (body.startsWith("🤖") ? body : `${AI_TAG}\n\n${body}`);

function withFailed(body: string, failed: PostComment[]): string {
  if (!failed.length) return body;
  const lines = failed.map((c) => `- \`${c.path}:${c.line}\` ${c.body.replace(/\n+/g, " ")}`);
  return `${body}\n\n**Comments that couldn't be placed on a line:**\n${lines.join("\n")}`;
}

const lower = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

/** Service hooks send the basic-auth user/password set on the subscription; the password must be the secret. */
function checkBasic(header: string | undefined, secret: string) {
  if (!secret) throw new HttpError(401, "no webhook secret is set: corev refuses unauthenticated deliveries");
  const m = header?.match(/^Basic\s+(\S+)$/i);
  if (!m) throw new HttpError(401, "the delivery has no basic-auth credentials: set a user name and the secret as password on the service hook");
  const pair = Buffer.from(m[1], "base64").toString("utf8");
  // A secret with ":" is the whole "user:password" pair; otherwise any user name with it as password.
  const got = Buffer.from(secret.includes(":") ? pair : pair.slice(pair.indexOf(":") + 1));
  const want = Buffer.from(secret);
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "the service hook credentials don't match the secret");
}

export function prParts(acc: HostAccount, r: HostRef) {
  const { project } = splitOwner(r.owner);
  const coll = collectionFor(acc, r);
  const repoBase = `${coll}/${enc(project)}/_apis/git/repositories/${enc(r.repo)}`;
  return {
    coll,
    project,
    repoBase,
    prBase: `${repoBase}/pullrequests/${r.number}`,
    web: `${coll}/${enc(project)}/_git/${enc(r.repo)}/pullrequest/${r.number}`,
  };
}

/** A PR ref of this account's host, or a 400. */
export function prRef(acc: HostAccount, ref: string): HostRef {
  const r = parseAzureRef(ref, [acc]);
  if (!r) throw new HttpError(400, `not an Azure DevOps pull request reference: ${ref}`);
  return r;
}

/** A repo id ("dev.azure.com/org/project/repo") of this account's host, or a 400. */
function repoRef(acc: HostAccount, repo: string): HostRef {
  const r = parseAzureRef(`${repo}#1`, [acc]);
  if (!r) throw new HttpError(400, `not an Azure DevOps repo: ${repo} (use dev.azure.com/org/project/repo)`);
  return r;
}

const done = (s: CheckRun["state"]) => s !== "running" && s !== "queued";

/** A PR or commit status (policies, external CI) → CheckRun. */
function statusCheck(s: any): CheckRun {
  const state: CheckRun["state"] =
    ({ succeeded: "passed", failed: "failed", error: "failed", pending: "running", notapplicable: "skipped", partiallysucceeded: "neutral", notset: "queued" } as Record<string, CheckRun["state"]>)[String(s.state ?? "").toLowerCase()] ?? "queued";
  const name = s.context?.genre ? `${s.context.genre}/${s.context.name ?? ""}` : (s.context?.name ?? "");
  return {
    id: `status:${s.id ?? name}`,
    name,
    state,
    url: s.targetUrl || null,
    ...(s.creationDate ? { started: s.creationDate } : {}),
    ...(done(state) && (s.updatedDate || s.creationDate) ? { finished: s.updatedDate || s.creationDate } : {}),
  };
}

/** An Azure Pipelines build → CheckRun (its id leads checkLog to the build's timeline). */
function buildCheck(b: any): CheckRun {
  const status = String(b.status ?? "").toLowerCase();
  const result = String(b.result ?? "").toLowerCase();
  const state: CheckRun["state"] =
    status === "completed"
      ? (({ succeeded: "passed", partiallysucceeded: "neutral", failed: "failed", canceled: "cancelled" } as Record<string, CheckRun["state"]>)[result] ?? "neutral")
      : status === "inprogress" || status === "cancelling"
        ? "running"
        : "queued";
  return {
    id: `build:${b.id}`,
    name: b.definition?.name ?? `build ${b.id}`,
    state,
    url: b._links?.web?.href ?? null,
    ...(b.startTime ? { started: b.startTime } : {}),
    ...(done(state) && b.finishTime ? { finished: b.finishTime } : {}),
  };
}

/** Builds of a repo on one branch name, newest first; [] when the token can't read builds. */
async function builds(acc: HostAccount, f: Fetch, coll: string, project: string, repoId: string, branchName: string): Promise<any[]> {
  try {
    const q = `repositoryId=${enc(repoId)}&repositoryType=TfsGit&branchName=${enc(branchName)}&queryOrder=queueTimeDescending&$top=100&${API}`;
    return (await call(acc, f, `${coll}/${enc(project)}/_apis/build/builds?${q}`, { scope: SCOPE.build, what: "the builds" }))?.value ?? [];
  } catch (e) {
    // Without "Build (Read)", PR and commit statuses still tell most of the story.
    if (e instanceof HttpError && (e.status === 403 || e.status === 404)) return [];
    throw e;
  }
}

/** The newest build per pipeline: an older run of the same pipeline isn't a separate check. */
function latestPerPipeline(rows: any[]): CheckRun[] {
  const seen = new Set<string>();
  const out: CheckRun[] = [];
  for (const b of rows) {
    const key = String(b.definition?.id ?? b.definition?.name ?? b.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(buildCheck(b));
  }
  return out;
}

/** Every file on a commit, listed recursively (paths only: items carry no sizes here). */
async function tree(acc: HostAccount, f: Fetch, repoBase: string, sha: string): Promise<BaseTree | null> {
  if (!sha) return null;
  const q = `scopePath=${enc("/")}&recursionLevel=Full&versionDescriptor.version=${enc(sha)}&versionDescriptor.versionType=commit&${API}`;
  let rows: any[];
  try {
    rows = (await call(acc, f, `${repoBase}/items?${q}`, { scope: SCOPE.read, what: `the files of ${sha.slice(0, 12)}` }))?.value ?? [];
  } catch (e) {
    // Too big to list in one answer: say there's no tree rather than half a tree.
    if (e instanceof HttpError && e.status === 502) return null;
    throw e;
  }
  const files = rows.filter((x) => !x.isFolder && x.gitObjectType !== "tree" && x.path).map((x) => stripSlash(x.path));
  return { files: files.slice(0, MAX_TREE_FILES), ...(files.length > MAX_TREE_FILES ? { truncated: true } : {}) };
}

export const azure: HostProvider = {
  kind: "azure",
  label: "Azure DevOps",

  parseRef: parseAzureRef,

  async whoami(acc, f) {
    const via = acc.auth.type === "token" ? "personal access token" : "password";
    const org = orgUrl(acc);
    if (org) {
      const d = await call(acc, f, `${org}/_apis/connectionData`, { scope: SCOPE.read, what: "the organization" });
      const u = d.authenticatedUser ?? {};
      if (!u.id || /^anonymous$/i.test(u.providerDisplayName ?? "")) throw new HttpError(401, `${NAME} (${acc.host}) answered anonymously: the personal access token wasn't accepted`);
      return { login: u.properties?.Account?.$value ?? u.providerDisplayName ?? u.id, via };
    }
    if (!isCloud(acc.host)) throw new HttpError(400, `set the collection URL (API base) for ${acc.host}, e.g. https://${acc.host}/tfs/DefaultCollection`);
    const p = await call(acc, f, `https://app.vssps.visualstudio.com/_apis/profile/profiles/me?${API}`, { scope: SCOPE.profile, what: "your profile" });
    return { login: p.emailAddress ?? p.displayName ?? p.id ?? "", via };
  },

  lists(acc) {
    if (!orgUrl(acc)) return [];
    return [
      { id: "requested", label: "Review requested" },
      { id: "mine", label: "My open PRs" },
    ];
  },

  async list(acc, list, f) {
    const org = orgUrl(acc);
    if (!org) throw new HttpError(400, `${NAME} lists need the organization URL: set the account's API base, e.g. https://dev.azure.com/acme`);
    const by = ({ requested: "reviewerId", mine: "creatorId" } as Record<string, string>)[list];
    if (!by) throw new HttpError(400, `unknown list "${list}"`);
    const d = await call(acc, f, `${org}/_apis/connectionData`, { scope: SCOPE.read, what: "the organization" });
    const me: string | undefined = d.authenticatedUser?.id;
    if (!me) throw new HttpError(401, `${NAME} (${acc.host}) answered anonymously: the personal access token wasn't accepted`);
    const rows = await call(acc, f, `${org}/_apis/git/pullrequests?searchCriteria.status=active&searchCriteria.${by}=${enc(me)}&$top=50&${API}`, {
      scope: SCOPE.read,
      what: "the pull request search",
    });
    const orgName = orgOf(acc) ?? "";
    const host = acc.host.toLowerCase();
    return (rows.value ?? []).map((pr: any): ListItem => {
      const project: string = pr.repository?.project?.name ?? "";
      const repo: string = pr.repository?.name ?? "";
      const ref = azureRef(host, orgName, project, repo, pr.pullRequestId);
      return {
        ref,
        provider: "azure",
        repo: repoIdOf(ref),
        number: pr.pullRequestId,
        title: pr.title ?? "",
        author: pr.createdBy?.uniqueName ?? pr.createdBy?.displayName ?? "",
        updated: pr.creationDate ?? "",
        draft: !!pr.isDraft,
        url: `${org}/${enc(project)}/_git/${enc(repo)}/pullrequest/${pr.pullRequestId}`,
      };
    });
  },

  async fetch(acc, r, f) {
    const { repoBase, prBase, web } = prParts(acc, r);
    const what = `pull request ${r.ref}`;
    const pr = await call(acc, f, `${prBase}?${API}`, { scope: SCOPE.read, what });
    const its = await call(acc, f, `${prBase}/iterations?${API}`, { scope: SCOPE.read, what });
    const last = (its.value ?? []).at(-1);
    if (!last?.id) throw new HttpError(502, `${NAME}: ${r.ref} has no iterations (no commits pushed?)`);
    const head: string = last.sourceRefCommit?.commitId ?? pr.lastMergeSourceCommit?.commitId ?? "";
    // The common commit is the merge base: what Azure's own PR view diffs against.
    const base: string = last.commonRefCommit?.commitId ?? last.targetRefCommit?.commitId ?? pr.lastMergeTargetCommit?.commitId ?? "";

    const entries: any[] = [];
    let more = false;
    for (let skip = 0; ; ) {
      const page = await call(acc, f, `${prBase}/iterations/${last.id}/changes?$top=${CHANGES_PAGE}&$skip=${skip}&$compareTo=0&${API}`, { scope: SCOPE.read, what });
      entries.push(...(page.changeEntries ?? []));
      if (!page.nextTop || !page.nextSkip) break;
      if (entries.length > AZURE_LIMITS.files) {
        more = true;
        break;
      }
      skip = page.nextSkip;
    }

    const repoId = enc(pr.repository?.id ?? r.repo);
    const blobBase = repoBase.replace(/repositories\/[^/]+$/, `repositories/${repoId}`);
    const blob = async (id: string | null): Promise<Content> => {
      if (!id) return null;
      try {
        const res = await send(acc, f, `${blobBase}/blobs/${enc(id)}?$format=octetstream&${API}`, { bytes: true, scope: SCOPE.read, what: `blob ${id}` });
        return await decode(res);
      } catch (e) {
        if (e instanceof HttpError && [401, 403, 429, 504].includes(e.status)) throw e;
        return null;
      }
    };
    const files = fileChanges(entries);
    const shown = files.slice(0, AZURE_LIMITS.files);
    const parts = await pool(shown, 6, async (c) => {
      // Same blob on both sides: a pure rename (header only) or nothing to show.
      if (c.baseBlob && c.baseBlob === c.headBlob) return fileDiff(c, { text: "" }, { text: "" });
      const [a, b] = await Promise.all([blob(c.baseBlob), blob(c.headBlob)]);
      return fileDiff(c, a, b);
    });
    let diff = "";
    let cut = 0;
    for (let i = 0; i < parts.length; i++) {
      if (diff.length + parts[i].length > AZURE_LIMITS.diffBytes) {
        cut = parts.length - i;
        break;
      }
      diff += parts[i];
    }
    const left = files.length - shown.length + cut;
    if (left || more) {
      const why = cut ? `the diff passed ${kb(AZURE_LIMITS.diffBytes)}` : `the limit is ${AZURE_LIMITS.files} files`;
      diff += `# corev: ${left}${more ? "+" : ""} more changed files aren't in this diff (${why})\n`;
    }

    const read = (sha: string) => async (path: string) => {
      const file = path.replace(/^\/+/, "");
      if (!sha || !file || file.split("/").some((s) => !s || dotSegment(s))) return null;
      try {
        const q = `path=${enc("/" + file)}&versionDescriptor.versionType=commit&versionDescriptor.version=${enc(sha)}&$format=octetStream&${API}`;
        const bytes = await readCapped(await send(acc, f, `${repoBase}/items?${q}`, { bytes: true, scope: SCOPE.read, what: path }), MAX_FILE);
        return bytes ? new TextDecoder().decode(bytes) : null;
      } catch {
        return null;
      }
    };
    const branch = (ref: string | undefined) => (ref ?? "").replace(/^refs\/heads\//, "");
    return {
      ref: r.ref,
      provider: "azure",
      owner: r.owner,
      repo: repoIdOf(r.ref),
      number: r.number,
      title: pr.title ?? "",
      body: pr.description ?? "",
      author: pr.createdBy?.uniqueName ?? pr.createdBy?.displayName ?? "",
      url: web,
      base_label: branch(pr.targetRefName),
      head_label: branch(pr.sourceRefName),
      head_sha: head,
      base_sha: base,
      diff,
      can_post: true,
      readHead: read(head),
      readBase: read(last.targetRefCommit?.commitId ?? base),
      baseTree: () => tree(acc, f, repoBase, last.targetRefCommit?.commitId ?? base),
    } satisfies Change;
  },

  /** One active thread per inline comment, then a summary thread. Never touches reviewers or votes. */
  async post(acc, input: PostInput, f): Promise<PostResult> {
    const r = parseAzureRef(input.ref, [acc]);
    if (!r) throw new HttpError(400, `not an Azure DevOps pull request reference: ${input.ref}`);
    const { prBase, web } = prParts(acc, r);
    const url = `${prBase}/threads?${API}`;
    const what = `pull request ${r.ref}`;
    const failed: PostComment[] = [];
    const ids: Record<string, string> = {};
    let inline = 0;
    for (const c of input.comments) {
      const start = { line: c.start_line && c.start_line < c.line ? c.start_line : c.line, offset: 1 };
      const end = { line: c.line, offset: 1 };
      const threadContext =
        c.side === "RIGHT"
          ? { filePath: `/${c.path}`, rightFileStart: start, rightFileEnd: end }
          : { filePath: `/${c.path}`, leftFileStart: start, leftFileEnd: end };
      try {
        const t = await call(acc, f, url, {
          method: "POST",
          body: { comments: [{ parentCommentId: 0, content: tagged(c.body), commentType: 1 }], status: 1, threadContext },
          scope: SCOPE.write,
          what,
        });
        // "<thread id>/<comment id>": a reply goes in the thread, under that comment.
        if (c.key && t?.id != null) ids[c.key] = `${t.id}/${t.comments?.[0]?.id ?? 1}`;
        inline++;
      } catch (e) {
        if (e instanceof HttpError && [401, 403, 404, 429, 504].includes(e.status)) throw e;
        failed.push(c);
      }
    }
    // No status: the summary is a plain comment, so it never blocks a "resolve all comments" policy.
    const res = await call(acc, f, url, {
      method: "POST",
      body: { comments: [{ parentCommentId: 0, content: withFailed(input.body, failed), commentType: 1 }] },
      scope: SCOPE.write,
      what,
    });
    return { url: res?.id ? `${web}?_a=overview&discussionId=${res.id}` : web, inline, failed: failed.length, ...(Object.keys(ids).length ? { ids } : {}) };
  },

  /** Sends only title and description: reviewers, votes, status and auto-complete stay as they are. */
  async updateDescription(acc, ref, update: DescriptionUpdate, f) {
    const r = parseAzureRef(ref, [acc]);
    if (!r) throw new HttpError(400, `not an Azure DevOps pull request reference: ${ref}`);
    if (update.body.length > MAX_DESCRIPTION) throw new HttpError(400, `${NAME} takes pull request descriptions up to ${MAX_DESCRIPTION} characters; this one has ${update.body.length}`);
    const { prBase, web } = prParts(acc, r);
    const body = update.title === undefined ? { description: update.body } : { title: update.title, description: update.body };
    await call(acc, f, `${prBase}?${API}`, { method: "PATCH", body, scope: SCOPE.write, what: `pull request ${r.ref}` });
    return { url: web };
  },

  async open(acc, repo, f) {
    const r = repoRef(acc, repo);
    const { org, project } = splitOwner(r.owner);
    const { repoBase } = prParts(acc, r);
    const items: OpenChange[] = [];
    for (let page = 0; page < OPEN_PAGES; page++) {
      const rows: any[] = (await call(acc, f, `${repoBase}/pullrequests?searchCriteria.status=active&$top=100&$skip=${page * 100}&${API}`, { scope: SCOPE.read, what: `repo ${repo}` }))?.value ?? [];
      for (const pr of rows) {
        items.push({
          ref: azureRef(r.host, org, project, r.repo, pr.pullRequestId),
          number: pr.pullRequestId,
          title: pr.title ?? "",
          author: pr.createdBy?.uniqueName ?? pr.createdBy?.displayName ?? "",
          head_sha: pr.lastMergeSourceCommit?.commitId ?? "",
          labels: (pr.labels ?? []).filter((l: any) => l?.active !== false).map((l: any) => l?.name).filter(Boolean),
          draft: !!pr.isDraft,
          // Azure has no "updated" time on PRs; head_sha tells new pushes apart.
          updated: pr.creationDate ?? "",
        });
      }
      if (rows.length < 100) break;
    }
    return { items };
  },

  /** Text comments (not system ones) published after `since`, oldest first. Ids are "<thread>/<comment>". */
  async comments(acc, ref, since, f) {
    const r = prRef(acc, ref);
    const { prBase } = prParts(acc, r);
    const after = Date.parse(since);
    const threads: any[] = (await call(acc, f, `${prBase}/threads?${API}`, { scope: SCOPE.read, what: `pull request ${r.ref}` }))?.value ?? [];
    const out: ChangeComment[] = [];
    for (const t of threads) {
      if (t.isDeleted) continue;
      for (const c of t.comments ?? []) {
        if (c.isDeleted || (c.commentType && c.commentType !== "text" && c.commentType !== 1)) continue;
        if (!(Date.parse(c.publishedDate) > after)) continue;
        out.push({ id: `${t.id}/${c.id}`, body: c.content ?? "", author: c.author?.uniqueName ?? c.author?.displayName ?? "", at: c.publishedDate });
      }
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  },

  /** A comment in the thread, under the given comment. Never changes the thread's status. */
  async reply(acc, ref, commentId, text, f) {
    const r = prRef(acc, ref);
    const m = commentId.match(/^(\d+)(?:\/(\d+))?$/);
    if (!m) throw new HttpError(400, `an Azure DevOps comment id is "<thread id>/<comment id>", not ${commentId}`);
    const { prBase, web } = prParts(acc, r);
    await call(acc, f, `${prBase}/threads/${m[1]}/comments?${API}`, {
      method: "POST",
      body: { content: tagged(text), parentCommentId: Number(m[2] ?? 1), commentType: 1 },
      scope: SCOPE.write,
      what: `thread ${m[1]} on ${r.ref}`,
    });
    return { url: `${web}?_a=overview&discussionId=${m[1]}` };
  },

  /** PR statuses for the iteration whose head is `sha`, plus the Azure Pipelines builds of that commit. */
  async checks(acc, ref, sha, f) {
    const r = prRef(acc, ref);
    const { coll, project, prBase } = prParts(acc, r);
    const what = `pull request ${r.ref}`;
    const [pr, its, sts] = await Promise.all([
      call(acc, f, `${prBase}?${API}`, { scope: SCOPE.read, what }),
      call(acc, f, `${prBase}/iterations?${API}`, { scope: SCOPE.read, what }),
      call(acc, f, `${prBase}/statuses?${API}`, { scope: SCOPE.status, what }),
    ]);
    const it = (its?.value ?? []).find((i: any) => i.sourceRefCommit?.commitId === sha);
    // Newest status per name, for this iteration (or for the whole PR).
    const seen = new Set<string>();
    const out: CheckRun[] = [];
    for (const s of [...(sts?.value ?? [])].reverse()) {
      if (s.iterationId != null && s.iterationId !== it?.id) continue;
      const c = statusCheck(s);
      if (seen.has(c.name)) continue;
      seen.add(c.name);
      out.push(c);
    }
    const rows = await builds(acc, f, coll, project, pr?.repository?.id ?? r.repo, `refs/pull/${r.number}/merge`);
    out.push(...latestPerPipeline(rows.filter((b) => b.triggerInfo?.["pr.sourceSha"] === sha || b.sourceVersion === sha)));
    return out;
  },

  /** Azure Pipelines builds (`build:<id>`): the log of the last failed task, or null. */
  async checkLog(acc, ref, checkId, f, maxBytes = 64 << 10) {
    const m = checkId.match(/^build:(\d+)$/);
    if (!m) return null;
    const r = prRef(acc, ref);
    const { coll, project } = prParts(acc, r);
    const base = `${coll}/${enc(project)}/_apis/build/builds/${m[1]}`;
    const what = `build ${m[1]}`;
    const records: any[] = (await call(acc, f, `${base}/timeline?${API}`, { scope: SCOPE.build, what }))?.records ?? [];
    const failed = records.filter((x) => String(x.result ?? "").toLowerCase() === "failed" && x.log?.id != null);
    const pick = failed.filter((x) => x.type === "Task").at(-1) ?? failed.at(-1);
    if (!pick) return null;
    const res = await send(acc, f, `${base}/logs/${pick.log.id}?${API}`, { text: true, scope: SCOPE.build, what });
    return readTail(res, maxBytes);
  },

  /** The branch's latest commits, newest first, with their commit statuses and builds. */
  async branchChecks(acc, repo, branch, commits, f) {
    const r = repoRef(acc, repo);
    const { coll, project, repoBase } = prParts(acc, r);
    const n = Math.max(1, Math.min(commits, MAX_BRANCH_COMMITS));
    const what = `branch ${branch} of ${repo}`;
    const [log, info] = await Promise.all([
      call(acc, f, `${repoBase}/commits?searchCriteria.itemVersion.version=${enc(branch)}&searchCriteria.itemVersion.versionType=branch&searchCriteria.$top=${n}&${API}`, { scope: SCOPE.read, what }),
      call(acc, f, `${repoBase}?${API}`, { scope: SCOPE.read, what: `repo ${repo}` }),
    ]);
    const shas: string[] = ((log?.value ?? []) as any[]).map((c) => String(c.commitId ?? "")).filter(Boolean).slice(0, n);
    const rows = await builds(acc, f, coll, project, info?.id ?? r.repo, `refs/heads/${branch}`);
    return pool(shas, 4, async (sha) => {
      const sts: any[] = (await call(acc, f, `${repoBase}/commits/${enc(sha)}/statuses?latestOnly=true&${API}`, { scope: SCOPE.status, what: `commit ${sha.slice(0, 12)}` }))?.value ?? [];
      return { sha, checks: [...sts.map(statusCheck), ...latestPerPipeline(rows.filter((b) => b.sourceVersion === sha))] };
    });
  },

  parseWebhook(headers, body, secret): WebhookEvent | null {
    const h = lower(headers);
    checkBasic(h.authorization, secret);
    let p: any;
    try {
      p = JSON.parse(body);
    } catch {
      throw new HttpError(400, "the service hook body isn't JSON");
    }
    const type: string = p.eventType ?? "";
    const pr = type === "ms.vss-code.git-pullrequest-comment-event" ? p.resource?.pullRequest : p.resource;
    if (!pr?.pullRequestId) return null;
    const ref = hookRef(pr);
    if (!ref) return null;
    const draft = pr.isDraft === true ? { draft: true as const } : {};
    // "updated" is also a vote, a new title or a draft made ready. A push says so in its message.
    const commit: string | undefined = pr.lastMergeSourceCommit?.commitId;
    const pushed = /source branch/i.test(String(p.message?.text ?? ""));
    const head = commit && !pushed ? { head: commit } : {};
    if (type === "git.pullrequest.created") return { kind: "pr.opened", ref, ...draft, ...(commit ? { head: commit } : {}) };
    if (type === "git.pullrequest.updated") return pr.status && pr.status !== "active" ? null : { kind: "pr.updated", ref, ...draft, ...head };
    if (type === "ms.vss-code.git-pullrequest-comment-event") {
      const c = p.resource?.comment ?? {};
      // System comments (votes, pushes) aren't commands.
      if (c.commentType && c.commentType !== "text") return null;
      return { kind: "pr.comment", ref, comment: { body: c.content ?? "", author: c.author?.uniqueName ?? c.author?.displayName ?? "", ...writtenAt(c.publishedDate) } };
    }
    return null;
  },

  // ---- T-02 PR pages (read only)
  prGaps: ["lines added and removed", "whether a check is required", "when a PR was last updated (corev uses its latest comment)"],

  async pulls(acc, q, f) {
    if (!q.repo) {
      if (q.state !== "open" || !q.who) return [];
      const items = await this.list(acc, q.who, f);
      return this.pullsByRef!(acc, items.slice(0, q.limit).map((i) => i.ref), f);
    }
    const r = repoRef(acc, q.repo);
    const { repoBase } = prParts(acc, r);
    const status = { open: "active", merged: "completed", closed: "abandoned" }[q.state];
    const rows: any[] = [];
    for (let page = 0; page < OPEN_PAGES && rows.length < q.limit; page++) {
      const batch: any[] = (await call(acc, f, `${repoBase}/pullrequests?searchCriteria.status=${status}&$top=100&$skip=${page * 100}&${API}`, { scope: SCOPE.read, what: `repo ${q.repo}` }))?.value ?? [];
      rows.push(...batch);
      if (batch.length < 100) break;
    }
    const { org, project } = splitOwner(r.owner);
    return pool(rows.slice(0, q.limit), 4, (x) => azurePr(this, acc, f, { ...r, number: x.pullRequestId, ref: azureRef(r.host, org, project, r.repo, x.pullRequestId) }, x));
  },

  async pullsByRef(acc, refs, f) {
    const out = await pool(refs, 4, async (ref) => {
      const r = parseAzureRef(ref, [acc]);
      if (!r) return null;
      const x = await call(acc, f, `${prParts(acc, r).prBase}?${API}`, { scope: SCOPE.read, what: `pull request ${r.ref}` }).catch(() => null);
      return x ? azurePr(this, acc, f, r, x) : null;
    });
    return out.filter((x): x is PrInfo => !!x);
  },

  panel: (acc, pr, f) => azurePanel(acc, pr, f),
};

/** The ref of a service-hook PR resource, from its web link or its repository's URL. */
function hookRef(pr: any): string | null {
  const repo = pr.repository ?? {};
  const links = [pr._links?.web?.href, repo.webUrl && `${repo.webUrl}/pullrequest/${pr.pullRequestId}`, repo.remoteUrl && `${repo.remoteUrl}/pullrequest/${pr.pullRequestId}`];
  for (const link of links) {
    const parsed = link ? parseAzureRef(link) : null;
    if (!parsed) continue;
    // Repo links drop the project when it's named like the repo; the payload names it.
    const project: string | undefined = repo.project?.name;
    const { org } = splitOwner(parsed.owner);
    return project ? azureRef(parsed.host, org, project, parsed.repo, parsed.number) : parsed.ref;
  }
  return null;
}

// ---------------------------------------------------------------- T-02 PR pages

/**
 * One Azure DevOps PR → PrInfo. An open one also reads its threads (comments and unresolved
 * ones) and its checks (PR statuses and Azure Pipelines builds, as `checks` does). Votes:
 * 10 and 5 approve, -5 (waiting for author) and -10 (rejected) ask for changes.
 */
async function azurePr(hp: HostProvider, acc: HostAccount, f: Fetch, r: HostRef, x: any): Promise<PrInfo> {
  const open = x.status === "active";
  const sha: string = x.lastMergeSourceCommit?.commitId ?? "";
  const what = `pull request ${r.ref}`;
  const [threads, checks] = open
    ? await Promise.all([
        call(acc, f, `${prParts(acc, r).prBase}/threads?${API}`, { scope: SCOPE.read, what }).then((t) => (t?.value ?? []) as any[]).catch(() => null),
        sha && hp.checks ? hp.checks(acc, r.ref, sha, f).catch(() => [] as CheckRun[]) : Promise.resolve([] as CheckRun[]),
      ])
    : [null, [] as CheckRun[]];
  const text = (threads ?? []).filter((t) => !t.isDeleted && (t.comments ?? []).some((c: any) => !c.isDeleted && (c.commentType === "text" || c.commentType === 1)));
  const unresolved = text.filter((t) => t.status === "active" || t.status === "pending" || t.status === 1 || t.status === 6).length;
  const comments = text.reduce((n, t) => n + (t.comments ?? []).filter((c: any) => !c.isDeleted).length, 0);
  const lastComment = text
    .flatMap((t) => (t.comments ?? []).map((c: any) => c.lastUpdatedDate ?? c.publishedDate))
    .filter(Boolean)
    .sort()
    .at(-1);
  const reviewers: PrReviewer[] = [];
  for (const v of x.reviewers ?? []) {
    const login = v.uniqueName ?? v.displayName;
    if (!login) continue;
    const vote = Number(v.vote) || 0;
    const state: PrReviewer["state"] = vote >= 5 ? "approved" : vote <= -5 ? "changes" : "requested";
    reviewers.push({ login, avatar: v.imageUrl ?? null, state, ...(v.isContainer ? { team: true } : {}), ...(v.isRequired ? { required: true } : {}) });
  }
  const required = (x.reviewers ?? []).filter((v: any) => v.isRequired);
  const review = reviewers.some((v) => v.state === "changes")
    ? "changes"
    : required.some((v: any) => (Number(v.vote) || 0) < 5)
      ? "required"
      : reviewers.some((v) => v.state === "approved")
        ? "approved"
        : reviewers.length
          ? "required"
          : "none";
  const author: string = x.createdBy?.uniqueName ?? x.createdBy?.displayName ?? "";
  const branch = (ref: unknown) => String(ref ?? "").replace(/^refs\/heads\//, "");
  const created: string = x.creationDate ?? "";
  const closed: string | null = x.closedDate ?? null;
  const updated = [created, closed, lastComment].filter(Boolean).sort().at(-1) ?? created;
  const forked = x.forkSource?.repository?.name;
  return {
    ref: r.ref,
    key: `azure:${repoIdOf(r.ref)}`,
    host: "azure",
    host_name: r.host,
    repo: repoIdOf(r.ref).split("/").slice(1).join("/"),
    number: r.number,
    title: x.title ?? "",
    url: prParts(acc, r).web,
    author,
    author_avatar: x.createdBy?.imageUrl ?? null,
    bot: isBot(author),
    draft: !!x.isDraft,
    state: x.status === "completed" ? "merged" : open ? "open" : "closed",
    created,
    updated,
    merged_at: x.status === "completed" ? closed : null,
    closed_at: open ? null : closed,
    base: branch(x.targetRefName),
    head: branch(x.sourceRefName),
    head_repo: forked ?? null,
    head_sha: sha,
    labels: (x.labels ?? []).filter((l: any) => l?.active !== false).map((l: any) => l?.name).filter(Boolean),
    additions: null,
    deletions: null,
    files: null,
    mergeable: x.mergeStatus === "conflicts" ? "conflicts" : x.mergeStatus === "succeeded" ? "yes" : "unknown",
    review: { state: review, reviewers },
    ci: ciOf(checks.map(({ id: _id, ...c }) => c)),
    comments: threads ? comments : null,
    threads: threads ? { total: text.length, unresolved } : open ? null : { total: 0, unresolved: 0 },
  };
}
