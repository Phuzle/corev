import { appendFileSync, writeFileSync } from "node:fs";
import { DEFAULT_PORT } from "../config";
import { VERSION } from "../edition";
import type { Effort, Review, ReviewState } from "../shared/api";
import { type CiCheck, type CiGate, countFindings, countsLine, type FailLevel, failingFindings, failLevel, liveFindings, renderJson, renderText, SEVERITY_ORDER, toSarif } from "./format";

// `corev review <refs…>`: run a review on a corev server from CI or a terminal, follow it,
// print the findings, and exit 0 (nothing at or over --fail-on), 1 (findings at or over it)
// or 2 (anything went wrong). The GitHub Action and the GitLab template call this.
//
// Without --server it talks to the corev running on this computer (Personal), like the page.
// With --server and --token it talks to a corev server with an org API token (Enterprise).
// The token and passphrase are never printed: every line out goes through `redact`.

export const EXIT = { ok: 0, findings: 1, error: 2 } as const;

export const REVIEW_HELP = `corev review: run a review on a corev server and wait for its findings.

Usage:
  corev review <ref>... [options]
  corev review --check [options]        check the server, token and workspace, and exit

A ref is a pull or merge request URL (https://github.com/acme/web/pull/7), a short ref
(github.com/acme/web#7), or on your own corev a local repo (local:/path/to/repo::uncommitted).

Options:
  --server <url>        corev server ($COREV_SERVER; default: the corev on this computer)
  --token <token>       org API token ($COREV_TOKEN; prefer the variable, so it stays out of ps)
  --workspace <id>      workspace or organization ($COREV_WORKSPACE; default: the only one)
  --group <id>          agent group: quick, standard, deep or your own
  --effort <level>      low, medium, high, xhigh or max
  --post                post the review to the pull request (needs review.post; policy applies)
  --fail-on <level>     exit 1 on findings at or over: critical (default), major|high,
                        minor|medium, nit|low, or none. Works only when "Let CI fail
                        jobs on findings" is on in Policies (off by default).
  --format <f>          text (default), json, markdown, sarif or codequality (GitLab)
  --output <file>       write --format to this file; the log still gets the text summary
  --timeout <t>         give up waiting after this long: 90s, 30m (default), 2h
  --wait-ci             wait for the head commit's other CI checks first (not from a check
                        the review itself must wait for)
  -h, --help            this help

Exit codes: 0 no findings at or over --fail-on, or failing jobs is off, 1 findings at or
over it, 2 an error.`;

const FORMATS = ["text", "json", "markdown", "sarif", "codequality"] as const;
type Format = (typeof FORMATS)[number];
const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
const TERMINAL: ReviewState[] = ["done", "error", "cancelled"];

export interface ReviewArgs {
  refs: string[];
  server: string;
  token: string;
  workspace: string;
  group?: string;
  effort?: Effort;
  post: boolean;
  failOn: FailLevel;
  format: Format;
  output?: string;
  timeoutMs: number;
  waitCi: boolean;
  check: boolean;
  help: boolean;
}

export class UsageError extends Error {}

/** "90s", "30m", "2h", or a number of seconds. */
export function parseDuration(v: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/i.exec(v.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = (m[2] ?? "s").toLowerCase();
  const ms = unit === "ms" ? n : unit === "s" ? n * 1000 : unit === "m" ? n * 60_000 : n * 3_600_000;
  return ms > 0 ? Math.round(ms) : undefined;
}

/** Flags as `--flag value` or `--flag=value`, then the environment, then defaults. */
export function parseReviewArgs(argv: string[], env: Record<string, string | undefined> = process.env): ReviewArgs {
  const a: ReviewArgs = {
    refs: [], server: env.COREV_SERVER ?? "", token: env.COREV_TOKEN ?? "", workspace: env.COREV_WORKSPACE ?? "",
    post: false, failOn: "critical", format: "text", timeoutMs: 30 * 60_000, waitCi: false, check: false, help: false,
  };
  const valued = new Set(["--server", "--token", "--workspace", "-w", "--group", "--effort", "--fail-on", "--format", "--output", "-o", "--timeout"]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      a.refs.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      a.refs.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    let value: string | undefined = eq > 0 ? arg.slice(eq + 1) : undefined;
    if (valued.has(name) && value === undefined) {
      value = argv[++i];
      if (value === undefined) throw new UsageError(`${name} needs a value`);
    } else if (!valued.has(name) && value !== undefined && !["--post", "--wait-ci"].includes(name)) throw new UsageError(`unknown option ${name}`);
    switch (name) {
      case "--server": a.server = value!; break;
      case "--token": a.token = value!; break;
      case "--workspace": case "-w": a.workspace = value!; break;
      case "--group": a.group = value!; break;
      case "--effort":
        if (!EFFORTS.includes(value as Effort)) throw new UsageError(`--effort takes ${EFFORTS.join(", ")}`);
        a.effort = value as Effort;
        break;
      case "--fail-on": {
        const l = failLevel(value!);
        if (!l) throw new UsageError("--fail-on takes critical, major (high), minor (medium), nit (low) or none");
        a.failOn = l;
        break;
      }
      case "--format":
        if (!FORMATS.includes(value as Format)) throw new UsageError(`--format takes ${FORMATS.join(", ")}`);
        a.format = value as Format;
        break;
      case "--output": case "-o": a.output = value!; break;
      case "--timeout": {
        const ms = parseDuration(value!);
        if (!ms) throw new UsageError("--timeout takes a duration like 90s, 30m or 2h");
        a.timeoutMs = ms;
        break;
      }
      case "--post": a.post = value === undefined || value === "true"; break;
      case "--wait-ci": a.waitCi = value === undefined || value === "true"; break;
      case "--check": a.check = true; break;
      case "--help": case "-h": a.help = true; break;
      default: throw new UsageError(`unknown option ${name} (corev review --help)`);
    }
  }
  a.server = a.server.trim().replace(/\/+$/, "");
  a.token = a.token.trim();
  a.workspace = a.workspace.trim();
  if (a.server && !/^https?:\/\/[^/\s]+/i.test(a.server)) throw new UsageError("--server takes a URL like https://corev.example.com");
  if (!a.help && !a.check && !a.refs.length) throw new UsageError("name at least one pull request or ref to review (corev review --help)");
  return a;
}

// ---------------------------------------------------------------- talking to corev

export class CliError extends Error {}

interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

class Client {
  cookie = "";
  constructor(
    readonly base: string,
    private readonly token: string,
    private readonly redact: (s: string) => string,
  ) {}

  headers(extra: Record<string, string> = {}) {
    const h: Record<string, string> = { "user-agent": `corev-cli/${VERSION}`, "x-corev": "1", ...extra };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.cookie) h.cookie = this.cookie;
    return h;
  }

  async raw(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    try {
      return await fetch(`${this.base}${path}`, {
        method,
        headers: this.headers(body === undefined ? {} : { "content-type": "application/json" }),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(60_000),
        redirect: "manual",
      });
    } catch (e) {
      if ((e as Error).name === "AbortError" && signal?.aborted) throw e;
      throw new CliError(`can't reach corev at ${this.base}: ${this.redact((e as Error).message)}`);
    }
  }

  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.raw(method, path, body);
    const text = await r.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {}
    if (!r.ok) throw new CliError(this.explain(r.status, typeof data?.error === "string" ? data.error : text.slice(0, 200)));
    if (data === null && text) throw new CliError(`${this.base} didn't answer like a corev server (HTTP ${r.status})`);
    return data as T;
  }

  async text(path: string): Promise<string> {
    const r = await this.raw("GET", path);
    const t = await r.text();
    if (!r.ok) throw new CliError(this.explain(r.status, t.slice(0, 200)));
    return t;
  }

  explain(status: number, msg: string): string {
    msg = this.redact(msg.trim());
    if (status === 403 && msg.startsWith("open corev at")) {
      const host = new URL(this.base).host;
      return `corev refused the host name ${host}: start the server with --allow-host=${new URL(this.base).hostname} (or COREV_ALLOWED_HOSTS)`;
    }
    if (status === 401) return this.token ? `the server refused the token (wrong, expired or revoked, or its creator left the organization): ${msg}` : `${msg}${/sign in/i.test(msg) ? ": pass an API token with --token or COREV_TOKEN" : ""}`;
    if (status === 403) return `not allowed: ${msg}`;
    if (status >= 300 && status < 400) return `the server redirected (HTTP ${status}): check --server`;
    return `${msg || "request failed"} (HTTP ${status})`;
  }
}

interface Meta {
  version: string;
  edition: "personal" | "enterprise";
  tenant_word: string;
  me: { name: string; kind: string } | null;
  vault: { locked: boolean; passphrase: boolean; signed_in: boolean };
  workspaces: { id: string; name: string }[];
}

/** Turns every secret this run knows into "***" before anything is printed or written. */
export function redactor(secrets: string[]) {
  const s = secrets.filter((x) => x && x.length >= 4);
  return (text: string) => s.reduce((t, x) => t.split(x).join("***"), text);
}

async function connect(a: ReviewArgs, env: Record<string, string | undefined>, redact: (s: string) => string, io: Io) {
  const local = !a.server;
  const base = a.server || `http://localhost:${Number(env.COREV_PORT) || DEFAULT_PORT}`;
  const client = new Client(base, a.token, redact);
  let meta: Meta;
  try {
    meta = await client.json<Meta>("GET", "/api/meta");
  } catch (e) {
    if (local && e instanceof CliError && e.message.startsWith("can't reach")) throw new CliError(`no corev is running on this computer (${base}): start it with \`corev up\`, or pass --server`);
    throw e;
  }
  if (!meta || typeof meta.edition !== "string") throw new CliError(`${base} didn't answer like a corev server`);
  if (meta.edition === "enterprise" && !a.token) throw new CliError(`${base} is corev Enterprise: pass an organization API token with --token or COREV_TOKEN (Organization → API tokens)`);
  if (meta.edition === "enterprise" && !meta.me) throw new CliError("the server refused the token (wrong, expired or revoked, or its creator left the organization)");
  if (meta.edition === "personal" && a.token) io.err("corev: this server is corev Personal, which doesn't use API tokens; ignoring the token");
  if (meta.edition === "personal" && !meta.vault.signed_in) {
    // Personal with a passphrase: unlock with COREV_PASSPHRASE, like the page does.
    const pass = env.COREV_PASSPHRASE ?? "";
    if (!pass) throw new CliError("this corev has a passphrase: unlock it in the browser, or set COREV_PASSPHRASE for this command");
    const r = await client.raw("POST", "/api/vault/unlock", { passphrase: pass });
    if (!r.ok) throw new CliError(client.explain(r.status, ((await r.json().catch(() => ({}))) as any).error ?? ""));
    client.cookie = (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    meta = await client.json<Meta>("GET", "/api/meta");
  }
  let ws = a.workspace;
  const list = meta.workspaces ?? [];
  if (!ws) {
    if (list.length === 1 || (meta.edition === "personal" && list.length)) ws = list[0]!.id;
    else if (!list.length) throw new CliError(`no ${meta.tenant_word} to review in`);
    else throw new CliError(`pick a ${meta.tenant_word} with --workspace or COREV_WORKSPACE (have: ${list.map((w) => w.id).join(", ")})`);
  } else if (list.length && !list.some((w) => w.id === ws)) {
    throw new CliError(`no ${meta.tenant_word} "${ws}" for ${meta.edition === "enterprise" ? "this token" : "you"} (have: ${list.map((w) => w.id).join(", ") || "none"})`);
  }
  return { client, meta, ws, base, wsPath: `/api/w/${encodeURIComponent(ws)}` };
}

// ---------------------------------------------------------------- following a review

/** Reads an SSE stream, calling `on` per event, until it ends or `signal` aborts. */
async function readSse(body: ReadableStream<Uint8Array>, on: (event: string, data: any) => void) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      try {
        on(event, JSON.parse(data.join("\n") || "null"));
      } catch {}
    }
  }
}

/**
 * Waits for the review to finish: live events for progress lines, and a poll as a backstop
 * (proxies that buffer or drop SSE). Throws on timeout; the review keeps running then.
 */
async function follow(conn: Awaited<ReturnType<typeof connect>>, id: string, timeoutMs: number, io: Io, pollMs: number): Promise<Review> {
  const { client, wsPath } = conn;
  const stop = new AbortController();
  const deadline = Date.now() + timeoutMs;
  let lastState = "";
  const note = (state: string, progress?: number) => {
    if (state === lastState) return;
    lastState = state;
    io.err(`corev: ${state.replace("_", " ")}${progress ? ` (${Math.round(progress * 100)}%)` : ""}`);
  };
  const events = (async () => {
    try {
      const r = await client.raw("GET", `${wsPath}/events`, undefined, stop.signal);
      if (!r.ok || !r.body) return;
      await readSse(r.body, (event, data) => {
        if (event === "review" && data?.id === id) note(String(data.state));
        else if (event === "review.run" && data?.review === id && data.type === "node" && (data.run?.state === "done" || data.run?.state === "failed")) {
          const run = data.run;
          io.err(`corev:   ${run.agent}${run.task && run.task !== "review" ? ` (${run.task})` : ""} ${run.state === "done" ? `done${run.findings ? `, ${run.findings} finding${run.findings === 1 ? "" : "s"}` : ""}` : `failed${run.error ? `: ${run.error}` : ""}`}`);
        }
      });
    } catch {}
  })();
  try {
    for (;;) {
      const r = await client.json<Review>("GET", `${wsPath}/reviews/${encodeURIComponent(id)}`);
      note(r.state, r.state === "reviewing" ? r.progress : undefined);
      if (TERMINAL.includes(r.state)) return r;
      if (Date.now() > deadline) throw new CliError(`gave up waiting after ${Math.round(timeoutMs / 1000)} s; the review keeps running on the server`);
      await Bun.sleep(Math.min(pollMs, Math.max(50, deadline - Date.now())));
    }
  } finally {
    stop.abort();
    await events;
  }
}

// ---------------------------------------------------------------- output

/** GitLab Code Quality report (the merge request widget): one entry per finding. */
export function toCodeQuality(r: Review) {
  const sev = { critical: "critical", major: "major", minor: "minor", nit: "info" } as const;
  return liveFindings(r).map((f) => ({
    description: `${f.title}: ${f.body}`.slice(0, 1000),
    check_name: `corev/${f.category}`,
    fingerprint: new Bun.CryptoHasher("sha256").update(`${f.category}\0${f.path}\0${f.title}`).digest("hex").slice(0, 32),
    severity: sev[f.severity],
    location: { path: f.path, lines: { begin: f.side === "LEFT" ? (f.line_pair?.new ?? 1) : f.start_line || f.line || 1 } },
  }));
}

async function render(format: Format, r: Review, url: string, failOn: FailLevel, conn: Awaited<ReturnType<typeof connect>>): Promise<string> {
  switch (format) {
    case "text": return renderText(r, url);
    case "json": return JSON.stringify(renderJson(r, url, failOn), null, 2);
    case "sarif": return JSON.stringify(toSarif(r, { version: VERSION, url }), null, 2);
    case "codequality": return JSON.stringify(toCodeQuality(r), null, 2);
    case "markdown": return conn.client.text(`${conn.wsPath}/reviews/${encodeURIComponent(r.id)}/markdown`);
  }
}

/** On GitHub Actions: step outputs and a job summary line. Elsewhere nothing. */
function githubOutputs(env: Record<string, string | undefined>, r: Review, url: string, failed: boolean) {
  const c = countFindings(r);
  if (env.GITHUB_OUTPUT) {
    const lines = [`review-id=${r.id}`, `review-url=${url}`, `findings=${c.total}`, ...SEVERITY_ORDER.map((s) => `${s}=${c[s]}`), `failed=${failed}`];
    appendFileSync(env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### corev review\n\n${countsLine(c)}${failed ? " · **failing**" : ""} · [open the review](${url})\n`);
}

// ---------------------------------------------------------------- the command

export interface RunDeps {
  env?: Record<string, string | undefined>;
  io?: Io;
  /** How often to poll the review (the SSE stream gives progress in between). */
  pollMs?: number;
}

export async function runReviewCli(argv: string[], deps: RunDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const raw: Io = deps.io ?? { out: (s) => process.stdout.write(s + "\n"), err: (s) => process.stderr.write(s + "\n") };
  let redact = redactor([env.COREV_TOKEN ?? "", env.COREV_PASSPHRASE ?? ""]);
  const io: Io = { out: (s) => raw.out(redact(s)), err: (s) => raw.err(redact(s)) };
  let a: ReviewArgs;
  try {
    a = parseReviewArgs(argv, env);
  } catch (e) {
    // A token passed as a flag may be in argv: redact every value we were given.
    redact = redactor([...argv.filter((x) => x.length >= 12), env.COREV_TOKEN ?? "", env.COREV_PASSPHRASE ?? ""]);
    io.err(`corev review: ${(e as Error).message}`);
    return EXIT.error;
  }
  if (a.help) {
    io.out(REVIEW_HELP);
    return EXIT.ok;
  }
  redact = redactor([a.token, env.COREV_TOKEN ?? "", env.COREV_PASSPHRASE ?? ""]);
  try {
    const conn = await connect(a, env, redact, io);
    if (a.check) {
      const c = await conn.client.json<CiCheck>("GET", `${conn.wsPath}/ci/check`);
      io.out(`corev ${conn.meta.version} (${conn.meta.edition}) at ${conn.base}`);
      io.out(`${conn.meta.tenant_word} "${conn.ws}" as ${c.actor}: ${(["run", "post", "view"] as const).map((k) => `${k} ${c.can[k] ? "yes" : "no"}`).join(", ")}`);
      if (!c.can.run) {
        io.err("corev review: this token can't run reviews here (it needs the review.run scope)");
        return EXIT.error;
      }
      return EXIT.ok;
    }

    const options: Record<string, unknown> = {};
    if (a.group) options.group = a.group;
    if (a.effort) options.effort = a.effort;
    if (a.waitCi) options.ci_wait = true;
    const started = await conn.client.json<{ id: string }>("POST", `${conn.wsPath}/reviews`, { refs: a.refs, options });
    const url = `${conn.base}/w/${encodeURIComponent(conn.ws)}/reviews/${encodeURIComponent(started.id)}`;
    io.err(`corev: started review ${started.id}: ${url}`);

    let r = await follow(conn, started.id, a.timeoutMs, io, deps.pollMs ?? 2000);
    if (r.state !== "done") throw new CliError(`the review ${r.state === "cancelled" ? "was cancelled" : `failed: ${r.error ?? "unknown error"}`} (${url})`);

    // CI fails a job on findings only when the org turned that on (policy ci.fail_jobs), so
    // not knowing the policy counts as off.
    let failOn = a.failOn;
    if (failOn !== "none") {
      const gate = await conn.client.json<CiGate>("GET", `${conn.wsPath}/ci/gate/${encodeURIComponent(r.id)}?fail_on=${failOn}`).catch((e) => {
        io.err(`corev: couldn't read whether findings may fail this job (${(e as Error).message}), so they won't`);
        return null;
      });
      if (gate && !gate.allowed) io.err(`corev: not failing the job: ${gate.reason}`);
      failOn = gate?.fail_on ?? "none";
    }

    let postError = "";
    if (a.post) {
      for (const [i, c] of r.changes.entries()) {
        if (c.posted) {
          io.err(`corev: ${c.url ?? c.ref} already has this review: ${c.posted.url}`);
          continue;
        }
        if (!c.can_post) {
          io.err(`corev: ${c.ref} can't be posted to (a local change)`);
          continue;
        }
        const findings = liveFindings(r).filter((f) => f.change === i).map((f) => ({ id: f.id }));
        try {
          const p = await conn.client.json<{ url: string | null; inline: number; failed: number }>("POST", `${conn.wsPath}/reviews/${encodeURIComponent(r.id)}/post`, { change: i, summary: c.summary || r.summary || "", findings });
          io.err(`corev: posted to ${c.url ?? c.ref}: ${p.inline} inline comment${p.inline === 1 ? "" : "s"}${p.url ? ` (${p.url})` : ""}`);
        } catch (e) {
          postError = `couldn't post to ${c.url ?? c.ref}: ${(e as Error).message}`;
          io.err(`corev review: ${postError}`);
        }
      }
      if (!postError) r = await conn.client.json<Review>("GET", `${conn.wsPath}/reviews/${encodeURIComponent(r.id)}`);
    }

    const failing = failingFindings(r, failOn);
    const body = await render(a.format, r, url, failOn, conn);
    if (a.output) {
      writeFileSync(a.output, redact(body) + (body.endsWith("\n") ? "" : "\n"));
      io.out(renderText(r, url));
      io.err(`corev: wrote ${a.format} to ${a.output}`);
    } else io.out(body);
    githubOutputs(env, r, url, failing.length > 0);

    if (postError) return EXIT.error;
    if (failing.length) {
      io.err(`corev: failing: ${failing.length} finding${failing.length === 1 ? "" : "s"} at or over ${failOn}`);
      return EXIT.findings;
    }
    return EXIT.ok;
  } catch (e) {
    io.err(`corev review: ${e instanceof CliError ? e.message : `${(e as Error).name}: ${(e as Error).message}`}`);
    return EXIT.error;
  }
}
