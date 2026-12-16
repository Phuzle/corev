import { describe, expect, test } from "bun:test";
import { openDb } from "../../src/store/sqlite";
import { MEMORY_MIGRATION, MemoryError, MemoryStore, type MemoryAuditEvent, type MemoryStoreOptions } from "../../src/memory";

// Built from pieces so the repo's own secret scanners don't trip on it.
const FAKE_TOKEN = "gh" + "p_" + "aB3dE5fG7h".repeat(4).slice(0, 36);

function setup(opts: MemoryStoreOptions = {}) {
  const db = openDb(":memory:", [MEMORY_MIGRATION]);
  const events: MemoryAuditEvent[] = [];
  let clock = 1_000_000;
  const store = new MemoryStore(db, { onAudit: (e) => void events.push(e), now: () => clock, ...opts });
  return { db, store, events, tick: (ms = 1000) => (clock += ms) };
}

async function code(fn: () => unknown): Promise<number> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(MemoryError);
    return (e as MemoryError).status;
  }
  throw new Error("expected a MemoryError");
}

describe("migration", () => {
  test("applies alongside other migrations and runs once", async () => {
    const db = openDb(":memory:", ["CREATE TABLE kv (key TEXT PRIMARY KEY)", MEMORY_MIGRATION]);
    const names = (db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["memory_tabs", "memory_entries", "memory_proposals"]));
  });
});

describe("tabs", () => {
  test("create, rename, reorder, delete, each audited", async () => {
    const { store, events } = setup();
    const a = await store.createTab("ana", { scope: "repo:acme/app", name: "Architecture" });
    const b = await store.createTab("ana", { scope: "repo:acme/app", name: "Conventions" });
    expect([a.position, b.position]).toEqual([0, 1]);
    await store.renameTab("ana", a.id, "Design");
    expect((await store.reorderTabs("ana", "repo:acme/app", [b.id, a.id])).map((t) => t.name)).toEqual(["Conventions", "Design"]);
    await store.deleteTab("ana", a.id);
    expect((await store.tabs("repo:acme/app")).map((t) => t.id)).toEqual([b.id]);
    expect(events.map((e) => e.action)).toEqual(["memory.tab.create", "memory.tab.create", "memory.tab.update", "memory.tab.reorder", "memory.tab.delete"]);
    expect(events.every((e) => e.actor === "ana" && e.scope === "repo:acme/app")).toBe(true);
  });

  test("rejects bad scopes, duplicate names and a partial reorder", async () => {
    const { store } = setup();
    expect(await code(() => store.createTab("a", { scope: "org", name: "X" }))).toBe(400);
    expect(await code(() => store.createTab("a", { scope: "team:", name: "X" }))).toBe(400);
    expect(await code(() => store.createTab("a", { scope: "repo:a b", name: "X" }))).toBe(400);
    const t = await store.createTab("a", { scope: "team:core", name: "Glossary" });
    await store.createTab("a", { scope: "team:core", name: "Other" });
    expect(await code(() => store.createTab("a", { scope: "team:core", name: " Glossary " }))).toBe(409);
    expect(await code(() => store.createTab("a", { scope: "team:core", name: 'a"b' }))).toBe(400);
    expect(await code(() => store.reorderTabs("a", "team:core", [t.id]))).toBe(400);
  });

  test("a tab with entries is deleted only with withEntries", async () => {
    const { store, events } = setup();
    const t = await store.createTab("a", { scope: "tenant", name: "Notes" });
    await store.createEntry("a", { tab: t.id, body: "Use UTC everywhere." });
    expect(await code(() => store.deleteTab("a", t.id))).toBe(409);
    await store.deleteTab("a", t.id, { withEntries: true });
    expect(await store.entries({ scope: "tenant" })).toEqual([]);
    expect(events.at(-1)!.detail).toMatchObject({ entries_deleted: 1 });
  });

  test("caps tabs per scope", async () => {
    const { store } = setup({ limits: { tabsPerScope: 2 } });
    await store.createTab("a", { scope: "tenant", name: "A" });
    await store.createTab("a", { scope: "tenant", name: "B" });
    expect(await code(() => store.createTab("a", { scope: "tenant", name: "C" }))).toBe(413);
  });
});

describe("entries", () => {
  test("create stores fields, author and source person", async () => {
    const { store } = setup();
    const t = await store.createTab("ana", { scope: "repo:acme/app", name: "Conventions" });
    const { entry, masked } = await store.createEntry("ana", {
      tab: t.id,
      body: "  Errors go through `AppError`.\r\n",
      paths: ["src/**", "src/**"],
      languages: ["TypeScript"],
      tags: ["errors"],
      review_by: 5_000_000,
    });
    expect(masked).toEqual([]);
    expect(entry).toMatchObject({
      tab: t.id,
      tab_name: "Conventions",
      scope: "repo:acme/app",
      body: "Errors go through `AppError`.",
      paths: ["src/**"],
      languages: ["typescript"],
      tags: ["errors"],
      author: "ana",
      source: "person",
      created: 1_000_000,
      last_used: null,
      use_count: 0,
      review_by: 5_000_000,
    });
    expect(entry.id).toMatch(/^mem_[0-9a-f]{12}$/);
    expect(await store.entry(entry.id)).toEqual(entry);
  });

  test("validates globs, languages and length with clear errors", async () => {
    const { store } = setup({ limits: { entryChars: 20 } });
    const t = await store.createTab("a", { scope: "tenant", name: "N" });
    expect(await code(() => store.createEntry("a", { tab: t.id, body: "   " }))).toBe(400);
    expect(await code(() => store.createEntry("a", { tab: t.id, body: "x".repeat(21) }))).toBe(413);
    await expect(store.createEntry("a", { tab: t.id, body: "ok", languages: ["klingon"] })).rejects.toThrow(/unknown language "klingon"/);
    await expect(store.createEntry("a", { tab: t.id, body: "ok", paths: ["src/[a"] })).rejects.toThrow(/not valid/);
    expect(await code(() => store.createEntry("a", { tab: "tab_missing", body: "ok" }))).toBe(404);
  });

  test("redacts secrets on save and reports kind and line, not the value", async () => {
    const { store, events } = setup();
    const t = await store.createTab("a", { scope: "tenant", name: "Ops" });
    const { entry, masked } = await store.createEntry("a", { tab: t.id, body: `Deploys use a bot.\ntoken: ${FAKE_TOKEN}` });
    expect(entry.body).not.toContain(FAKE_TOKEN);
    expect(entry.body).toContain("«redacted:github-token:1»");
    expect(masked).toEqual([{ kind: "github-token", line: 2 }]);
    expect(JSON.stringify(events)).not.toContain(FAKE_TOKEN);
    expect(events.at(-1)!.detail).toMatchObject({ masked: ["github-token"] });

    const upd = await store.updateEntry("a", entry.id, { body: `rotated: ${FAKE_TOKEN}` });
    expect(upd.entry.body).not.toContain(FAKE_TOKEN);
    expect(upd.masked).toEqual([{ kind: "github-token", line: 1 }]);
  });

  test("emails are masked when the guardrail asks", async () => {
    const { store } = setup({ redact: { emails: true } });
    const t = await store.createTab("a", { scope: "tenant", name: "Ops" });
    expect((await store.createEntry("a", { tab: t.id, body: "Ask jo.dev@acme-corp.io" })).entry.body).toBe("Ask «redacted:email:1»");
  });

  test("update records changed fields, keeps the scope, and skips no-ops", async () => {
    const { store, events, tick } = setup();
    const a = await store.createTab("a", { scope: "repo:x", name: "A" });
    const b = await store.createTab("a", { scope: "repo:x", name: "B" });
    const other = await store.createTab("a", { scope: "repo:y", name: "A" });
    const { entry } = await store.createEntry("a", { tab: a.id, body: "one" });
    tick();
    const n = events.length;
    expect((await store.updateEntry("a", entry.id, { body: "one" })).entry.updated).toBe(entry.updated);
    expect(events.length).toBe(n);
    const moved = (await store.updateEntry("bo", entry.id, { tab: b.id, tags: ["t"] })).entry;
    expect(moved).toMatchObject({ tab: b.id, tab_name: "B", tags: ["t"], author: "a" });
    expect(moved.updated).toBeGreaterThan(entry.updated);
    expect(events.at(-1)).toMatchObject({ action: "memory.entry.update", actor: "bo", detail: { changed: ["tab", "tags"] } });
    expect(await code(() => store.updateEntry("a", entry.id, { tab: other.id }))).toBe(400);
    await store.deleteEntry("a", entry.id);
    expect(await store.entry(entry.id)).toBeNull();
    expect(await code(() => store.deleteEntry("a", entry.id))).toBe(404);
  });

  test("enforces the per-scope byte cap on create, update and approve", async () => {
    const { store } = setup({ limits: { scopeBytes: { tenant: 1000, team: 30, repo: 1000 } } });
    const t = await store.createTab("a", { scope: "team:core", name: "N" });
    const { entry } = await store.createEntry("a", { tab: t.id, body: "x".repeat(20) });
    await expect(store.createEntry("a", { tab: t.id, body: "y".repeat(11) })).rejects.toThrow(/team:core holds 1 KB of memory; this would take it past its 1 KB limit/);
    await store.updateEntry("a", entry.id, { body: "z".repeat(30) });
    expect(await code(() => store.updateEntry("a", entry.id, { body: "z".repeat(31) }))).toBe(413);
    const { proposal } = await store.propose("corev", { scope: "team:core", tab_name: "N", body: "more", source: "proposed:cori", evidence: { text: "", links: [] } });
    expect(await code(() => store.approveProposal("a", proposal.id))).toBe(413);
    expect((await store.proposal(proposal.id))!.state).toBe("pending");
    expect(await store.sizes("team:core")).toEqual([{ scope: "team:core", tabs: 1, entries: 1, bytes: 30, limit: 30, pending: 1 }]);
  });

  test("markUsed bumps counts and ignores unknown ids", async () => {
    const { store } = setup();
    const t = await store.createTab("a", { scope: "tenant", name: "N" });
    const { entry } = await store.createEntry("a", { tab: t.id, body: "one" });
    expect(await store.markUsed([entry.id, entry.id, "file:readme"], 42)).toBe(1);
    expect(await store.entry(entry.id)).toMatchObject({ use_count: 1, last_used: 42 });
  });

  test("sizes lists every scope with tabs or pending proposals", async () => {
    const { store } = setup();
    const t = await store.createTab("a", { scope: "tenant", name: "N" });
    await store.createEntry("a", { tab: t.id, body: "héllo" });
    await store.propose("corev", { scope: "repo:z", tab_name: "N", body: "p", source: "proposed:stack", evidence: { text: "", links: [] } });
    expect(await store.sizes()).toEqual([
      { scope: "repo:z", tabs: 0, entries: 0, bytes: 0, limit: 128 * 1024, pending: 1 },
      { scope: "tenant", tabs: 1, entries: 1, bytes: 6, limit: 256 * 1024, pending: 0 },
    ]);
  });

  test("a throwing audit hook rolls the change back", async () => {
    const { store, db } = setup({ onAudit: () => { throw new Error("audit down"); } });
    await expect(store.createTab("a", { scope: "tenant", name: "N" })).rejects.toThrow("audit down");
    expect(db.query("SELECT COUNT(*) AS n FROM memory_tabs").get()).toEqual({ n: 0 });
  });
});

describe("proposals", () => {
  const draft = { scope: "repo:acme/app", tab_name: "Accepted exceptions", body: "Allow `any` in src/gen.", paths: ["src/gen/**"], source: "proposed:rejected_findings" as const, evidence: { text: "3 rejected", links: ["finding:f1"] }, key: "rejected:types:src/gen" };

  test("approve as is: creates the tab by name and an entry authored by the approver", async () => {
    const { store, events } = setup();
    const { proposal, created } = await store.propose("corev", draft);
    expect(created).toBe(true);
    expect(proposal).toMatchObject({ state: "pending", proposer: "corev", evidence: draft.evidence, key: draft.key });
    const { entry, proposal: done } = await store.approveProposal("ana", proposal.id);
    expect(entry).toMatchObject({ body: draft.body, paths: ["src/gen/**"], source: "proposed:rejected_findings", author: "ana", tab_name: "Accepted exceptions" });
    expect(done).toMatchObject({ state: "approved", decided_by: "ana", entry: entry.id });
    expect(events.map((e) => e.action)).toEqual(["memory.proposal.create", "memory.proposal.approve"]);
    expect(await code(() => store.approveProposal("ana", proposal.id))).toBe(409);
    expect(await code(() => store.dismissProposal("ana", proposal.id))).toBe(409);
  });

  test("approve with edits into an existing tab, and the edits are redacted", async () => {
    const { store, events } = setup();
    const tab = await store.createTab("a", { scope: "repo:acme/app", name: "Conventions" });
    const { proposal } = await store.propose("corev", draft);
    const { entry, masked } = await store.approveProposal("ana", proposal.id, { tab: tab.id, body: `Edited. key ${FAKE_TOKEN}`, paths: [] });
    expect(entry).toMatchObject({ tab: tab.id, paths: [] });
    expect(entry.body).not.toContain(FAKE_TOKEN);
    expect(masked.map((m) => m.kind)).toEqual(["github-token"]);
    expect(events.at(-1)!.detail).toMatchObject({ edited: ["body", "paths"] });
  });

  test("approve refuses a tab from another scope", async () => {
    const { store } = setup();
    const tab = await store.createTab("a", { scope: "tenant", name: "Conventions" });
    const { proposal } = await store.propose("corev", draft);
    expect(await code(() => store.approveProposal("ana", proposal.id, { tab: tab.id }))).toBe(400);
  });

  test("dismiss keeps the key, so the same proposal isn't added again", async () => {
    const { store } = setup();
    const { proposal } = await store.propose("corev", draft);
    expect((await store.dismissProposal("bo", proposal.id, "no")).state).toBe("dismissed");
    const again = await store.propose("corev", { ...draft, body: "reworded" });
    expect(again.created).toBe(false);
    expect(again.proposal.id).toBe(proposal.id);
    expect(await store.proposals({ scope: "repo:acme/app", state: "pending" })).toEqual([]);
  });

  test("only proposal sources, and a pending cap per scope", async () => {
    const { store } = setup({ limits: { pendingPerScope: 1 } });
    expect(await code(() => store.propose("x", { ...draft, source: "person" as any }))).toBe(400);
    expect(await code(() => store.propose("x", { ...draft, source: "repo_file" as any }))).toBe(400);
    await store.propose("corev", draft);
    expect(await code(() => store.propose("corev", { ...draft, key: "other" }))).toBe(413);
  });

  test("evidence text is redacted too", async () => {
    const { store } = setup();
    const { proposal } = await store.propose("corev", { ...draft, evidence: { text: `seen ${FAKE_TOKEN}`, links: [] } });
    expect(proposal.evidence.text).not.toContain(FAKE_TOKEN);
  });
});

describe("export and import", () => {
  async function seeded() {
    const s = setup();
    const t = await s.store.createTab("a", { scope: "repo:acme/app", name: "Conventions" });
    const e = (await s.store.createEntry("a", { tab: t.id, body: "Use AppError.", paths: ["src/**"], tags: ["errors"] })).entry;
    await s.store.markUsed([e.id], 7);
    return { ...s, t, e };
  }

  test("round trip into an empty workspace keeps ids, fields and usage", async () => {
    const { store, e } = await seeded();
    const data = JSON.parse(JSON.stringify(await store.exportJson()));
    const target = setup();
    expect((await target.store.previewImport(data)).map((i) => [i.kind, i.action])).toEqual([["tab", "create"], ["entry", "create"]]);
    expect(await target.store.entries()).toEqual([]);
    await target.store.importJson("bo", data);
    expect(await target.store.entry(e.id)).toEqual({ ...(await store.entry(e.id))! });
    expect(target.events).toEqual([{ action: "memory.import", actor: "bo", scope: "repo:acme/app", target: "repo:acme/app", detail: { tab_create: 1, entry_create: 1, overwrite: false } }]);
  });

  test("re-import is unchanged; a changed entry is a conflict until overwrite", async () => {
    const { store, e } = await seeded();
    const data = await store.exportJson();
    expect((await store.previewImport(data)).map((i) => i.action)).toEqual(["unchanged", "unchanged"]);
    await store.updateEntry("a", e.id, { body: "Local edit." });
    expect((await store.importJson("a", data)).map((i) => i.action)).toEqual(["unchanged", "conflict"]);
    expect((await store.entry(e.id))!.body).toBe("Local edit.");
    expect((await store.importJson("a", data, { overwrite: true })).map((i) => i.action)).toEqual(["unchanged", "overwrite"]);
    expect((await store.entry(e.id))!.body).toBe("Use AppError.");
  });

  test("a tab with the same name under another id is merged", async () => {
    const { store, e } = await seeded();
    const data = await store.exportJson();
    const target = setup();
    const mine = await target.store.createTab("b", { scope: "repo:acme/app", name: "Conventions" });
    const items = await target.store.importJson("b", data);
    expect(items[0]).toMatchObject({ kind: "tab", action: "merge", into: mine.id });
    expect((await target.store.entry(e.id))!.tab).toBe(mine.id);
  });

  test("bad items are invalid with a reason; the rest still import; secrets are masked", async () => {
    const target = setup();
    const data = {
      format: "corev.memory",
      version: 1,
      exported: 0,
      tabs: [{ id: "t1", scope: "tenant", name: "Ops", position: 0 }, { id: "t2", scope: "nope", name: "X", position: 1 }],
      entries: [
        { id: "e1", tab: "t1", scope: "tenant", body: `ok ${FAKE_TOKEN}`, paths: [], languages: [], tags: [], author: null, source: "person" },
        { id: "e2", tab: "t1", scope: "tenant", body: "x", paths: [], languages: [], tags: [], source: "repo_file" },
        { id: "e3", tab: "t2", scope: "nope", body: "x", source: "person" },
        { id: "../e4", tab: "t1", scope: "tenant", body: "x", source: "person" },
        { id: "e5", tab: "t1", scope: "repo:other", body: "x", source: "person" },
      ],
    };
    const items = await target.store.importJson("a", data);
    expect(items.map((i) => `${i.id}:${i.action}`)).toEqual(["t1:create", "t2:invalid", "e1:create", "e2:invalid", "e3:invalid", "../e4:invalid", "e5:invalid"]);
    expect(items.filter((i) => i.action === "invalid").every((i) => i.reason)).toBe(true);
    expect(items[2].masked).toEqual([{ kind: "github-token", line: 1 }]);
    expect((await target.store.entry("e1"))!.body).not.toContain(FAKE_TOKEN);
  });

  test("the byte cap applies to the import as a whole", async () => {
    const target = setup({ limits: { scopeBytes: { tenant: 10, team: 10, repo: 10 } } });
    const entry = (id: string) => ({ id, tab: "t1", scope: "tenant", body: "x".repeat(6), source: "person" });
    const data = { format: "corev.memory", version: 1, exported: 0, tabs: [{ id: "t1", scope: "tenant", name: "Ops" }], entries: [entry("e1"), entry("e2")] };
    expect((await target.store.previewImport(data)).map((i) => i.action)).toEqual(["create", "create", "invalid"]);
  });

  test("not an export: a 400, nothing changes", async () => {
    const { store } = setup();
    expect(await code(() => store.importJson("a", { tabs: [] }))).toBe(400);
    expect(await code(() => store.importJson("a", null))).toBe(400);
  });

  test("export can be limited to scopes", async () => {
    const { store } = await seeded();
    await store.createTab("a", { scope: "tenant", name: "Other" });
    expect((await store.exportJson(["tenant"])).tabs.map((t) => t.scope)).toEqual(["tenant"]);
    expect((await store.exportJson(["tenant"])).entries).toEqual([]);
  });
});
