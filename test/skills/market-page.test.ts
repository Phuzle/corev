import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { spelledOut } from "../../src/shared/hidden-text";
import { type MarketFacts, marketState, shownChecksum } from "../../src/shared/skill-market";
import { type MarketEntry, skillChecksum } from "../../src/skills/market";
import { forgetReviewedText, SkillSources, type SourcesPolicy } from "../../src/skills/sources";
import { discoverSkills } from "../../src/skills/sources/discover";
import type { Fetch } from "../../src/skills/sources/fetch";
import { SkillStore } from "../../src/skills/store";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { makeZip } from "./zip-fixture";

// The marketplace's Browse and skill page: what a source says about a skill, where the skill stands
// here, and the text shown for exactly one checksum.

const home = tempHome("corev-market-page-");
afterAll(() => home.done());
beforeEach(() => forgetReviewedText());

const ME = { name: "me", admin: true };
const newStore = () => new TenantStore(`t${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:");
const skillMd = (name: string, body = "Check the thing.", extra = "") => `---\nname: ${name}\ndescription: Rules for ${name}.\n${extra}---\n${body}\n`;
type Files = Record<string, string>;

/** A private server whose index lists `skills`; every request's path is recorded. */
function server(skills: Record<string, Files>, over: Record<string, Record<string, unknown>> = {}) {
  const state = { skills, over, down: false };
  const seen: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    seen.push(url.pathname);
    if (state.down) throw new TypeError("Unable to connect. Is the computer able to access the url?");
    if (url.pathname === "/index.json") {
      const entries = Object.entries(state.skills).map(([name, files]) => ({ publisher: "acme", name, version: 1, description: `Rules for ${name}.`, kind: "review", author: "Platform", licence: "MIT", languages: [], checksum: skillChecksum(files), preinstalled: false, default_on: false, status: "active", reason: null, ...state.over[name] }));
      return Response.json({ schema: 1, publishers: { acme: { name: "Acme", verified: true, url: null } }, skills: entries });
    }
    const name = /^\/skills\/acme\/([a-z0-9-]+)\.zip$/.exec(url.pathname)?.[1];
    const files = name && state.skills[name];
    return files ? new Response(makeZip(Object.entries(files).map(([p, data]) => ({ name: `${name}/${p}`, data })))) : new Response("no", { status: 404 });
  }) as Fetch;
  return { fetch, seen, state };
}
const make = (store: TenantStore, fetch: Fetch, sources: SourcesPolicy = "any", requireApproval = false) => new SkillSources({ store, fetch, outbound: { allowPrivate: true, allowHttp: false }, policy: { sources, requireApproval } });
const SOURCE = { name: "acme", type: "server" as const, url: "https://skills.acme.test/index.json" };
const one = (body: string, extra = ""): Files => ({ "SKILL.md": skillMd("a", body, extra) });

describe("what a source says about a skill", () => {
  const entry = (name: string, md: string, over: Record<string, unknown> = {}) =>
    ({ publisher: "lena", name, version: 1, description: "x", kind: "review", author: "Lena", licence: "MIT", languages: [], checksum: skillChecksum({ "SKILL.md": md }), preinstalled: false, default_on: false, status: "active", reason: null, ...over }) as MarketEntry;
  const discover = (skills: [MarketEntry, string][]) =>
    discoverSkills({ "index.json": JSON.stringify({ schema: 1, publishers: { lena: { name: "Lena", verified: true, url: null } }, skills: skills.map(([e]) => e) }), ...Object.fromEntries(skills.map(([e, md]) => [`skills/lena/${e.name}/SKILL.md`, md])) }, { publisher: "acme" });

  test("category and languages come from SKILL.md, then the index, and are never guessed", () => {
    const md = { own: skillMd("own", "x", "languages: [go]\nmetadata:\n  category: security\n"), listed: skillMd("listed"), none: skillMd("security-go") };
    const d = discover([
      [entry("own", md.own, { category: "Docs", languages: ["python"] }), md.own],
      [entry("listed", md.listed, { category: "Code   style\nand more", languages: ["go", "klingon", 4, "go"] }), md.listed],
      [entry("security-go", md.none), md.none],
    ]);
    expect(d.errors).toEqual([]);
    expect(d.skills.map((f) => [f.skill.name, f.category, f.languages])).toEqual([
      ["listed", "Code style and more", ["go"]],
      // One of corev-skills' categories keeps their spelling; another is shown as written, on one line.
      ["own", "Security", ["go"]],
      ["security-go", null, []],
    ]);
  });

  test("a category that isn't text, or is very long, does no harm", () => {
    for (const [category, want] of [[{ a: 1 }, null], [7, null], ["  ", null], ["x".repeat(500), "x".repeat(40)]] as const) {
      const md = skillMd("a");
      expect(discover([[entry("a", md, { category, languages: "go" }), md]]).skills[0]).toMatchObject({ category: want, languages: [] });
    }
  });

  test("a revoked skill is kept by name and reason only; a deprecated one is still offered", () => {
    const md = skillMd("old");
    const d = discover([[entry("bad", skillMd("bad"), { status: "revoked", reason: "leaks\ntokens" }), skillMd("bad")], [entry("old", md, { status: "deprecated", reason: "use new" }), md]]);
    expect(d.skills.map((f) => [f.skill.name, f.deprecated])).toEqual([["old", { reason: "use new" }]]);
    expect(d.revoked).toMatchObject([{ name: "bad", reason: "leaks tokens" }]);
    expect(d.revoked[0]).not.toHaveProperty("files");
  });

  test("the list needs no fetch, and offers stored before these were read still list", async () => {
    const net = server({ a: one("One.", "metadata:\n  category: Infra\n"), b: { "SKILL.md": skillMd("b") } }, { b: { status: "revoked", reason: "bad" } });
    const store = newStore();
    const s = make(store, net.fetch);
    const { source } = await s.add(SOURCE, ME);
    const before = net.seen.length;
    expect((await s.offers())[0].offers).toMatchObject([
      { ref: "acme/a", category: "Infra", status: "active", installed: "no" },
      { ref: "acme/b", status: "revoked", reason: "bad", files: [] },
    ]);
    expect(net.seen.length).toBe(before);
    await expect(s.install(source.id, ["b"], ME)).rejects.toThrow();

    const { db, t } = (s as any).o;
    const [row] = await db.select().from(t.skill_sources);
    const old = JSON.parse(row.offers).slice(0, 1).map(({ category, languages, status, reason, ...o }: any) => o);
    await db.update(t.skill_sources).set({ offers: JSON.stringify(old) }).where(eq(t.skill_sources.id, source.id));
    expect((await s.offers())[0].offers).toMatchObject([{ ref: "acme/a", category: null, languages: [], status: "active", reason: null }]);
  });
});

describe("where a skill stands", () => {
  const base: MarketFacts = { source: { allowed: true, approved: true, status: { state: "ok", at: 1 } }, policy: "any", read: true, offer: { checksum: "new", status: "active" }, install: undefined, update: undefined };
  const have = (checksum: string, approved = true) => ({ checksum, approved });
  const update = { to: { checksum: "new" } } as MarketFacts["update"];
  const notAllowed = { allowed: false, approved: false, status: { state: "unchecked" as const } };

  test("each case has one state, and the page shows that state's checksum", () => {
    const cases: [Partial<MarketFacts>, string, string | null][] = [
      [{}, "available", "new"],
      [{ install: have("new") }, "installed", "new"],
      [{ install: have("old") }, "changed", "new"],
      [{ install: have("old"), update }, "update", "new"],
      // An admin approves the installed copy, so that's the one shown, whatever else waits.
      [{ install: have("old", false), update }, "approval", "old"],
      [{ install: have("old"), offer: undefined }, "removed", "old"],
      [{ offer: undefined }, "gone", null],
      [{ offer: undefined, read: false }, "unread", null],
      // Revoked beats everything the source could still give, and shows only what's already here.
      [{ offer: { checksum: "new", status: "revoked" } }, "revoked", null],
      [{ offer: { checksum: "new", status: "revoked" }, install: have("old", false), update }, "revoked", "old"],
      [{ source: undefined, install: have("old") }, "no-source", null],
      [{ source: notAllowed, policy: "marketplace", install: have("old") }, "blocked", null],
      [{ source: notAllowed, policy: "approved" }, "source-waiting", null],
    ];
    for (const [over, state, checksum] of cases) {
      const f = { ...base, ...over };
      expect([marketState(f), shownChecksum(marketState(f), f)]).toEqual([state as never, checksum]);
    }
  });
});

describe("a skill's text", () => {
  const sum = (f: Files) => skillChecksum(f);
  const read = (r: { files: { path: string; text: string }[] }) => Object.fromEntries(r.files.map((f) => [f.path, f.text]));

  test("is what installing would save, and reading it fetches that skill only", async () => {
    const a = { ...one("One.", "languages: [go]\nagents: [bugs]\n"), "references/x.md": "<b>hi</b> \u202Eok" };
    const net = server({ a, b: { "SKILL.md": skillMd("b") } });
    const store = newStore();
    const s = make(store, net.fetch);
    const { source } = await s.add(SOURCE, ME);
    net.seen.length = 0;
    const [x, y] = await Promise.all([s.marketText(source.id, "a", sum(a)), s.marketText(source.id, "a", sum(a))]);
    expect(read(x)).toEqual(a);
    expect(x).toMatchObject({ checksum: sum(a), from: "source", facts: { languages: ["go"], agents: ["bugs"], paths: [] } });
    expect(y).toEqual(x);
    expect(net.seen).toEqual(["/index.json", "/skills/acme/a.zip"]);
    // Kept: another read needs no fetch.
    await s.marketText(source.id, "a", sum(a));
    expect(net.seen).toHaveLength(2);
    await s.install(source.id, ["a"], ME);
    expect(await new SkillStore(store).files("acme/a")).toEqual(a);
  });

  test("is never another version's, and a checksum nobody lists starts no fetch", async () => {
    const v1 = one("One.");
    const v2 = one("Two.");
    const net = server({ a: v1 });
    const s = make(newStore(), net.fetch);
    const { source } = await s.add(SOURCE, ME);
    net.state.skills = { a: v2 };
    net.seen.length = 0;
    await expect(s.marketText(source.id, "a", sum(v2))).rejects.toMatchObject({ status: 409 });
    await expect(s.marketText(source.id, "nope", sum(v1))).rejects.toMatchObject({ status: 409 });
    expect(net.seen).toEqual([]);
    await expect(s.marketText(source.id, "a", sum(v1))).rejects.toMatchObject({ status: 409 });
    await s.check(source.id);
    expect(read(await s.marketText(source.id, "a", sum(v2)))).toEqual(v2);
  });

  test("of the installed copy and a waiting update is read here, with the source down or gone", async () => {
    const v1 = one("One.");
    const v2 = one("Two.");
    const net = server({ a: v1 });
    const s = make(newStore(), net.fetch);
    const { source } = await s.add(SOURCE, ME);
    await s.install(source.id, ["a"], ME);
    net.state.skills = { a: v2 };
    await s.check(source.id);
    forgetReviewedText();
    net.state.down = true;
    expect(await s.marketText(source.id, "a", sum(v1))).toMatchObject({ from: "installed", files: [{ path: "SKILL.md", text: v1["SKILL.md"] }] });
    expect(await s.marketText(source.id, "a", sum(v2))).toMatchObject({ from: "update", files: [{ path: "SKILL.md", text: v2["SKILL.md"] }] });
    expect((await s.installInfo())[0]).toMatchObject({ checksum: sum(v1), installed_at: expect.any(Number) });
  });

  test("an installed copy that no longer matches its checksum isn't shown as that version", async () => {
    const v1 = one("One.");
    const net = server({ a: v1 });
    const store = newStore();
    const s = make(store, net.fetch);
    const { source } = await s.add(SOURCE, ME);
    await s.install(source.id, ["a"], ME);
    const { db, t } = (s as any).o;
    await db.update(t.skill_installs).set({ checksum: sum(one("Other.")) }).where(eq(t.skill_installs.ref, "acme/a"));
    await expect(s.marketText(source.id, "a", sum(one("Other.")))).rejects.toMatchObject({ status: 409 });
  });

  test("a revoked skill's text is never fetched, and the source policy holds", async () => {
    const a = one("One.");
    const net = server({ a }, { a: { status: "revoked", reason: null } });
    const store = newStore();
    const s = make(store, net.fetch);
    const { source } = await s.add(SOURCE, ME);
    net.seen.length = 0;
    await expect(s.marketText(source.id, "a", sum(a))).rejects.toMatchObject({ status: 409 });
    expect(net.seen).toEqual([]);
    net.state.over = {};
    await s.check(source.id);
    await expect(make(store, net.fetch, "marketplace").marketText(source.id, "a", sum(a))).rejects.toThrow(/marketplace only/);
  });
});

test("hidden characters are spelled out where only a string fits", () => {
  expect(spelledOut("plain")).toBe("plain");
  const shown = spelledOut("Ac\u202Eme\u200B");
  expect(shown).toMatch(/^Ac\[.+\]me\[.+\]$/);
  expect(shown).not.toMatch(/[\u202E\u200B]/);
});
