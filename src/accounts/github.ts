import { createHash, randomBytes } from "node:crypto";
import { getWorkspace, type GitHubApp, type Workspace } from "../config";
import { HttpError } from "../exec";
import { instanceFetch } from "../policy/outbound-fetch";
import { rest, webBase } from "../providers/github";
import type { AccountState, ConnectResponse, GitAccount } from "../shared/accounts";
import { tenant } from "../worker/context";
import type { Person } from "./person";

// A person's own GitHub account, through the workspace's GitHub App (T-21). GitHub asks them for
// their consent and gives corev a token that works only where the app is installed and they have
// access. corev uses it when that person clicks, never for an agent, a trigger or anyone else.
//
// States of one person's account: none → connected → expired (GitHub ended it) → connected | none.
//
// The token is sealed in the tenant's secrets under that person's id, and never leaves this worker.
// It lasts eight hours; its refresh token works once, so refreshes for one person never overlap.

const PREFIX = "account.github:";
const secretName = (person: string) => `${PREFIX}${person}`;
const CONNECT_MS = 10 * 60_000;
/** Refresh this long before the token ends, so one action doesn't outlive it. */
const EARLY_MS = 5 * 60_000;

interface Saved {
  v: 1;
  host: string;
  /** The app that the token belongs to: with another app it is worth nothing. */
  app: number;
  user: number;
  login: string;
  /** Empty once GitHub ended the sign-in. */
  access: string;
  access_until: number | null;
  refresh: string;
  refresh_until: number | null;
  connected_at: number;
}

export interface MyGitHub {
  token: string;
  login: string;
  /** GitHub's number for the account: a login can change hands, this can't. */
  id: number;
}

type ReadyApp = GitHubApp & { client_secret: string; user_callback: string };
const readyApp = (w: Workspace): ReadyApp | null => (w.github.actor === "app" && w.github.app?.client_secret && w.github.app.user_callback && w.github.app.host === w.github.host ? (w.github.app as ReadyApp) : null);

function appOf(w: Workspace): ReadyApp {
  const app = readyApp(w);
  if (app) return app;
  if (w.github.actor === "app" && w.github.app) throw new HttpError(409, "this workspace's GitHub App was made before people could connect their accounts: create a new one in Git hosts → GitHub");
  throw new HttpError(409, "people can act as themselves once this workspace uses its own GitHub App: create one in Git hosts → GitHub");
}

const store = () => tenant().store;

async function load(w: Workspace, person: string): Promise<Saved | null> {
  const raw = await store().secret(secretName(person));
  if (!raw) return null;
  const s = JSON.parse(raw) as Saved;
  return s.host === w.github.host && s.app === w.github.app?.id ? s : null;
}
const save = (person: string, s: Saved) => store().setSecret(secretName(person), JSON.stringify(s));

/** What the person's page and the review panel show. Asks GitHub nothing. */
export async function accountOf(person: Person): Promise<GitAccount> {
  const w = await getWorkspace(tenant().id);
  const of = (state: AccountState, login: string | null = null): GitAccount => ({ host: "github", host_name: w.github.host, state, login });
  if (!readyApp(w)) return of(w.github.actor === "app" && w.github.app ? "old_app" : "no_app");
  const s = await load(w, person.id);
  if (!s) return of("none");
  const over = !s.access || (s.access_until !== null && s.access_until < Date.now() && (!s.refresh || (s.refresh_until !== null && s.refresh_until < Date.now())));
  return of(over ? "expired" : "connected", s.login);
}

// ---------------------------------------------------------------- connecting

interface Pending {
  person: string;
  host: string;
  app: number;
  verifier: string;
  at: number;
}
const pending = new Map<string, Pending>();

/** GitHub's consent page for this person. Only they can finish what this starts. */
export async function startConnect(person: Person, origin: string): Promise<ConnectResponse> {
  const w = await getWorkspace(tenant().id);
  const app = appOf(w);
  const home = new URL(app.user_callback).origin;
  // GitHub sends people back only to the address the app was made with, and corev's session lives there.
  if (origin && origin !== home) throw new HttpError(409, `open corev at ${home} to connect: that's the address its GitHub App knows`);
  for (const [k, p] of pending) if (Date.now() - p.at > CONNECT_MS) pending.delete(k);
  const mine = [...pending].filter(([, p]) => p.person === person.id);
  for (const [k] of mine.slice(0, Math.max(0, mine.length - 9))) pending.delete(k);
  // The tenant id leads the state so main can route GitHub's callback to this worker.
  const state = `${tenant().id}.${randomBytes(24).toString("hex")}`;
  const verifier = randomBytes(32).toString("base64url");
  pending.set(state, { person: person.id, host: w.github.host, app: app.id, verifier, at: Date.now() });
  const q = new URLSearchParams({
    client_id: app.client_id,
    redirect_uri: app.user_callback,
    state,
    scope: "offline_access",
    allow_signup: "false",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return { url: `${webBase(w.github.host)}/login/oauth/authorize?${q}`, expires_in: CONNECT_MS };
}

/** GitHub sent the browser back. The person in that browser must be the one who started. */
export async function finishConnect(person: Person, state: string, code: string, error: string): Promise<{ login: string }> {
  const p = pending.get(state);
  if (!p || Date.now() - p.at > CONNECT_MS) throw new HttpError(400, "this link expired: connect again");
  // Somebody else's link: whoever sent it must not get this person's account, or give them theirs.
  if (p.person !== person.id) throw new HttpError(403, "someone else started this connection: connect from your own corev page");
  pending.delete(state);
  if (error) throw new HttpError(400, error === "access_denied" ? "you said no on GitHub: nothing was connected" : "GitHub stopped the connection: try again");
  if (!/^[\w-]{1,200}$/.test(code)) throw new HttpError(400, "GitHub's answer had no code: connect again");
  const w = await getWorkspace(tenant().id);
  const app = appOf(w);
  if (p.host !== w.github.host || p.app !== app.id) throw new HttpError(409, "this workspace's GitHub App changed meanwhile: connect again");
  const t = await askToken(w, app, { code, redirect_uri: app.user_callback, code_verifier: p.verifier });
  if (!t.ok) throw new HttpError(400, "GitHub didn't accept the sign-in: connect again");
  const u = await rest(w.github.host, t.access, "GET", "/user");
  if (!Number.isSafeInteger(u?.id) || typeof u.login !== "string" || u.type === "Bot") throw new HttpError(502, "GitHub didn't say whose account this is");
  return one(person.id, async () => {
    const old = await load(w, person.id);
    await save(person.id, { v: 1, host: w.github.host, app: app.id, user: u.id, login: u.login, ...tokens(t), connected_at: Date.now() });
    await store().audit({ actor: person.name, action: "git_account.connected", target: u.login, detail: { member: person.id, host: w.github.host, github_id: u.id } });
    if (old?.access) await revoke(w, app, old.access);
    return { login: u.login as string };
  });
}

// ---------------------------------------------------------------- tokens

type Answer = { ok: true; access: string; access_s: number | null; refresh: string; refresh_s: number | null } | { ok: false; error: string };
const tokens = (t: Extract<Answer, { ok: true }>) => ({
  access: t.access,
  access_until: t.access_s === null ? null : Date.now() + t.access_s * 1000,
  refresh: t.refresh,
  refresh_until: t.refresh_s === null ? null : Date.now() + t.refresh_s * 1000,
});

/** GitHub's token endpoint: refusals come with status 200 and an error code. Never throws with a secret in the message. */
async function askToken(w: Workspace, app: ReadyApp, what: Record<string, string>): Promise<Answer> {
  let res: Response;
  try {
    res = await instanceFetch(`${webBase(w.github.host)}/login/oauth/access_token`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "corev" },
      body: JSON.stringify({ client_id: app.client_id, client_secret: app.client_secret, ...what }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `can't reach ${w.github.host}`);
  }
  const j: any = await res.json().catch(() => null);
  if (typeof j?.error === "string") return { ok: false, error: j.error };
  if (!res.ok || typeof j?.access_token !== "string" || !j.access_token) throw new HttpError(502, `GitHub's sign-in answered ${res.status}`);
  const s = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  return { ok: true, access: j.access_token, access_s: s(j.expires_in), refresh: typeof j.refresh_token === "string" ? j.refresh_token : "", refresh_s: s(j.refresh_token_expires_in) };
}

/** Tells GitHub to cancel a token. Best effort: without it, GitHub ends it within eight hours. */
async function revoke(w: Workspace, app: ReadyApp, access: string, what: "token" | "grant" = "token") {
  const basic = Buffer.from(`${app.client_id}:${app.client_secret}`).toString("base64");
  await rest(w.github.host, null, "DELETE", `/applications/${encodeURIComponent(app.client_id)}/${what}`, { headers: { Authorization: `Basic ${basic}` }, body: { access_token: access } }).catch((e) => {
    if (!(e instanceof HttpError && [404, 422].includes(e.status))) console.error("[accounts] cancelling a token on GitHub:", (e as Error).message);
  });
}

/** One change of a person's account at a time: a refresh token works once. */
const turns = new Map<string, Promise<unknown>>();
function one<T>(person: string, fn: () => Promise<T>): Promise<T> {
  const next = (turns.get(person) ?? Promise.resolve()).then(fn, fn);
  const done = next.then(
    () => {},
    () => {},
  );
  turns.set(person, done);
  void done.then(() => {
    if (turns.get(person) === done) turns.delete(person);
  });
  return next;
}

const again = () => new HttpError(409, "GitHub ended your sign-in: connect your account again");

/** This person's own token, renewed when it is about to end. */
export async function myGitHub(w: Workspace, person: Person): Promise<MyGitHub> {
  const app = appOf(w);
  return one(person.id, async () => {
    const s = await load(w, person.id);
    if (!s) throw new HttpError(409, "connect your GitHub account first");
    if (!s.access) throw again();
    const mine = (x: Saved): MyGitHub => ({ token: x.access, login: x.login, id: x.user });
    if (s.access_until === null || s.access_until - Date.now() > EARLY_MS) return mine(s);
    if (!s.refresh) {
      await end(person.id, s);
      throw again();
    }
    const t = await askToken(w, app, { grant_type: "refresh_token", refresh_token: s.refresh });
    if (!t.ok) {
      // The app's own secret is wrong: that isn't the person's sign-in ending.
      if (t.error !== "bad_refresh_token") throw new HttpError(502, "GitHub didn't renew your sign-in: an admin should check the GitHub App in Git hosts");
      await end(person.id, s);
      throw again();
    }
    const next: Saved = { ...s, ...tokens(t) };
    await save(person.id, next);
    return mine(next);
  });
}

const end = (person: string, s: Saved) => save(person, { ...s, access: "", access_until: null, refresh: "", refresh_until: null });

/** GitHub refused the token itself (401): the person took the access back there. */
export async function refused(w: Workspace, person: Person, token: string): Promise<HttpError> {
  await one(person.id, async () => {
    const s = await load(w, person.id);
    if (s?.access === token) await end(person.id, s);
  });
  return again();
}

/** Forgets this person's account here, and cancels it on GitHub. */
export async function disconnect(person: Person, by = person.name): Promise<boolean> {
  return one(person.id, async () => {
    const raw = await store().secret(secretName(person.id));
    if (!raw) return false;
    const s = JSON.parse(raw) as Saved;
    await store().setSecret(secretName(person.id), null);
    await store().audit({ actor: by, action: "git_account.removed", target: s.login, detail: { member: person.id, host: s.host } });
    const w = await getWorkspace(tenant().id);
    const app = readyApp(w);
    if (app && s.access && app.id === s.app && w.github.host === s.host) await revoke(w, app, s.access, "grant");
    return true;
  });
}

/** The workspace's app was removed or replaced: what people connected through it is worth nothing. */
export async function forgetAccounts() {
  pending.clear();
  for (const n of await store().secretNames()) if (n.startsWith(PREFIX)) await store().setSecret(n, null);
}

/** Everyone with a saved account, whatever its state. */
export const peopleWithAccounts = async () => (await store().secretNames()).filter((n) => n.startsWith(PREFIX)).map((n) => n.slice(PREFIX.length));

/** Connected accounts by GitHub's number and login, for who a review on GitHub is from. */
export async function connectedAccounts(w: Workspace): Promise<{ person: string; id: number; login: string }[]> {
  const out: { person: string; id: number; login: string }[] = [];
  for (const n of await store().secretNames()) {
    if (!n.startsWith(PREFIX)) continue;
    const s = await load(w, n.slice(PREFIX.length));
    if (s) out.push({ person: n.slice(PREFIX.length), id: s.user, login: s.login });
  }
  return out;
}
