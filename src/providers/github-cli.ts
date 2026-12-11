import type { Subprocess } from "bun";
import type { Workspace } from "../config";
import { HttpError, run } from "../exec";
import type { GhLoginState } from "../shared/connections";
import { forgetGhLogin } from "./github";

// A workspace's own gh login. The tenant worker runs with a sandbox HOME (and
// GH_CONFIG_DIR) of its own (src/worker/sandbox.ts), so `gh auth login --web` here
// stores the login for this workspace only, never in the user's real gh config.
// gh prints a one-time code and a URL; the UI shows both, and the user approves
// the device on GitHub. The token is kept in the sandbox's hosts.yml
// (--insecure-storage), since the sandbox can't reach the OS keychain. It spawns gh
// directly rather than through exec.run: the process lives for minutes and its output
// is read while it runs. Arguments are an argv array; the host was validated on save.

/** GitHub's device codes last 15 minutes. */
const LOGIN_TIMEOUT_MS = 15 * 60_000;
/** How long to wait for gh to print the code before giving up. */
const CODE_WAIT_MS = 20_000;

interface Pending {
  proc: Subprocess;
  state: GhLoginState;
  output: string;
}

let current: Pending | null = null;

const ENV = { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_PAGER: "cat", NO_COLOR: "1", GH_SPINNER_DISABLED: "1", CLICOLOR: "0" };

/** Pulls the device code, the URL and the account name out of what gh prints. */
export function parseGhOutput(text: string): { code?: string; url?: string; login?: string } {
  const code = text.match(/one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i)?.[1];
  const url = text.match(/(https?:\/\/[^\s]+\/login\/device)\b/)?.[1];
  const login = text.match(/Logged in (?:to [^\s]+ account|as)\s+([\w-]+)/)?.[1];
  return { ...(code ? { code } : {}), ...(url ? { url } : {}), ...(login ? { login } : {}) };
}

function hostCredentials() {
  return process.env.COREV_HOST_CREDENTIALS === "1";
}

export function ghLoginState(): GhLoginState {
  if (hostCredentials()) return { state: "unavailable", error: "This workspace uses this computer's gh login. Run gh auth login in a terminal to change it." };
  if (!current) return { state: "idle" };
  return current.state;
}

async function readInto(stream: ReadableStream<Uint8Array> | null | undefined, p: Pending) {
  if (!stream) return;
  const dec = new TextDecoder();
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    p.output = (p.output + dec.decode(chunk, { stream: true })).slice(-8000);
    const got = parseGhOutput(p.output);
    if (p.state.state === "waiting") Object.assign(p.state, got.code ? { code: got.code } : {}, got.url ? { url: got.url } : {});
    if (got.login) p.state.login = got.login;
  }
}

export async function startGhLogin(w: Workspace): Promise<GhLoginState> {
  if (hostCredentials()) throw new HttpError(409, "this workspace uses this computer's gh login: run `gh auth login` in a terminal, or turn off “Use this computer's logins” in Settings");
  if (w.github.actor === "off") throw new HttpError(400, "GitHub is off in this workspace");
  if (current?.state.state === "waiting") return current.state;
  const host = w.github.host;
  const cmd = ["gh", "auth", "login", "--web", `--hostname=${host}`, "--git-protocol=https", "--insecure-storage"];
  let proc: Subprocess<"ignore", "pipe", "pipe">;
  try {
    proc = Bun.spawn(cmd, { env: { ...process.env, ...ENV }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: LOGIN_TIMEOUT_MS });
  } catch {
    throw new HttpError(501, "gh isn't installed on the computer running corev: install it (brew install gh), or use a token");
  }
  const started = Date.now();
  const p: Pending = { proc, output: "", state: { state: "waiting", host, started_at: started, expires_at: started + LOGIN_TIMEOUT_MS } };
  current = p;
  const reading = Promise.all([readInto(proc.stdout, p), readInto(proc.stderr, p)]);
  void proc.exited.then(async (code) => {
    await reading.catch(() => {});
    if (current !== p) return;
    forgetGhLogin();
    if (code === 0) p.state = { state: "done", host, login: p.state.login ?? parseGhOutput(p.output).login, started_at: started };
    else if (p.state.state === "waiting") {
      const why = p.output.trim().split("\n").filter(Boolean).slice(-3).join(" ").slice(0, 400);
      p.state = { state: "failed", host, started_at: started, error: code === 127 ? "gh isn't installed" : why || (Date.now() - started >= LOGIN_TIMEOUT_MS - 1000 ? "the code expired: start again" : `gh exited with ${code}`) };
    }
  });
  // Wait until gh has printed the code and URL (or ended).
  const until = Date.now() + CODE_WAIT_MS;
  // The URL line follows the code; give it a moment, then fall back to <host>/login/device in the UI.
  let codeAt = 0;
  while (Date.now() < until && p.state.state === "waiting" && !(p.state.code && p.state.url)) {
    if (p.state.code && !codeAt) codeAt = Date.now();
    if (codeAt && Date.now() - codeAt > 500) break;
    const ended = await Promise.race([proc.exited.then(() => true), Bun.sleep(100).then(() => false)]);
    if (ended) {
      await reading.catch(() => {});
      await Bun.sleep(0);
      break;
    }
  }
  if (p.state.state === "waiting" && !p.state.code) {
    proc.kill();
    p.state = { state: "failed", host, started_at: started, error: `gh didn't print a login code: ${p.output.trim().slice(-300) || "no output"}` };
  }
  return p.state;
}

export function cancelGhLogin(): GhLoginState {
  if (current?.state.state === "waiting") {
    current.proc.kill();
    current.state = { state: "idle" };
  }
  current = null;
  return { state: "idle" };
}

export async function ghLogout(w: Workspace): Promise<{ ok: boolean; message: string }> {
  if (hostCredentials()) throw new HttpError(409, "this workspace uses this computer's gh login: run `gh auth logout` in a terminal");
  cancelGhLogin();
  const args = ["gh", "auth", "logout", `--hostname=${w.github.host}`];
  if (w.github.gh_user) args.push(`--user=${w.github.gh_user}`);
  const r = await run(args, { timeoutMs: 15_000 });
  forgetGhLogin();
  if (r.code === 127) throw new HttpError(501, "gh isn't installed");
  const out = (r.stderr || r.stdout).trim();
  if (!r.ok) {
    if (/not logged in/i.test(out)) return { ok: true, message: `Not logged in to ${w.github.host}` };
    throw new HttpError(400, `gh auth logout: ${out.slice(0, 300)}`);
  }
  return { ok: true, message: out.replace(/^✓\s*/, "") || `Logged out of ${w.github.host}` };
}
