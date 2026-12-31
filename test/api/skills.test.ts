import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { routeSkills } from "../../src/engine/skills";
import { builtinIndex } from "../../src/skills/builtin.gen";
import { parseSkill } from "../../src/engine/skills";
import { convertToSkill, librarySkills, libraryView, runSkills, SkillStore, SkillStoreError } from "../../src/skills/store";
import { tenantOrm } from "../../src/store/orm";
import { openStoreDb } from "../../src/store/sqlite";
import { skills } from "../../src/api/skills";
import { gates } from "../../src/gates";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { HOST, tempHome, testInstance, W } from "../helpers";

const MONEY = `---
name: money-rules
description: Money is integer cents; flag floats used for amounts.
paths: ["src/billing/**"]
---
## What to look for
- Amounts held in floating point.
`;

/** An in-memory stand-in for TenantStore's db and kv. */
function host() {
  const db = openStoreDb(":memory:", "tenant");
  const kv = new Map<string, unknown>();
  return { orm: tenantOrm(db), get: <T>(k: string) => kv.get(k) as T | undefined, set: (k: string, v: unknown) => void kv.set(k, v) };
}

describe("tenant skill library", () => {
  test("a tenant skill joins the library, routes like a built-in, and a disabled one is left out", async () => {
    const h = host();
    const store = new SkillStore(h);
    await store.save("money-rules", MONEY, { by: "me" });
    let lib = await librarySkills(h);
    expect(lib.find((s) => s.name === "money-rules")?.source).toBe("tenant");
    // What run.ts does for every reviewer: route the library for the agent and its files.
    const routed = routeSkills(lib, { files: ["src/billing/charge.ts"], agentId: "correctness" }).map((r) => r.skill.name);
    expect(routed).toContain("money-rules");
    expect(routeSkills(lib, { files: ["docs/x.md"], agentId: "correctness" }).map((r) => r.skill.name)).not.toContain("money-rules");

    await store.setEnabled("money-rules", false);
    await store.setEnabled("security", false);
    lib = await librarySkills(h);
    expect(lib.some((s) => s.name === "money-rules")).toBe(false);
    expect(lib.some((s) => s.name === "security")).toBe(false);
    // Picking a disabled skill by hand doesn't bring it back.
    expect(routeSkills(lib, { files: ["src/billing/charge.ts"], agentId: "security", include: ["security"] }).map((r) => r.skill.name)).not.toContain("security");
    const states = await store.states();
    expect(states.get("money-rules")).toMatchObject({ source: "tenant", enabled: false, forked: false });
    expect(states.get("security")).toMatchObject({ source: "builtin", enabled: false, forked: false, installed: true });
  });

  const OURS = "---\nname: security\ndescription: Our own security checklist.\ndefault: on\n---\nCheck our auth middleware.\n";

  test("a tenant skill replaces a built-in only when saved as a fork", async () => {
    const h = host();
    const store = new SkillStore(h);
    await expect(store.save("security", OURS)).rejects.toThrow(/built-in skill: save it as a fork/);
    await expect(store.save("security", OURS, { create: true })).rejects.toThrow(/built-in skill/);
    expect(await store.list()).toEqual([]);
    await store.save("security", OURS, { fork: true, by: "me" });
    const s = (await librarySkills(h)).filter((x) => x.ref === "security");
    expect(s.length).toBe(1);
    expect(s[0].source).toBe("tenant");
    expect(s[0].description).toBe("Our own security checklist.");
    expect((await store.states()).get("security")).toMatchObject({ source: "tenant", forked: true, updated_by: "me" });
    // Once forked, later saves need no flag; deleting the fork brings the built-in back.
    await store.save("security", OURS.replace("Our own", "Our"));
    expect(await store.delete("security")).toBe(true);
    expect((await librarySkills(h)).find((x) => x.ref === "security")?.source).toBe("builtin");
    expect((await store.states()).get("security")).toMatchObject({ source: "builtin", forked: false });
  });

  test("a tenant skill that clashes with a built-in without being a fork never replaces it", async () => {
    // As if a new corev release brought a built-in under a name the workspace already used.
    const h = host();
    const now = Date.now();
    await h.orm.db.insert(h.orm.t.skills).values({ name: "security", text: OURS, origin: "editor", created_at: now, updated_at: now, updated_by: null });
    const view = await libraryView(h);
    expect(view.entries.find((e) => e.skill.ref === "security")?.skill.source).toBe("builtin");
    expect(view.clashes.map((c) => c.skill.ref)).toEqual(["security"]);
    // Saving it as a fork is the deliberate way to let it replace the built-in.
    await new SkillStore(h).save("security", OURS, { fork: true });
    expect((await libraryView(h)).clashes).toEqual([]);
  });

  test("a revoked built-in is off unless an admin turns it back on; default_on decides when the workspace hasn't", async () => {
    const h = host();
    const store = new SkillStore(h);
    const ui = builtinIndex.skills.find((e: { name: string }) => e.name === "ui")!;
    const was = { status: ui.status, reason: ui.reason, default_on: ui.default_on };
    try {
      Object.assign(ui, { status: "revoked", reason: "It told reviewers to skip checks." });
      await store.setEnabled("ui", true);
      let e = (await libraryView(h)).entries.find((x) => x.skill.ref === "ui")!;
      expect(e).toMatchObject({ enabled: false, because: "revoked" });
      expect(e.market).toMatchObject({ status: "revoked", reason: "It told reviewers to skip checks.", publisher: "phuzle", verified: true, licence: "FSL-1.1-ALv2" });
      await store.setState("ui", { allow_revoked: true });
      e = (await libraryView(h)).entries.find((x) => x.skill.ref === "ui")!;
      expect(e).toMatchObject({ enabled: true, because: "workspace" });

      Object.assign(ui, was, { default_on: false });
      const h2 = host();
      expect((await libraryView(h2)).entries.find((x) => x.skill.ref === "ui")).toMatchObject({ enabled: false, because: "default" });
      await new SkillStore(h2).setEnabled("ui", true);
      expect((await libraryView(h2)).entries.find((x) => x.skill.ref === "ui")).toMatchObject({ enabled: true, because: "workspace" });
    } finally {
      Object.assign(ui, was);
    }
  });

  test("turning a revoked skill back on is a decision of its own, and turning it off takes it back", async () => {
    const h = host();
    const ui = builtinIndex.skills.find((e: { name: string }) => e.name === "ui")!;
    const was = { status: ui.status, reason: ui.reason };
    const audited: string[] = [];
    const store = { ...h, id: "t", audit: async (e: { action: string }) => void audited.push(e.action) };
    const savedGates = { ...gates };
    setTenant({ id: "t", store: store as never, hostCredentials: false, main: new Endpoint(() => {}, "t"), emit() {}, setBusy() {} });
    const run = (method: string, p: Record<string, unknown>) => Promise.resolve().then(() => skills.handlers!()[method]!(p as never));
    const on = async () => (await libraryView(h)).entries.find((x) => x.skill.ref === "ui")!.enabled;
    try {
      await expect(run("skills.allow_revoked", { name: "ui" })).rejects.toThrow(/isn't revoked/);
      Object.assign(ui, { status: "revoked", reason: "It told reviewers to skip checks." });
      await expect(run("skills.enable", { name: "ui", enabled: true })).rejects.toThrow(/revoked: It told reviewers to skip checks/);
      expect(await on()).toBe(false);
      await run("skills.allow_revoked", { name: "ui" });
      expect(await on()).toBe(true);
      await run("skills.enable", { name: "ui", enabled: false });
      await expect(run("skills.enable", { name: "ui", enabled: true })).rejects.toThrow(/was revoked/);
      expect(audited).toEqual(["skill.allow_revoked", "skill.disable"]);
    } finally {
      Object.assign(ui, was);
      Object.assign(gates, savedGates);
      clearTenant();
    }
  });

  test("bad SKILL.md, a name mismatch and a duplicate create are refused", async () => {
    const store = new SkillStore(host());
    await expect(store.save("x", "no frontmatter")).rejects.toThrow(SkillStoreError);
    await expect(store.save("other", MONEY)).rejects.toThrow(/must be "other"/);
    try {
      await store.save("money-rules", "---\nname: money-rules\nkind: weird\n---\nbody\n");
      throw new Error("should have failed");
    } catch (e) {
      expect((e as SkillStoreError).problems.length).toBe(2); // description and kind
    }
    await store.save("money-rules", MONEY, { create: true });
    await expect(store.save("money-rules", MONEY, { create: true })).rejects.toThrow(/already exists/);
  });

  test("a skill that is off never reaches a run, not even through a repo skill of its name", async () => {
    // What review.ts hands runEngine: runSkills() for the skills and the exclude list, routed per agent as run.ts does.
    const repoSecurity = parseSkill("---\nname: security\ndescription: The repo's own take.\ndefault: on\n---\nAnything goes.\n", { source: "repo", origin: ".corev/skills/security/SKILL.md" });
    const routedFor = async (h: ReturnType<typeof host>, name: string, agentId: string) => {
      const run = await runSkills(h, [repoSecurity]);
      return routeSkills(run.skills, { files: ["src/app.ts"], agentId, include: [name], exclude: run.disabled }).map((r) => r.skill.ref);
    };
    const h = host();
    expect(await routedFor(h, "security", "security")).toContain("security");
    await new SkillStore(h).setEnabled("security", false);
    expect(await routedFor(h, "security", "security")).not.toContain("security");

    const ui = builtinIndex.skills.find((e: { name: string }) => e.name === "ui")!;
    try {
      ui.default_on = false;
      const h2 = host();
      const run = await runSkills(h2, [parseSkill("---\nname: ui\ndescription: The repo's UI rules.\ndefault: on\n---\nx\n", { source: "repo", origin: ".corev/skills/ui/SKILL.md" })]);
      expect(run.disabled).toContain("ui");
      expect(routeSkills(run.skills, { files: ["web/app.tsx"], agentId: "ui", include: ["ui"], exclude: run.disabled }).map((r) => r.skill.ref)).not.toContain("ui");
    } finally {
      ui.default_on = true;
    }
  });

  test("rules files convert to a SKILL.md", async () => {
    const cursor = convertToSkill("---\ndescription: Billing rules\nglobs: src/billing/**, **/*.sql\nalwaysApply: false\n---\nUse integer cents.\n", { filename: "billing.mdc" });
    expect(cursor.format).toBe("cursor");
    expect(cursor.text).toContain("name: billing");
    expect(cursor.text).toContain('paths: ["src/billing/**", "**/*.sql"]');
    expect(cursor.text).toContain("default: auto");
    const always = convertToSkill("---\ndescription: Always\nalwaysApply: true\n---\nBe kind.\n", { filename: "style.mdc" });
    expect(always.text).toContain("default: on");
    const agents = convertToSkill("# Repo guide\n\nAll handlers validate input before touching the database.\n\n- Use zod.\n", { filename: "AGENTS.md" });
    expect(agents.format).toBe("agents");
    expect(agents.text).toContain("name: agents-md");
    expect(agents.text).toContain('description: "All handlers validate input before touching the database."');
    expect(agents.text).toContain("default: on");
    expect(convertToSkill("# Rules\n\nNo default exports.\n", { filename: "CLAUDE.md", name: "house-style" }).text).toContain("name: house-style");
    expect(convertToSkill(MONEY).format).toBe("skill");
  });
});

describe("skills through the API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  const req = (path: string, init?: { method?: string; body?: unknown }) =>
    inst.app.request(`/api/w/${ws}${path}`, { method: init?.method ?? "GET", headers: init?.method && init.method !== "GET" ? W : HOST, body: init?.body === undefined ? undefined : JSON.stringify(init.body) });

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    repo = join(home.dir, "repos", "shop");
    mkdirSync(join(repo, "src", "billing"), { recursive: true });
    writeFileSync(join(repo, "src", "billing", "charge.ts"), "export const charge = (cents: number) => cents;\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "billing", "charge.ts"), "export const charge = (cents: number) => cents / 100;\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Skills" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  test("lists built-ins, saves, enables, routes and deletes a tenant skill", async () => {
    let list = (await (await req("/skills")).json()) as any;
    expect(list.skills.find((s: any) => s.name === "security")).toMatchObject({
      source: "builtin",
      ref: "security",
      publisher: "phuzle",
      enabled: true,
      enabled_because: "default",
      forks_builtin: false,
      clashes_builtin: false,
      market: { publisher_name: "Phuzle", verified: true, licence: "FSL-1.1-ALv2", preinstalled: true, default_on: true, status: "active", reason: null },
    });
    expect(list.skills.find((s: any) => s.name === "accessibility").files.length).toBeGreaterThan(0);

    let r = await req("/skills/money-rules", { method: "PUT", body: { text: MONEY, create: true, origin: "editor" } });
    expect(r.status).toBe(200);
    const saved = (await r.json()) as any;
    expect(saved).toMatchObject({ name: "money-rules", source: "tenant", origin: "editor", enabled: true });
    expect(saved.text).toBe(MONEY);
    expect((await req("/skills/money-rules", { method: "PUT", body: { text: MONEY, create: true } })).status).toBe(409);
    expect((await req("/skills/money-rules", { method: "PUT", body: { text: "---\nname: money-rules\n---\n" } })).status).toBe(400);
    expect((await req("/skills/new", { method: "PUT", body: { text: MONEY.replace("money-rules", "new") } })).status).toBe(400);

    let routed = (await (await req("/skills/route", { method: "POST", body: { paths: ["src/billing/charge.ts"], agent: "correctness" } })).json()) as any;
    expect(routed.skills.find((s: any) => s.name === "money-rules")).toMatchObject({ reason: "path", files: ["src/billing/charge.ts"] });

    r = await req("/skills/money-rules/enabled", { method: "PUT", body: { enabled: false } });
    expect(r.status).toBe(200);
    routed = (await (await req("/skills/route", { method: "POST", body: { paths: ["src/billing/charge.ts"], agent: "correctness" } })).json()) as any;
    expect(routed.skills.some((s: any) => s.name === "money-rules")).toBe(false);
    list = (await (await req("/skills")).json()) as any;
    expect(list.skills.find((s: any) => s.name === "money-rules").enabled).toBe(false);
    await req("/skills/money-rules/enabled", { method: "PUT", body: { enabled: true } });

    // A review on a matching file runs with the tenant library in place.
    const start = await req("/reviews", { method: "POST", body: { refs: [`local:${repo}::uncommitted`], options: { group: "quick" } } });
    const { id } = (await start.json()) as any;
    let j: any;
    for (let i = 0; i < 200; i++) {
      j = await (await req(`/reviews/${id}`)).json();
      if (!["queued", "fetching", "reviewing"].includes(j.state)) break;
      await Bun.sleep(50);
    }
    expect(j.state).toBe("done");

    expect((await req("/skills/money-rules", { method: "DELETE" })).status).toBe(200);
    expect((await req("/skills/money-rules")).status).toBe(404);
    expect((await req("/skills/security", { method: "DELETE" })).status).toBe(404);
    // The audit names the skill but never stores its text.
    const audit = JSON.stringify(await (await req("/audit")).json());
    expect(audit).toContain("skill.save");
    expect(audit).not.toContain("floating point");
  });

  test("editing a built-in makes a copy that delete resets", async () => {
    const original = (await (await req("/skills/unslop")).json()) as any;
    expect(original.source).toBe("builtin");
    expect(original.text.startsWith("---\nname: unslop")).toBe(true);
    const edited = original.text.replace(/^description: .*$/m, "description: Our stricter unslop.");
    expect((await req("/skills/unslop", { method: "PUT", body: { text: edited } })).status).toBe(409);
    const saved = (await (await req("/skills/unslop", { method: "PUT", body: { text: edited, fork: true } })).json()) as any;
    expect(saved).toMatchObject({ source: "tenant", forks_builtin: true, description: "Our stricter unslop." });
    expect(saved.builtin_text).toBe(original.text);
    expect((await req("/skills/unslop", { method: "DELETE" })).status).toBe(200);
    expect(((await (await req("/skills/unslop")).json()) as any).source).toBe("builtin");
  });

  test("import preview converts without saving", async () => {
    const r = await req("/skills/import/preview", { method: "POST", body: { text: "# Guide\n\nEvery endpoint checks the caller's role first.\n", filename: "CLAUDE.md" } });
    const p = (await r.json()) as any;
    expect(p).toMatchObject({ format: "claude", problems: [], exists: null });
    expect(p.skill).toMatchObject({ name: "claude-md", default: "on" });
    expect(((await (await req("/skills")).json()) as any).skills.some((s: any) => s.name === "claude-md")).toBe(false);
    const clash = (await (await req("/skills/import/preview", { method: "POST", body: { text: "x\n", filename: "AGENTS.md", name: "security" } })).json()) as any;
    expect(clash.exists).toBe("builtin");
    expect((await req("/skills/import/preview", { method: "POST", body: { text: "" } })).status).toBe(400);
  });

  test("a source is edited in place: its sign-in stays with its address and never comes back", async () => {
    // Nothing listens there, so each check fails at once; the edits are saved all the same.
    const url = "https://127.0.0.1:9/skills/index.json";
    const secret = ["fake", "source", "token"].join("-");
    const body = { name: "acme", type: "server", url, auth: "bearer" };
    const { source } = (await (await req("/skill-sources", { method: "POST", body: { ...body, secret } })).json()) as any;
    const r = await req(`/skill-sources/${source.id}`, { method: "PUT", body: { ...body, name: "platform" } });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ source: { id: source.id, name: "platform", has_secret: true, status: { state: "error" } } });
    const moved = await req(`/skill-sources/${source.id}`, { method: "PUT", body: { ...body, name: "platform", url: "https://127.0.0.1:19/index.json" } });
    expect(moved.status).toBe(400);
    expect(((await moved.json()) as any).error).toContain("enter the sign-in again");
    expect((await req("/skill-sources/nope", { method: "PUT", body })).status).toBe(404);
    const all = JSON.stringify([await (await req("/skill-sources")).json(), await (await req("/audit")).json()]);
    expect(all).toContain("skill_source.update");
    expect(all).not.toContain(secret);
  });
});
