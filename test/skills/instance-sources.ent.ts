import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { cleanRun, InstanceSkillSources } from "../../src/enterprise/instance/skill-sources";
import { skillChecksum } from "../../src/skills/market";
import { type InstanceSources, SkillSources, type SourcesPolicy } from "../../src/skills/sources";
import type { Fetch } from "../../src/skills/sources/fetch";
import { SkillStore } from "../../src/skills/store";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { tempHome } from "../helpers";
import { makeZip } from "./zip-fixture";

// Enterprise: skill sources an instance admin offers to every org (T-18). Main fetches them with
// the sign-in and keeps the copy; an org installs from that copy and never sees the sign-in.
// Run by sources.test.ts.

const home = tempHome("corev-instance-sources-");
afterAll(() => home.done());

const fakeToken = () => ["skills", "instance", "fake", "token"].join("_");
const OPEN = { allowPrivate: true, allowHttp: false };
const skillMd = (name: string, body = "Check the thing.") => `---\nname: ${name}\ndescription: Rules for ${name}.\nlicense: Apache-2.0\n---\n${body}\n`;

/** A private server behind a bearer token, with each request recorded. */
function server(token: string, skills: Record<string, Record<string, string>>) {
  const seen: { url: string; auth: string | null }[] = [];
  const state = { skills };
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const h = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    seen.push({ url, auth: h.authorization ?? null });
    if (h.authorization !== `Bearer ${token}`) return new Response("no", { status: 401 });
    const entries = Object.entries(state.skills).map(([name, files]) => ({ publisher: "platform", name, version: 1, description: `Rules for ${name}.`, kind: "review", author: "Platform", licence: "Apache-2.0", languages: [], checksum: skillChecksum(files), preinstalled: false, default_on: false, status: "active", reason: null }));
    if (url === "https://skills.platform.test/index.json") return Response.json({ schema: 1, publishers: { platform: { name: "Platform", verified: false, url: null } }, skills: entries });
    const m = /^https:\/\/skills\.platform\.test\/skills\/platform\/([a-z0-9-]+)\.zip$/.exec(url);
    const files = m && state.skills[m[1]];
    if (files) return new Response(makeZip(Object.entries(files).map(([p, data]) => ({ name: `${m![1]}/${p}`, data }))));
    return new Response("not found", { status: 404 });
  }) as Fetch;
  return { fetch, seen, state };
}

/** What a worker gets from main: JSON over IPC, so nothing but plain data crosses. */
function viaIpc(inst: InstanceSkillSources): InstanceSources & { sent: string[] } {
  const sent: string[] = [];
  const pass = <T>(v: T): T => {
    const s = JSON.stringify(v);
    sent.push(s);
    return JSON.parse(s) as T;
  };
  return { sent, list: async () => pass(await inst.info()), snapshot: async (id) => pass(await inst.snapshot(id)) };
}

/** The tests share one control.db: each starts with no instance sources. */
async function setup() {
  const control = await ControlStore.open();
  const vault = await Vault.open(control);
  const clean = new InstanceSkillSources({ control, vault, outbound: OPEN });
  for (const s of await clean.list()) await clean.remove(s.id, "test");
  return { control, vault };
}

const org = (instance: InstanceSources, policy: { sources: SourcesPolicy; requireApproval: boolean } = { sources: "approved", requireApproval: true }) =>
  new SkillSources({ store: new TenantStore(`o${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:"), outbound: OPEN, policy, instance });

describe("instance-wide skill sources", () => {
  test("git from main runs with the server's logins, agent and home blanked", async () => {
    const fake = fakeToken();
    const saved = { GH_TOKEN: process.env.GH_TOKEN, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK };
    process.env.GH_TOKEN = fake;
    process.env.SSH_AUTH_SOCK = "/tmp/agent.sock";
    try {
      const r = await cleanRun()([process.execPath, "-e", "console.log(JSON.stringify(process.env))"], { env: { GIT_TERMINAL_PROMPT: "0" } });
      const env = JSON.parse(r.stdout) as Record<string, string>;
      expect(env.GH_TOKEN ?? "").toBe("");
      expect(env.SSH_AUTH_SOCK ?? "").toBe("");
      expect(env.HOME).toContain("instance-skills");
      expect(r.stdout).not.toContain(fake);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test("main fetches with the sign-in; an org lists, installs and updates from main's copy and never sees the token", async () => {
    const token = fakeToken();
    const baseline = skillMd("k8s-baseline").replace("license:", "languages: [kubernetes]\nmetadata:\n  category: Infra\nlicense:");
    const net = server(token, { "k8s-baseline": { "SKILL.md": baseline, "references/limits.md": "Set limits." } });
    const { control, vault } = await setup();
    const inst = new InstanceSkillSources({ control, vault, fetch: net.fetch, outbound: OPEN });
    const { source } = await inst.add({ name: "platform", type: "server", url: "https://skills.platform.test/index.json", auth: "bearer", secret: token }, "admin@corev.test");
    expect(source).toMatchObject({ name: "platform", signed_in: true, status: { state: "ok" } });
    expect(source.offers.map((o) => [o.ref, o.files.map((f) => f.path)])).toEqual([["platform/k8s-baseline", ["SKILL.md", "references/limits.md"]]]);
    expect(JSON.stringify(await inst.list())).not.toContain(token);

    const ipc = viaIpc(inst);
    const s = org(ipc);
    const [view] = await s.list();
    expect(view).toMatchObject({ scope: "instance", name: "platform", approved: true, allowed: true, has_secret: true, auth: "none", auth_user: null });
    const fetchesBefore = net.seen.length;
    const preview = await s.preview(view.id);
    expect(preview.skills.map((x) => x.ref)).toEqual(["platform/k8s-baseline"]);
    // Its page reads main's copy too.
    const [offer] = (await s.offers())[0].offers;
    expect(offer).toMatchObject({ category: "Infra", languages: ["kubernetes"], status: "active" });
    const text = await s.marketText(view.id, "k8s-baseline", offer.checksum);
    expect(text.files.map((f) => [f.path, f.text])).toEqual([["SKILL.md", baseline], ["references/limits.md", "Set limits."]]);
    const r = await s.install(view.id, ["k8s-baseline"], { name: "sam", admin: false });
    expect(r.installed).toEqual(["platform/k8s-baseline"]);
    // The org read main's copy: no fetch, and the token never crossed to the worker.
    expect(net.seen.length).toBe(fetchesBefore);
    for (const msg of ipc.sent) expect(msg).not.toContain(token);
    expect(await new SkillStore((s as any).deps.store).files("platform/k8s-baseline")).toEqual({ "SKILL.md": baseline, "references/limits.md": "Set limits." });
    expect((await s.installInfo())[0]).toMatchObject({ source: "platform", source_id: view.id });
    // Approval still applies to the skill itself.
    expect(await s.mayEnable("platform/k8s-baseline")).toMatchObject({ ok: false });

    // The admin's check finds a change; the org's own check turns it into an update.
    net.state.skills = { "k8s-baseline": { "SKILL.md": skillMd("k8s-baseline", "Also check probes."), "references/limits.md": "Set limits." } };
    await inst.check(source.id);
    expect(await s.due()).toContain(view.id);
    expect((await s.check(view.id)).updates).toEqual(["platform/k8s-baseline"]);
    const [u] = await s.updates();
    expect(u.ref).toBe("platform/k8s-baseline");
    control.close();
  });

  test("an org can't remove or approve one, can't take its name, and marketplace-only hides it", async () => {
    const token = fakeToken();
    const { control, vault } = await setup();
    const inst = new InstanceSkillSources({ control, vault, fetch: server(token, { a: { "SKILL.md": skillMd("a") } }).fetch, outbound: OPEN });
    await inst.add({ name: "shared", type: "server", url: "https://skills.platform.test/index.json", auth: "bearer", secret: token }, "admin@corev.test");
    const s = org(viaIpc(inst), { sources: "any", requireApproval: false });
    const [view] = await s.list();
    await expect(s.remove(view.id, "sam")).rejects.toThrow(/instance admin/);
    await expect(s.approve(view.id, "sam")).rejects.toThrow(/needs no approval/);
    await expect(s.add({ name: "shared", type: "server", url: "https://skills.other.test/index.json" }, { name: "sam", admin: true })).rejects.toThrow(/instance source's name/);
    await s.install(view.id, ["a"], { name: "sam", admin: true });

    const locked = new SkillSources({ store: (s as any).deps.store, outbound: OPEN, policy: { sources: "marketplace", requireApproval: false }, instance: viaIpc(inst) });
    expect((await locked.list())[0].allowed).toBe(false);
    await expect(locked.preview(view.id)).rejects.toThrow(/marketplace only/);
    expect(await locked.mayEnable("shared/a")).toMatchObject({ ok: false });
    expect(await locked.due()).toEqual([]);
    control.close();
  });

  test("a failed fetch keeps the last good copy; removing the source keeps orgs' installs", async () => {
    const token = fakeToken();
    const net = server(token, { a: { "SKILL.md": skillMd("a") } });
    const { control, vault } = await setup();
    const inst = new InstanceSkillSources({ control, vault, fetch: net.fetch, outbound: OPEN });
    const { source } = await inst.add({ name: "platform", type: "server", url: "https://skills.platform.test/index.json", auth: "bearer", secret: token }, "admin@corev.test");
    const broken = new InstanceSkillSources({ control, vault, fetch: (async () => new Response("down", { status: 503 })) as unknown as Fetch, outbound: OPEN });
    const after = await broken.check(source.id);
    expect(after.status).toMatchObject({ state: "error" });
    expect((await inst.snapshot(source.id)).found.map((f) => f.skill.ref)).toEqual(["platform/a"]);

    const s = org(viaIpc(inst), { sources: "any", requireApproval: false });
    const [view] = await s.list();
    await s.install(view.id, ["a"], { name: "sam", admin: true });
    await inst.remove(source.id, "admin@corev.test");
    expect(await s.list()).toEqual([]);
    expect((await s.installInfo())[0]).toMatchObject({ ref: "platform/a", source: null, source_id: null });
    expect(await s.mayEnable("platform/a")).toEqual({ ok: true });
    control.close();
  });
});
