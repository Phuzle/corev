#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { COPYRIGHT, DEFAULT_PORT, VERSION, loadConfig, paths, updateWorkspace } from "./config";
import { recoverJobs } from "./review";
import { createApp } from "./server";

const HELP = `corev ${VERSION}: AI code review you run yourself, for GitHub, GitLab and plain git.
${COPYRIGHT} · MIT licence · https://corev.phuzle.com

Usage:
  corev [up]                start in the background and open the UI
  corev serve               run in the foreground (for Docker, brew services, systemd)
  corev down                stop the background server
  corev status | logs | open
  corev key [anthropic|openai] [--workspace=ID]   save an API key (typed hidden)
  corev version

Options:
  --port=N                  port to listen on (default ${DEFAULT_PORT}, or $COREV_PORT)
  --host=ADDR               address to bind (default 127.0.0.1; Docker uses 0.0.0.0)
  --public-port=N           port the browser uses, if a proxy or Docker maps it
  --allow-host=NAME         another host name the UI may be opened at (repeatable)
  --no-open                 don't open the browser on \`up\`

Settings, keys and reviews live in ${paths.dir}.`;

interface Opts {
  port: number;
  host: string;
  publicPort: number;
  extraHosts: string[];
  open: boolean;
  workspace: string;
  rest: string[];
}

function parse(argv: string[]): Opts {
  const o: Opts = { port: Number(process.env.COREV_PORT) || DEFAULT_PORT, host: process.env.COREV_BIND ?? "127.0.0.1", publicPort: 0, extraHosts: (process.env.COREV_ALLOWED_HOSTS ?? "").split(",").filter(Boolean), open: true, workspace: "", rest: [] };
  for (const a of argv) {
    const [k, v] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, ""];
    if (k === "--port") o.port = Number(v);
    else if (k === "--host") o.host = v;
    else if (k === "--public-port") o.publicPort = Number(v);
    else if (k === "--allow-host") o.extraHosts.push(v);
    else if (k === "--no-open") o.open = false;
    else if (k === "--workspace") o.workspace = v;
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

/** How to start this same program again: the compiled binary, or bun + this file. */
function selfCommand(): string[] {
  const compiled = Bun.main.startsWith("/$bunfs/") || /^[A-Z]:[\\/]~BUN[\\/]/i.test(Bun.main);
  return compiled ? [process.execPath] : [process.execPath, Bun.main];
}

async function up(o: Opts) {
  const running = await healthy(o);
  if (!running) {
    mkdirSync(paths.dir, { recursive: true });
    const log = openSync(paths.log, "a");
    const [bin, ...pre] = selfCommand();
    const child = spawn(bin, [...pre, "serve", `--port=${o.port}`, `--host=${o.host}`, `--public-port=${o.publicPort}`, ...o.extraHosts.map((h) => `--allow-host=${h}`)], {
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
  const cfg = loadConfig();
  const ws = o.workspace || cfg.workspaces[0].id;
  if (!cfg.workspaces.some((w) => w.id === ws)) die(`no workspace "${ws}" (have: ${cfg.workspaces.map((w) => w.id).join(", ")})`);
  const k = await readHidden(`${which} API key for workspace "${ws}": `);
  if (!k) die("no key entered");
  updateWorkspace(ws, (w) => {
    if (which === "anthropic") w.llm.anthropic_key = k;
    else {
      w.llm.openai_key = k;
      w.llm.provider = "openai";
    }
  });
  console.log(`saved to ${paths.config} (readable only by you)`);
}

async function main() {
  const o = parse(process.argv.slice(2));
  const cmd = o.rest[0] ?? "up";
  switch (cmd) {
    case "up":
    case "start":
      return up(o);
    case "serve": {
      recoverJobs();
      const app = createApp({ port: o.port, publicPort: o.publicPort, extraHosts: o.extraHosts });
      const server = Bun.serve({ port: o.port, hostname: o.host, fetch: app.fetch, idleTimeout: 120 });
      console.log(`corev ${VERSION} listening on ${server.hostname}:${server.port}; open ${url(o)}`);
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
      return console.log(`corev ${VERSION} · ${COPYRIGHT}`);
    case "help":
    case "--help":
    case "-h":
      return console.log(HELP);
    default:
      die(`unknown command "${cmd}" (corev --help)`);
  }
}

if (process.argv.includes("--help") || process.argv.includes("-h")) console.log(HELP);
else await main();
