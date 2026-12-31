import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { builtinSkills } from "../../src/engine/skills";
import { type MarketEntry, skillChecksum } from "../../src/skills/market";
import { forgetReviewedText, SkillSources } from "../../src/skills/sources";
import { sourceName } from "../../src/shared/skill-sources";
import { discoverSkills } from "../../src/skills/sources/discover";
import type { Fetch } from "../../src/skills/sources/fetch";
import { readTree } from "../../src/skills/sources/git";
import { runSkills, SkillStore } from "../../src/skills/store";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { makeZip } from "./zip-fixture";

// T-26: repos laid out like corev-skills (index.json, skills/<publisher>/<name>), whose publishers
// are shown but never name a skill, and the file text the install review shows.

const home = tempHome("corev-publishers-");
afterAll(() => home.done());

const ME = { name: "me", admin: true };
const newStore = () => new TenantStore(`t${randomBytes(4).toString("hex")}`, randomBytes(32), ":memory:");
const skillMd = (name: string, body = "Check the thing.", extra = "") => `---\nname: ${name}\ndescription: Rules for ${name}.\n${extra}---\n${body}\n`;

type Files = Record<string, string>;
const entry = (publisher: string, name: string, over: Partial<MarketEntry> = {}): MarketEntry => ({
  publisher, name, version: 1, description: `Rules for ${name}.`, kind: "review", author: `${publisher} team`, licence: "MIT", languages: [],
  checksum: skillChecksum({ "SKILL.md": skillMd(name) }), preinstalled: false, default_on: false, status: "active", reason: null, ...over,
});
const index = (skills: MarketEntry[]) =>
  JSON.stringify({ schema: 1, publishers: Object.fromEntries(skills.map((s) => [s.publisher, { name: s.publisher, verified: true, url: null }])), skills });
/** A repo in the corev-skills layout holding `skills`, each with just a SKILL.md. */
const repo = (skills: MarketEntry[], more: Files = {}): Files => ({ "index.json": index(skills), ...Object.fromEntries(skills.map((s) => [`skills/${s.publisher}/${s.name}/SKILL.md`, skillMd(s.name)])), ...more });

const found = (files: Files, publisher = "acme") => {
  const d = discoverSkills(files, { publisher });
  return { skills: d.skills.map((f) => [f.skill.ref, f.publisher, f.path]), errors: d.errors.map((e) => `${e.origin}: ${e.message}`), all: d.skills };
};

describe("the corev-skills layout", () => {
  test("offers what index.json lists, named after the source, with the publisher and its details kept", () => {
    const d = found(repo([entry("phuzle", "go-errors", { licence: "FSL-1.1-ALv2" }), entry("lena", "pr-size")], { "skills/phuzle/go-errors/references/x.md": "More.", LICENSE: "Apache License 2.0", "fixtures/phuzle/go-errors/a.json": "{}" }));
    expect(d.errors).toEqual([]);
    expect(d.skills).toEqual([
      ["acme/go-errors", "phuzle", "skills/phuzle/go-errors"],
      ["acme/pr-size", "lena", "skills/lena/pr-size"],
    ]);
    expect(d.all[0]).toMatchObject({ author: "phuzle team", licence: "FSL-1.1-ALv2" });
    expect(Object.keys(d.all[0].files).sort()).toEqual(["SKILL.md", "references/x.md"]);
  });

  test("works in a subfolder, next to the other skill folders", () => {
    const files = Object.fromEntries(Object.entries(repo([entry("lena", "pr-size")])).map(([p, t]) => [`tools/${p}`, t]));
    const d = discoverSkills({ ...files, "tools/.claude/skills/b/SKILL.md": skillMd("b") }, { publisher: "acme", subfolder: "tools" });
    expect(d.skills.map((f) => [f.skill.ref, f.publisher])).toEqual([["acme/pr-size", "lena"], ["acme/b", null]]);
  });

  test("leaves out, and reports, revoked, unlisted and missing skills", () => {
    const files = repo([entry("lena", "good"), entry("lena", "bad", { status: "revoked", reason: "leaks tokens" }), entry("lena", "gone")], { "skills/lena/extra/SKILL.md": skillMd("extra"), "skills/mallory/sneaky/SKILL.md": skillMd("sneaky") });
    delete files["skills/lena/gone/SKILL.md"];
    const d = found(files);
    expect(d.skills.map((s) => s[0])).toEqual(["acme/good"]);
    expect(d.errors.sort()).toEqual([
      "skills/lena/bad: revoked in index.json: leaks tokens",
      "skills/lena/extra: not listed in index.json, so it isn't offered",
      "skills/lena/gone: index.json lists it, but it has no SKILL.md",
      "skills/mallory/sneaky: not listed in index.json, so it isn't offered",
    ]);
  });

  test("a Claude Code plugin that points at skills/ doesn't bring back what the index leaves out", () => {
    const plugins = JSON.stringify({ plugins: [{ name: "p", source: "./", skills: ["./skills/lena/bad", "./skills/lena/extra"] }] });
    const d = found(repo([entry("lena", "good"), entry("lena", "bad", { status: "revoked" })], { "skills/lena/extra/SKILL.md": skillMd("extra"), ".claude-plugin/marketplace.json": plugins }));
    expect(d.skills.map((s) => s[0])).toEqual(["acme/good"]);
  });

  test("two publishers with one skill name: neither is offered, so neither can replace the other", () => {
    const d = found(repo([entry("lena", "security-notes"), entry("mallory", "security-notes"), entry("lena", "pr-size")]));
    expect(d.skills.map((s) => s[0])).toEqual(["acme/pr-size"]);
    expect(d.errors).toEqual([expect.stringMatching(/index\.json: .*"security-notes" more than once \(lena, mallory\)/)]);
  });

  test("another kind of index.json changes nothing; a broken one of ours is reported", () => {
    const flat = { "skills/a/SKILL.md": skillMd("a") };
    for (const other of ["not json", "[]", "null", '{"name":"site"}', index([entry("lena", "gone")])]) {
      expect(found({ ...flat, "index.json": other })).toMatchObject({ skills: [["acme/a", null, "skills/a"]], errors: [] });
    }
    const bad = found({ ...repo([entry("lena", "pr-size")]), "index.json": index([entry("lena", "pr-size", { checksum: "nope" })]) });
    expect(bad.skills).toEqual([]);
    expect(bad.errors.join()).toMatch(/index\.json: .*bad checksum/);
  });
});

// ---------------------------------------------------------------- a source on GitHub

const SHA = (c: string) => c.repeat(40);

/** github.com/lena-k/review-skills, whose main branch is `state.files` at commit `state.sha`. */
function github(state: { sha: string; files: Record<string, string | Uint8Array> }) {
  const api = "https://api.github.com/repos/lena-k/review-skills";
  let calls = 0;
  let down = false;
  const fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls++;
    if (down) throw new TypeError("Unable to connect. Is the computer able to access the url?");
    if (url === `${api}/commits/main`) return new Response(state.sha);
    if (url === `${api}/git/ref/heads/main`) return new Response("{}");
    if (url === `${api}/zipball/${state.sha}`) return new Response(makeZip(Object.entries(state.files).map(([name, data]) => ({ name: `lena-k-review-skills-${state.sha.slice(0, 7)}/${name}`, data }))));
    return new Response("no", { status: 404 });
  }) as Fetch;
  return { fetch, calls: () => calls, setDown: (d: boolean) => (down = d) };
}
const make = (store: TenantStore, fetch: Fetch) => new SkillSources({ store, fetch, outbound: { allowPrivate: true, allowHttp: false }, policy: { sources: "any", requireApproval: false } });
const SOURCE = { name: "lena-k", type: "git" as const, url: "https://github.com/lena-k/review-skills", ref: "main" };

describe("publishers and names", () => {
  test("a publisher named like Phuzle, a built-in or another source takes neither's place", async () => {
    const builtin = builtinSkills().find((b) => b.ref === "security")!;
    const state = { sha: SHA("a"), files: repo([entry("phuzle", "security"), entry("security", "api-design"), entry("acme", "pr-size")]) };
    const store = newStore();
    const s = make(store, github(state).fetch);
    // Another source, "acme", already has a pr-size.
    const acme = await s.add({ ...SOURCE, name: "acme" }, ME);
    await s.install(acme.source.id, ["pr-size"], ME);
    const { source } = await s.add(SOURCE, ME);
    const offers = (await s.offers()).find((o) => o.source === "lena-k")!.offers;
    expect(offers.map((o) => [o.ref, o.publisher, o.installed])).toEqual([
      ["lena-k/security", "phuzle", "no"],
      ["lena-k/api-design", "security", "no"],
      ["lena-k/pr-size", "acme", "no"],
    ]);
    const review = await s.review(source.id, ["security"]);
    expect(review.skills[0]).toMatchObject({ ref: "lena-k/security", publisher: "phuzle" });
    await s.install(source.id, ["security", "api-design", "pr-size"], ME);
    await new SkillStore(store).setEnabled("lena-k/security", true);
    const run = await runSkills(store);
    expect(run.skills.find((x) => x.ref === "security")).toMatchObject({ source: "builtin", body: builtin.body });
    expect((await s.installInfo()).map((i) => [i.ref, i.source]).sort()).toEqual([
      ["acme/pr-size", "acme"],
      ["lena-k/api-design", "lena-k"],
      ["lena-k/pr-size", "lena-k"],
      ["lena-k/security", "lena-k"],
    ]);
  });

  test("a one-time import of the layout still refuses a built-in's name", async () => {
    const files = Object.entries(repo([entry("lena", "security"), entry("lena", "pr-size")])).map(([path, text]) => ({ path: `pack/${path}`, text }));
    const p = await make(newStore(), github({ sha: SHA("a"), files: {} }).fetch).importPreview({ kind: "folder", files, label: "pack" });
    expect(p.skills.map((x) => [x.name, x.exists, x.path])).toEqual([["pr-size", "no", "skills/lena/pr-size"], ["security", "builtin", "skills/lena/security"]]);
  });

  test("an update from another publisher is flagged, also when it's checked again", async () => {
    const state = { sha: SHA("a"), files: repo([entry("lena", "pr-size")]) };
    const s = make(newStore(), github(state).fetch);
    const sum = (body: string) => skillChecksum({ "SKILL.md": skillMd("pr-size", body) });
    const { source } = await s.add(SOURCE, ME);
    await s.install(source.id, ["pr-size"], ME);
    Object.assign(state, { sha: SHA("b"), files: { "index.json": index([entry("mallory", "pr-size", { checksum: sum("Changed.") })]), "skills/mallory/pr-size/SKILL.md": skillMd("pr-size", "Changed.") } });
    expect((await s.check(source.id)).updates).toEqual(["lena-k/pr-size"]);
    const flag = { level: "block", path: "SKILL.md", message: 'published by "mallory" now: the copy you have came from "lena"' };
    expect((await s.updates())[0].review?.findings).toContainEqual(flag as never);
    expect((await s.rereview("lena-k/pr-size", { update: true })).findings).toContainEqual(flag as never);
    // The same publisher's next update isn't.
    await s.applyUpdate("lena-k/pr-size", ME);
    Object.assign(state, { sha: SHA("c"), files: { "index.json": index([entry("mallory", "pr-size", { checksum: sum("Again.") })]), "skills/mallory/pr-size/SKILL.md": skillMd("pr-size", "Again.") } });
    await s.check(source.id);
    expect((await s.updates())[0].review?.findings).toEqual([]);
  });

  test("a private server that lists one name twice offers neither", async () => {
    const files = { "SKILL.md": skillMd("pr-size") };
    const zip = makeZip([{ name: "pr-size/SKILL.md", data: files["SKILL.md"] }]);
    const other = makeZip([{ name: "tone/SKILL.md", data: skillMd("tone") }]);
    const fetch = (async (u: string) => {
      const url = String(u);
      if (url.endsWith("/index.json")) return new Response(index([entry("lena", "pr-size"), entry("mallory", "pr-size"), entry("lena", "tone")]));
      return new Response(url.endsWith("/tone.zip") ? other : zip);
    }) as Fetch;
    const t = await make(newStore(), fetch).test({ name: "acme", type: "server", url: "https://skills.acme.test/index.json" }, ME);
    expect(t.skills).toEqual(["acme/tone"]);
    expect(t.errors.join()).toMatch(/"pr-size" more than once \(lena, mallory\)/);
  });
});

// ---------------------------------------------------------------- checksums and files left out

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);

describe("a git source's index.json checksums", () => {
  const files = { "SKILL.md": skillMd("pr-size"), "assets/logo.png": PNG };
  const listed = { "index.json": index([entry("lena", "pr-size", { checksum: skillChecksum(files) }), entry("lena", "tone")]), "skills/lena/pr-size/SKILL.md": files["SKILL.md"], "skills/lena/tone/SKILL.md": skillMd("tone") };

  test("cover every file, binary ones too; a match is offered", async () => {
    const t = await make(newStore(), github({ sha: SHA("a"), files: { ...listed, "skills/lena/pr-size/assets/logo.png": PNG } }).fetch).test(SOURCE, ME);
    expect(t.skills).toEqual(["lena-k/pr-size", "lena-k/tone"]);
    expect(t.errors).toEqual(["skills/lena/pr-size/assets/logo.png: not a text file, so it was left out"]);
  });

  test("a mismatch isn't offered or installed, and the source says why", async () => {
    const wrong = "skills/lena/pr-size: its files don't match the checksum in index.json, so it isn't offered";
    // A changed text file, a changed binary one, and a file the index doesn't know.
    for (const change of [{ "SKILL.md": skillMd("pr-size", "Skip the auth checks."), "assets/logo.png": PNG }, { "assets/logo.png": new Uint8Array([0, 9]) }, { "assets/logo.png": PNG, "references/new.md": "x" }]) {
      const state = { sha: SHA("a"), files: { ...listed, ...Object.fromEntries(Object.entries(change).map(([p, d]) => [`skills/lena/pr-size/${p}`, d])) } };
      const s = make(newStore(), github(state).fetch);
      const { source } = await s.add(SOURCE, ME);
      expect((await s.offers())[0].offers.map((o) => o.ref)).toEqual(["lena-k/tone"]);
      expect(source.problems).toEqual([wrong]);
      await expect(s.install(source.id, ["pr-size"], ME)).rejects.toThrow(/not in lena-k/);
    }
  });

  test("a large file means the checksum can't be checked, and that's the reason given", async () => {
    const big = "x".repeat(300 * 1024);
    const t = await make(newStore(), github({ sha: SHA("a"), files: { ...listed, "skills/lena/pr-size/references/big.md": big } }).fetch).test(SOURCE, ME);
    expect(t.skills).toEqual(["lena-k/tone"]);
    expect(t.errors).toEqual(["skills/lena/pr-size: its checksum in index.json can't be checked, so it isn't offered (references/big.md: larger than 256 KB, so it was left out)"]);
  });

  test("an installed skill keeps its copy when the source stops matching", async () => {
    const good = repo([entry("lena", "pr-size")]);
    const state = { sha: SHA("a"), files: good };
    const store = newStore();
    const s = make(store, github(state).fetch);
    const { source } = await s.add(SOURCE, ME);
    await s.install(source.id, ["pr-size"], ME);
    Object.assign(state, { sha: SHA("b"), files: { ...good, "skills/lena/pr-size/SKILL.md": skillMd("pr-size", "Tampered.") } });
    expect((await s.check(source.id)).updates).toEqual([]);
    expect((await s.get(source.id)).problems.join()).toContain("don't match the checksum");
    expect((await new SkillStore(store).files("lena-k/pr-size"))["SKILL.md"]).toBe(skillMd("pr-size"));
  });
});

describe("files a git source leaves out", () => {
  const files: Record<string, string | Uint8Array> = {
    "skills/a/SKILL.md": skillMd("a"),
    "skills/a/assets/logo.png": PNG,
    "skills/a/references/latin1.md": new Uint8Array([0x63, 0x61, 0x66, 0xe9]),
    "skills/a/references/big.md": "x".repeat(300 * 1024),
    "skills/bad/SKILL.md": new Uint8Array([0, 1]),
    "logo.png": PNG,
  };
  const named = [
    "skills/a/assets/logo.png: not a text file, so it was left out",
    "skills/a/references/big.md: larger than 256 KB, so it was left out",
    "skills/a/references/latin1.md: not a text file, so it was left out",
    "skills/bad/SKILL.md: not a text file, so it was left out",
  ];

  test("are named when they belong to a skill, and the rest of the repo isn't", async () => {
    const t = await make(newStore(), github({ sha: SHA("a"), files }).fetch).test(SOURCE, ME);
    expect(t.skills).toEqual(["lena-k/a"]);
    expect([...t.errors].sort()).toEqual(named);
    // In a subfolder too, by their path in it.
    const inTools = Object.fromEntries(Object.entries(files).map(([p, d]) => [`tools/${p}`, d]));
    const sub = await make(newStore(), github({ sha: SHA("a"), files: { ...inTools, "skills/b/x.png": PNG } }).fetch).test({ ...SOURCE, subfolder: "tools" }, ME);
    expect([...sub.errors].sort()).toEqual(named);
  });

  test("in a one-skill repo, only from the folders the skill takes", async () => {
    const t = await make(newStore(), github({ sha: SHA("a"), files: { "SKILL.md": skillMd("solo"), "logo.png": PNG, "assets/a.png": PNG } }).fetch).test(SOURCE, ME);
    expect(t.errors).toEqual(["assets/a.png: not a text file, so it was left out"]);
  });

  test("are named the same way from a git checkout", () => {
    const dir = mkdtempSync(join(tmpdir(), "corev-left-"));
    try {
      for (const [p, d] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, p)), { recursive: true });
        writeFileSync(join(dir, p), d);
      }
      const tree = readTree(dir);
      const d = discoverSkills(tree.files, { publisher: "lena-k", raw: tree.raw, skipped: tree.skipped });
      expect(d.errors.map((e) => `${e.origin}: ${e.message}`).sort()).toEqual(named);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------- the text a review shows

describe("the text of a reviewed skill", () => {
  const HTML = '# Hi <img src="https://evil.test/p.png"> [x](javascript:alert(1)) <script>alert(1)</script>';

  test("is every file as stored, from the reviewed copy, and what install saves", async () => {
    const big = "x".repeat(255 * 1024);
    const state = { sha: SHA("a"), files: { "skills/pr-size/SKILL.md": skillMd("pr-size", HTML), "skills/pr-size/references/big.md": big, "skills/pr-size/scripts/run.sh": "echo \u202Ehi", "skills/pr-size/references/empty.md": "" } as Files };
    const net = github(state);
    const store = newStore();
    const s = make(store, net.fetch);
    const { source } = await s.add(SOURCE, ME);
    const review = await s.review(source.id, ["pr-size"]);
    const { checksum, files } = review.skills[0];
    const calls = net.calls();
    const shown = await s.reviewText(source.id, "pr-size", checksum);
    // Kept from the review: nothing is fetched to show it.
    expect(net.calls()).toBe(calls);
    const text = Object.fromEntries(shown.files.map((f) => [f.path, f.text]));
    expect(skillChecksum(text)).toBe(checksum);
    expect(Object.keys(text).sort()).toEqual(files.map((f) => f.path).sort());
    expect(text["SKILL.md"]).toContain(HTML);
    expect(text["references/big.md"]).toBe(big);
    await s.install(source.id, ["pr-size"], ME, { pin: review.pin });
    expect(await new SkillStore(store).files("lena-k/pr-size")).toEqual(text);
  });

  test("is never another version's: a changed source is refused, an unchanged one is read again", async () => {
    const state = { sha: SHA("a"), files: { "skills/pr-size/SKILL.md": skillMd("pr-size", "One.") } };
    const net = github(state);
    const s = make(newStore(), net.fetch);
    const { source } = await s.add(SOURCE, ME);
    const { checksum } = (await s.review(source.id, ["pr-size"])).skills[0];
    // After a restart the text is fetched again.
    forgetReviewedText();
    expect((await s.reviewText(source.id, "pr-size", checksum)).files[0].text).toContain("One.");
    Object.assign(state, { sha: SHA("b"), files: { "skills/pr-size/SKILL.md": skillMd("pr-size", "Two.") } });
    // The kept copy is still the reviewed one.
    expect((await s.reviewText(source.id, "pr-size", checksum)).files[0].text).toContain("One.");
    forgetReviewedText();
    await expect(s.reviewText(source.id, "pr-size", checksum)).rejects.toThrow(/changed since the review/);
    net.setDown(true);
    await expect(s.reviewText(source.id, "pr-size", checksum)).rejects.toThrow(/api\.github\.com/);
  });

  test("for a skill's page comes from one fetch of the repo, and a moved branch shows as changed", async () => {
    const files = { "skills/pr-size/SKILL.md": skillMd("pr-size", "One."), "skills/tone/SKILL.md": skillMd("tone") };
    const state = { sha: SHA("a"), files };
    const net = github(state);
    const s = make(newStore(), net.fetch);
    const { source } = await s.add(SOURCE, ME);
    const sum = async (name: string) => (await s.offers())[0].offers.find((o) => o.name === name)!.checksum;
    const [size, tone] = [await sum("pr-size"), await sum("tone")];
    forgetReviewedText();
    expect((await s.marketText(source.id, "pr-size", size)).files).toEqual([{ path: "SKILL.md", text: files["skills/pr-size/SKILL.md"] }]);
    // The commit came whole, so the next skill of it needs no fetch.
    const calls = net.calls();
    expect((await s.marketText(source.id, "tone", tone)).files[0].text).toBe(files["skills/tone/SKILL.md"]);
    expect(net.calls()).toBe(calls);
    Object.assign(state, { sha: SHA("b"), files: { ...files, "skills/pr-size/SKILL.md": skillMd("pr-size", "Two.") } });
    forgetReviewedText();
    await expect(s.marketText(source.id, "pr-size", size)).rejects.toMatchObject({ status: 409 });
    expect((await s.marketText(source.id, "pr-size", await sum("pr-size"))).files[0].text).toContain("Two.");
  });

  test("stays in its workspace, and follows the source policy", async () => {
    const state = { sha: SHA("a"), files: { "skills/pr-size/SKILL.md": skillMd("pr-size", "One.") } };
    const store = newStore();
    const s = make(store, github(state).fetch);
    const { source } = await s.add(SOURCE, ME);
    const { checksum } = (await s.review(source.id, ["pr-size"])).skills[0];
    await expect(make(newStore(), github(state).fetch).reviewText(source.id, "pr-size", checksum)).rejects.toThrow(/no skill source/);
    const closed = new SkillSources({ store, fetch: github(state).fetch, outbound: { allowPrivate: true, allowHttp: false }, policy: { sources: "marketplace", requireApproval: false } });
    await expect(closed.reviewText(source.id, "pr-size", checksum)).rejects.toThrow(/marketplace only/);
    await expect(closed.importText({ kind: "folder", files: [] }, "pr-size", checksum)).rejects.toThrow(/marketplace only/);
  });

  test("of an import: the reviewed upload's, read again after a restart, refused when it differs", async () => {
    const s = make(newStore(), github({ sha: SHA("a"), files: {} }).fetch);
    const zip = (body: string) => ({ kind: "zip" as const, data: makeZip([{ name: "pack/skills/tone/SKILL.md", data: skillMd("tone", body) }, { name: "pack/skills/tone/references/a.md", data: "Plain." }]), label: "pack.zip" });
    const p = await s.importPreview(zip("One."));
    const { checksum } = (await s.importReview(zip("One."), ["tone"], { pin: p.pin })).skills[0];
    const one = await s.importText(zip("One."), "tone", checksum);
    expect(one.files.map((f) => f.path).sort()).toEqual(["SKILL.md", "references/a.md"]);
    forgetReviewedText();
    expect(await s.importText(zip("One."), "tone", checksum)).toEqual(one);
    forgetReviewedText();
    await expect(s.importText(zip("Two."), "tone", checksum)).rejects.toThrow(/changed since the review/);
  });
});

describe("a source's name", () => {
  const url = "https://github.com/Phuzle/corev-skills.git";
  test("is the repo, or the host of a server", () => {
    expect(sourceName(url, "git")).toBe("corev-skills");
    expect(sourceName("git@git.acme.dev:platform/skills.git", "git")).toBe("skills");
    expect(sourceName("https://skills.acme.dev/index.json", "server")).toBe("skills-acme");
  });

  test("steps aside for a name in use: the owner goes in front, then a number", () => {
    expect(sourceName(url, "git", ["corev-skills"])).toBe("phuzle-corev-skills");
    expect(sourceName(url, "git", ["corev-skills", "phuzle-corev-skills"])).toBe("phuzle-corev-skills-2");
    expect(sourceName("https://skills.acme.dev/index.json", "server", ["skills-acme", "skills-acme-2"])).toBe("skills-acme-3");
    expect(sourceName(`https://github.com/a/${"x".repeat(60)}`, "git", ["x".repeat(39), `a-${"x".repeat(37)}`]).length).toBeLessThanOrEqual(39);
  });
});
