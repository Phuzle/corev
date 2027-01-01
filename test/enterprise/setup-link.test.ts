import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { chmodSync, closeSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkSetupToken, consumeSetupToken, issueSetupToken, saveSetupLink, setupUrl } from "../../src/enterprise/signin/setup";
import { openPrivateLog, paths, privateDir } from "../../src/paths";
import { ControlStore } from "../../src/store/control";
import { tempHome } from "../helpers";
import { sqlRun } from "../db";

// The data folder and log are private to corev's user, and the first-run setup link goes in a
// 0600 file, never in the log. The setup flow itself is in signin.ent.ts.

const unix = process.platform !== "win32";
const mode = (p: string) => statSync(p).mode & 0o777;

let home: ReturnType<typeof tempHome>;
let control: ControlStore;
beforeAll(async () => {
  home = tempHome("corev-setup-");
  control = await ControlStore.open();
});
afterAll(() => {
  setSystemTime();
  control.close();
  home.done();
});
afterEach(() => setSystemTime());

describe.if(unix)("file modes", () => {
  test("a new data folder is 0700, and a looser one is tightened", () => {
    const fresh = join(home.dir, "fresh");
    privateDir(fresh);
    expect(mode(fresh)).toBe(0o700);
    const loose = join(home.dir, "loose");
    mkdirSync(loose, { mode: 0o755 });
    chmodSync(loose, 0o755);
    privateDir(loose);
    expect(mode(loose)).toBe(0o700);
  });

  test("the log is 0600, and an existing world-readable log is tightened", () => {
    const log = join(home.dir, "corev.log");
    closeSync(openPrivateLog(log));
    expect(mode(log)).toBe(0o600);
    chmodSync(log, 0o644);
    closeSync(openPrivateLog(log));
    expect(mode(log)).toBe(0o600);
  });
});

describe("the setup link", () => {
  test("is written to a file only corev's user can read; the log line names the file, not the link", async () => {
    const token = (await issueSetupToken(control))!;
    const line = saveSetupLink(`http://corev.localhost:4985/setup/${token}`);
    expect(line).toContain(paths.setupLink);
    expect(line).not.toContain(token);
    expect(readFileSync(paths.setupLink, "utf8").trim()).toBe(`http://corev.localhost:4985/setup/${token}`);
    if (unix) expect(mode(paths.setupLink)).toBe(0o600);
  });

  test("an existing looser file is tightened when a new link is written", () => {
    writeFileSync(paths.setupLink, "old\n");
    if (unix) chmodSync(paths.setupLink, 0o644);
    saveSetupLink("http://corev.localhost:4985/setup/next");
    if (unix) expect(mode(paths.setupLink)).toBe(0o600);
  });

  test("opens where people open corev: behind a proxy, under its name", async () => {
    const at = (...flags: string[]) => setupUrl(control, "t", ["corev", "serve", ...flags]);
    expect(await at("--port=4999")).toBe("http://corev.localhost:4999/setup/t");
    expect(await at("--public-port=443", "--allow-host=corev.example.com", "--allow-host=other.example.com")).toBe("https://corev.example.com/setup/t");
    expect(await at("--public-port=80", "--allow-host=corev.example.com")).toBe("http://corev.example.com/setup/t");
    // Another port: the name may be a proxy's, which listens somewhere else.
    expect(await at("--port=4985", "--allow-host=corev.example.com")).toBe("http://corev.localhost:4985/setup/t");
    // As the Helm chart sets it.
    Object.assign(process.env, { COREV_PUBLIC_PORT: "443", COREV_ALLOWED_HOSTS: "corev.example.com,b.example.com" });
    try {
      expect(await at("--port=4985")).toBe("https://corev.example.com/setup/t");
    } finally {
      delete process.env.COREV_PUBLIC_PORT;
      delete process.env.COREV_ALLOWED_HOSTS;
    }
  });

  test("works for 24 hours", async () => {
    const now = Date.now();
    const token = (await issueSetupToken(control))!;
    setSystemTime(new Date(now + 23 * 3_600_000));
    expect(await checkSetupToken(control, token)).toBe(true);
    setSystemTime(new Date(now + 24 * 3_600_000 + 1000));
    expect(await checkSetupToken(control, token)).toBe(false);
  });

  test("its file is removed once someone becomes the admin", async () => {
    const token = (await issueSetupToken(control))!;
    saveSetupLink(`http://corev.localhost:4985/setup/${token}`);
    await sqlRun(control, "INSERT INTO users (id, email, created_at) VALUES ('u1', 'ines@acme.test', 0)");
    expect(await consumeSetupToken(control, token, "u1")).toBe(true);
    expect(existsSync(paths.setupLink)).toBe(false);
    // Later starts make no link and leave no file.
    expect(await issueSetupToken(control)).toBeNull();
    expect(existsSync(paths.setupLink)).toBe(false);
  });
});
