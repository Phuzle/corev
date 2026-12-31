import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import type { Context, Hono } from "hono";
import { detectDeploy } from "./api/system";
import { requestActor } from "./auth/request";
import { EDITION, SITE_URL, VERSION } from "./edition";
import { HttpError } from "./exec";
import { guardedFetch } from "./policy/outbound";
import { outboundFrom } from "./policy/outbound-fetch";
import type { UpdateInfo, UpdateInstall } from "./shared/connections";
import type { ControlStore } from "./store/control";

// Is there a newer corev? Main asks GitHub Releases on start and about once a day, and the UI
// shows a notice (web/src/app/update-notice.tsx). corev only tells: it never updates itself, and an
// old version keeps working. The request says nothing about this install, not even its version.

export const RELEASES_URL = "https://api.github.com/repos/phuzle/corev/releases/latest";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_BYTES = 1_000_000;

interface Release {
  version: string;
  url: string | null;
  security: boolean;
}

/** What the last check found. `release` is null while there is none; it survives a check that fails. */
interface Seen {
  tried: number;
  /** The last check that got an answer. */
  at: number | null;
  release: Release | null;
  error: string | null;
}

const SEEN = "update.seen";
const ENABLED = "update.enabled";
const DISMISSED = "update.dismissed";

const parse = (v: string) => /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());

/** A build that came from a release. Source checkouts and `bun run local` builds (0.0.0-…) update with git. */
export const isRelease = (v: string) => {
  const m = parse(v);
  return !!m && !(m[1] === "0" && m[2] === "0" && m[3] === "0");
};

/** Is release `latest` newer than `current`? A final release is newer than its own pre-releases. */
export function newer(latest: string, current: string): boolean {
  const a = parse(latest);
  const b = parse(current);
  if (!a || !b) return false;
  for (const i of [1, 2, 3]) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  return !a[4] && !!b[4];
}

/** GitHub's reply for a release, checked: it ends up in a page. Null when it isn't one to offer. */
export function readRelease(reply: unknown): Release | null {
  const r = (reply ?? {}) as Record<string, unknown>;
  if (typeof r !== "object" || typeof r.tag_name !== "string") throw new Error("the answer isn't a release");
  const m = parse(r.tag_name);
  if (!m) throw new Error("the answer isn't a release");
  if (m[4] || r.prerelease === true || r.draft === true) return null;
  const url = typeof r.html_url === "string" && /^https:\/\/[^\s]{1,500}$/.test(r.html_url) ? r.html_url : null;
  return { version: `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`, url, security: typeof r.name === "string" && /\bsecurity\b/i.test(r.name) };
}

async function readCapped(res: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const c of res.body ?? []) {
    size += c.length;
    if (size > MAX_BYTES) throw new Error("the answer is too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** How this corev was installed, and what updates it. docs/upgrading.md has the same commands. */
export function installOf(version: string, o: { exe?: string; platform?: string; deploy?: string; edition?: string; home?: string } = {}): UpdateInstall {
  const { platform = process.platform, deploy = detectDeploy().kind, edition = EDITION, home = homedir() } = o;
  const exe = o.exe ?? real(process.execPath);
  const bin = edition === "enterprise" ? "corev-enterprise" : "corev";
  const image = `ghcr.io/phuzle/${bin}:${version}`;
  if (deploy === "kubernetes") return { kind: "kubernetes", command: image, hint: `With the Helm chart: helm upgrade with --set image.tag=${version}. Otherwise set this image in your deployment and roll it out.` };
  if (deploy === "docker") return { kind: "docker", command: `docker pull ${image}`, hint: "Then start the container again from this image, with the same volume and options." };
  if (/[\\/]scoop[\\/]/i.test(exe)) return { kind: "scoop", command: `${bin} down; scoop update ${bin}; ${bin}`, hint: "Add the options you start corev with." };
  if (/\/(Cellar|linuxbrew)\//.test(exe)) return { kind: "homebrew", command: `brew update && brew upgrade ${bin}`, hint: `Then restart it: brew services restart ${bin}, or ${bin} down and ${bin}.` };
  // The paths of the machine it describes, not of the one this runs on (tests).
  const path = platform === "win32" ? win32 : posix;
  const dir = path.dirname(exe);
  const env: string[] = [];
  if (platform === "win32") {
    if (edition === "enterprise") env.push(`$env:COREV_EDITION="enterprise"`);
    if (dir.toLowerCase() !== `${home}\\.corev\\bin`.toLowerCase()) env.push(`$env:COREV_INSTALL_DIR='${dir.replaceAll("'", "''")}'`);
    return { kind: "script", command: [`${bin} down`, ...env, `irm ${SITE_URL}/install.ps1 | iex`, bin].join("; "), hint: "In PowerShell. Add the options you start corev with; if it runs as a service, restart the service instead." };
  }
  if (edition === "enterprise") env.push("COREV_EDITION=enterprise");
  if (dir !== path.join(home, ".local", "bin")) env.push(`COREV_INSTALL_DIR='${dir.replaceAll("'", `'\\''`)}'`);
  return { kind: "script", command: `${bin} down; curl -fsSL ${SITE_URL}/install.sh | ${[...env, "sh"].join(" ")} && ${bin}`, hint: "Add the options you start corev with; if it runs as a service, restart the service instead." };
}

export interface UpdateDeps {
  control: ControlStore;
  /** Tests; the values of this build and environment otherwise. */
  version?: string;
  /** $COREV_UPDATE_URL: another address that answers like GitHub's, or "off". */
  url?: string;
  timeoutMs?: number;
}

export class Updates {
  private running: Promise<void> | null = null;
  readonly current: string;
  private url: string;
  constructor(private d: UpdateDeps) {
    this.current = d.version ?? VERSION;
    this.url = d.url ?? (process.env.COREV_UPDATE_URL?.trim() || RELEASES_URL);
  }

  private get off() {
    return this.url.toLowerCase() === "off";
  }
  private async enabled() {
    return !this.off && isRelease(this.current) && (await this.d.control.getSetting<boolean>(ENABLED)) !== false;
  }

  private async seen(): Promise<Seen> {
    return (await this.d.control.getSetting<Seen>(SEEN)) ?? { tried: 0, at: null, release: null, error: null };
  }

  /** Asks now, unless it's off. A failure is kept for the System page and never thrown or logged: being offline is normal. */
  check(): Promise<void> {
    return (this.running ??= this.ask().finally(() => (this.running = null)));
  }

  private async ask() {
    if (!(await this.enabled())) return;
    const before = await this.seen();
    const now = Date.now();
    let seen: Seen;
    try {
      seen = { tried: now, at: now, release: await this.latest(), error: null };
    } catch (e) {
      seen = { ...before, tried: now, error: (e as Error).message };
    }
    // Turned off while it was asking: forget the answer.
    if (await this.enabled()) await this.d.control.setSetting(SEEN, seen);
  }

  private async latest(): Promise<Release | null> {
    const policy = outboundFrom([{ name: "instance", entries: await this.d.control.policyLayer("instance") }]);
    let res: Response;
    let text: string;
    try {
      // Bun would send its own version as the user agent.
      res = await guardedFetch((i, o) => fetch(i, o), policy)(this.url, { headers: { accept: "application/vnd.github+json", "user-agent": "corev" }, signal: AbortSignal.timeout(this.d.timeoutMs ?? 15_000) });
      // No release yet.
      if (res.status === 404) return null;
      if (!res.ok) throw new HttpError(502, `it answered ${res.status}`);
      text = await readCapped(res);
    } catch (e) {
      if (e instanceof HttpError || (e as Error).message === "the answer is too large") throw e;
      throw new Error("no answer");
    }
    let reply: unknown;
    try {
      reply = JSON.parse(text);
    } catch {
      throw new Error("the answer isn't a release");
    }
    return readRelease(reply);
  }

  /** Checks when the last try is a day old (an hour, just after a start, so restarts don't pile up requests), then every hour whether it's due. */
  start(everyMs = HOUR): () => void {
    const tick = async (age: number) => {
      const { tried } = await this.seen();
      // A time in the future is from a clock that was wrong.
      if (tried > Date.now() || Date.now() - tried >= age) await this.check();
    };
    const run = (age: number) => void tick(age).catch(() => {});
    run(HOUR);
    const timer = setInterval(() => run(DAY), everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  async info(who: string): Promise<UpdateInfo> {
    const s = await this.seen();
    const dismissed = (await this.d.control.getSetting<Record<string, string>>(DISMISSED)) ?? {};
    const enabled = await this.enabled();
    const available = enabled && s.release && newer(s.release.version, this.current) ? s.release : null;
    return {
      current: this.current,
      enabled,
      locked: this.off ? "env" : isRelease(this.current) ? null : "source",
      checked_at: s.at,
      error: s.error,
      host: this.off ? null : (URL.parse(this.url)?.host ?? this.url),
      available: available && { ...available, dismissed: dismissed[who] === available.version, install: installOf(available.version) },
    };
  }

  async setEnabled(on: boolean) {
    if (this.off) throw new HttpError(409, "update checks are turned off by COREV_UPDATE_URL");
    await this.d.control.setSetting(ENABLED, on);
    if (on) await this.check();
    else await this.d.control.setSetting(SEEN, undefined);
  }

  /** Hides the notice for one person until a newer version comes. */
  async dismiss(who: string, version: string) {
    const all = (await this.d.control.getSetting<Record<string, string>>(DISMISSED)) ?? {};
    await this.d.control.setSetting(DISMISSED, { ...all, [who]: version });
  }
}

/** Under /api/instance/, which Enterprise keeps to instance admins (src/server.ts). */
export function updateRoutes(app: Hono, updates: Updates, audit: (c: Context, action: string, target?: string, detail?: unknown) => void) {
  const who = (c: Context) => requestActor(c)?.id ?? "";
  const body = (c: Context) => c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);

  app.get("/api/instance/update", async (c) => c.json(await updates.info(who(c))));

  app.put("/api/instance/update", async (c) => {
    const { enabled } = await body(c);
    if (typeof enabled !== "boolean") throw new HttpError(400, "say enabled: true or enabled: false");
    await updates.setEnabled(enabled);
    audit(c, "update.checks", undefined, { on: enabled });
    return c.json(await updates.info(who(c)));
  });

  app.post("/api/instance/update/check", async (c) => {
    await updates.check();
    return c.json(await updates.info(who(c)));
  });

  app.post("/api/instance/update/dismiss", async (c) => {
    const { version } = await body(c);
    const { available } = await updates.info(who(c));
    if (!available || version !== available.version) throw new HttpError(409, "that isn't the update on offer any more");
    await updates.dismiss(who(c), available.version);
    return c.json(await updates.info(who(c)));
  });
}
