import { gates } from "./gates";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface RunResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

const QUIET_ENV = { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_PAGER: "cat", NO_COLOR: "1", GLAB_NO_PROMPT: "1", GIT_TERMINAL_PROMPT: "0", PAGER: "cat" };

/**
 * Runs a command without a shell. Never throws for a non-zero exit.
 * In a tenant worker it waits for a sandbox slot, and inherits the worker's
 * sandboxed environment.
 */
export function run(cmd: string[], opts: { cwd?: string; stdin?: string; timeoutMs?: number; env?: Record<string, string> } = {}): Promise<RunResult> {
  return gates.sandbox(() => runNow(cmd, opts));
}

async function runNow(cmd: string[], opts: { cwd?: string; stdin?: string; timeoutMs?: number; env?: Record<string, string> }): Promise<RunResult> {
  let proc;
  try {
    proc = Bun.spawn(cmd, {
      cwd: opts.cwd,
      env: { ...process.env, ...QUIET_ENV, ...opts.env },
      stdin: opts.stdin === undefined ? "ignore" : new TextEncoder().encode(opts.stdin),
      stdout: "pipe",
      stderr: "pipe",
      timeout: opts.timeoutMs ?? 180_000,
    });
  } catch {
    return { ok: false, code: 127, stdout: "", stderr: `${cmd[0]} not found` };
  }
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { ok: code === 0, code, stdout, stderr };
}

/** Runs a command and throws an HttpError with its stderr when it fails. */
export async function must(cmd: string[], opts: Parameters<typeof run>[1] = {}): Promise<string> {
  const r = await run(cmd, opts);
  if (!r.ok) {
    const msg = (r.stderr || r.stdout).trim().slice(0, 500);
    throw new HttpError(r.code === 127 ? 501 : 502, `${cmd.slice(0, 3).join(" ")}: ${msg}`);
  }
  return r.stdout;
}

export async function mustJson<T = any>(cmd: string[], opts: Parameters<typeof run>[1] = {}): Promise<T> {
  const out = await must(cmd, opts);
  try {
    return JSON.parse(out || "null");
  } catch {
    throw new HttpError(502, `${cmd.slice(0, 3).join(" ")}: unexpected output`);
  }
}
