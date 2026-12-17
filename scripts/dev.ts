// `bun run dev`: the API (restarting on change) and the page (hot reload) in one go.
//   bun run dev                       Personal edition
//   bun run dev --edition=enterprise  Enterprise edition
// Data lives in .dev-data/<edition>, never in your real ~/.config/corev.
import { mkdirSync, watch } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const edition = arg("edition") === "enterprise" ? "enterprise" : "personal";
const apiPort = Number(arg("port") ?? 4995);
// --data=<name>: a separate dev data folder (.dev-data/<edition>-<name>), so two dev servers
// (parallel sessions) don't share databases and workers.
const data = arg("data")?.replace(/[^a-z0-9-]/gi, "");
const home = join(root, ".dev-data", data ? `${edition}-${data}` : edition);
mkdirSync(home, { recursive: true, mode: 0o700 });

const colors = { api: "\x1b[36m", web: "\x1b[35m" };
function start(name: keyof typeof colors, cmd: string[], cwd: string, env: Record<string, string>) {
  const p = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env, FORCE_COLOR: "1" }, stdout: "pipe", stderr: "pipe" });
  for (const s of [p.stdout, p.stderr]) {
    void (async () => {
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of s) {
        buf += dec.decode(chunk, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const l of lines) {
          console.log(`${colors[name]}${name}\x1b[0m │ ${l}`);
          // Vite picks the next free port when 5173 is taken; say where the page really is.
          const m = name === "web" && l.replace(/\x1b\[[0-9;]*m/g, "").match(/Local:\s+http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
          if (m) console.log(`\ncorev dev (${edition}): open http://corev.localhost:${m[1]}   ·   data: ${home}\n`);
        }
      }
    })();
  }
  return p;
}

const startApi = () =>
  start("api", ["bun", "--watch", "src/main.ts", "serve", `--port=${apiPort}`], root, {
    COREV_HOME: home,
    COREV_DEV: "1",
    COREV_BUILD_EDITION: edition,
  });
let api = startApi();
// --bypass-lock: another Vite (a second checkout, the mockups) may already run for this folder.
const web = start("web", ["bunx", "vite", `--port=${arg("web-port") ?? 5173}`, "--host=127.0.0.1", "--bypass-lock"], join(root, "web"), { COREV_API_PORT: String(apiPort), COREV_BUILD_EDITION: edition });

// `bun --watch` only watches files it loaded. If the API failed to start (an import of a file
// that didn't exist yet, say while several sessions edit at once), creating that file doesn't
// wake it. So: after any change under src/, if the API doesn't answer, start it again.
let restarting = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const healthy = () =>
  fetch(`http://127.0.0.1:${apiPort}/healthz`, { signal: AbortSignal.timeout(1500) })
    .then((r) => r.ok)
    .catch(() => false);
watch(join(root, "src"), { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (restarting || (await healthy())) return;
    restarting = true;
    console.log(`${colors.api}api\x1b[0m │ not answering after a change under src/: starting it again`);
    api.kill();
    await api.exited;
    api = startApi();
    restarting = false;
  }, 2000);
});

const stop = () => {
  api.kill();
  web.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await web.exited;
stop();
