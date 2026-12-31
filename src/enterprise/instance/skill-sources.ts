import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { and, asc, eq, isNull, lte, or } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { requestActor } from "../../auth/request";
import { HttpError, run } from "../../exec";
import { guardedFetch, type OutboundPolicy } from "../../policy/outbound";
import { resolve, type Layer } from "../../policy/resolve";
import { paths } from "../../paths";
import { checkSourceInput, type FetchDeps, fetchSnapshot, type InstanceSourceInfo, offerOf, type Snapshot, type SourceInput, type SourceStatus, type SourceType } from "../../skills/sources";
import type { InstanceSourceView, SourceAuth, SourceTest } from "../../shared/skill-sources";
import { parseGitUrl, parseKeyscan, type RefKind, scanHostKeys } from "../../skills/sources/git";
import { SourceError } from "../../skills/sources/fetch";
import { newPendingKey } from "../../skills/sources/keys";
import type { ControlStore } from "../../store/control";
import type { Vault } from "../../vault";
import type { EnterpriseDeps } from "../routes";
import { instanceSecret, setInstanceSecret } from "./settings";

// Instance → Skill sources (T-18, Enterprise): git repos and private servers an instance admin
// offers to every org. The main process fetches them, under the instance's outbound policy, and
// keeps what it found in control.db. Orgs read that copy through their worker
// (skills.instance.list / skills.instance.snapshot) and install from it like any source; the
// sign-in stays here, sealed as an instance secret, and is never sent to a worker.

type Row = typeof import("../../store/schema/sqlite/control").instance_skill_sources.$inferSelect;

const MAX_SOURCES = 50;
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const secretName = (id: string) => `skill-source:${id}`;

/** The instance policy layer's outbound settings: the same keys a worker reads, instance layer only. */
async function instanceOutbound(control: ControlStore): Promise<OutboundPolicy> {
  const layers: Layer[] = [{ name: "instance", entries: await control.policyLayer("instance") }];
  const ranges = resolve<string[] | undefined>(layers, "guardrails.outbound_private_ranges").value ?? [];
  return {
    allowPrivate: resolve<boolean>(layers, "guardrails.outbound_allow_private").value === true ? true : ranges.length ? ranges : false,
    allowHttp: resolve<boolean>(layers, "guardrails.outbound_allow_http").value === true,
  };
}

/**
 * git and ssh-keyscan from main get an environment with every host variable blanked and a home
 * of their own: the server's logins, agent and git config never reach a clone.
 */
export function cleanRun(): NonNullable<FetchDeps["run"]> {
  const home = join(paths.dir, "instance-skills");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const keep = new Set(["PATH", "LANG", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "SystemRoot", "ComSpec", "PATHEXT", "WINDIR"]);
  const env: Record<string, string> = {};
  for (const k of Object.keys(process.env)) env[k] = keep.has(k) ? process.env[k]! : "";
  Object.assign(env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" });
  return (cmd, opts = {}) => run(cmd, { ...opts, env: { ...env, ...opts.env } });
}

export interface InstanceSourcesDeps {
  control: ControlStore;
  vault: Vault;
  /** Tests; the instance's guarded fetch otherwise. */
  fetch?: FetchDeps["fetch"];
  run?: FetchDeps["run"];
  outbound?: OutboundPolicy;
  now?: () => number;
}

export class InstanceSkillSources {
  constructor(private deps: InstanceSourcesDeps) {}

  private get o() {
    return this.deps.control.orm;
  }
  private now() {
    return (this.deps.now ?? Date.now)();
  }
  private async fetchDeps(): Promise<FetchDeps> {
    const outbound = this.deps.outbound ?? (await instanceOutbound(this.deps.control));
    return { outbound, fetch: this.deps.fetch ?? guardedFetch((i, o) => fetch(i, o), outbound), run: this.deps.run ?? cleanRun() };
  }

  private async rows(): Promise<Row[]> {
    return (await this.o.db.select().from(this.o.t.instance_skill_sources).orderBy(asc(this.o.t.instance_skill_sources.name))) as Row[];
  }

  private async row(id: string): Promise<Row> {
    const [r] = await this.o.db.select().from(this.o.t.instance_skill_sources).where(eq(this.o.t.instance_skill_sources.id, id));
    if (!r) throw new SourceError(404, `no instance skill source "${String(id).slice(0, 64)}"`);
    return r as Row;
  }

  private status(r: Row): SourceStatus {
    return !r.checked_at ? { state: "unchecked" } : r.check_error ? { state: "error", at: r.checked_at, error: r.check_error } : { state: "ok", at: r.checked_at };
  }

  /** For workers: no sign-in details. */
  async info(): Promise<InstanceSourceInfo[]> {
    const found = (r: Row): Pick<InstanceSourceInfo, "offers" | "errors"> => {
      if (!r.snapshot) return { offers: [], errors: [] };
      const snap = JSON.parse(r.snapshot) as Snapshot;
      return { offers: snap.found.map((f) => offerOf(f, snap.versions[f.skill.ref] ?? null)), errors: snap.errors };
    };
    return (await this.rows()).map((r) => ({
      ...found(r),
      id: r.id,
      name: r.name,
      type: r.type as SourceType,
      url: r.url,
      ref: r.ref ?? null,
      subfolder: r.subfolder ?? null,
      signed_in: r.auth !== "none",
      pin: r.pin ?? null,
      ref_kind: (r.ref_kind as RefKind | null) ?? null,
      status: this.status(r),
      created_at: r.created_at,
    }));
  }

  /** For instance admins. */
  async list(): Promise<InstanceSourceView[]> {
    const rows = await this.rows();
    return (await this.info()).map((i) => {
      const r = rows.find((x) => x.id === i.id)!;
      return {
        ...i,
        host: r.type === "git" ? parseGitUrl(r.url).host : new URL(r.url).host,
        auth: r.auth as SourceAuth,
        auth_user: r.auth_user ?? null,
        ca: !!r.ca,
        host_keys: parseKeyscan(r.host_key ?? "").map((k) => ({ type: k.type, fingerprint: k.fingerprint })),
        created_by: r.created_by ?? null,
      };
    });
  }

  /** What a source offered at its last check. Orgs install from this copy; nothing is fetched. */
  async snapshot(id: string): Promise<Snapshot> {
    const r = await this.row(id);
    if (!r.snapshot) throw new SourceError(409, `"${r.name}" hasn't been fetched yet${r.check_error ? `: ${r.check_error}` : ""}`);
    return JSON.parse(r.snapshot) as Snapshot;
  }

  async hostKeys(url: string) {
    const g = parseGitUrl(url);
    if (g.scheme !== "ssh") throw new SourceError(400, "host keys are for ssh URLs");
    const d = await this.fetchDeps();
    return scanHostKeys(g, { outbound: d.outbound, run: d.run });
  }

  /** Fetches a source that isn't saved yet, to show what it offers. Stores nothing. */
  async test(input: SourceInput): Promise<SourceTest> {
    if (input.auth === "deploy-key" && !input.secret && !input.key_id) throw new SourceError(400, "make a deploy key and add it to the repo, then test");
    const { row, secret } = await checkSourceInput(input, { run: (await this.fetchDeps()).run });
    const snap = await fetchSnapshot(row, { secret }, await this.fetchDeps());
    return { pin: snap.pin, ref_kind: snap.kind, skills: snap.found.map((f) => f.skill.ref), errors: snap.errors };
  }

  /** Adds a source and fetches it once, so orgs see its skills straight away. */
  async add(input: SourceInput, actor: string): Promise<{ source: InstanceSourceView; public_key?: string }> {
    // No connected accounts here: those belong to an org.
    const { row: checked, secret, publicKey } = await checkSourceInput(input, { run: (await this.fetchDeps()).run, takeKey: true });
    const rows = await this.rows();
    if (rows.length >= MAX_SOURCES) throw new SourceError(400, `an instance can offer up to ${MAX_SOURCES} sources`);
    if (rows.some((r) => r.name === checked.name)) throw new SourceError(409, `an instance source named "${checked.name}" already exists`);
    const id = randomBytes(8).toString("hex");
    const now = this.now();
    await this.o.tx(async (db) => {
      await db.insert(this.o.t.instance_skill_sources).values({ id, ...checked, created_at: now, created_by: actor, updated_at: now });
    });
    if (secret) await setInstanceSecret(this.deps.control, this.deps.vault, secretName(id), secret);
    await this.deps.control.audit({ actor, action: "instance.skill_source.add", target: checked.name, detail: { type: checked.type, auth: checked.auth } });
    // A deploy key's public half has to be added to the repo first, so that fetch can wait.
    if (!publicKey) await this.check(id);
    return { source: (await this.list()).find((s) => s.id === id)!, ...(publicKey ? { public_key: publicKey } : {}) };
  }

  /** Removes a source. Orgs keep what they installed from it, without updates. */
  async remove(id: string, actor: string): Promise<void> {
    const r = await this.row(id);
    await this.o.db.delete(this.o.t.instance_skill_sources).where(eq(this.o.t.instance_skill_sources.id, id));
    await setInstanceSecret(this.deps.control, this.deps.vault, secretName(id), null);
    await this.deps.control.audit({ actor, action: "instance.skill_source.remove", target: r.name });
  }

  /** Fetches the source again and keeps the copy. A failed fetch keeps the last good copy. */
  async check(id: string): Promise<InstanceSourceView> {
    const r = await this.row(id);
    const t = this.o.t.instance_skill_sources;
    const now = this.now();
    try {
      const secret = await instanceSecret(this.deps.control, this.deps.vault, secretName(id));
      const snap = await fetchSnapshot(r, { secret }, await this.fetchDeps());
      await this.o.db.update(t).set({ snapshot: JSON.stringify(snap), pin: snap.pin, ref_kind: snap.kind, checked_at: now, check_error: null, updated_at: now }).where(eq(t.id, id));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await this.o.db.update(t).set({ checked_at: now, check_error: e.message.slice(0, 500), updated_at: now }).where(eq(t.id, id));
    }
    return (await this.list()).find((s) => s.id === id)!;
  }

  /** Marks a source as being checked, so of several replicas only one does it. */
  async claim(id: string): Promise<boolean> {
    const t = this.o.t.instance_skill_sources;
    const now = this.now();
    return (await this.o.db.update(t).set({ checked_at: now }).where(and(eq(t.id, id), or(isNull(t.checked_at), lte(t.checked_at, now - CHECK_EVERY_MS)))).returning({ id: t.id })).length > 0;
  }

  async due(): Promise<string[]> {
    const now = this.now();
    return (await this.rows()).filter((r) => !r.checked_at || now - r.checked_at >= CHECK_EVERY_MS).map((r) => r.id);
  }
}

let started = false;

/** Checks the instance's sources hourly for any not checked in a day. Orgs pick up changes on their own check. */
export function startInstanceSourceChecks(s: InstanceSkillSources, tickMs = 60 * 60 * 1000) {
  if (started) return;
  started = true;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const id of await s.due()) if (await s.claim(id)) await s.check(id).catch((e) => console.error("[skills] checking an instance source:", (e as Error).message));
    } catch (e) {
      console.error("[skills] listing instance sources:", (e as Error).message);
    } finally {
      busy = false;
    }
  };
  setTimeout(() => void tick(), 60_000).unref?.();
  setInterval(() => void tick(), tickMs).unref?.();
}

/** What a worker may ask main about instance sources: the list and a stored copy, never a secret. */
export function instanceSourceHandlers(control: ControlStore, vault: Vault) {
  const s = new InstanceSkillSources({ control, vault });
  return {
    "skills.instance.list": () => s.info(),
    "skills.instance.snapshot": (p: any) => s.snapshot(String(p?.id ?? "")),
  };
}

const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, any>;

/** /api/instance/skill-sources, for instance admins (the /api guard limits /api/instance to them). */
export function registerInstanceSkillSources(app: Hono, deps: EnterpriseDeps) {
  const s = new InstanceSkillSources({ control: deps.control, vault: deps.vault });
  startInstanceSourceChecks(s);
  const who = (c: Context) => requestActor(c)?.email ?? "unknown";
  const input = (b: Record<string, any>): SourceInput => {
    const str = (v: unknown) => (typeof v === "string" ? v : null);
    return { name: String(b.name ?? ""), type: b.type, url: String(b.url ?? ""), ref: str(b.ref), subfolder: str(b.subfolder), auth: b.auth, auth_user: str(b.auth_user), secret: str(b.secret), ca: str(b.ca), host_key: str(b.host_key), key_id: str(b.key_id) };
  };
  app.get("/api/instance/skill-sources", async (c) => c.json({ sources: await s.list() }));
  app.post("/api/instance/skill-sources", async (c) => c.json(await s.add(input(await body(c)), who(c)), 201));
  app.post("/api/instance/skill-sources/deploy-key", async (c) => c.json(await newPendingKey()));
  app.post("/api/instance/skill-sources/test", async (c) => c.json(await s.test(input(await body(c)))));
  app.post("/api/instance/skill-sources/host-keys", async (c) => c.json({ keys: await s.hostKeys(String((await body(c)).url ?? "")) }));
  app.post("/api/instance/skill-sources/:id/check", async (c) => c.json(await s.check(c.req.param("id") ?? "")));
  app.delete("/api/instance/skill-sources/:id", async (c) => {
    await s.remove(c.req.param("id") ?? "", who(c));
    return c.json({ ok: true });
  });
}
