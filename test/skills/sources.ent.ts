import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { EDITION } from "../../src/edition";
import { setOutboundResolver } from "../../src/policy/outbound";
import { SETTINGS } from "../../src/policy/registry";
import { SkillSources } from "../../src/skills/sources";
import { sourceFetch } from "../../src/skills/sources/fetch";
import { gitSnapshot, parseGitUrl, scanHostKeys } from "../../src/skills/sources/git";
import { OUTBOUND_DEFAULTS } from "../../src/policy/outbound";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";

// Enterprise: skill sources at private addresses are refused (the instance's outbound policy,
// unless an instance admin allows them), before any request or git or ssh process starts; and
// sources wait for an admin, as do the skills installed from them. Run by sources.test.ts.

const home = tempHome("corev-sources-ent-");
// Names that resolve to private addresses, without real DNS.
setOutboundResolver(async (host) => (host.endsWith(".internal") ? ["10.1.2.3"] : ["203.0.113.10"]));
afterAll(() => {
  setOutboundResolver(null);
  home.done();
});

describe("skill sources in Enterprise", () => {
  test("defaults: approved sources only, and an admin turns each skill on", () => {
    expect(EDITION).toBe("enterprise");
    expect(SETTINGS["skills.sources"].default).toBe("approved");
    expect(SETTINGS["skills.require_approval"].default).toBe(true);
  });

  test("https to a private address is refused before any request", async () => {
    for (const url of ["https://127.0.0.1/index.json", "https://10.0.0.5/index.json", "https://[::1]/index.json", "https://skills.acme.internal/index.json"]) {
      await expect(sourceFetch(url, { host: new URL(url).host, maxBytes: 1000 })).rejects.toThrow(/private|loopback|not allowed|refused/i);
    }
  });

  test("git and ssh-keyscan never start for a private host", async () => {
    let runs = 0;
    const run = (async () => {
      runs++;
      return { ok: true, code: 0, stdout: "", stderr: "" };
    }) as any;
    await expect(gitSnapshot(parseGitUrl("https://git.acme.internal/platform/skills"), "main", { kind: "none" }, { outbound: OUTBOUND_DEFAULTS, run })).rejects.toThrow();
    await expect(gitSnapshot(parseGitUrl("git@git.acme.internal:platform/skills.git"), "main", { kind: "deploy-key", privateKey: "k", knownHosts: "git.acme.internal ssh-ed25519 AAAA" }, { outbound: OUTBOUND_DEFAULTS, run })).rejects.toThrow();
    await expect(scanHostKeys(parseGitUrl("git@10.0.0.7:platform/skills.git"), { outbound: OUTBOUND_DEFAULTS, run })).rejects.toThrow();
    expect(runs).toBe(0);
  });

  test("a member's source waits for an admin; the policy default needs no setup", async () => {
    const store = new TenantStore("acme", randomBytes(32), ":memory:");
    const s = new SkillSources({ store });
    const { source } = await s.add({ name: "acme", type: "server", url: "https://skills.acme.example/index.json" }, { name: "sam", admin: false });
    expect(source).toMatchObject({ approved: false, allowed: false });
    await expect(s.preview(source.id)).rejects.toThrow(/waits for an admin/);
    const own = await s.add({ name: "platform", type: "server", url: "https://skills.platform.example/index.json" }, { name: "ada", admin: true });
    expect(own.source.approved).toBe(true);
  });
});
