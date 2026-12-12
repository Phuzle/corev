// `bun run dev`: the API (restarting on change) and the page (hot reload) in one go.
//   bun run dev                       Personal edition
//   bun run dev --edition=enterprise  Enterprise edition
// Data lives in .dev-data/<edition>, never in your real ~/.config/corev.
import { mkdirSync } from "node:fs";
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
          const m = name === "web" && l.replace(/\x1b\[[0-9;]*m/g, "").match(/Local:\s+http:\/\/localhost:(\d+)/);
          if (m) console.log(`\ncorev dev (${edition}): open http://corev.localhost:${m[1]}   ·   data: ${home}\n`);
        }
      }
    })();
  }
  return p;
}

const api = start("api", ["bun", "--watch", "src/main.ts", "serve", `--port=${apiPort}`], root, {
  COREV_HOME: home,
  COREV_DEV: "1",
  COREV_BUILD_EDITION: edition,
});
// --bypass-lock: another Vite (a second checkout, the mockups) may already run for this folder.
const web = start("web", ["bunx", "vite", `--port=${arg("web-port") ?? 5173}`, "--bypass-lock"], join(root, "web"), { COREV_API_PORT: String(apiPort) });

const stop = () => {
  api.kill();
  web.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await Promise.race([api.exited, web.exited]);
stop();
