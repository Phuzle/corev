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

function rows(store: TenantStore): { id: string; data: Stored }[] {
  return (store.db.query("SELECT id, data FROM host_accounts ORDER BY id").all() as { id: string; data: string }[]).map((r) => ({ id: r.id, data: JSON.parse(r.data) as Stored }));
}

function row(store: TenantStore, id: string): Stored | null {
  const r = store.db.query("SELECT data FROM host_accounts WHERE id = ?").get(id) as { data: string } | null;
  return r ? (JSON.parse(r.data) as Stored) : null;
}

function write(store: TenantStore, id: string, data: Stored) {
  store.db
    .query("INSERT INTO host_accounts (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
    .run(id, JSON.stringify(data), data.updated_at);
}

function view(store: TenantStore, id: string, d: Stored): HostAccountView {
  return {
    id,
    kind: d.kind,
    host: d.host,
    api_base: d.api_base ?? null,
    label: d.label ?? "",
    auth: d.auth,
    username: d.auth === "basic" ? (d.username ?? "") : null,
    has_secret: store.hasSecret(secretName(id)),
    created_at: d.created_at,
    updated_at: d.updated_at,
    checked: d.checked ?? null,
  };
}

export function listAccounts(store: TenantStore): HostAccountView[] {
  return rows(store).map((r) => view(store, r.id, r.data));
}

export function getAccountView(store: TenantStore, id: string): HostAccountView {
  const d = row(store, id);
  if (!d) throw new HttpError(404, `no git host account "${id}"`);
  return view(store, id, d);
}

function toAccount(store: TenantStore, id: string, d: Stored): HostAccount | null {
  const secret = store.secret(secretName(id));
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
export function hostAccounts(store: TenantStore): HostAccount[] {
  return rows(store).flatMap((r) => toAccount(store, r.id, r.data) ?? []);
}

export function hostAccount(store: TenantStore, id: string): HostAccount {
  const d = row(store, id);
  if (!d) throw new HttpError(404, `no git host account "${id}"`);
  const a = toAccount(store, id, d);
  if (!a) throw new HttpError(409, `the account "${id}" has no saved token: edit it and paste one`);
  return a;
}

const clean = (v: unknown) => String(v ?? "").trim();

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "") || "host";
}

function freshId(store: TenantStore, want: string) {
  const base = slug(want);
  const taken = new Set(rows(store).map((r) => r.id));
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
  const existing = input.id ? row(store, input.id) : null;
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
  if (!secret && (!existing || authChanged || !store.hasSecret(secretName(input.id!)))) throw new HttpError(400, auth === "basic" ? "enter the password or token" : "paste the access token");

  const now = Date.now();
  const id = input.id ?? freshId(store, label || (host.split("/")[0].split(":")[0].replace(/\.(org|com|net|io)$/, "")));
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
  write(store, id, data);
  if (secret) store.setSecret(secretName(id), secret);
  await store.audit({ actor, action: existing ? "host_account.updated" : "host_account.added", target: id, detail: { kind, host, api_base: apiBase ?? null, auth, secret: secret ? "replaced" : "kept" } });
  return view(store, id, data);
}

export async function removeAccount(store: TenantStore, id: string, actor: string) {
  const d = row(store, id);
  if (!d) throw new HttpError(404, `no git host account "${id}"`);
  store.db.query("DELETE FROM host_accounts WHERE id = ?").run(id);
  store.setSecret(secretName(id), null);
  await store.audit({ actor, action: "host_account.removed", target: id, detail: { kind: d.kind, host: d.host } });
}

/** Keeps the result of a Test (or of the check on save) with the account. */
export function recordCheck(store: TenantStore, id: string, check: HostCheck) {
  const d = row(store, id);
  if (!d) return;
  write(store, id, { ...d, checked: check, updated_at: d.updated_at });
}
