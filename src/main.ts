#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Capacity, type CapacityKind } from "./capacity";
import { DEFAULT_PORT, readWorkspace, writeWorkspace } from "./config";
import { COPYRIGHT, EDITION, IS_DEV, SITE_URL, VERSION } from "./edition";
import { enterprise, loadEdition } from "./edition-ext";
import { openPrivateLog, paths, privateDir } from "./paths";
import { selfCommand } from "./self";
import { createApp } from "./server";
import { ControlStore } from "./store/control";
import { TenantStore } from "./store/tenant";
import { ensureDefaultTenant } from "./store/tenants";
import { Updates } from "./update";
import { Vault } from "./vault";
import { startRetention } from "./retention";
import { runWorker } from "./worker/main";
import { Supervisor } from "./worker/supervisor";

const HELP = `corev${EDITION === "enterprise" ? "-enterprise" : ""} ${VERSION}: AI code review you run yourself, for GitHub, GitLab and plain git.
${COPYRIGHT} · ${EDITION === "enterprise" ? "PolyForm Noncommercial, commercial licences from Phuzle Labs" : "FSL-1.1-ALv2"} · ${SITE_URL}

Usage:
  corev [up]                start in the background and open the UI
  corev serve               run in the foreground (for Docker, brew services, systemd)
  corev down                stop the background server
  corev status | logs | open
  corev key [anthropic|openai] [--workspace=ID] [--model=NAME]
                            save an API key (typed hidden); openai needs --model
  corev dev seed            add a Demo workspace with finished reviews (source checkouts)
  corev review <PR URL>…    review from CI or a terminal (corev review --help)
  corev mcp                 corev's MCP server over stdio, for Claude Code and other agents (corev mcp --help)
  corev db migrate|check    the database: migrations, health, SQLite → PostgreSQL (corev db --help)
  corev backup              a consistent copy of all data, as SQLite files
  corev version

Options:
  --port=N                  port to listen on (default ${DEFAULT_PORT}, or $COREV_PORT)
  --host=ADDR               address to bind (default 127.0.0.1; Docker uses 0.0.0.0)
  --public-port=N           port the browser uses, if a proxy or Docker maps it
  --allow-host=NAME         another host name the UI may be opened at (repeatable)
  --no-open                 don't open the browser on \`up\`
  --workers=N               tenant worker processes alive at once ($COREV_WORKERS)
  --concurrency=N           model calls in flight across corev ($COREV_CONCURRENCY)
  --sandboxes=N             git/gh/glab subprocesses at once ($COREV_SANDBOXES)
                            (without these, set them on the System page)

Settings, keys and reviews live in ${paths.dir}.`;

interface Opts {
  port: number;
  host: string;
  publicPort: number;
  extraHosts: string[];
  open: boolean;
  workspace: string;
  tenant: string;
  capacity: Partial<Record<CapacityKind, number>>;
  model: string;
  rest: string[];
}

function parse(argv: string[]): Opts {
  const o: Opts = { port: Number(process.env.COREV_PORT) || DEFAULT_PORT, host: process.env.COREV_BIND ?? "127.0.0.1", publicPort: 0, extraHosts: (process.env.COREV_ALLOWED_HOSTS ?? "").split(",").filter(Boolean), open: true, workspace: "", tenant: "", capacity: {}, model: "", rest: [] };
  for (const a of argv) {
    const [k, v] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, ""];
    if (k === "--port") o.port = Number(v);
    else if (k === "--host") o.host = v;
    else if (k === "--public-port") o.publicPort = Number(v);
    else if (k === "--allow-host") o.extraHosts.push(v);
    else if (k === "--no-open") o.open = false;
    else if (k === "--workspace") o.workspace = v;
    else if (k === "--tenant") o.tenant = v;
    else if (k === "--model") o.model = v;
    else if (k === "--workers" || k === "--concurrency" || k === "--sandboxes") {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) die(`${k} takes a whole number above 0`);
      o.capacity[k.slice(2) as CapacityKind] = n;
    }
    else if (k === "--dev") {}
    else if (a === "--version" || a === "-v" || a === "--help" || a === "-h") o.rest.unshift(a);
    else if (a.startsWith("-")) die(`unknown option ${a} (corev --help)`);
    else o.rest.push(a);
  }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) die("--port takes a port number");
  o.publicPort ||= Number(process.env.COREV_PUBLIC_PORT) || o.port;
  return o;
}

function die(msg: string): never {
  console.error(`corev: ${msg}`);
  process.exit(1);
}

const url = (o: Opts) => `http://corev.localhost:${o.publicPort}`;

async function healthy(o: Opts): Promise<string | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${o.port}/healthz`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? ((await r.json()) as any).version : null;
  } catch {
    return null;
  }
}

function openBrowser(target: string) {
  const cmd = process.platform === "darwin" ? ["open", target] : process.platform === "win32" ? ["cmd", "/c", "start", "", target] : ["xdg-open", target];
  try {
    spawn(cmd[0], cmd.slice(1), { stdio: "ignore", detached: true }).unref();
  } catch {}
}

async function up(o: Opts) {
  const running = await healthy(o);
  if (!running) {
    // The log can hold review errors and host names: only this user may read it.
    privateDir(paths.dir);
    const log = openPrivateLog(paths.log);
    const [bin, ...pre] = selfCommand();
    const caps = Object.entries(o.capacity).map(([k, v]) => `--${k}=${v}`);
    const child = spawn(bin, [...pre, "serve", `--port=${o.port}`, `--host=${o.host}`, `--public-port=${o.publicPort}`, ...o.extraHosts.map((h) => `--allow-host=${h}`), ...caps], {
      detached: true,
      stdio: ["ignore", log, log],
      env: process.env,
    });
    child.unref();
    writeFileSync(paths.pid, String(child.pid));
    for (let i = 0; i < 40 && !(await healthy(o)); i++) await Bun.sleep(150);
    if (!(await healthy(o))) die(`the server didn't start; see ${paths.log}`);
  }
  console.log(`corev is running at ${url(o)}`);
  // Enterprise first run: the server keeps the setup link out of its log, in a file only this user can read.
  const setup = enterprise()?.setupNotice();
  if (setup) console.log(`\n${setup}`);
  if (o.open) openBrowser(url(o));
}

async function down(o: Opts) {
  let pid = 0;
  try {
    pid = Number(readFileSync(paths.pid, "utf8"));
  } catch {}
  if (pid) {
    try {
      process.kill(pid);
    } catch {}
    rmSync(paths.pid, { force: true });
  }
  for (let i = 0; i < 20 && (await healthy(o)); i++) await Bun.sleep(100);
  console.log((await healthy(o)) ? `something else is serving on port ${o.port}` : "stopped");
}

async function readHidden(label: string): Promise<string> {
  if (!process.stdin.isTTY) return (await new Response(Bun.stdin.stream()).text()).trim();
  process.stdout.write(label);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  let value = "";
  return new Promise((resolve) => {
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value.trim());
        }
        if (ch === "\u0003") process.exit(130);
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

async function key(o: Opts) {
  const which = o.rest[1] ?? "anthropic";
  if (which !== "anthropic" && which !== "openai") die("key takes anthropic or openai");
  const { control, vault } = await openStores();
  if (vault.locked && !vault.unlock(await readHidden("corev passphrase: "))) die("wrong passphrase");
  await ensureDefaultTenant(control, vault);
  const tenants = await control.tenants();
  const ws = o.workspace || tenants[0]?.id;
  if (!ws || !await control.tenant(ws)) die(`no workspace "${ws}" (have: ${tenants.map((t) => t.id).join(", ")})`);
  const store = await TenantStore.open(ws, await vault.tenantKey(ws));
  const w = await readWorkspace(store);
  let k: string;
  if (which === "anthropic") {
    k = await readHidden(`anthropic API key for workspace "${ws}": `);
    if (!k) die("no key entered");
    w.llm.anthropic_key = k;
    w.llm.provider = "anthropic";
  } else {
    // The OpenAI fallback has no default model: reviews need one named.
    const model = o.model || w.llm.openai_model;
    if (!model) die("corev key openai needs --model=NAME, the model reviews run on (for example --model=gpt-5)");
    k = await readHidden(`openai API key for workspace "${ws}" (Enter to use OPENAI_API_KEY): `);
    if (k) w.llm.openai_key = k;
    w.llm.openai_model = model;
    w.llm.provider = "openai";
  }
  await writeWorkspace(store, w);
  if (k) await store.audit({ actor: "cli", action: "secret.set", target: `llm.${which}_key` });
  store.close();
  if (k) console.log(`saved, encrypted, in workspace "${ws}"`);
  else if (w.llm.openai_key) console.log(`kept the saved key; workspace "${ws}" now reviews with ${w.llm.openai_model}`);
  else console.log(`workspace "${ws}" reviews with ${w.llm.openai_model} and OPENAI_API_KEY; turn on Settings → Use this computer's logins`);
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const inContainer = () => process.env.COREV_IN_CONTAINER === "1" || existsSync("/.dockerenv");

/** Opens control.db and the vault, turning setup problems into one clear line. */
async function openStores() {
  try {
    // control.db, or the control schema on PostgreSQL with COREV_DATABASE_URL (src/store/open.ts).
    const control = await ControlStore.open();
    return { control, vault: await Vault.open(control) };
  } catch (e) {
    die((e as Error).message);
  }
}

async function serve(o: Opts) {
  privateDir(paths.dir);
  const { control, vault } = await openStores();
  // The vault has it now. A subprocess, or a dump of this process's environment, shouldn't.
  // (`bun --watch` restarts a dev server with the environment as it is then, so there it stays.)
  if (!IS_DEV) delete process.env.COREV_MASTER_KEY;
  if (EDITION === "personal" && !LOOPBACK.has(o.host) && !vault.hasPassphrase && !inContainer()) {
    die(`binding ${o.host} would let anyone on your network use your keys: set a passphrase first (Settings → Security), or keep --host=127.0.0.1`);
  }
  if (EDITION === "personal" && !LOOPBACK.has(o.host) && !vault.hasPassphrase && inContainer()) {
    console.warn("corev: running in a container without a passphrase; publish the port to 127.0.0.1 only (-p 127.0.0.1:4985:4985)");
  }
  if (!vault.locked) await ensureDefaultTenant(control, vault);
  else console.log("corev: locked; unlock it with your passphrase in the browser");
  const capacity = await Capacity.open(control, o.capacity);
  const sup = new Supervisor({ control, vault, capacity });
  const updates = new Updates({ control });
  const app = createApp({ port: o.port, publicPort: o.publicPort, extraHosts: o.extraHosts }, { control, vault, sup, capacity, updates });
  startRetention({ control, vault, sup });
  const server = Bun.serve({ port: o.port, hostname: o.host, fetch: app.fetch, idleTimeout: 120 });
  const stopUpdates = updates.start();
  const caps = capacity.all();
  console.log(`corev ${VERSION} (${EDITION}) listening on ${server.hostname}:${server.port}; open ${url(o)}`);
  console.log(`capacity: ${caps.workers.value} workers, ${caps.concurrency.value} model calls, ${caps.sandboxes.value} sandboxes at once`);
  const shutdown = async () => {
    stopUpdates();
    server.stop();
    await sup.close();
    control.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function main() {
  const o = parse(process.argv.slice(2));
  const cmd = o.rest[0] ?? "up";
  switch (cmd) {
    case "up":
    case "start":
      return up(o);
    case "serve":
      return serve(o);
    case "worker":
      return runWorker(o.tenant);
    case "dev": {
      if (!IS_DEV) die("`corev dev` is for source checkouts (or COREV_DEV=1)");
      if (o.rest[1] !== "seed") die("usage: corev dev seed");
      const { control, vault } = await openStores();
      if (vault.locked && !vault.unlock(await readHidden("corev passphrase: "))) die("wrong passphrase");
      const { seed } = await import("./dev/seed");
      const demo = await seed(control, vault);
      console.log(`seeded workspace "${demo}" with demo reviews`);
      const ext = enterprise();
      if (ext) console.log(await ext.seed(control, vault, demo));
      return;
    }
    case "down":
    case "stop":
      return down(o);
    case "status": {
      const v = await healthy(o);
      console.log(v ? `running at ${url(o)} (version ${v})` : "not running (corev up)");
      if (!v) process.exitCode = 1;
      return;
    }
    case "logs":
      if (!existsSync(paths.log)) return console.log("no log yet");
      return void spawn(process.platform === "win32" ? "powershell" : "tail", process.platform === "win32" ? ["-Command", `Get-Content -Wait -Tail 100 '${paths.log}'`] : ["-n", "100", "-f", paths.log], { stdio: "inherit" });
    case "open":
      if (!(await healthy(o))) return up(o);
      return openBrowser(url(o));
    case "key":
      return key(o);
    case "version":
      return console.log(VERSION);
    case "--version":
    case "-v":
      return console.log(`corev${EDITION === "enterprise" ? "-enterprise" : ""} ${VERSION} · ${COPYRIGHT}`);
    case "help":
    case "--help":
    case "-h":
      return console.log(HELP);
    default:
      die(`unknown command "${cmd}" (corev --help)`);
  }
}

// Enterprise code first (src/edition-ext.ts), then the command.
await loadEdition();

// `corev review` and `corev mcp` read their own flags (and their own --help).
const sub = process.argv[2];
if (sub === "review") process.exitCode = await (await import("./cli/review")).runReviewCli(process.argv.slice(3));
else if (sub === "db" || sub === "backup") process.exitCode = await (await import("./cli/db")).runDbCli(sub, process.argv.slice(3));
else if (sub === "mcp") process.exitCode = await (await import("./integrations/mcp/stdio")).runMcpStdio(process.argv.slice(3));
else if (process.argv.includes("--help") || process.argv.includes("-h")) console.log(HELP);
else await main();
