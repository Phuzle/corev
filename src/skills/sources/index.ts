import { randomBytes, X509Certificate } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { builtinSkills, parseSkill, SKILL_LIMITS } from "../../engine/skills";
import { EDITION } from "../../edition";
import { HttpError } from "../../exec";
import { type OutboundPolicy } from "../../policy/outbound";
import { outboundPolicy } from "../../policy/outbound-fetch";
import { resolve } from "../../policy/resolve";
import { SETTINGS } from "../../policy/registry";
import type { OrmDb } from "../../store/orm";
import type { TenantStore } from "../../store/tenant";
import { inWorker, policyLayers } from "../../worker/context";
import { DEFAULT_PUBLISHER, RESERVED_PUBLISHERS, skillChecksum, skillRef } from "../market";
import { SkillStore } from "../store";
import { categoryOf, discoverSkills, type Found, publisherOfPath, type Revoked, revokedOf, sharedNames } from "./discover";
import { checkHeaderName, checkSourceUrl, type Fetch, SourceError } from "./fetch";
import { checkRef, type GitAuth, gitSnapshot, type GitUrl, newDeployKey, parseGitUrl, parseKeyscan, scanHostKeys } from "./git";
import { type ImportInput, type ImportRead, readImport } from "./import";
import { newPendingKey, pendingKey } from "./keys";
import { type Reviewer, reviewSkill, staticFindings } from "./review";
import { fetchServerSkill, readServerIndex, type ServerAuth } from "./server";
import type { FileChange, GitAccount, ImportKind, InstallReviewResponse, Offer, ReviewedFiles, ReviewedOffer, SourceOffers, SourceTest, ImportOffer, InstallReview, InstanceSourceInfo, MarketSkillText, Offered, RefKind, SourceAuth, SourceInput, SourcesPolicy, SourceStatus, SourceType, SourceView, UpdateView } from "../../shared/skill-sources";

export type { FileChange, GitAccount, ImportOffer, InstanceSourceInfo, Offered, SourceAuth, SourceInput, SourcesPolicy, SourceStatus, SourceType, SourceView, UpdateView } from "../../shared/skill-sources";

// Third-party skill sources (T-18): git repos and private servers a workspace follows.
//
// Installing copies every file of the skill into the tenant store, pinned to what was fetched
// (a commit SHA, or a zip's sha256), so a review never fetches and never changes under a
// review. A skill is named <source>/<skill>, so it can never replace a built-in (built-ins
// have bare names), and is saved off. A check (daily, or on demand) fetches again and saves
// what changed as an update; nothing is applied until someone does, and an update goes
// through the same review. Removing a source keeps the skills installed from it.
//
// Sign-in secrets are sealed per tenant as skill-source:<id>, sent only to the source's own
// host (sourceFetch drops them on a redirect elsewhere; git gets them scoped to its URL), and
// never returned or logged. A source whose URL is edited keeps none of it: a new address needs its
// own sign-in, host key and CA. A git source can sign in with a git account the workspace already
// connected instead: its token is read when needed, never copied, and only for that account's host.
//
// Enterprise: an instance admin can offer sources to every org. The main process fetches them
// and keeps the copy (src/enterprise/instance/skill-sources.ts); a worker sees them as read-only
// sources with ids starting "inst-", reads what they offer from main, and never sees the sign-in.

const GIT_AUTH: SourceAuth[] = ["none", "account", "token", "deploy-key"];
const SERVER_AUTH: SourceAuth[] = ["none", "bearer", "basic", "header"];
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SOURCES = 50;
/** Lines a source keeps about what its last fetch left out. */
const MAX_PROBLEMS = 100;
const MAX_SECRET = 16 * 1024;
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

const IMPORT_KINDS: ImportKind[] = ["zip", "folder", "url", "git"];

export interface GitAccounts {
  list(): Promise<GitAccount[]>;
  /** The account's token for one repo on its host (a GitHub App's token is per repo). */
  token(id: string, repo: string): Promise<{ token: string; username?: string }>;
}

/** What a fetch found, pinned. Plain data, so main can hand it to a worker. */
export interface Snapshot {
  pin: string;
  kind: RefKind | null;
  found: Found[];
  errors: string[];
  /** A server's whole-number version per skill ref. */
  versions: Record<string, number>;
  /** What its index.json revoked. Missing on a copy main stored before it was kept. */
  revoked?: Revoked[];
}

/** Enterprise: the instance admin's sources, read from main. */
export interface InstanceSources {
  list(): Promise<InstanceSourceInfo[]>;
  /** Main's stored copy of what the source offers. */
  snapshot(id: string): Promise<Snapshot>;
}

export const INSTANCE_PREFIX = "inst-";
const isInstance = (id: string) => id.startsWith(INSTANCE_PREFIX);

/** Who is adding or editing a source. */
export interface SourceActor {
  name: string;
  /** May approve (policy.manage). */
  admin: boolean;
  /** May lend a connected git account to a source. */
  connectors?: boolean;
}

export interface SourceDeps {
  store: TenantStore;
  /** Connected git accounts a git source may sign in with. */
  accounts?: GitAccounts;
  /** Enterprise: sources the instance admin offers. */
  instance?: InstanceSources;
  fetch?: Fetch;
  run?: Parameters<typeof gitSnapshot>[3]["run"];
  outbound?: OutboundPolicy;
  policy?: { sources: SourcesPolicy; requireApproval: boolean };
  /** The model check of the install review; without one it is skipped. */
  reviewer?: Reviewer;
  /** Enterprise: tells the admins that a skill or source waits for them. Called once per version. */
  onWaiting?: (w: WaitingForApproval) => void;
  now?: () => number;
}

/** Something a non-admin did that an admin has to approve. Names and hosts only: a URL can hold a token. */
export type WaitingForApproval = { by: string; change: "new" | "changed"; host?: string } & ({ kind: "source"; source: string } | { kind: "skill"; skills: string[]; source: string; pin: string });

type Row = typeof import("../../store/schema/sqlite/tenant").skill_sources.$inferSelect;
type InstallRow = typeof import("../../store/schema/sqlite/tenant").skill_installs.$inferSelect;
/** What fetching a source needs from its row. */
export type SourceRow = Pick<Row, "name" | "type" | "url" | "ref" | "subfolder" | "auth" | "auth_user" | "ca" | "host_key">;

export interface FetchDeps {
  fetch?: Fetch;
  outbound: OutboundPolicy;
  run?: Parameters<typeof gitSnapshot>[3]["run"];
}

/** What Browse shows of a found skill: no file text. */
export function offerOf(f: Found, version: number | null): Offer {
  return {
    name: f.skill.name,
    ref: f.skill.ref,
    path: f.path,
    description: f.skill.description,
    licence: f.licence,
    author: f.author,
    // A copy main or a worker stored before publishers were read has none.
    publisher: f.publisher ?? null,
    checksum: f.checksum,
    version,
    // A copy stored before these were read still has its SKILL.md's own.
    category: f.category !== undefined ? f.category : categoryOf(f.skill),
    languages: f.languages ?? f.skill.languages,
    status: f.deprecated ? "deprecated" : "active",
    reason: f.deprecated?.reason ?? null,
    files: Object.entries(f.files)
      .map(([path, text]) => ({ path, bytes: Buffer.byteLength(text) }))
      .sort((x, y) => (x.path === "SKILL.md" ? -1 : y.path === "SKILL.md" ? 1 : x.path.localeCompare(y.path))),
  };
}

/** Everything a fetch found, for Browse: what it offers, then what its index revoked. `source` names the skills. */
export function offersOf(snap: Snapshot, source: string): Offer[] {
  return [...snap.found.map((f) => offerOf(f, snap.versions[f.skill.ref] ?? null)), ...(snap.revoked ?? []).map((r): Offer => ({ ...r, ref: skillRef(source, r.name), status: "revoked", files: [] }))];
}

/** Offers as stored. Those from before categories, languages and statuses were kept have none until the next fetch. */
const storedOffers = (json: string | null): Offer[] => (json ? (JSON.parse(json) as Offer[]).map((o) => ({ ...o, category: o.category ?? null, languages: o.languages ?? [], status: o.status ?? "active", reason: o.reason ?? null })) : []);

/** The account's host matches the repo's: its token goes nowhere else. */
export function accountFits(a: Pick<GitAccount, "host">, g: GitUrl): boolean {
  return a.host.split("/")[0].toLowerCase() === (g.port ? `${g.host}:${g.port}` : g.host).toLowerCase();
}

/** How a fetch signs in: the source's own secret, or a connected account's token. */
interface Sign {
  secret?: string | null;
  account?: { token: string; username?: string };
}

/**
 * Fetches what a source offers now, pinned. `sign` is its secret, or a connected account's
 * token. Stores nothing: both a workspace's sources and main's instance sources use it.
 */
export async function fetchSnapshot(r: SourceRow, sign: Sign, deps: FetchDeps): Promise<Snapshot> {
  const secret = sign.secret ?? undefined;
  if (r.type === "git") {
    const g = parseGitUrl(r.url);
    const auth: GitAuth =
      r.auth === "account" && sign.account
        ? { kind: "token", token: sign.account.token, username: sign.account.username }
        : r.auth === "token" && secret
          ? { kind: "token", token: secret, username: r.auth_user ?? undefined }
          : r.auth === "deploy-key" && secret
            ? { kind: "deploy-key", privateKey: secret, knownHosts: r.host_key ?? null }
            : { kind: "none" };
    const snap = await gitSnapshot(g, r.ref ?? "main", auth, { fetch: deps.fetch, outbound: deps.outbound, run: deps.run });
    const d = discoverSkills(snap.files, { publisher: r.name, subfolder: r.subfolder, raw: snap.raw, skipped: snap.skipped });
    const errors = d.errors.map((e) => `${e.origin}: ${e.message}`);
    return { pin: snap.commit, kind: snap.kind, found: d.skills, errors, versions: {}, revoked: d.revoked };
  }
  const auth = serverAuth(r, secret);
  const idx = await readServerIndex(r.url, auth, deps.fetch);
  const found: Found[] = [];
  const errors: string[] = [];
  const versions: Record<string, number> = {};
  const shared = sharedNames(idx.entries.map((e) => e.entry));
  errors.push(...shared.values());
  const revoked: Revoked[] = [];
  for (const e of idx.entries.slice(0, SKILL_LIMITS.skillsPerSource)) {
    if (shared.has(e.entry.name)) continue;
    if (e.entry.status === "revoked") {
      revoked.push(revokedOf(e.entry));
      errors.push(`${e.entry.name}: revoked by the server${e.entry.reason ? `: ${e.entry.reason}` : ""}`);
      continue;
    }
    try {
      const f = await fetchServerSkill(e, r.url, auth, r.name, deps.fetch);
      found.push(f);
      versions[f.skill.ref] = f.version;
    } catch (err) {
      if (!(err instanceof SourceError)) throw err;
      errors.push(`${e.entry.name}: ${err.message}`);
    }
  }
  return { pin: idx.pin, kind: null, found, errors, versions, revoked };
}

/** Reads one skill of a private server: its index and that skill's zip, not the others'. */
async function fetchOneFromServer(r: SourceRow, sign: Sign, deps: FetchDeps, name: string): Promise<Found> {
  const auth = serverAuth(r, sign.secret ?? undefined);
  const idx = await readServerIndex(r.url, auth, deps.fetch);
  const e = idx.entries.filter((x) => x.entry.name === name && x.entry.status !== "revoked");
  if (e.length !== 1) throw new SourceError(409, `${r.name} doesn't offer "${name}" any more`);
  return fetchServerSkill(e[0], r.url, auth, r.name, deps.fetch);
}

/** Checks a new source's fields; shared with main's instance sources. Returns what to store. */
export async function checkSourceInput(input: SourceInput, opts: { accounts?: GitAccount[]; run?: FetchDeps["run"]; takeKey?: boolean } = {}): Promise<{ row: SourceRow; secret: string | null; publicKey?: string }> {
  const name = checkName(input.name);
  const type = input.type;
  if (type !== "git" && type !== "server") throw new SourceError(400, "type is git or server");
  const auth = (input.auth ?? "none") as SourceAuth;
  const allowed = (type === "git" ? GIT_AUTH : SERVER_AUTH).filter((a) => a !== "account" || opts.accounts);
  if (!allowed.includes(auth)) throw new SourceError(400, `a ${type} source signs in with ${allowed.join(", ")}`);
  let url: string;
  let ref: string | null = null;
  let hostKey: string | null = null;
  let authUser: string | null = input.auth_user?.trim() || null;
  if (type === "git") {
    const g = parseGitUrl(input.url);
    if (g.scheme === "ssh" && auth !== "deploy-key") throw new SourceError(400, "an ssh URL signs in with a deploy key");
    if (g.scheme === "https" && auth === "deploy-key") throw new SourceError(400, "a deploy key needs the repo's ssh URL (git@host:owner/repo.git)");
    url = g.url;
    ref = checkRef(input.ref?.trim() || "main");
    hostKey = checkHostKey(g, input.host_key);
    if (auth === "account") {
      const a = opts.accounts?.find((x) => x.id === authUser);
      if (!a) throw new SourceError(400, "pick one of the workspace's connected git accounts");
      if (!accountFits(a, g)) throw new SourceError(400, `${a.label} is for ${a.host}, not ${g.host}: its token only goes to its own host`);
    } else if (authUser && !/^[A-Za-z0-9._@-]{1,100}$/.test(authUser)) throw new SourceError(400, "the user name isn't valid");
    if (auth !== "token" && auth !== "account") authUser = null;
  } else {
    url = checkSourceUrl(input.url).href;
    if (auth === "header") authUser = checkHeaderName(authUser ?? "");
    if (auth === "basic" && (!authUser || authUser.includes(":") || authUser.length > 200)) throw new SourceError(400, "basic sign-in needs a user name without a colon");
    if (auth !== "header" && auth !== "basic") authUser = null;
  }
  const ca = type === "server" ? checkCa(input.ca) : null;
  let secret = input.secret ?? null;
  if (secret && secret.length > MAX_SECRET) throw new SourceError(400, "the secret is too long");
  let publicKey: string | undefined;
  if (auth === "deploy-key" && !secret && input.key_id) {
    secret = pendingKey(String(input.key_id), opts.takeKey);
    if (!secret) throw new SourceError(410, "that deploy key expired: make a new one and add it to the repo");
  }
  if (auth === "deploy-key" && !secret) ({ privateKey: secret, publicKey } = await newDeployKey({ run: opts.run }));
  if (auth !== "none" && auth !== "account" && !secret) throw new SourceError(400, auth === "basic" ? "enter the password" : "enter the token");
  if (auth === "none" || auth === "account") secret = null;
  const row: SourceRow = { name, type, url, ref, subfolder: type === "git" ? checkSubfolder(input.subfolder) : null, auth, auth_user: authUser, ca, host_key: hostKey };
  return { row, secret, ...(publicKey ? { publicKey } : {}) };
}

const secretName = (id: string) => `skill-source:${id}`;

/** Whether `url` is the address the source already has: scheme, host, port and repo (or index path). */
function sameAddress(r: Pick<Row, "type" | "url">, url: string): boolean {
  return (r.type === "git" ? parseGitUrl(url).url : checkSourceUrl(url).href) === r.url;
}

/** Where a source's content comes from. An edit to it makes it another source: new approval, new pin. */
const PLACE = ["url", "ref", "subfolder"] as const;
/** Who is trusted to answer for that address. */
const TRUST = ["ca", "host_key"] as const;
const EDITABLE = ["name", ...PLACE, ...TRUST, "auth", "auth_user"] as const;
type Editable = (typeof EDITABLE)[number];
const edits = (a: Pick<Row, Editable>, b: Pick<Row, Editable>): Editable[] => EDITABLE.filter((k) => (a[k] ?? null) !== (b[k] ?? null));

/** The source was edited while it was being read: what was read isn't this source's any more. */
class SourceEdited extends SourceError {
  constructor(name: string) {
    super(409, `"${name}" was edited while corev was reading it: try again`);
  }
}

/** What an approval of a source covers: its place, and who answers for it. */
const sourceVersion = (r: Pick<Row, Editable>) => new Bun.CryptoHasher("sha256").update(JSON.stringify([...PLACE, ...TRUST].map((k) => r[k] ?? null))).digest("hex");

/** The version of a skill or source the admins were last told about. */
const toldKey = (subject: string) => `skill-approval-told:${subject}`;
// One at a time, so two installs at once don't both find a version nobody was told about.
let telling: Promise<unknown> = Promise.resolve();

const bool = (v: unknown) => v === 1 || v === true;

/** skills.sources and skills.require_approval for this workspace. */
export async function sourcesPolicy(deps: Pick<SourceDeps, "policy"> = {}): Promise<{ sources: SourcesPolicy; requireApproval: boolean }> {
  if (deps.policy) return deps.policy;
  let sources = SETTINGS["skills.sources"].default as SourcesPolicy;
  let requireApproval = SETTINGS["skills.require_approval"].default === true;
  if (inWorker()) {
    const layers = await policyLayers();
    sources = resolve<SourcesPolicy>(layers, "skills.sources").value;
    requireApproval = resolve<boolean>(layers, "skills.require_approval").value === true;
  }
  // Personal has no approver: nothing waits for one there.
  if (EDITION === "personal") return { sources: sources === "approved" ? "any" : sources, requireApproval: false };
  return { sources, requireApproval };
}

const allowedBy = (policy: SourcesPolicy, approved: boolean) => policy === "any" || (policy === "approved" && approved);

function hostOf(r: Pick<Row, "type" | "url">): string {
  return r.type === "git" ? parseGitUrl(r.url).host : new URL(r.url).host;
}

function checkName(name: string): string {
  const n = String(name ?? "").trim();
  if (!NAME_RE.test(n) || n.length > 39) throw new SourceError(400, "a source's name is kebab-case, up to 39 characters: it becomes the first part of each skill's name (name/skill)");
  if ((RESERVED_PUBLISHERS as readonly string[]).includes(n) || n === DEFAULT_PUBLISHER) throw new SourceError(400, `"${n}" is reserved: pick another name for the source`);
  return n;
}

function checkCa(pem: string | null | undefined): string | null {
  if (!pem?.trim()) return null;
  if (pem.length > 64 * 1024) throw new SourceError(400, "the CA certificate is larger than 64 KB");
  try {
    const cert = new X509Certificate(pem);
    if (!cert.ca) throw new Error("not a CA");
  } catch {
    throw new SourceError(400, "the CA must be a PEM certificate of a certificate authority");
  }
  return pem.trim();
}

function checkSubfolder(sub: string | null | undefined): string | null {
  const s = String(sub ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!s) return null;
  if (s.length > 200 || s.split("/").some((p) => !p || p === "." || p === ".." || !/^[A-Za-z0-9._ -]+$/.test(p))) throw new SourceError(400, "the folder must be a path inside the repo, like tools/skills");
  return s;
}

/** The ssh known_hosts lines someone trusted, checked against the source's host. */
function checkHostKey(g: GitUrl, lines: string | null | undefined): string | null {
  if (g.scheme !== "ssh") return null;
  const keys = parseKeyscan(String(lines ?? ""));
  if (!keys.length) throw new SourceError(400, `trust ${g.host}'s host key first: compare its fingerprint with the one the host publishes`);
  const want = g.port ? `[${g.host}]:${g.port}` : g.host;
  if (keys.some((k) => k.line.split(" ")[0].toLowerCase() !== want)) throw new SourceError(400, `the host key is for another host, not ${want}`);
  return keys.map((k) => k.line).join("\n");
}

// Reviews of what was picked, kept for an hour by tenant, ref and checksum: the review shown
// before saving is the one saved, without asking the model twice. Failed model checks aren't kept.
const REVIEW_TTL_MS = 60 * 60 * 1000;
const reviewCache = new Map<string, { review: InstallReview; at: number }>();

// The text of what was reviewed, for the review to show: kept as long as the review, up to a total
// size (oldest out first). Text that was dropped is fetched again, and shown only if its checksum
// is still the reviewed one.
const TEXT_CACHE_MAX = 32 * 1024 * 1024;
const textCache = new Map<string, { files: Record<string, string>; size: number; at: number }>();

/** Tests: forgets the kept text, as a restarted worker does. */
export const forgetReviewedText = () => textCache.clear();

/** Fetches of a source's text under way, so several readers of one source share a fetch. */
const reading = new Map<string, Promise<Found[]>>();

/** Model checks run this many at a time. */
const REVIEW_CONCURRENCY = 4;

/** When the request that runs the checks gives up (epoch ms). Checks get what's left, so writes land in time. */
export type Deadline = number | undefined;

export class SkillSources {
  constructor(private deps: SourceDeps) {}

  /**
   * Tells the admins about what waits, unless they were told about the same version already.
   * `versions`: skill ref → pin, or source id → sourceVersion. Never fails what raised it.
   */
  private async tell(versions: [string, string][], make: (subjects: string[]) => WaitingForApproval) {
    const { onWaiting, store } = this.deps;
    if (!onWaiting) return;
    const run = async () => {
      const fresh: string[] = [];
      for (const [subject, version] of versions) {
        if ((await store.get<string>(toldKey(subject))) === version) continue;
        await store.set(toldKey(subject), version);
        fresh.push(subject);
      }
      if (fresh.length) onWaiting(make(fresh));
    };
    telling = telling.then(run).catch((e) => console.error("[skills] approval alert:", (e as Error).message));
    await telling;
  }

  /** Once approved, the same version waiting again is news again. */
  private async untell(subject: string) {
    if (this.deps.onWaiting) await this.deps.store.delete(toldKey(subject));
  }

  private async cachedReview(ref: string, f: Pick<Found, "files" | "checksum">, deadline?: Deadline): Promise<InstallReview> {
    const key = `${this.deps.store.id}\u0000${ref}\u0000${f.checksum}\u0000${this.deps.reviewer ? "model" : "static"}`;
    const now = this.now();
    for (const [k, v] of reviewCache) if (now - v.at > REVIEW_TTL_MS) reviewCache.delete(k);
    const hit = reviewCache.get(key);
    if (hit) return hit.review;
    const review = await reviewSkill({ name: ref, files: f.files }, this.deps.reviewer, { timeoutMs: deadline === undefined ? undefined : deadline - Date.now() });
    if (review.model.state !== "failed") reviewCache.set(key, { review, at: now });
    return review;
  }

  /** Reviews skills REVIEW_CONCURRENCY at a time, in the order given. */
  private async reviewMany(items: { ref: string; f: Pick<Found, "files" | "checksum"> }[], deadline?: Deadline): Promise<InstallReview[]> {
    const out: InstallReview[] = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await this.cachedReview(items[i].ref, items[i].f, deadline);
      }
    };
    await Promise.all(Array.from({ length: Math.min(REVIEW_CONCURRENCY, items.length) }, worker));
    return out;
  }

  private textKey = (ref: string, checksum: string) => `${this.deps.store.id}\u0000${ref}\u0000${checksum}`;

  private textSize = () => [...textCache.values()].reduce((n, v) => n + v.size, 0);

  /** Keeps the text of skills nobody asked for yet but that came with a fetch, only while there's room. */
  private keepSpare(found: Found[]) {
    let room = TEXT_CACHE_MAX - this.textSize();
    for (const f of found) {
      const size = Object.values(f.files).reduce((n, t) => n + t.length, 0);
      const key = this.textKey(f.skill.ref, f.checksum);
      if (size > room || textCache.has(key)) continue;
      textCache.set(key, { files: f.files, size, at: this.now() });
      room -= size;
    }
  }

  /** Keeps the text of what a review is about to show. */
  private keepText(picked: Found[]) {
    const now = this.now();
    for (const f of picked) {
      const key = this.textKey(f.skill.ref, f.checksum);
      textCache.delete(key); // back in as the newest
      textCache.set(key, { files: f.files, size: Object.values(f.files).reduce((n, t) => n + t.length, 0), at: now });
    }
    let total = this.textSize();
    for (const [k, v] of textCache) {
      if (total <= TEXT_CACHE_MAX && now - v.at <= REVIEW_TTL_MS) continue;
      textCache.delete(k);
      total -= v.size;
    }
  }

  /** The text of the skill whose checksum was reviewed: the kept copy, else `read` again and compared. */
  private async textOf(ref: string, checksum: string, read: () => Promise<Found>): Promise<ReviewedFiles> {
    const kept = textCache.get(this.textKey(ref, checksum));
    let files = kept && this.now() - kept.at <= REVIEW_TTL_MS ? kept.files : null;
    if (!files) {
      const f = await read();
      if (f.checksum !== checksum) throw new SourceError(409, `"${ref}" changed since the review: review it again`);
      this.keepText([f]);
      files = f.files;
    }
    return { checksum, files: listFiles(files) };
  }

  /** Every file of a skill picked from a source, as text, for the checksum its review showed. */
  async reviewText(id: string, name: string, checksum: string): Promise<ReviewedFiles> {
    const r = await this.row(id);
    await this.assertAllowed(r);
    return this.textOf(skillRef(r.name, name), checksum, async () => this.pick(await this.snapshot(r), r.name, [name])[0]);
  }

  /**
   * One skill's text for its page in the marketplace, for the checksum the page shows: what installing or
   * updating would save, or the copy that's installed. Any member may read it, so it serves only a checksum
   * the workspace already lists, from the copies corev holds first, and never changes what is installed.
   */
  async marketText(id: string, name: string, checksum: string): Promise<MarketSkillText> {
    const r = await this.row(id);
    const ref = skillRef(r.name, name);
    const answer = (from: MarketSkillText["from"], files: Record<string, string>): MarketSkillText => ({ checksum, from, files: listFiles(files), facts: factsOf(files["SKILL.md"]) });
    // A stored copy counts only while it still is what the checksum says: an installed skill can be edited here.
    const is = (files: Record<string, string>) => skillChecksum(files) === checksum;

    const { db, t } = this.o;
    const [u] = await db.select().from(t.skill_updates).where(eq(t.skill_updates.ref, ref));
    if (u?.checksum === checksum) {
      const files = { "SKILL.md": u.text, ...(JSON.parse(u.files).files as Record<string, string>) };
      if (is(files)) return answer("update", files);
    }
    if ((await this.installs()).get(ref)?.checksum === checksum) {
      const files = await new SkillStore(this.deps.store).files(ref);
      if (is(files)) return answer("installed", files);
    }

    await this.assertAllowed(r);
    const offers = isInstance(id) ? ((await this.instanceList()).find((i) => i.id === id)?.offers ?? []) : storedOffers(r.offers);
    // Asked for first, so a page left open, or a made-up checksum, never starts a fetch.
    if (!offers.some((o) => o.ref === ref && o.checksum === checksum && o.status !== "revoked")) throw new SourceError(409, `"${ref}" changed at its source: open it again`);
    const kept = textCache.get(this.textKey(ref, checksum));
    if (kept && this.now() - kept.at <= REVIEW_TTL_MS) return answer("source", kept.files);
    const found = await this.readText(r, name);
    const f = found.find((x) => x.skill.ref === ref);
    if (f?.checksum !== checksum) throw new SourceError(409, `"${ref}" changed at its source since corev last checked it`);
    this.keepText([f]);
    this.keepSpare(found);
    return answer("source", f.files);
  }

  /** Fetches a source to show a skill's text: the whole commit from git, only that skill from a server. */
  private readText(r: Row, name: string): Promise<Found[]> {
    const one = r.type === "server" && !isInstance(r.id);
    const key = JSON.stringify([this.deps.store.id, r.id, r.updated_at, one ? name : null]);
    let p = reading.get(key);
    if (!p) {
      p = (one ? this.fetching(r, (sign, deps) => fetchOneFromServer(r, sign, deps, name)).then((f) => [f]) : this.snapshot(r).then((s) => s.found)).finally(() => reading.delete(key));
      reading.set(key, p);
    }
    return p;
  }

  /** The same for a skill picked from an import. */
  async importText(input: ImportInput, name: string, checksum: string): Promise<ReviewedFiles> {
    await this.assertImportAllowed();
    return this.textOf(name, checksum, async () => {
      const read = await this.readAny(input);
      return this.pick({ pin: read.pin, kind: null, found: read.found, errors: [], versions: {} }, read.label, [name])[0];
    });
  }

  /** Who may add or edit a source, and with what sign-in. */
  private async assertMayAdd(input: SourceInput, actor: SourceActor) {
    const policy = await sourcesPolicy(this.deps);
    if (policy.sources === "marketplace") throw new SourceError(403, "skills.sources allows the marketplace only: an admin can change it in Policies");
    // Lending a connected account to a source is for whoever manages the git connectors.
    if (input.auth === "account" && actor.connectors === false) throw new SourceError(403, "only people who manage git connectors can use a connected account for a source");
    return policy;
  }

  /**
   * An edit of a saved source as a whole input. What it leaves out is kept (the sign-in, the ssh
   * host key, the CA), but only for the address it was given for: at a new one it has to be given again.
   */
  private async edited(r: Row, input: SourceInput): Promise<SourceInput> {
    if (input.type && input.type !== r.type) throw new SourceError(400, "a source keeps its type: remove it and add the other one");
    const same = sameAddress(r, input.url);
    const auth = input.auth ?? "none";
    const signsIn = auth !== "none" && auth !== "account";
    let secret = input.secret || null;
    if (signsIn && !secret && !input.key_id) {
      if (same && auth === r.auth) secret = (await this.deps.store.secret(secretName(r.id))) ?? null;
      if (!secret) {
        const what = auth === "deploy-key" ? "make a new deploy key and add it to the repo" : "enter the sign-in again";
        throw new SourceError(400, same ? what.replace(" again", "") : `the URL changed, and the saved sign-in stays with the old one: ${what}`);
      }
    }
    return { ...input, type: r.type as SourceType, secret, host_key: input.host_key || (same ? r.host_key : null), ca: input.ca === undefined ? (same ? r.ca : null) : input.ca };
  }

  /** Fetches a source that isn't saved yet, or an edit (`id`) that isn't, to show what it offers. Stores nothing. */
  async test(given: SourceInput, actor: SourceActor, id?: string): Promise<SourceTest> {
    await this.assertMayAdd(given, actor);
    const input = id ? await this.edited(await this.ownRow(id), given) : given;
    if (input.auth === "deploy-key" && !input.secret && !input.key_id) throw new SourceError(400, "make a deploy key and add it to the repo, then test");
    const accounts = this.deps.accounts ? await this.deps.accounts.list() : undefined;
    const { row, secret } = await checkSourceInput(input, { accounts, run: this.deps.run });
    const deps = { fetch: this.deps.fetch, outbound: await this.outbound(), run: this.deps.run };
    const sign = row.auth === "account" ? { account: await this.deps.accounts!.token(row.auth_user!, parseGitUrl(row.url).path) } : { secret };
    const snap = await fetchSnapshot(row, sign, deps);
    return { pin: snap.pin, ref_kind: snap.kind, skills: snap.found.map((f) => f.skill.ref), errors: snap.errors };
  }

  /** A deploy key for a source that isn't saved yet: its public half, and an id for Test and Add. */
  newDeployKey() {
    return newPendingKey({ run: this.deps.run });
  }

  /** What each allowed source offered at its last fetch, for Browse. Fetches nothing. */
  async offers(): Promise<SourceOffers[]> {
    const policy = await sourcesPolicy(this.deps);
    const installs = await this.installs();
    const mark = (o: Offer) => {
      const i = installs.get(o.ref);
      return { ...o, installed: !i ? ("no" as const) : i.checksum === o.checksum ? ("same" as const) : ("different" as const) };
    };
    const out: SourceOffers[] = [];
    for (const r of await this.rows()) {
      if (!allowedBy(policy.sources, bool(r.approved))) continue;
      out.push({ source_id: r.id, source: r.name, pin: r.pin ?? null, offers: storedOffers(r.offers).map(mark) });
    }
    if (policy.sources !== "marketplace") for (const i of await this.instanceList()) out.push({ source_id: i.id, source: i.name, pin: i.pin, offers: i.offers.map(mark) });
    return out;
  }

  /**
   * The install review of skills picked from a source, before anything is saved: static checks
   * and the model check on a fresh fetch. Install with the same pin saves exactly this.
   */
  async review(id: string, names: string[], opts: { deadline?: Deadline } = {}): Promise<InstallReviewResponse> {
    const r = await this.row(id);
    await this.assertAllowed(r);
    const snap = await this.snapshot(r);
    const picked = this.pick(snap, r.name, names);
    const builtins = new Set(builtinSkills().map((b) => b.ref));
    const clash = picked.find((f) => builtins.has(f.skill.ref));
    if (clash) throw new SourceError(409, `"${clash.skill.ref}" would replace a built-in skill`);
    const reviews = await this.reviewMany(picked.map((f) => ({ ref: f.skill.ref, f })), opts.deadline);
    this.keepText(picked);
    const skills: ReviewedOffer[] = picked.map((f, n) => {
      const o = offerOf(f, snap.versions[f.skill.ref] ?? null);
      return { name: o.name, ref: o.ref, path: o.path, version: o.version, licence: o.licence, author: o.author, publisher: o.publisher, checksum: o.checksum, files: o.files, review: reviews[n] };
    });
    return { pin: snap.pin, ref_kind: snap.kind, skills };
  }

  private pick(snap: Snapshot, source: string, names: string[]): Found[] {
    const want = new Set(names.map(String));
    if (!want.size) throw new SourceError(400, "pick the skills to install");
    const picked = snap.found.filter((f) => want.has(f.skill.name));
    const missing = [...want].filter((n) => !picked.some((f) => f.skill.name === n));
    if (missing.length) throw new SourceError(404, `not in ${source} at ${short(snap.pin)}: ${missing.join(", ")}`);
    return picked;
  }

  private get o() {
    return this.deps.store.orm;
  }
  private now() {
    return (this.deps.now ?? Date.now)();
  }
  private async outbound() {
    return this.deps.outbound ?? (await outboundPolicy());
  }

  private async rows(): Promise<Row[]> {
    const { db, t } = this.o;
    return (await db.select().from(t.skill_sources).orderBy(asc(t.skill_sources.name))) as Row[];
  }

  private async row(id: string): Promise<Row> {
    if (isInstance(id)) {
      const i = (await this.instanceList()).find((x) => x.id === id);
      if (!i) throw new SourceError(404, `no skill source "${String(id).slice(0, 64)}"`);
      // A row-shaped view: approved by the instance admin, with no sign-in here.
      return { id: i.id, name: i.name, type: i.type, url: i.url, ref: i.ref, subfolder: i.subfolder, auth: "none", auth_user: null, ca: null, host_key: null, approved: 1, pin: i.pin, ref_kind: i.ref_kind, checked_at: null, check_error: null, created_at: i.created_at, created_by: null, updated_at: i.created_at } as Row;
    }
    const { db, t } = this.o;
    const [r] = await db.select().from(t.skill_sources).where(eq(t.skill_sources.id, id));
    if (!r) throw new SourceError(404, `no skill source "${String(id).slice(0, 64)}"`);
    return r as Row;
  }

  /** A source this workspace may change: an instance source belongs to the instance admin. */
  private async ownRow(id: string): Promise<Row> {
    if (isInstance(id)) throw new SourceError(403, "an instance source belongs to the instance admin: it can't be changed here");
    return this.row(id);
  }

  /** Throws when the source was edited since `r` was read, so nothing read from one address is saved for another. */
  private async assertUnedited(r: Row) {
    if (!isInstance(r.id) && edits(r, await this.row(r.id)).length) throw new SourceEdited(r.name);
  }

  async list(): Promise<SourceView[]> {
    const policy = await sourcesPolicy(this.deps);
    const { db, t } = this.o;
    const installs = await db.select({ ref: t.skill_installs.ref, source_id: t.skill_installs.source_id }).from(t.skill_installs);
    const updates = new Set((await db.select({ ref: t.skill_updates.ref }).from(t.skill_updates)).map((u) => u.ref));
    const out: SourceView[] = [];
    const count = (id: string) => {
      const mine = installs.filter((i) => i.source_id === id);
      return [mine.length, mine.filter((i) => updates.has(i.ref)).length] as const;
    };
    for (const r of await this.rows()) out.push(this.view(r, policy.sources, await this.deps.store.hasSecret(secretName(r.id)), ...count(r.id)));
    for (const i of await this.instanceList()) {
      const [n, u] = count(i.id);
      out.push({
        id: i.id,
        scope: "instance",
        name: i.name,
        type: i.type,
        url: i.url,
        host: hostOf(i),
        ref: i.ref,
        subfolder: i.subfolder,
        auth: "none",
        auth_user: null,
        has_secret: i.signed_in,
        ca: false,
        host_keys: [],
        approved: true,
        allowed: policy.sources !== "marketplace",
        pin: i.pin,
        ref_kind: i.ref_kind,
        status: i.status,
        problems: i.errors.slice(0, MAX_PROBLEMS),
        installed: n,
        updates: u,
        created_at: i.created_at,
        created_by: null,
      });
    }
    return out;
  }

  /** The instance's sources; none outside Enterprise or when main can't say. */
  private async instanceList(): Promise<InstanceSourceInfo[]> {
    if (!this.deps.instance) return [];
    return (await this.deps.instance.list()).map((i) => ({ ...i, id: i.id.startsWith(INSTANCE_PREFIX) ? i.id : INSTANCE_PREFIX + i.id }));
  }

  async get(id: string): Promise<SourceView> {
    return (await this.list()).find((s) => s.id === id) ?? (await this.row(id), null as never);
  }

  private view(r: Row, policy: SourcesPolicy, hasSecret: boolean, installed: number, updates: number): SourceView {
    const status: SourceStatus = !r.checked_at ? { state: "unchecked" } : r.check_error ? { state: "error", at: r.checked_at, error: r.check_error } : { state: "ok", at: r.checked_at };
    return {
      id: r.id,
      scope: "workspace",
      name: r.name,
      type: r.type as SourceType,
      url: r.url,
      host: hostOf(r),
      ref: r.ref ?? null,
      subfolder: r.subfolder ?? null,
      auth: r.auth as SourceAuth,
      auth_user: r.auth_user ?? null,
      has_secret: hasSecret,
      ca: !!r.ca,
      host_keys: parseKeyscan(r.host_key ?? "").map((k) => ({ type: k.type, fingerprint: k.fingerprint })),
      approved: bool(r.approved),
      allowed: allowedBy(policy, bool(r.approved)),
      pin: r.pin ?? null,
      ref_kind: (r.ref_kind as RefKind | null) ?? null,
      status,
      problems: r.problems ? (JSON.parse(r.problems) as string[]) : [],
      installed,
      updates,
      created_at: r.created_at,
      created_by: r.created_by ?? null,
    };
  }

  /** ssh only: the host's keys, for someone to compare before trusting one. */
  async hostKeys(url: string) {
    const g = parseGitUrl(url);
    if (g.scheme !== "ssh") throw new SourceError(400, "host keys are for ssh URLs");
    return (await scanHostKeys(g, { outbound: await this.outbound(), run: this.deps.run })).map((k) => ({ ...k }));
  }

  /**
   * Adds a source. Under skills.sources "approved" it waits for an admin (approve); under
   * "marketplace" none can be added. A deploy key is made here when none is given: its public
   * half comes back once, to add to the repo. Nothing is fetched until a check or a preview.
   */
  async add(input: SourceInput, actor: SourceActor): Promise<{ source: SourceView; public_key?: string }> {
    const policy = await this.assertMayAdd(input, actor);
    const accounts = this.deps.accounts ? await this.deps.accounts.list() : undefined;
    const { row: checked, secret, publicKey } = await checkSourceInput(input, { accounts, run: this.deps.run, takeKey: true });
    const { name, type } = checked;
    if ((await this.rows()).length >= MAX_SOURCES) throw new SourceError(400, `a workspace can follow up to ${MAX_SOURCES} sources`);
    await this.assertNameFree(name);
    const id = randomBytes(8).toString("hex");
    const now = this.now();
    const row = {
      id,
      ...checked,
      // An admin's own source needs no second approval.
      approved: policy.sources === "any" || actor.admin ? 1 : 0,
      created_at: now,
      created_by: actor.name,
      updated_at: now,
    };
    await this.o.tx(async (db) => {
      await db.insert(this.o.t.skill_sources).values(row);
      if (secret) await this.deps.store.setSecret(secretName(id), secret, db);
    });
    // The audit names the source and its sign-in kind, never the secret.
    await this.deps.store.audit({ actor: actor.name, action: "skill_source.add", target: name, detail: { type, host: hostOf(row), auth: row.auth, approved: !!row.approved } });
    if (!row.approved) await this.tell([[id, sourceVersion(row)]], () => ({ kind: "source", source: name, host: hostOf(row), by: actor.name, change: "new" }));
    // Fetch once now, so Browse lists its skills. Not a source waiting for approval (nothing is
    // fetched before an admin approves it), nor one whose deploy key was made just now.
    if (!publicKey && allowedBy(policy.sources, !!row.approved)) await this.firstCheck(id);
    return { source: await this.get(id), ...(publicKey ? { public_key: publicKey } : {}) };
  }

  private async assertNameFree(name: string) {
    if ((await this.instanceList()).some((i) => i.name === name)) throw new SourceError(409, `"${name}" is an instance source's name: pick another`);
    if ((await this.rows()).some((r) => r.name === name)) throw new SourceError(409, `a source named "${name}" already exists`);
  }

  /**
   * Edits a source: its name, address, ref, folder, sign-in or CA; the same rules as add. Installed
   * skills keep their text and pin: what's different now is an update to review.
   *
   * - A new URL never gets the old sign-in, host key or CA (`edited`).
   * - Under skills.sources "approved", a change of place or of who is trusted to answer for it sends
   *   the source back for approval, unless an admin makes it. An admin's edit approves nothing by itself.
   * - The name can't change while skills are installed from it: it is the first part of theirs.
   */
  async update(id: string, given: SourceInput, actor: SourceActor, opts: { deadline?: Deadline } = {}): Promise<{ source: SourceView }> {
    const policy = await this.assertMayAdd(given, actor);
    const r = await this.ownRow(id);
    const name = checkName(given.name);
    const { t } = this.o;
    const assertNoneInstalled = async (db: OrmDb) => {
      const n = (await db.select({ ref: t.skill_installs.ref }).from(t.skill_installs).where(eq(t.skill_installs.source_id, id))).length;
      if (n) throw new SourceError(409, `"${r.name}" can't be renamed while skills from it are installed (${n}): they're named ${r.name}/…, so uninstall them first`);
    };
    if (name !== r.name) {
      await assertNoneInstalled(this.o.db);
      await this.assertNameFree(name);
    }
    const accounts = this.deps.accounts ? await this.deps.accounts.list() : undefined;
    const input = await this.edited(r, given);
    const { row: next, secret } = await checkSourceInput(input, { accounts, run: this.deps.run, takeKey: true });
    const changed = edits(r, next);
    const newSecret = !!(given.secret || given.key_id) && !!secret;
    if (!changed.length && !newSecret) return { source: await this.get(id) };
    const has = (keys: readonly Editable[]) => keys.some((k) => changed.includes(k));
    const elsewhere = has(PLACE);
    const approved = policy.sources === "approved" && !actor.admin && (elsewhere || has(TRUST)) ? 0 : r.approved;
    await this.o.tx(async (db) => {
      if (name !== r.name) await assertNoneInstalled(db);
      await db
        .update(t.skill_sources)
        // What it offered was under the old name or from the old place.
        .set({ ...next, approved, checked_at: null, check_error: null, ...(elsewhere || name !== r.name ? { offers: null, problems: null } : {}), ...(elsewhere ? { pin: null, ref_kind: null } : {}), updated_at: this.now() })
        .where(eq(t.skill_sources.id, id));
      // An update found at the old place isn't this source's any more: the next check finds the new ones.
      if (elsewhere) await db.delete(t.skill_updates).where(inArray(t.skill_updates.ref, db.select({ ref: t.skill_installs.ref }).from(t.skill_installs).where(eq(t.skill_installs.source_id, id))));
      await this.deps.store.setSecret(secretName(id), secret, db);
    });
    const detail = { changed: [...changed, ...(newSecret ? ["secret"] : [])], ...(name !== r.name ? { was: r.name } : {}), host: hostOf(next), auth: next.auth, approved: bool(approved) };
    await this.deps.store.audit({ actor: actor.name, action: "skill_source.update", target: name, detail });
    if (!approved && policy.sources === "approved" && !actor.admin) {
      await this.tell([[id, sourceVersion(next)]], () => ({ kind: "source", source: name, host: hostOf(next), by: actor.name, change: "changed" }));
    }
    if (allowedBy(policy.sources, bool(approved))) {
      // The edit is saved: a source that can't be read now says so in its status.
      await this.check(id, actor.name, opts).catch((e) => (e instanceof SourceEdited ? undefined : this.recordCheck(id, { error: (e as Error).message })));
    }
    return { source: await this.get(id) };
  }

  /** Reads a source for the first time. A failure is recorded as its status, not thrown. */
  private async firstCheck(id: string): Promise<void> {
    try {
      const snap = await this.snapshot(await this.row(id));
      await this.recordCheck(id, { pin: snap.pin, kind: snap.kind });
    } catch (e) {
      if (!(e instanceof SourceEdited)) await this.recordCheck(id, { error: (e as Error).message });
    }
  }

  /** Removes a source and its secret. Skills installed from it stay, with no source to update from. */
  async remove(id: string, actor: string): Promise<void> {
    if (isInstance(id)) throw new SourceError(403, "an instance source belongs to the instance admin: it can't be removed here");
    const r = await this.row(id);
    const { t } = this.o;
    await this.o.tx(async (db) => {
      await db.update(t.skill_installs).set({ source_id: null }).where(eq(t.skill_installs.source_id, id));
      await db.delete(t.skill_sources).where(eq(t.skill_sources.id, id));
      await this.deps.store.setSecret(secretName(id), null, db);
    });
    await this.untell(id);
    await this.deps.store.audit({ actor, action: "skill_source.remove", target: r.name });
  }

  /**
   * Lets the source be used, and fetches it if nothing has yet, so Browse lists its skills at once.
   * `seen` is the address the admin was shown: one edited since is refused, not approved unseen.
   */
  async approve(id: string, actor: string, seen?: Pick<SourceView, (typeof PLACE)[number]>): Promise<SourceView> {
    if (isInstance(id)) throw new SourceError(400, "an instance source needs no approval");
    const r = await this.row(id);
    const { db, t } = this.o;
    const asSeen = !seen || PLACE.every((k) => (seen[k] ?? null) === (r[k] ?? null));
    const done = asSeen && (await db.update(t.skill_sources).set({ approved: 1, updated_at: this.now() }).where(and(eq(t.skill_sources.id, id), eq(t.skill_sources.updated_at, r.updated_at))).returning({ id: t.skill_sources.id }));
    if (!done || !done.length) throw new SourceError(409, `"${r.name}" was edited since you opened this page: look at it again, then approve it`);
    await this.untell(id);
    await this.deps.store.audit({ actor, action: "skill_source.approve", target: r.name });
    if (!r.checked_at && allowedBy((await sourcesPolicy(this.deps)).sources, true)) await this.firstCheck(id);
    return this.get(id);
  }

  private async assertAllowed(r: Row) {
    const policy = await sourcesPolicy(this.deps);
    if (!allowedBy(policy.sources, bool(r.approved))) {
      throw new SourceError(403, policy.sources === "marketplace" ? "skills.sources allows the marketplace only" : `"${r.name}" waits for an admin to approve it`);
    }
  }

  /** What the source offers now, pinned. Never stores anything. An instance source's comes from main. */
  private async snapshot(r: Row): Promise<Snapshot> {
    if (isInstance(r.id)) {
      if (!this.deps.instance) throw new SourceError(404, "instance sources are an Enterprise feature");
      return this.deps.instance.snapshot(r.id.slice(INSTANCE_PREFIX.length));
    }
    const snap = await this.fetching(r, (sign, deps) => fetchSnapshot(r, sign, deps));
    // Browse and Sources show these until the next fetch.
    const offers = JSON.stringify(offersOf(snap, r.name));
    await this.o.db.update(this.o.t.skill_sources).set({ offers, problems: JSON.stringify(snap.errors.slice(0, MAX_PROBLEMS)) }).where(eq(this.o.t.skill_sources.id, r.id));
    return snap;
  }

  /** Runs a fetch of the source with its sign-in, and drops the result if the source was edited meanwhile. */
  private async fetching<T>(r: Row, fetch: (sign: Sign, deps: FetchDeps) => Promise<T>): Promise<T> {
    const deps = { fetch: this.deps.fetch, outbound: await this.outbound(), run: this.deps.run };
    const sign = r.auth === "account" ? { account: await this.accountToken(r) } : { secret: await this.deps.store.secret(secretName(r.id)) };
    // Read after the row, the secret may already be an edited source's: it must not go to the old address.
    await this.assertUnedited(r);
    const out = await fetch(sign, deps).catch(async (e) => {
      await this.assertUnedited(r); // the old address's error isn't the edited source's
      throw e;
    });
    await this.assertUnedited(r);
    return out;
  }

  /** The connected account's token, after checking it still exists and is for the repo's host. */
  private async accountToken(r: Row): Promise<{ token: string; username?: string }> {
    const g = parseGitUrl(r.url);
    const a = (this.deps.accounts ? await this.deps.accounts.list() : []).find((x) => x.id === r.auth_user);
    if (!a) throw new SourceError(409, `the git account "${r.auth_user}" isn't connected any more: connect it again, or edit the source's sign-in`);
    if (!accountFits(a, g)) throw new SourceError(409, `${a.label} is for ${a.host} now, not ${g.host}`);
    return this.deps.accounts!.token(a.id, g.path);
  }

  /** What the source offers, each with how it compares to the installed copy. */
  async preview(id: string): Promise<{ pin: string; ref_kind: RefKind | null; skills: Offered[]; errors: string[] }> {
    const r = await this.row(id);
    await this.assertAllowed(r);
    const snap = await this.snapshot(r);
    const installs = await this.installs();
    return {
      pin: snap.pin,
      ref_kind: snap.kind,
      errors: snap.errors,
      skills: snap.found.map((f) => {
        const i = installs.get(f.skill.ref);
        return {
          name: f.skill.name,
          ref: f.skill.ref,
          path: f.path,
          description: f.skill.description,
          licence: f.licence,
          author: f.author,
          publisher: f.publisher ?? null,
          checksum: f.checksum,
          version: snap.versions[f.skill.ref] ?? null,
          installed: !i ? "no" : i.checksum === f.checksum ? "same" : "different",
          findings: staticFindings(f),
        };
      }),
    };
  }

  private async installs() {
    const { db, t } = this.o;
    return new Map((await db.select().from(t.skill_installs)).map((i) => [i.ref, i]));
  }

  /**
   * Installs skills from a source, by name, from a fresh fetch. Each is stored whole, pinned,
   * and saved off; under skills.require_approval it stays off until an admin approves it.
   */
  async install(id: string, names: string[], actor: { name: string; admin: boolean }, opts: { pin?: string; deadline?: Deadline } = {}): Promise<{ installed: string[]; pin: string; reviews: Record<string, InstallReview> }> {
    const r = await this.row(id);
    await this.assertAllowed(r);
    const snap = await this.snapshot(r);
    if (opts.pin && opts.pin !== snap.pin) throw new SourceError(409, `${r.name} changed since the review (${short(opts.pin)} → ${short(snap.pin)}): review it again`);
    const picked = this.pick(snap, r.name, names);
    const policy = await sourcesPolicy(this.deps);
    const builtins = new Set(builtinSkills().map((b) => b.ref));
    const installed: string[] = [];
    const reviews: Record<string, InstallReview> = {};
    // A source's skills are named source/skill: they can't take a built-in's bare name.
    const clash = picked.find((f) => builtins.has(f.skill.ref));
    if (clash) throw new SourceError(409, `"${clash.skill.ref}" would replace a built-in skill`);
    const checked = await this.reviewMany(picked.map((f) => ({ ref: f.skill.ref, f })), opts.deadline);
    await this.assertUnedited(r);
    for (const [n, f] of picked.entries()) {
      const review = checked[n];
      await this.write(f.skill.ref, f, { source_id: r.id, kind: r.type, pin: snap.pin, version: snap.versions[f.skill.ref] ?? f.skill.version ?? 1, approved: !policy.requireApproval || actor.admin, by: actor.name, review });
      installed.push(f.skill.ref);
      reviews[f.skill.ref] = review;
    }
    await this.recordCheck(r.id, { pin: snap.pin, kind: snap.kind });
    await this.deps.store.audit({ actor: actor.name, action: "skill.install", target: r.name, detail: { skills: installed, pin: snap.pin, model_check: Object.fromEntries(Object.entries(reviews).map(([k, v]) => [k, v.model.state])) } });
    if (policy.requireApproval && !actor.admin) {
      await this.tell(installed.map((ref) => [ref, snap.pin]), (skills) => ({ kind: "skill", skills, source: r.name, host: hostOf(r), pin: snap.pin, by: actor.name, change: "new" }));
    }
    return { installed, pin: snap.pin, reviews };
  }

  /** Stores one skill's files, install row and state (off). Replaces an earlier copy of the same ref. */
  private async write(ref: string, f: Pick<Found, "files" | "checksum" | "licence" | "author" | "path">, m: { source_id: string | null; kind: string; pin: string; version: number; approved: boolean; by: string; review: InstallReview; keepEnabled?: boolean }) {
    const skills = new SkillStore(this.deps.store);
    const prev = (await skills.states()).get(ref);
    const { t } = this.o;
    const now = this.now();
    const text = f.files["SKILL.md"];
    if (typeof text !== "string") throw new SourceError(422, `${ref}: no SKILL.md`);
    // New installs are off. An update keeps the workspace's choice only when no approval is needed.
    const enabled = m.keepEnabled && m.approved ? (prev?.enabled ?? false) : false;
    // Off before the new text is in: a review starting now, or corev stopping halfway, must not run it.
    if (!enabled && (await skills.get(ref))) await skills.setState(ref, { enabled: false }, m.by);
    await this.o.tx(async (db) => {
      await db
        .insert(t.skills)
        .values({ name: ref, text, origin: "skill", created_at: now, updated_at: now, updated_by: m.by })
        .onConflictDoUpdate({ target: t.skills.name, set: { text, origin: "skill", updated_at: now, updated_by: m.by } });
      await db.delete(t.skill_files).where(eq(t.skill_files.skill, ref));
      const rows = Object.entries(f.files)
        .filter(([p]) => p !== "SKILL.md")
        .map(([path, text]) => ({ skill: ref, path, text }));
      if (rows.length) await db.insert(t.skill_files).values(rows);
      const install = { ref, source_id: m.source_id, kind: m.kind, path: f.path, pin: m.pin, checksum: f.checksum, version: m.version, licence: f.licence, author: f.author, approved_pin: m.approved ? m.pin : null, review: JSON.stringify(m.review), installed_at: now, installed_by: m.by };
      const { ref: _r, ...set } = install;
      await db.insert(t.skill_installs).values(install).onConflictDoUpdate({ target: t.skill_installs.ref, set });
      await db.delete(t.skill_updates).where(eq(t.skill_updates.ref, ref));
    });
    await skills.setState(ref, { source: "source", installed: true, enabled }, m.by);
    if (m.approved) await this.untell(ref);
  }

  private async recordCheck(id: string, r: { pin?: string; kind?: RefKind | null; error?: string }) {
    if (isInstance(id)) return; // main keeps an instance source's state
    const { db, t } = this.o;
    const now = this.now();
    await db
      .update(t.skill_sources)
      .set(r.error ? { checked_at: now, check_error: r.error.slice(0, 500), updated_at: now } : { checked_at: now, check_error: null, pin: r.pin ?? null, ref_kind: r.kind ?? null, updated_at: now })
      .where(eq(t.skill_sources.id, id));
  }

  /**
   * Fetches a source again and saves each installed skill that changed as an update (whole, so
   * its review and diff never fetch). Nothing is applied. A tag that now points at another
   * commit is flagged as moved. An offline source records the error and changes nothing else.
   */
  async check(id: string, actor = "system", opts: { deadline?: Deadline } = {}): Promise<{ pin: string | null; updates: string[]; moved: { tag: string; was: string; now: string } | null; error?: string }> {
    const r = await this.row(id);
    await this.assertAllowed(r);
    let snap;
    try {
      snap = await this.snapshot(r);
    } catch (e) {
      if (!(e instanceof HttpError) || e instanceof SourceEdited) throw e;
      await this.recordCheck(id, { error: e.message });
      return { pin: r.pin ?? null, updates: [], moved: null, error: e.message };
    }
    const moved = r.type === "git" && r.ref_kind === "tag" && snap.kind === "tag" && r.pin && r.pin !== snap.pin ? { tag: r.ref!, was: r.pin, now: snap.pin } : null;
    const { db, t } = this.o;
    const mine = (await db.select().from(t.skill_installs).where(eq(t.skill_installs.source_id, id))) as (typeof t.skill_installs.$inferSelect)[];
    const updates: string[] = [];
    // First what changed and needs a review, then the reviews (a few at a time), then the writes.
    const fresh: { i: (typeof mine)[number]; f: Found }[] = [];
    for (const i of mine) {
      const f = snap.found.find((x) => x.skill.ref === i.ref);
      if (!f || f.checksum === i.checksum) {
        await db.delete(t.skill_updates).where(eq(t.skill_updates.ref, i.ref));
        continue;
      }
      // The same update found again keeps its review: a daily check doesn't ask the model twice.
      const [known] = await db.select().from(t.skill_updates).where(eq(t.skill_updates.ref, i.ref));
      if (known && known.checksum === f.checksum && known.pin === snap.pin) {
        updates.push(i.ref);
        continue;
      }
      fresh.push({ i, f });
    }
    const reviews = await this.reviewMany(fresh.map(({ i, f }) => ({ ref: i.ref, f })), opts.deadline);
    await this.assertUnedited(r);
    for (const [n, { i, f }] of fresh.entries()) {
      const { "SKILL.md": text, ...files } = f.files;
      const review = flagPublisher(reviews[n], i.path ?? "", f.path);
      const u = {
        ref: i.ref,
        pin: snap.pin,
        checksum: f.checksum,
        version: snap.versions[f.skill.ref] ?? f.skill.version ?? i.version + 1,
        text,
        files: JSON.stringify({ files, path: f.path, licence: f.licence, author: f.author }),
        moved: moved ? JSON.stringify(moved) : null,
        review: JSON.stringify(review),
        found_at: this.now(),
      };
      const { ref: _r, ...set } = u;
      await db.insert(t.skill_updates).values(u).onConflictDoUpdate({ target: t.skill_updates.ref, set });
      updates.push(i.ref);
    }
    await this.recordCheck(id, { pin: snap.pin, kind: snap.kind });
    if (updates.length || moved) await this.deps.store.audit({ actor, action: "skill_source.check", target: r.name, detail: { pin: snap.pin, updates, moved } });
    return { pin: snap.pin, updates, moved };
  }

  /** Sources not checked for a day, for the daily check. */
  async due(): Promise<string[]> {
    const policy = await sourcesPolicy(this.deps);
    const now = this.now();
    const own = (await this.rows()).filter((r) => allowedBy(policy.sources, bool(r.approved)) && (!r.checked_at || now - r.checked_at >= CHECK_EVERY_MS)).map((r) => r.id);
    // An instance source is only read from main's copy: cheap, so it's checked every tick.
    const instance = policy.sources === "marketplace" ? [] : (await this.instanceList()).map((i) => i.id);
    return [...own, ...instance];
  }

  /** Pending updates, with what changed, read from the stored copies. */
  async updates(): Promise<UpdateView[]> {
    const { db, t } = this.o;
    const ups = await db.select().from(t.skill_updates).orderBy(asc(t.skill_updates.ref));
    if (!ups.length) return [];
    const installs = await this.installs();
    const skills = new SkillStore(this.deps.store);
    const out: UpdateView[] = [];
    for (const u of ups) {
      const i = installs.get(u.ref);
      if (!i) continue;
      const cur = await skills.files(u.ref);
      const next = { "SKILL.md": u.text, ...(JSON.parse(u.files).files as Record<string, string>) };
      out.push({
        ref: u.ref,
        from: { pin: i.pin, version: i.version, checksum: i.checksum },
        to: { pin: u.pin, version: u.version, checksum: u.checksum },
        moved: u.moved ? JSON.parse(u.moved) : null,
        changes: diffFiles(cur, next),
        review: u.review ? JSON.parse(u.review) : null,
        found_at: u.found_at,
      });
    }
    return out;
  }

  /** Applies a saved update. Under skills.require_approval the skill goes off until an admin approves this version. */
  async applyUpdate(ref: string, actor: { name: string; admin: boolean }, opts: { deadline?: Deadline } = {}): Promise<void> {
    const { db, t } = this.o;
    const [u] = await db.select().from(t.skill_updates).where(eq(t.skill_updates.ref, ref));
    if (!u) throw new SourceError(404, `no update for "${ref}"`);
    const i = (await this.installs()).get(ref)!;
    // A source that's gone (removed, or no longer offered by the instance) doesn't block its stored update.
    const r = i.source_id ? await this.row(i.source_id).catch((e) => (e instanceof SourceError && e.status === 404 ? null : Promise.reject(e))) : null;
    if (r) await this.assertAllowed(r);
    const extra = JSON.parse(u.files) as { files: Record<string, string>; path: string; licence: string | null; author: string | null };
    const policy = await sourcesPolicy(this.deps);
    const files = { "SKILL.md": u.text, ...extra.files };
    const review = u.review ? (JSON.parse(u.review) as InstallReview) : await this.cachedReview(ref, { files, checksum: u.checksum }, opts.deadline);
    await this.write(ref, { files, checksum: u.checksum, licence: extra.licence, author: extra.author, path: extra.path }, { source_id: i.source_id, kind: i.kind, pin: u.pin, version: u.version, approved: !policy.requireApproval || actor.admin, by: actor.name, review, keepEnabled: true });
    await this.deps.store.audit({ actor: actor.name, action: "skill.update", target: ref, detail: { from: i.pin, to: u.pin, moved: u.moved ? JSON.parse(u.moved) : null } });
    if (policy.requireApproval && !actor.admin) {
      await this.tell([[ref, u.pin]], (skills) => ({ kind: "skill", skills, source: r?.name ?? ref.split("/")[0], ...(r ? { host: hostOf(r) } : {}), pin: u.pin, by: actor.name, change: "changed" }));
    }
  }

  async dismissUpdate(ref: string, actor: string) {
    const { db, t } = this.o;
    const gone = await db.delete(t.skill_updates).where(eq(t.skill_updates.ref, ref)).returning({ ref: t.skill_updates.ref });
    if (!gone.length) throw new SourceError(404, `no update for "${ref}"`);
    await this.deps.store.audit({ actor, action: "skill.update_dismiss", target: ref });
  }

  /** An admin approves the installed version of a skill (skills.require_approval). */
  async approveSkill(ref: string, actor: string): Promise<void> {
    const { db, t } = this.o;
    const [i] = await db.select().from(t.skill_installs).where(eq(t.skill_installs.ref, ref));
    if (!i) throw new SourceError(404, `"${ref}" isn't an installed third-party skill`);
    await db.update(t.skill_installs).set({ approved_pin: i.pin }).where(eq(t.skill_installs.ref, ref));
    await this.untell(ref);
    await this.deps.store.audit({ actor, action: "skill.approve", target: ref, detail: { pin: i.pin } });
  }

  /** Whether a skill may be turned on: third-party skills under skills.require_approval need the installed version approved. */
  async mayEnable(ref: string): Promise<{ ok: true } | { ok: false; why: string }> {
    const { db, t } = this.o;
    const [i] = await db.select().from(t.skill_installs).where(eq(t.skill_installs.ref, ref));
    if (!i) return { ok: true };
    if (i.source_id && isInstance(i.source_id)) {
      if ((await sourcesPolicy(this.deps)).sources === "marketplace") return { ok: false, why: "skills.sources allows the marketplace only" };
    } else if (i.source_id) {
      const [r] = await db.select().from(t.skill_sources).where(eq(t.skill_sources.id, i.source_id));
      const policy = await sourcesPolicy(this.deps);
      if (r && !allowedBy(policy.sources, bool(r.approved))) return { ok: false, why: `its source "${r.name}" isn't allowed by skills.sources` };
    }
    const policy = await sourcesPolicy(this.deps);
    if (policy.sources === "marketplace" && isImport(i)) return { ok: false, why: "skills.sources allows the marketplace only" };
    if (!versionWaits(i, policy)) return { ok: true };
    return { ok: false, why: policy.requireApproval ? "an admin has to approve this version first (skills.require_approval)" : "imports need an admin's approval (skills.sources)" };
  }

  /** Where each installed third-party skill came from, by ref. */
  async installInfo(refs?: string[]) {
    const { db, t } = this.o;
    const q = db.select().from(t.skill_installs);
    const rows = refs?.length ? await q.where(inArray(t.skill_installs.ref, refs)) : await q;
    const names = new Map([...(await this.rows()), ...(await this.instanceList())].map((r) => [r.id, r.name]));
    const policy = await sourcesPolicy(this.deps);
    return rows.map((i) => ({
      ref: i.ref,
      source: i.source_id ? (names.get(i.source_id) ?? null) : null,
      source_id: i.source_id && names.has(i.source_id) ? i.source_id : null,
      kind: i.kind,
      pin: i.pin,
      checksum: i.checksum,
      installed_at: i.installed_at,
      version: i.version,
      licence: i.licence ?? null,
      author: i.author ?? null,
      approved: !versionWaits(i, policy),
      review: i.review ? (JSON.parse(i.review) as InstallReview) : null,
    }));
  }

  /**
   * Reviews the saved copy (or its waiting update) again. The result is stored only on the copy
   * that was read: if it was replaced while the model ran, nothing is stored and the caller is told.
   */
  async rereview(ref: string, opts: { update?: boolean; deadline?: Deadline } = {}): Promise<InstallReview> {
    const { db, t } = this.o;
    const timeoutMs = opts.deadline === undefined ? undefined : opts.deadline - Date.now();
    const changed = () => new SourceError(409, `"${ref}" changed while it was checked: review it again`);
    if (opts.update) {
      const [u] = await db.select().from(t.skill_updates).where(eq(t.skill_updates.ref, ref));
      if (!u) throw new SourceError(404, `no update for "${ref}"`);
      const next = JSON.parse(u.files) as { files: Record<string, string>; path: string };
      const [i] = await db.select().from(t.skill_installs).where(eq(t.skill_installs.ref, ref));
      const review = flagPublisher(await reviewSkill({ name: ref, files: { "SKILL.md": u.text, ...next.files } }, this.deps.reviewer, { timeoutMs }), i?.path ?? "", next.path);
      const done = await db
        .update(t.skill_updates)
        .set({ review: JSON.stringify(review) })
        .where(and(eq(t.skill_updates.ref, ref), eq(t.skill_updates.checksum, u.checksum), eq(t.skill_updates.pin, u.pin)))
        .returning({ ref: t.skill_updates.ref });
      if (!done.length) throw changed();
      return review;
    }
    const [i] = await db.select().from(t.skill_installs).where(eq(t.skill_installs.ref, ref));
    if (!i) throw new SourceError(404, `"${ref}" isn't an installed third-party skill`);
    const review = await reviewSkill({ name: ref, files: await new SkillStore(this.deps.store).files(ref) }, this.deps.reviewer, { timeoutMs });
    const done = await db
      .update(t.skill_installs)
      .set({ review: JSON.stringify(review) })
      .where(and(eq(t.skill_installs.ref, ref), eq(t.skill_installs.checksum, i.checksum), eq(t.skill_installs.pin, i.pin)))
      .returning({ ref: t.skill_installs.ref });
    if (!done.length) throw changed();
    return review;
  }

  // ---------------------------------------------------------------- one-time imports

  private async assertImportAllowed() {
    const policy = await sourcesPolicy(this.deps);
    if (policy.sources === "marketplace") throw new SourceError(403, "skills.sources allows the marketplace only: imports are off");
    return policy;
  }

  /**
   * Reads an import. A git repo is fetched like a source (same sandbox, outbound policy and
   * sign-in), once, and its skills keep their bare names; the pin is the commit.
   */
  private async readAny(input: ImportInput): Promise<ImportRead> {
    if (input.kind !== "git") return readImport(input, this.deps.fetch);
    if (!["none", "token", "account"].includes(input.auth ?? "none")) throw new SourceError(400, "a git import signs in with a token or a connected account");
    const accounts = this.deps.accounts ? await this.deps.accounts.list() : undefined;
    const { row, secret } = await checkSourceInput(
      { name: "one-time-import", type: "git", url: String(input.url ?? ""), ref: input.ref, subfolder: input.subfolder, auth: input.auth ?? "none", auth_user: input.auth_user, secret: input.secret },
      { accounts, run: this.deps.run },
    );
    const sign = row.auth === "account" ? { account: await this.deps.accounts!.token(row.auth_user!, parseGitUrl(row.url).path) } : { secret };
    // No publisher: the skills are the workspace's own, under their bare names.
    const snap = await fetchSnapshot({ ...row, name: "" }, sign, { fetch: this.deps.fetch, outbound: await this.outbound(), run: this.deps.run });
    const g = parseGitUrl(row.url);
    const errors = [...snap.errors];
    if (!snap.found.length && !errors.length) errors.push("no SKILL.md found at that ref");
    return { label: `${g.host}/${g.path}`.slice(0, 200), pin: snap.pin, found: snap.found, errors };
  }

  /** What an import holds, checked statically. Stores nothing. */
  async importPreview(input: ImportInput): Promise<{ label: string; pin: string; skills: ImportOffer[]; errors: string[] }> {
    await this.assertImportAllowed();
    const read = await this.readAny(input);
    const skills = new SkillStore(this.deps.store);
    const builtins = new Set(builtinSkills().map((b) => b.ref));
    const installs = await this.installs();
    const offers: ImportOffer[] = [];
    for (const f of read.found) {
      const row = await skills.get(f.skill.ref);
      const exists: ImportOffer["exists"] = builtins.has(f.skill.ref) ? "builtin" : !row ? "no" : installs.get(f.skill.ref)?.checksum === f.checksum ? "same" : "tenant";
      offers.push({ name: f.skill.name, path: f.path, description: f.skill.description, licence: f.licence, author: f.author, checksum: f.checksum, exists, findings: staticFindings(f) });
    }
    return { label: read.label, pin: read.pin, skills: offers, errors: read.errors };
  }

  /** The install review of skills picked from an import, before anything is saved. */
  async importReview(input: ImportInput, names: string[], opts: { pin: string; deadline?: Deadline }): Promise<InstallReviewResponse> {
    await this.assertImportAllowed();
    const read = await this.readAny(input);
    if (read.pin !== opts.pin) throw new SourceError(409, "the import changed since the preview: preview it again");
    const picked = this.pick({ pin: read.pin, kind: null, found: read.found, errors: [], versions: {} }, read.label, names);
    const reviews = await this.reviewMany(picked.map((f) => ({ ref: f.skill.ref, f })), opts.deadline);
    this.keepText(picked);
    const skills: ReviewedOffer[] = picked.map((f, n) => {
      const o = offerOf(f, null);
      return { name: o.name, ref: o.ref, path: o.path, version: f.skill.version ?? 1, licence: o.licence, author: o.author, publisher: o.publisher, checksum: o.checksum, files: o.files, review: reviews[n] };
    });
    return { pin: read.pin, ref_kind: null, skills };
  }

  /**
   * Saves the picked skills from an import, off, under their own names. `pin` must be the
   * preview's, so what's saved is what was shown. A built-in's name is refused (fork it in the
   * editor instead); an existing skill is replaced only when named in `replace`.
   */
  async importSave(input: ImportInput, names: string[], opts: { pin: string; replace?: string[]; deadline?: Deadline }, actor: { name: string; admin: boolean }): Promise<{ installed: string[]; pin: string; reviews: Record<string, InstallReview> }> {
    const policy = await this.assertImportAllowed();
    const read = await this.readAny(input);
    if (read.pin !== opts.pin) throw new SourceError(409, "the import changed since the preview: preview it again");
    const want = new Set(names.map(String));
    const picked = read.found.filter((f) => want.has(f.skill.name));
    const missing = [...want].filter((n) => !picked.some((f) => f.skill.name === n));
    if (!want.size) throw new SourceError(400, "pick the skills to import");
    if (missing.length) throw new SourceError(404, `not in ${read.label}: ${missing.join(", ")}`);
    const skills = new SkillStore(this.deps.store);
    const builtins = new Set(builtinSkills().map((b) => b.ref));
    const replace = new Set(opts.replace ?? []);
    for (const f of picked) {
      if (builtins.has(f.skill.ref)) throw new SourceError(409, `"${f.skill.ref}" is a built-in skill: rename it, or fork the built-in in the editor`);
      if ((await skills.get(f.skill.ref)) && !replace.has(f.skill.ref)) throw new SourceError(409, `a skill named "${f.skill.ref}" already exists: pass it in replace to overwrite it`);
    }
    const ownCount = (await skills.list()).filter((r) => !r.name.includes("/")).length;
    const added = (await Promise.all(picked.map(async (f) => !(await skills.get(f.skill.ref))))).filter(Boolean).length;
    if (ownCount + added > SKILL_LIMITS.skillsPerSource) throw new SourceError(400, `a workspace can have up to ${SKILL_LIMITS.skillsPerSource} skills`);
    // Under "approved sources", an import waits for an admin like a source does.
    const approved = actor.admin || (!policy.requireApproval && policy.sources !== "approved");
    const installed: string[] = [];
    const reviews: Record<string, InstallReview> = {};
    const checked = await this.reviewMany(picked.map((f) => ({ ref: f.skill.ref, f })), opts.deadline);
    for (const [n, f] of picked.entries()) {
      const review = checked[n];
      await this.write(f.skill.ref, { ...f, path: f.path ? `${read.label}/${f.path}` : read.label }, { source_id: null, kind: input.kind, pin: read.pin, version: f.skill.version ?? 1, approved, by: actor.name, review });
      installed.push(f.skill.ref);
      reviews[f.skill.ref] = review;
    }
    await this.deps.store.audit({ actor: actor.name, action: "skill.import", target: read.label, detail: { kind: input.kind, skills: installed, pin: read.pin, replaced: installed.filter((n) => replace.has(n)), model_check: Object.fromEntries(Object.entries(reviews).map(([k, v]) => [k, v.model.state])) } });
    if (!approved) {
      const from = input.kind === "zip" ? "an uploaded zip" : input.kind === "folder" ? "an uploaded folder" : input.kind === "git" ? parseGitUrl(input.url!).host : new URL(input.url!).host;
      await this.tell(installed.map((ref) => [ref, read.pin]), (skills) => ({ kind: "skill", skills, source: from, pin: read.pin, by: actor.name, change: "new" }));
    }
    return { installed, pin: read.pin, reviews };
  }

  /** Uninstalls a third-party skill: its text, files, install row, update and state. */
  async uninstall(ref: string, actor: string) {
    const { t } = this.o;
    const [i] = await this.o.db.select().from(t.skill_installs).where(eq(t.skill_installs.ref, ref));
    if (!i) throw new SourceError(404, `"${ref}" isn't an installed third-party skill`);
    await this.o.tx(async (db) => {
      await db.delete(t.skills).where(eq(t.skills.name, ref));
      await db.delete(t.skill_files).where(eq(t.skill_files.skill, ref));
      await db.delete(t.skill_updates).where(eq(t.skill_updates.ref, ref));
      await db.delete(t.skill_installs).where(eq(t.skill_installs.ref, ref));
      await db.delete(t.skill_state).where(and(eq(t.skill_state.ref, ref)));
    });
    await this.deps.store.audit({ actor, action: "skill.uninstall", target: ref });
  }
}

const listFiles = (files: Record<string, string>) => Object.entries(files).map(([path, text]) => ({ path, text }));

/** What SKILL.md says about when the skill attaches. */
function factsOf(text: string): MarketSkillText["facts"] {
  try {
    const { description, kind, default: dflt, languages, paths, agents } = parseSkill(text, { source: "tenant" });
    return { description, kind, default: dflt, languages, paths, agents };
  } catch {
    return null;
  }
}

const isImport = (i: Pick<InstallRow, "source_id" | "kind">) => !i.source_id && IMPORT_KINDS.includes(i.kind as ImportKind);

/** Whether an admin still has to approve the installed version: every skill under skills.require_approval, imports under "approved". */
const versionWaits = (i: InstallRow, policy: { sources: SourcesPolicy; requireApproval: boolean }) => i.approved_pin !== i.pin && (policy.requireApproval || (policy.sources === "approved" && isImport(i)));

/**
 * An update whose publisher isn't the installed copy's: someone else's skill took the name in the
 * source's index. Flagged, since the skill's own name doesn't show it.
 */
function flagPublisher(review: InstallReview, from: string, to: string): InstallReview {
  const [was, now] = [publisherOfPath(from), publisherOfPath(to)];
  if (!was || !now || was === now) return review;
  return { ...review, findings: [{ level: "block", path: "SKILL.md", message: `published by "${now}" now: the copy you have came from "${was}"` }, ...review.findings] };
}

/** Which files an update adds, removes or changes, each with its text: the review page shows all of it. */
export function diffFiles(a: Record<string, string>, b: Record<string, string>): FileChange[] {
  const out: FileChange[] = [];
  for (const p of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (!(p in a)) out.push({ path: p, change: "added", after: b[p] });
    else if (!(p in b)) out.push({ path: p, change: "removed", before: a[p] });
    else if (a[p] !== b[p]) out.push({ path: p, change: "changed", before: a[p], after: b[p] });
  }
  return out;
}

const short = (pin: string) => (pin.startsWith("sha256:") ? pin.slice(7, 19) : pin.slice(0, 12));

function serverAuth(r: Pick<Row, "auth" | "auth_user" | "ca">, secret: string | undefined): ServerAuth {
  const headers: Record<string, string> = {};
  if (secret) {
    if (r.auth === "bearer") headers.authorization = `Bearer ${secret}`;
    else if (r.auth === "basic") headers.authorization = `Basic ${Buffer.from(`${r.auth_user ?? ""}:${secret}`).toString("base64")}`;
    else if (r.auth === "header" && r.auth_user) headers[r.auth_user.toLowerCase()] = secret;
  }
  return { headers, ca: r.ca ?? null };
}

let started = false;

/**
 * Checks this worker's sources for updates: once soon after it starts, then hourly for any not
 * checked in a day. It never keeps the worker running by itself, and never applies an update.
 */
export function startSourceChecks(make: () => SkillSources, tickMs = 60 * 60 * 1000) {
  if (started || !inWorker()) return;
  started = true;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const s = make();
      for (const id of await s.due()) {
        try {
          await s.check(id);
        } catch (e) {
          console.error("[skills] checking a source:", (e as Error).message);
        }
      }
    } catch (e) {
      console.error("[skills] listing sources:", (e as Error).message);
    } finally {
      busy = false;
    }
  };
  setTimeout(() => void tick(), 30_000).unref?.();
  setInterval(() => void tick(), tickMs).unref?.();
}
