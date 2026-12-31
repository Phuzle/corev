import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { EVENTS } from "../../src/alerts/events";
import { defaultPath, render } from "../../src/alerts/render";
import { skillChecksum } from "../../src/skills/market";
import { type SourceInput, SkillSources, type SourcesPolicy, type WaitingForApproval } from "../../src/skills/sources";
import type { Fetch } from "../../src/skills/sources/fetch";
import { TenantStore } from "../../src/store/tenant";
import { sample } from "../alerts/helpers";
import { runEnterprise } from "../enterprise/orgs-helpers";
import { tempHome } from "../helpers";
import { makeZip } from "./zip-fixture";

// Telling admins that a skill or source waits for them: once per version, never for an admin's own
// change, and never with a secret or a URL. Through the API and a channel: approval-alerts.ent.ts.

const home = tempHome("corev-approval-alerts-");
afterAll(() => home.done());

const secret = ["fake", "source", "token"].join("-");
const urlKey = ["fake", "url", "key"].join("-");
const ADMIN = { name: "ada", admin: true };
const MEMBER = { name: "sam", admin: false };
const skillMd = (name: string, body: string) => `---\nname: ${name}\ndescription: Rules for ${name}.\nlicense: MIT\n---\n${body}\n`;
const input = (over: Partial<SourceInput> = {}): SourceInput => ({ name: "acme", type: "server", url: `https://skills.acme.test/index.json?key=${urlKey}`, auth: "bearer", secret, ...over });

describe("approval alerts", () => {
  let store: TenantStore;
  let told: WaitingForApproval[];
  const body = { a: "One.", b: "One." };
  const fetch = (async (url: string | URL | Request) => {
    const path = new URL(String(url)).pathname;
    const files = (n: "a" | "b") => ({ "SKILL.md": skillMd(n, body[n]) });
    if (path === "/index.json") {
      const skills = (["a", "b"] as const).map((name) => ({ publisher: "acme", name, version: 1, description: "Rules.", kind: "review", author: "Platform", licence: "MIT", languages: [], checksum: skillChecksum(files(name)), preinstalled: false, default_on: false, status: "active", reason: null }));
      return new Response(JSON.stringify({ schema: 1, publishers: { acme: { name: "Acme", verified: false, url: null } }, skills }));
    }
    const name = path.match(/\/skills\/acme\/([ab])\.zip$/)?.[1] as "a" | "b" | undefined;
    return name ? new Response(makeZip([{ name: `${name}/SKILL.md`, data: files(name)["SKILL.md"] }])) : new Response("not found", { status: 404 });
  }) as Fetch;
  const make = (policy: { sources: SourcesPolicy; requireApproval: boolean }) => new SkillSources({ store, fetch, outbound: { allowPrivate: true, allowHttp: false }, policy, onWaiting: (w) => void told.push(w) });

  beforeEach(() => {
    store = new TenantStore(`t${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:");
    told = [];
    body.a = body.b = "One.";
  });

  test("a source: once when it's added, once more for each new address, and not for an admin", async () => {
    const s = make({ sources: "approved", requireApproval: false });
    const { source } = await s.add(input(), MEMBER);
    expect(told).toEqual([{ kind: "source", change: "new", source: "acme", host: "skills.acme.test", by: "sam" }]);
    // A new name or sign-in is the same source still waiting.
    await s.update(source.id, input({ name: "platform" }), MEMBER);
    expect(told).toHaveLength(1);
    const moved = input({ name: "platform", url: "https://skills.other.test/index.json" });
    await s.update(source.id, moved, MEMBER);
    await s.update(source.id, { ...moved, secret: `${secret}-2` }, MEMBER);
    expect(told.slice(1)).toEqual([{ kind: "source", change: "changed", source: "platform", host: "skills.other.test", by: "sam" }]);

    await s.approve(source.id, "ada");
    await s.update(source.id, input({ name: "platform" }), ADMIN);
    await s.add(input({ name: "mine" }), ADMIN);
    expect(told).toHaveLength(2);
    // Approved since, so waiting again is news.
    await s.update(source.id, moved, MEMBER);
    expect(told).toHaveLength(3);
  });

  test("skills: one alert per install, once per version, and again for an update", async () => {
    const s = make({ sources: "any", requireApproval: true });
    const { source } = await s.add(input(), MEMBER);
    expect(told).toEqual([]);
    const { pin } = await s.install(source.id, ["a", "b"], MEMBER);
    expect(told).toEqual([{ kind: "skill", change: "new", skills: ["acme/a", "acme/b"], source: "acme", host: "skills.acme.test", pin, by: "sam" }]);
    // The same version again, twice at once.
    await Promise.all([s.install(source.id, ["a"], MEMBER), s.install(source.id, ["a"], MEMBER)]);
    expect(told).toHaveLength(1);

    body.a = "Two.";
    await s.check(source.id);
    expect(told).toHaveLength(1); // an update nobody applied changes nothing
    await s.applyUpdate("acme/a", MEMBER);
    expect(told[1]).toMatchObject({ kind: "skill", change: "changed", skills: ["acme/a"], source: "acme", by: "sam" });

    body.b = "Two.";
    await s.check(source.id);
    await s.applyUpdate("acme/b", ADMIN);
    await s.install(source.id, ["a", "b"], ADMIN);
    expect(told).toHaveLength(2);
  });

  test("two first installs at once tell the admins once", async () => {
    const s = make({ sources: "any", requireApproval: true });
    const { source } = await s.add(input(), MEMBER);
    await Promise.all([s.install(source.id, ["a"], MEMBER), s.install(source.id, ["a"], MEMBER)]);
    expect(told).toHaveLength(1);
  });

  test("an import waits under approved sources too, and the library shows it", async () => {
    const s = make({ sources: "approved", requireApproval: false });
    const zip = { kind: "zip" as const, data: makeZip([{ name: "a/SKILL.md", data: skillMd("a", "One.") }]), label: "a.zip" };
    const { pin } = await s.importPreview(zip);
    await s.importSave(zip, ["a"], { pin }, MEMBER);
    expect(told).toEqual([{ kind: "skill", change: "new", skills: ["a"], source: "an uploaded zip", pin, by: "sam" }]);
    expect((await s.installInfo())[0]).toMatchObject({ ref: "a", approved: false });
    await s.approveSkill("a", "ada");
    expect((await s.installInfo())[0]).toMatchObject({ approved: true });
    await s.importSave(zip, ["a"], { pin, replace: ["a"] }, ADMIN);
    expect(told).toHaveLength(1);
  });

  test("nothing when no approval is needed", async () => {
    const s = make({ sources: "any", requireApproval: false });
    const { source } = await s.add(input(), MEMBER);
    await s.install(source.id, ["a"], MEMBER);
    expect(told).toEqual([]);
  });

  test("carries no secret and no URL, and links to where it's approved", async () => {
    const s = make({ sources: "approved", requireApproval: true });
    const { source } = await s.add(input(), MEMBER);
    await s.approve(source.id, "ada");
    await s.install(source.id, ["a"], MEMBER);
    expect(told).toHaveLength(2);
    for (const { by, ...data } of told) {
      const e = sample("agents.skill.needs_approval", { data, actor: { name: by } });
      const mail = render(e, "email", { baseUrl: "https://corev.acme.dev" });
      const all = JSON.stringify([e, mail]);
      for (const no of [secret, urlKey, "index.json"]) expect(all).not.toContain(no);
      expect(mail.text).toContain("sam");
      expect(mail.text).toContain(data.kind === "skill" ? "acme/a" : "acme");
      expect(defaultPath(e)).toBe(data.kind === "skill" ? "/w/acme/skills?state=approval" : "/w/acme/skills?tab=market&view=sources");
      expect(mail.text).toContain(defaultPath(e));
    }
    expect(EVENTS["agents.skill.needs_approval"]).toMatchObject({ group: "agents", severity: "warning" });
  });
});

runEnterprise("../skills/approval-alerts.ent.ts");
