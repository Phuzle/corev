import { asc, eq } from "drizzle-orm";
import { HttpError } from "../exec";
import { checkOutboundUrl, type OutboundPolicy } from "../policy/outbound";
import type { HostAccount } from "../providers/host";
import type { HostAccountInput, HostAccountView, HostCheck, V2HostKind } from "../shared/hosts";
import type { TenantStore } from "../store/tenant";

// Git host accounts on the v2 hosts (Gitea / Forgejo, Bitbucket, Azure DevOps).
// One row per account in `host_accounts`; the token or password is sealed in the
// tenant's `secrets` table as `host:<id>` and never leaves the worker.
// Several accounts per kind are fine (Codeberg plus a self-hosted Forgejo).

export const V2_KINDS: readonly V2HostKind[] = ["gitea", "bitbucket", "azure"];
export const isV2Kind = (k: unknown): k is V2HostKind => typeof k === "string" && (V2_KINDS as readonly string[]).includes(k);

interface Stored {
  kind: V2HostKind;
  host: string;
  api_base?: string;
  label?: string;
  auth: "token" | "basic";
  username?: string;
  created_at: number;
  updated_at: number;
  checked?: HostCheck;
}

const secretName = (id: string) => `host:${id}`;
/** host[:port][/sub/path]: a Gitea or Bitbucket Data Center under a sub-path keeps it in its host. */
const HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:\d{1,5})?(\/[A-Za-z0-9._~-]+){0,4}$/i;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_SECRET = 4096;

async function rows(store: TenantStore): Promise<{ id: string; data: Stored }[]> {
  const { db, t } = store.orm;
  const a = t.host_accounts;
  return (await db.select({ id: a.id, data: a.data }).from(a).orderBy(asc(a.id))).map((r) => ({ id: r.id, data: JSON.parse(r.data) as Stored }));
}

async function row(store: TenantStore, id: string): Promise<Stored | null> {
  const { db, t } = store.orm;
  const [r] = await db.select({ data: t.host_accounts.data }).from(t.host_accounts).where(eq(t.host_accounts.id, id));
  return r ? (JSON.parse(r.data) as Stored) : null;
}

async function write(store: TenantStore, id: string, data: Stored) {
  const { db, t } = store.orm;
  const a = t.host_accounts;
  const r = { id, data: JSON.stringify(data), updated_at: data.updated_at };
  await db.insert(a).values(r).onConflictDoUpdate({ target: a.id, set: { data: r.data, updated_at: r.updated_at } });
}

// The providers parse refs synchronously, so a worker keeps its accounts in memory: read at
// start (loadHostAccounts) and again after every write here. Only the tenant's worker writes them.
const cached = new WeakMap<TenantStore, HostAccount[]>();

/** Reads the accounts (with secrets) into this worker's cache. */
export async function loadHostAccounts(store: TenantStore): Promise<HostAccount[]> {
  const list = await hostAccounts(store);
  cached.set(store, list);
  return list;
}

/** The cached accounts; empty until loadHostAccounts ran for this store. */
export function cachedHostAccounts(store: TenantStore): HostAccount[] {
  return cached.get(store) ?? [];
}

async function view(store: TenantStore, id: string, d: Stored): Promise<HostAccountView> {
  return {
    id,
    kind: d.kind,
    host: d.host,
    api_base: d.api_base ?? null,
    label: d.label ?? "",
    auth: d.auth,
    username: d.auth === "basic" ? (d.username ?? "") : null,
    has_secret: await store.hasSecret(secretName(id)),
    created_at: d.created_at,
    updated_at: d.updated_at,
    checked: d.checked ?? null,
  };
}

export async function listAccounts(store: TenantStore): Promise<HostAccountView[]> {
  const out: HostAccountView[] = [];
  for (const r of await rows(store)) out.push(await view(store, r.id, r.data));
  return out;
}

export async function getAccountView(store: TenantStore, id: string): Promise<HostAccountView> {
  const d = await row(store, id);
  if (!d) throw new HttpError(404, `no git host account "${id}"`);
  return view(store, id, d);
}

async function toAccount(store: TenantStore, id: string, d: Stored): Promise<HostAccount | null> {
  const secret = await store.secret(secretName(id));
  if (!secret) return null;
  return {
    id,
    kind: d.kind,
    host: d.host,
    ...(d.api_base ? { api_base: d.api_base } : {}),
    ...(d.label ? { label: d.label } : {}),
    auth: d.auth === "basic" ? { type: "basic", username: d.username ?? "", password: secret } : { type: "token", token: secret },
  };
}

/** Every account with its secret, for the providers. Accounts without a saved secret are left out. */
export async function hostAccounts(store: TenantStore): Promise<HostAccount[]> {
  const out: HostAccount[] = [];
  for (const r of await rows(store)) {
    const a = await toAccount(store, r.id, r.data);
    if (a) out.push(a);
  }
  return out;
}

export async function hostAccount(store: TenantStore, id: string): Promise<HostAccount> {
  const d = await row(store, id);
  if (!d) throw new HttpError(404, `no git host account "${id}"`);
  const a = await toAccount(store, id, d);
  if (!a) throw new HttpError(409, `the account "${id}" has no saved token: edit it and paste one`);
  return a;
}

const clean = (v: unknown) => String(v ?? "").trim();

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "") || "host";
}

async function freshId(store: TenantStore, want: string) {
  const base = slug(want);
  const taken = new Set((await rows(store)).map((r) => r.id));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** The host typed in the form: a scheme or a trailing slash is dropped; the name is lower-cased. */
export function normalizeHost(raw: string): string {
  const s = raw.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return s.replace(/^[^/]+/, (x) => x.toLowerCase());
}

/** Checks the host and API base against the outbound URL policy (no DNS here: every request is checked again after DNS). */
function checkUrls(kind: V2HostKind, host: string, apiBase: string | undefined, outbound: OutboundPolicy) {
  if (host.length > 253 || !HOST.test(host) || host.split("/").some((x) => x === "." || x === "..")) throw new HttpError(400, "host must be a host name, optionally with a port or a path, e.g. codeberg.org or git.example.com:3000");
  if (host.includes("@")) throw new HttpError(400, "host can't hold credentials");
  checkOutboundUrl(`https://${host}`, outbound);
  if (!apiBase) return;
  let u: URL;
  try {
    u = new URL(apiBase);
  } catch {
    throw new HttpError(400, "the API base must be a full URL, e.g. https://git.example.com/api/v1");
  }
  if (u.username || u.password) throw new HttpError(400, "the API base can't hold credentials: put them in the token field");
  if (u.search || u.hash) throw new HttpError(400, "the API base can't have a query or a fragment");
  checkOutboundUrl(u, outbound);
  // A token for one host only ever goes to that host (Bitbucket Cloud's API lives on api.bitbucket.org).
  const name = host.split(/[/:]/)[0];
  const cloudApi = kind === "bitbucket" && name === "bitbucket.org" && u.hostname === "api.bitbucket.org";
  if (u.hostname.toLowerCase() !== name && !cloudApi) throw new HttpError(400, `the API base must be on ${name}, the account's host`);
}

/** Adds an account, or edits one when `id` is given. Without a new secret an edit keeps the saved one. */
export async function saveAccount(store: TenantStore, input: Partial<HostAccountInput> & { id?: string }, outbound: OutboundPolicy, actor: string): Promise<HostAccountView> {
  const existing = input.id ? await row(store, input.id) : null;
  if (input.id && !existing) throw new HttpError(404, `no git host account "${input.id}"`);
  const kind = existing?.kind ?? input.kind;
  if (!isV2Kind(kind)) throw new HttpError(400, "kind must be gitea, bitbucket or azure");
  if (existing && input.kind && input.kind !== existing.kind) throw new HttpError(400, "an account's kind can't change: add a new account instead");
  const host = normalizeHost(clean(input.host ?? existing?.host));
  const apiBase = input.api_base === undefined ? existing?.api_base : clean(input.api_base).replace(/\/+$/, "") || undefined;
  checkUrls(kind, host, apiBase, outbound);
  const auth = input.auth ?? existing?.auth ?? "token";
  if (auth !== "token" && auth !== "basic") throw new HttpError(400, "auth must be token or basic");
  const username = auth === "basic" ? clean(input.username ?? existing?.username) : undefined;
  if (auth === "basic" && !username) throw new HttpError(400, "enter the user name for basic auth");
  if (username && (username.length > 320 || /[\r\n:]/.test(username))) throw new HttpError(400, "the user name can't hold line breaks or a colon");
  const label = clean(input.label ?? existing?.label).replace(/[\r\n]+/g, " ").slice(0, 80) || undefined;
  const secret = typeof input.secret === "string" ? input.secret.trim() : "";
  if (secret.length > MAX_SECRET || /[\r\n]/.test(secret)) throw new HttpError(400, "the token doesn't look right: it's too long or has line breaks");
  const authChanged = !!existing && (existing.auth !== auth || existing.username !== username);
  if (!secret && (!existing || authChanged || !(await store.hasSecret(secretName(input.id!))))) throw new HttpError(400, auth === "basic" ? "enter the password or token" : "paste the access token");

  const now = Date.now();
  const id = input.id ?? await freshId(store, label || (host.split("/")[0].split(":")[0].replace(/\.(org|com|net|io)$/, "")));
  if (!ID.test(id)) throw new HttpError(400, "bad account id");
  const sameTarget = existing && existing.host === host && existing.api_base === apiBase && existing.auth === auth && existing.username === username;
  const data: Stored = {
    kind,
    host,
    ...(apiBase ? { api_base: apiBase } : {}),
    ...(label ? { label } : {}),
    auth,
    ...(username ? { username } : {}),
    created_at: existing?.created_at ?? now,
    updated_at: now,
    // A new token, host or user name makes the last test meaningless.
    ...(existing?.checked && sameTarget && !secret ? { checked: existing.checked } : {}),
  };
  await write(store, id, data);
  if (secret) await store.setSecret(secretName(id), secret);
  await loadHostAccounts(store);
  await store.audit({ actor, action: existing ? "host_account.updated" : "host_account.added", target: id, detail: { kind, host, api_base: apiBase ?? null, auth, secret: secret ? "replaced" : "kept" } });
  return view(store, id, data);
}

export async function removeAccount(store: TenantStore, id: string, actor: string) {
  const d = await row(store, id);
  if (!d) throw new HttpError(404, `no git host account "${id}"`);
  const { db, t } = store.orm;
  await db.delete(t.host_accounts).where(eq(t.host_accounts.id, id));
  await store.setSecret(secretName(id), null);
  await loadHostAccounts(store);
  await store.audit({ actor, action: "host_account.removed", target: id, detail: { kind: d.kind, host: d.host } });
}

/** Keeps the result of a Test (or of the check on save) with the account. */
export async function recordCheck(store: TenantStore, id: string, check: HostCheck) {
  const d = await row(store, id);
  if (!d) return;
  await write(store, id, { ...d, checked: check, updated_at: d.updated_at });
}
