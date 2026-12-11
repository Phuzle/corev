// The per-workspace `gh auth login --web`: a fake gh on PATH prints what the real
// one prints (the one-time code and URL), so the flow runs end to end without GitHub.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { newWorkspace } from "../../src/config";
import { cancelGhLogin, ghLoginState, ghLogout, parseGhOutput, startGhLogin } from "../../src/providers/github-cli";
import { rejection } from "./replay";

let dir: string;
const saved = { PATH: process.env.PATH, HC: process.env.COREV_HOST_CREDENTIALS };

const FAKE_GH = `#!/bin/sh
echo "$@" >> "$FAKE_GH_DIR/args"
case "$1 $2" in
  "auth login")
    echo "! First copy your one-time code: ABCD-1234" >&2
    echo "Open this URL to continue in your web browser: https://$FAKE_GH_HOST/login/device" >&2
    sleep "\${FAKE_GH_WAIT:-0.3}"
    if [ -n "$FAKE_GH_FAIL" ]; then echo "error: the device code expired" >&2; exit 1; fi
    echo "✓ Authentication complete." >&2
    echo "✓ Logged in as octocat" >&2
    exit 0;;
  "auth logout")
    if [ -n "$FAKE_GH_FAIL" ]; then echo "not logged in to any hosts" >&2; exit 1; fi
    echo "✓ Logged out of github.com account octocat" >&2
    exit 0;;
esac
exit 2
`;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "corev-fake-gh-"));
  writeFileSync(join(dir, "gh"), FAKE_GH);
  chmodSync(join(dir, "gh"), 0o755);
  process.env.PATH = `${dir}${delimiter}${saved.PATH}`;
  process.env.FAKE_GH_DIR = dir;
  process.env.FAKE_GH_HOST = "github.com";
  delete process.env.COREV_HOST_CREDENTIALS;
});

afterEach(() => {
  cancelGhLogin();
  for (const k of ["FAKE_GH_FAIL", "FAKE_GH_WAIT"]) delete process.env[k];
  if (existsSync(join(dir, "args"))) rmSync(join(dir, "args"));
  delete process.env.COREV_HOST_CREDENTIALS;
});

afterAll(() => {
  process.env.PATH = saved.PATH;
  if (saved.HC !== undefined) process.env.COREV_HOST_CREDENTIALS = saved.HC;
  rmSync(dir, { recursive: true, force: true });
});

const ws = (host = "github.com") => {
  const w = newWorkspace("t", "t");
  w.github.host = host;
  return w;
};

async function settle(state: string, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until && ghLoginState().state === state) await Bun.sleep(20);
  return ghLoginState();
}

// The fake gh is a POSIX shell script, which Windows can't run from PATH. The flow is the
// same there (Bun spawns gh.exe); parseGhOutput below still runs on every platform.
const posixOnly = describe.skipIf(process.platform === "win32");

posixOnly("gh login in the workspace's sandbox", () => {
  test("shows the device code and URL, then the account once approved", async () => {
    const s = await startGhLogin(ws());
    expect(s).toMatchObject({ state: "waiting", host: "github.com", code: "ABCD-1234", url: "https://github.com/login/device" });
    expect(s.expires_at! - s.started_at!).toBe(15 * 60_000);
    // A second click while waiting returns the same code, without a second gh.
    expect((await startGhLogin(ws())).code).toBe("ABCD-1234");
    expect(await settle("waiting")).toMatchObject({ state: "done", login: "octocat", host: "github.com" });
    const args = readFileSync(join(dir, "args"), "utf8").trim().split("\n");
    expect(args).toEqual(["auth login --web --hostname=github.com --git-protocol=https --insecure-storage"]);
  });

  test("Enterprise Server: the host's own device page", async () => {
    process.env.FAKE_GH_HOST = "ghe.acme.internal";
    try {
      const s = await startGhLogin(ws("ghe.acme.internal"));
      expect(s).toMatchObject({ code: "ABCD-1234", url: "https://ghe.acme.internal/login/device" });
      await settle("waiting");
      expect(readFileSync(join(dir, "args"), "utf8")).toContain("--hostname=ghe.acme.internal");
    } finally {
      process.env.FAKE_GH_HOST = "github.com";
    }
  });

  test("a failed login says why", async () => {
    process.env.FAKE_GH_FAIL = "1";
    await startGhLogin(ws());
    const s = await settle("waiting");
    expect(s.state).toBe("failed");
    expect(s.error).toContain("the device code expired");
  });

  test("cancel stops gh and goes back to idle", async () => {
    process.env.FAKE_GH_WAIT = "5";
    expect((await startGhLogin(ws())).state).toBe("waiting");
    expect(cancelGhLogin()).toEqual({ state: "idle" });
    expect(ghLoginState()).toEqual({ state: "idle" });
  });

  test("with this computer's logins, the workspace can't log in or out on its own", async () => {
    process.env.COREV_HOST_CREDENTIALS = "1";
    expect(ghLoginState().state).toBe("unavailable");
    expect((await rejection(startGhLogin(ws()))).status).toBe(409);
    expect((await rejection(ghLogout(ws()))).status).toBe(409);
  });

  test("GitHub off: no login", async () => {
    const w = ws();
    w.github.actor = "off";
    expect((await rejection(startGhLogin(w))).status).toBe(400);
  });
});

posixOnly("gh logout", () => {
  test("logs out of the workspace's host (and account, when one is named)", async () => {
    const w = ws();
    w.github.gh_user = "octocat";
    expect(await ghLogout(w)).toEqual({ ok: true, message: "Logged out of github.com account octocat" });
    expect(readFileSync(join(dir, "args"), "utf8").trim()).toBe("auth logout --hostname=github.com --user=octocat");
  });

  test("not logged in is fine", async () => {
    process.env.FAKE_GH_FAIL = "1";
    expect(await ghLogout(ws())).toEqual({ ok: true, message: "Not logged in to github.com" });
  });
});

describe("parseGhOutput", () => {
  test("reads the code, URL and account from gh's messages", () => {
    expect(parseGhOutput("! First copy your one-time code: 1A2B-3C4D\nOpen this URL to continue in your web browser: https://github.com/login/device\n✓ Logged in as mona-lisa\n")).toEqual({
      code: "1A2B-3C4D",
      url: "https://github.com/login/device",
      login: "mona-lisa",
    });
    expect(parseGhOutput("Press Enter to open github.com in your browser...")).toEqual({});
  });
});
