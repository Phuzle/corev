import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Capacity } from "../../src/capacity";
import { createApp } from "../../src/server";
import { ControlStore } from "../../src/store/control";
import { Vault } from "../../src/vault";
import { Supervisor } from "../../src/worker/supervisor";
import { MAIN } from "../helpers";

// A real corev listening on a free local port (stores, vault, workers, the mock connector),
// so `corev review` talks to it over HTTP like it would from CI. Call after tempHome().

export async function served() {
  const control = await ControlStore.open();
  const vault = await Vault.open(control);
  const capacity = await Capacity.open(control, { workers: 2 });
  const sup = new Supervisor({ control, vault, capacity, command: [process.execPath, MAIN] });
  let app: ReturnType<typeof createApp>;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: (r) => app.fetch(r) });
  app = createApp({ port: server.port!, publicPort: server.port!, extraHosts: [] }, { control, vault, sup, capacity });
  const base = `http://127.0.0.1:${server.port}`;
  const W = { host: `127.0.0.1:${server.port}`, "x-corev": "1", "content-type": "application/json" };
  return {
    control, vault, sup, app, server, base, port: server.port!,
    /** A request straight to the app as the page would make it (Personal). */
    req: (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      app.request(path, { method, headers: { ...W, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }),
    async close() {
      server.stop(true);
      await sup.close();
      control.close();
    },
  };
}

/** A git repo with one committed file and uncommitted changes the mock reviewer reports on. */
export async function dirtyRepo(dir: string) {
  const repo = join(dir, "repos", "shop");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  return cents;\n}\n");
  await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
  writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  const fee = cents * 0.3;\n  return cents * 2 + fee;\n}\n");
  writeFileSync(join(repo, "src", "cart.ts"), "export const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);\nexport const count = (xs: number[]) => xs.length;\n");
  return repo;
}

/** Captures what the CLI prints. */
export function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) }, all: () => [...out, ...err].join("\n") };
}
