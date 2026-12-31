import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import { skillChecksum } from "../../src/skills/market";
import { type SourceInput, SkillSources, type SourcesPolicy } from "../../src/skills/sources";
import type { Fetch } from "../../src/skills/sources/fetch";
import { SkillStore } from "../../src/skills/store";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { makeZip } from "./zip-fixture";

// Editing a skill source: a new address never gets the old sign-in, a changed place needs approval
// again, and the name stays while skills are installed. Fake hosts only.

const home = tempHome("corev-source-edit-");
afterAll(() => home.done());

const token = (n = "one") => ["fake", "source", "token", n].join("-");
const skillMd = (name: string, body = "Check the thing.") => `---\nname: ${name}\ndescription: Rules for ${name}.\nlicense: MIT\n---\n${body}\n`;
const ADMIN = { name: "ada", admin: true };
const MEMBER = { name: "sam", admin: false };

/** Any CA certificate. */
const CA = rootCertificates[0].trim();

/** A private server at each `host/path` in `at`, offering one skill with that body. Records every request. */
function servers(at: Record<string, string>) {
  const seen: { host: string; url: string; auth: string | null }[] = [];
  let hook: ((url: string) => Promise<void> | void) | null = null;
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers as Record<string, string>);
    seen.push({ host: new URL(url).host, url, auth: headers.get("authorization") });
    await hook?.(url);
    for (const [place, body] of Object.entries(at)) {
      const files = { "SKILL.md": skillMd("pii-fields", body) };
      if (url === `https://${place}/index.json`) {
        const entry = { publisher: "acme", name: "pii-fields", version: 1, description: "Rules.", kind: "review", author: "Platform", licence: "MIT", languages: [], checksum: skillChecksum(files), preinstalled: false, default_on: false, status: "active", reason: null };
        return new Response(JSON.stringify({ schema: 1, publishers: { acme: { name: "Acme", verified: false, url: null } }, skills: [entry] }));
      }
      if (url === `https://${place}/skills/acme/pii-fields.zip`) return new Response(makeZip(Object.entries(files).map(([p, data]) => ({ name: `pii-fields/${p}`, data }))));
    }
    return new Response("not found", { status: 404 });
  }) as Fetch;
  return { fetch, seen, at, onRequest: (h: typeof hook) => (hook = h) };
}

const OLD = "skills.acme.test/v1";
const NEW = "skills.other.test/v1";
const server = (over: Partial<SourceInput> = {}): SourceInput => ({ name: "acme", type: "server", url: `https://${OLD}/index.json`, auth: "bearer", ...over });

describe("editing a skill source", () => {
  let store: TenantStore;
  let net: ReturnType<typeof servers>;
  const make = (sources: SourcesPolicy = "any", over: Partial<ConstructorParameters<typeof SkillSources>[0]> = {}) =>
    new SkillSources({ store, fetch: net.fetch, outbound: { allowPrivate: true, allowHttp: false }, policy: { sources, requireApproval: false }, ...over });
  const secretOf = (id: string) => store.secret(`skill-source:${id}`);
  beforeEach(() => {
    store = new TenantStore(`t${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:");
    net = servers({ [OLD]: "Names.", [NEW]: "Names and emails." });
  });

  test("a new URL never gets the old sign-in: it has to be entered again", async () => {
    const s = make();
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    // Another host, another port and another path on the same host are all new addresses.
    for (const url of [`https://${NEW}/index.json`, "https://skills.acme.test:8443/v1/index.json", "https://skills.acme.test/v2/index.json"]) {
      net.seen.length = 0;
      await expect(s.update(source.id, server({ url }), ADMIN)).rejects.toThrow(/saved sign-in stays with the old one: enter the sign-in again/);
      await expect(s.test(server({ url }), ADMIN, source.id)).rejects.toThrow(/enter the sign-in again/);
      expect(net.seen).toEqual([]);
    }
    expect((await s.get(source.id)).url).toBe(`https://${OLD}/index.json`);
    expect(await secretOf(source.id)).toBe(token());

    await s.update(source.id, server({ url: `https://${NEW}/index.json`, secret: token("two") }), ADMIN);
    expect(new Set(net.seen.map((r) => `${r.host} ${r.auth}`))).toEqual(new Set([`skills.other.test Bearer ${token("two")}`]));
    expect(await secretOf(source.id)).toBe(token("two"));
  });

  test("a new URL with no sign-in drops the old secret and the old CA", async () => {
    const s = make();
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    await store.orm.db.update(store.orm.t.skill_sources).set({ ca: CA });
    net.seen.length = 0;
    const { source: after } = await s.update(source.id, server({ url: `https://${NEW}/index.json`, auth: "none" }), ADMIN);
    expect(after).toMatchObject({ auth: "none", has_secret: false, ca: false, status: { state: "ok" } });
    expect(await store.hasSecret(`skill-source:${source.id}`)).toBe(false);
    expect(net.seen.every((r) => r.auth === null)).toBe(true);
  });

  test("the same address keeps its sign-in, in Test too, unless a new one is entered", async () => {
    const s = make();
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    net.seen.length = 0;
    expect((await s.test(server(), ADMIN, source.id)).skills).toEqual(["acme/pii-fields"]);
    expect(net.seen[0].auth).toBe(`Bearer ${token()}`);
    expect((await s.update(source.id, server({ name: "platform" }), ADMIN)).source).toMatchObject({ name: "platform", has_secret: true, status: { state: "ok" } });
    expect(await secretOf(source.id)).toBe(token());
    // Its skills are offered under the new name.
    expect((await s.offers())[0].offers.map((o) => o.ref)).toEqual(["platform/pii-fields"]);

    await s.update(source.id, server({ name: "platform", secret: token("two") }), ADMIN);
    expect(await secretOf(source.id)).toBe(token("two"));
    // Another kind of sign-in needs its own secret.
    await expect(s.update(source.id, server({ name: "platform", auth: "basic", auth_user: "ada" }), ADMIN)).rejects.toThrow(/enter the sign-in/);
    const audit = JSON.stringify(await store.auditLog());
    expect(audit).toContain("skill_source.update");
    for (const n of ["one", "two"]) expect(audit).not.toContain(token(n));
  });

  test("a deploy key and a pinned host key stay with the old address", async () => {
    let made = 0;
    const run = (async (cmd: string[]) => {
      if (cmd[0] === "ssh-keygen") {
        const file = cmd[cmd.indexOf("-f") + 1];
        writeFileSync(file, `private-${++made}`);
        writeFileSync(`${file}.pub`, `ssh-ed25519 AAAA${made} corev-skills`);
        return { ok: true, code: 0, stdout: "", stderr: "" };
      }
      return { ok: false, code: 1, stdout: "", stderr: "offline" };
    }) as any;
    const s = make("any", { run });
    const line = (host: string) => `${host} ssh-ed25519 ${Buffer.from(`host-key-${host}`).toString("base64")}`;
    const at = (host: string, over: Partial<SourceInput> = {}): SourceInput => ({ name: "acme", type: "git", url: `git@${host}:platform/skills.git`, auth: "deploy-key", ...over });
    const { source } = await s.add(at("git.acme.test", { key_id: (await s.newDeployKey()).key_id, host_key: line("git.acme.test") }), ADMIN);
    expect(await secretOf(source.id)).toBe("private-1");

    // Same address: both are kept.
    await s.update(source.id, at("git.acme.test", { ref: "v2" }), ADMIN);
    expect(await secretOf(source.id)).toBe("private-1");
    expect((await s.get(source.id)).host_keys).toHaveLength(1);

    await expect(s.update(source.id, at("git.other.test", { host_key: line("git.other.test") }), ADMIN)).rejects.toThrow(/make a new deploy key/);
    const { key_id } = await s.newDeployKey();
    await expect(s.update(source.id, at("git.other.test", { key_id }), ADMIN)).rejects.toThrow(/trust git\.other\.test's host key/);
    // A refused edit doesn't use up the new key.
    await s.update(source.id, at("git.other.test", { key_id, host_key: line("git.other.test") }), ADMIN);
    expect(await secretOf(source.id)).toBe("private-2");
    const [row] = await store.orm.db.select().from(store.orm.t.skill_sources);
    expect(row.host_key).toBe(line("git.other.test"));
  });

  test("a member's change of place sends the source back for approval; an admin's doesn't", async () => {
    const s = make("approved");
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    net.seen.length = 0;
    // A new name or sign-in isn't a new place.
    expect((await s.update(source.id, server({ name: "platform", secret: token("two") }), MEMBER)).source).toMatchObject({ approved: true, allowed: true });

    net.seen.length = 0;
    const moved = server({ name: "platform", url: `https://${NEW}/index.json`, secret: token("two") });
    expect((await s.update(source.id, moved, MEMBER)).source).toMatchObject({ approved: false, allowed: false, pin: null, status: { state: "unchecked" } });
    expect(net.seen).toEqual([]);
    expect((await s.offers()).flatMap((o) => o.offers)).toEqual([]);
    await expect(s.check(source.id)).rejects.toThrow(/waits for an admin/);

    // An admin's edit of a waiting source approves nothing by itself.
    expect((await s.update(source.id, { ...moved, name: "team" }, ADMIN)).source.approved).toBe(false);
    await s.approve(source.id, "ada");
    expect((await s.update(source.id, server({ name: "team", secret: token() }), ADMIN)).source).toMatchObject({ approved: true, status: { state: "ok" } });
  });

  test("ref, subfolder and a CA count as a change too; under \"any\" nothing waits", async () => {
    const git = (over: Partial<SourceInput> = {}): SourceInput => ({ name: "lena", type: "git", url: "https://github.com/lena-k/skills", ref: "main", ...over });
    for (const [policy, waits] of [["approved", true], ["any", false]] as const) {
      for (const change of [{ ref: "dev" }, { subfolder: "tools" }]) {
        store = new TenantStore(`t${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:");
        const s = make(policy);
        const { source } = await s.add(git(), ADMIN);
        expect((await s.update(source.id, git(change), MEMBER)).source.approved).toBe(!waits);
      }
    }
    store = new TenantStore(`t${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:");
    const s = make("approved");
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    await store.orm.db.update(store.orm.t.skill_sources).set({ ca: CA });
    // Left out, the CA stays; removing it is a change of who is trusted.
    expect((await s.update(source.id, server({ name: "platform" }), MEMBER)).source).toMatchObject({ approved: true, ca: true });
    expect((await s.update(source.id, server({ name: "platform", ca: null }), MEMBER)).source).toMatchObject({ approved: false, ca: false });
  });

  test("installed skills block a rename and keep their text and pin through any other edit", async () => {
    const s = make();
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    await s.install(source.id, ["pii-fields"], ADMIN);
    const [before] = await s.installInfo();
    const lib = new SkillStore(store);
    const text = await lib.files("acme/pii-fields");
    await expect(s.update(source.id, server({ name: "platform" }), ADMIN)).rejects.toThrow(/can't be renamed while skills from it are installed \(1\)/);

    await s.update(source.id, server({ url: `https://${NEW}/index.json`, secret: token("two") }), ADMIN);
    expect(await lib.files("acme/pii-fields")).toEqual(text);
    expect((await s.installInfo())[0]).toEqual(before);
    // What the new place offers is an update to review, not applied.
    expect((await s.updates()).map((u) => u.ref)).toEqual(["acme/pii-fields"]);

    // An update found at one place is gone once the source points at another.
    await s.update(source.id, server({ secret: token() }), ADMIN);
    expect(await s.updates()).toEqual([]);

    await s.uninstall("acme/pii-fields", "ada");
    expect((await s.update(source.id, server({ name: "platform" }), ADMIN)).source.name).toBe("platform");
  });

  test("the same rules as add: policy, names, connected accounts, type and instance sources", async () => {
    const s = make();
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    await s.add(server({ name: "taken", secret: token() }), ADMIN);
    await expect(s.update(source.id, server({ name: "taken" }), ADMIN)).rejects.toThrow(/already exists/);
    await expect(s.update(source.id, server({ name: "Not A Name" }), ADMIN)).rejects.toThrow();
    await expect(s.update(source.id, { ...server(), type: "git" }, ADMIN)).rejects.toThrow(/keeps its type/);
    await expect(s.update(source.id, { ...server(), auth: "account", auth_user: "github" }, { ...MEMBER, connectors: false })).rejects.toThrow(/manage git connectors/);
    await expect(s.update("src_missing", server(), ADMIN)).rejects.toThrow();
    await expect(make("marketplace").update(source.id, server(), ADMIN)).rejects.toThrow(/marketplace only/);
    const other = make("any", { instance: { list: async () => [], snapshot: async () => ({}) as any } });
    await expect(other.update("inst-x", server(), ADMIN)).rejects.toThrow(/instance admin/);
  });

  test("an edit during a fetch wins: what was read from the old place isn't saved, or sent the new secret", async () => {
    const s = make();
    const { source } = await s.add(server({ secret: token() }), ADMIN);
    net.seen.length = 0;
    let edited = false;
    net.onRequest(async (url) => {
      if (edited || !url.includes(OLD)) return;
      edited = true;
      await make().update(source.id, server({ url: `https://${NEW}/index.json`, secret: token("two") }), ADMIN);
    });
    await expect(s.check(source.id)).rejects.toThrow(/was edited while corev was reading it/);
    expect((await s.get(source.id)).status).toMatchObject({ state: "ok" });
    for (const r of net.seen) expect(r.auth).toBe(`Bearer ${r.host === "skills.other.test" ? token("two") : token()}`);
  });

  test("an admin approves the address they were shown, not one edited since", async () => {
    const s = make("approved");
    const { source } = await s.add(server({ secret: token() }), MEMBER);
    await s.update(source.id, server({ url: `https://${NEW}/index.json`, secret: token("two") }), MEMBER);
    await expect(s.approve(source.id, "ada", source)).rejects.toThrow(/was edited since you opened this page/);
    expect((await s.get(source.id)).approved).toBe(false);
    expect((await s.approve(source.id, "ada", await s.get(source.id))).approved).toBe(true);
  });
});
