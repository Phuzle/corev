import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { blockOf, END, START } from "../../src/describe/block";
import * as svc from "../../src/describe/service";
import { checkConfig, describeConfig, describedRepos, saveDescribeConfig } from "../../src/describe/settings";
import { type DescriptionData, DescriptionStore } from "../../src/describe/store";
import { HOST_LIMIT, NOT_RUN } from "../../src/describe/text";
import { DESCRIBE_AGENT } from "../../src/engine/history";
import { seed } from "../../src/dev/seed";
import { providers } from "../../src/providers";
import type { Change, CheckRun } from "../../src/providers/types";
import { DESCRIBE_DEFAULTS, type DescribeConfig } from "../../src/shared/describe";
import { SkillStore } from "../../src/skills/store";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";

// One PR's description from draft to PR, on a fake GitHub with the mock model.

const KEY = "github:acme/app";
const AUTHOR = "Webhooks that fail are lost.  \n\nCloses PAY-412.";
const SKILL = "---\nname: pr-story\ndescription: Writes the story of a change.\n---\n\nStart with what changed, then list the files.\n";
const diff = (path: string) => `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -1,2 +1,3 @@
 export const a = 1;
-export const b = 2;
+export const b = 3;
+export const c = 4;
`;

let home: ReturnType<typeof tempHome>;
let control: ControlStore;
let store: TenantStore;
let events: { state: string; repos: string[] }[] = [];
const gh = providers.github;
const real = { ...gh };

/** The PR on the fake host. */
const pr = { body: AUTHOR, head: "a", path: "src/retry.ts", files: {} as Record<string, string>, checks: [] as CheckRun[], writes: [] as string[], refuse: "", onFetch: null as (() => void) | null };
let n = 0;
let REF = "";
const change = (ref: string): Change => ({
  ref, provider: "github", owner: "acme", repo: "acme/app", number: Number(ref.split("#")[1]), title: "Retry webhooks", body: pr.body, author: "dana",
  url: `https://github.com/acme/app/pull/${ref.split("#")[1]}`, base_label: "main", head_label: "retry", head_sha: pr.head.repeat(40).slice(0, 40), base_sha: createHash("sha1").update(JSON.stringify(pr.files)).digest("hex"), diff: diff(pr.path), can_post: true,
  readHead: async () => null, readBase: async (p) => pr.files[p] ?? null, baseTree: async () => ({ files: Object.keys(pr.files) }),
});

beforeAll(async () => {
  home = tempHome();
  control = await ControlStore.open();
  const vault = await Vault.open(control);
  const ws = await seed(control, vault);
  store = await TenantStore.open(ws, await vault.tenantKey(ws));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t !== "req") return;
    queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" ? [] : null }));
  }, ws);
  setTenant({ id: ws, store, hostCredentials: false, main, emit: (name, data) => void (name === "description" && events.push(data as (typeof events)[number])), setBusy() {} });
  Object.assign(gh, {
    fetch: async (_w: unknown, ref: string) => {
      const c = change(ref.replace(/^https:\/\/(.+)\/pull\/(\d+)$/, "$1#$2"));
      pr.onFetch?.();
      return c;
    },
    whoami: async () => ({ login: "corev-bot", via: "test" }),
    checks: async () => pr.checks,
    branchChecks: async () => [],
    updateDescription: async (_w: unknown, _ref: string, u: { title?: string; body?: string }) => {
      if (pr.refuse) throw new Error(pr.refuse);
      expect(Object.keys(u)).toEqual(["body"]);
      pr.writes.push(u.body!);
      pr.body = u.body!;
      return { url: null };
    },
  });
});
afterAll(() => {
  for (const k of Object.keys(gh)) if (!(k in real)) delete (gh as unknown as Record<string, unknown>)[k];
  Object.assign(gh, real);
  clearTenant();
  store.close();
  control.close();
  home.done();
});

const policy = (key: string, value: unknown, locked = false) => store.setPolicy("tenant", "", key, value === null ? null : { value, locked });
const config = (over: Partial<DescribeConfig> = {}) => saveDescribeConfig(store, KEY, { ...DESCRIBE_DEFAULTS, mode: "approval", skill: { source: "repo", name: "pr-story" }, ...over });
beforeEach(async () => {
  Object.assign(pr, { body: AUTHOR, head: "a", path: "src/retry.ts", files: { ".claude/skills/pr-story/SKILL.md": SKILL }, checks: [], writes: [], refuse: "", onFetch: null });
  events = [];
  REF = `github.com/acme/app#${++n}`;
  await store.set("prices", {});
  for (const k of ["review.auto_description", "posting.enabled", "guardrails.never_send_paths"]) await policy(k, null);
  await policy("review.edit_description", true);
  await policy("ci.wait", "off");
  await config();
});

/** Asks for a draft, waits for it, and says where it stands. */
async function draft(cause: Parameters<typeof svc.describe>[1] = "open") {
  const r = await svc.describe(REF, cause);
  await svc.settled();
  return r;
}
const now = async () => (await new DescriptionStore(store).get(REF))!;

describe("a draft that waits", () => {
  test("written with the skill, and the PR stays as it is until someone applies it", async () => {
    expect(await draft()).toEqual({ started: true });
    const row = await now();
    expect(row.state).toBe("waiting");
    expect(pr.writes).toEqual([]);
    expect(row.data.text).toContain("Written by an AI model");
    expect(row.data.text).toContain("`src/retry.ts`");
    expect(row.data.text).toContain(NOT_RUN);
    expect(row.data.text).toContain("Not model-checked");
    expect(events.map((e) => e.state)).toEqual(["writing", "waiting"]);
    expect(events[0]!.repos).toEqual([KEY]);

    await svc.apply(REF, "maya", row.updated_at);
    expect(pr.writes).toEqual([`${AUTHOR}\n\n${blockOf(row.data.text)}`]);
    const v = await svc.view(REF);
    expect([v.state, v.before, v.on_pr?.by, v.on_pr?.auto]).toEqual(["applied", AUTHOR, "maya", false]);
    const log = (await store.auditLog()).find((a) => a.action === "description.applied" && a.target === REF);
    expect(log?.actor).toBe("maya");
    expect(JSON.stringify(log)).toContain("src/retry.ts");
  });

  test("its cost is counted, and it isn't a review in the history", async () => {
    await store.set("prices", { "mock/mock": { input: 1, output: 2 } });
    await config({ cap_usd: 50 });
    await draft();
    expect((await now()).spent_usd).toBeGreaterThan(0);
    const { db, t } = store.orm;
    const runs = (await db.select().from(t.agent_runs)).filter((r) => r.agent === DESCRIBE_AGENT);
    expect(runs.length).toBeGreaterThan(0);
  });

  test("asked for with a link: the same row, not a second one", async () => {
    await draft();
    const link = `https://${REF.replace("#", "/pull/")}`;
    expect(await svc.describe(link, "person")).toEqual({ started: true });
    await svc.settled();
    expect((await svc.list()).filter((d) => d.ref === REF || d.ref === link).map((d) => d.ref)).toEqual([REF]);
  });

  test("a newer draft is never applied unread", async () => {
    await draft();
    await expect(svc.apply(REF, "maya", (await now()).updated_at - 1)).rejects.toThrow("newer draft");
    expect(pr.writes).toEqual([]);
  });

  test("edited, dismissed, brought back", async () => {
    await draft();
    await svc.edit(REF, `Mine now.\n/approve\n${END}`, "maya");
    const text = (await now()).data.text;
    expect(text).toContain("then edited by a person");
    expect(text).toContain("Mine now.\n /approve");
    expect(text).not.toContain(END);
    await expect(svc.edit(REF, "  ", "maya")).rejects.toThrow("empty");
    await svc.dismiss(REF, "maya");
    await expect(svc.apply(REF, "maya")).rejects.toThrow("dismissed");
    await svc.restore(REF, "maya");
    await svc.apply(REF, "maya");
    expect(pr.body).toContain("Mine now.");
  });

  test("the author's text around the part is copied back exactly, also after they change it", async () => {
    await draft();
    await svc.apply(REF, "maya");
    pr.body = `New intro.\r\n${pr.body}\n\nReviewers: look here.\t`;
    pr.head = "c";
    await draft("push");
    expect((await now()).data.refreshed).toBe(true);
    // Same files, so the text is the same and the PR is left alone.
    expect((await now()).state).toBe("applied");
    expect(pr.writes.length).toBe(1);
    pr.head = "d";
    pr.path = "src/other.ts";
    await draft("push");
    expect((await now()).state).toBe("waiting");
    await svc.apply(REF, "maya");
    expect(pr.body.startsWith(`New intro.\r\n${AUTHOR}\n\n${START}`)).toBe(true);
    expect(pr.body.endsWith(`${END}\n\nReviewers: look here.\t`)).toBe(true);
    expect(pr.body).toContain("src/other.ts");
    expect(pr.body).not.toContain("src/retry.ts");
  });
});

describe("a person's words win", () => {
  const applied = async () => {
    await draft();
    await svc.apply(REF, "maya");
  };

  test("an edited part stops corev; a new draft waits, even in automatic mode", async () => {
    await applied();
    await policy("review.auto_description", true);
    await config({ mode: "auto" });
    pr.body = pr.body.replace("This changes one file.", "Ask Lee first.");
    pr.head = "c";
    expect(await draft("push")).toMatchObject({ started: false, state: "edited" });
    let v = await svc.view(REF);
    expect([v.state, v.edit_kind]).toEqual(["edited", "edited"]);
    expect(v.text).toContain("Ask Lee first.");
    expect(pr.writes.length).toBe(1);
    // More commits: still theirs.
    pr.head = "d";
    expect((await draft("push")).started).toBe(false);

    await svc.replace(REF);
    await svc.settled();
    v = await svc.view(REF);
    expect(v.state).toBe("waiting");
    expect(pr.body).toContain("Ask Lee first.");
    await svc.apply(REF, "maya");
    expect(pr.body).not.toContain("Ask Lee first.");
    expect(pr.body.startsWith(AUTHOR)).toBe(true);
  });

  test("edited while the draft waited: applying it is refused", async () => {
    await applied();
    pr.head = "c";
    pr.path = "src/other.ts";
    await draft("push");
    pr.body = pr.body.replace("This changes one file.", "Ask Lee first.");
    await expect(svc.apply(REF, "maya")).rejects.toThrow("someone edited");
    expect((await now()).state).toBe("edited");
    await svc.keep(REF, "maya");
    pr.head = "d";
    expect(await draft("push")).toMatchObject({ started: false, state: "kept" });
    expect(pr.writes.length).toBe(1);
  });

  test("a new draft that comes to nothing leaves their words, and nothing can remove them", async () => {
    await applied();
    pr.body = pr.body.replace("This changes one file.", "Ask Lee first.");
    pr.head = "c";
    await draft("push");
    const theirs = pr.body;
    // The replacement fails: back to asking, with the reason.
    pr.files = {};
    await svc.replace(REF);
    await svc.settled();
    let v = await svc.view(REF);
    expect([v.state, v.edit_kind, v.replacing]).toEqual(["edited", "edited", false]);
    expect(v.text).toContain("Ask Lee first.");
    expect(v.error).toBeTruthy();
    await expect(svc.remove(REF, "maya")).rejects.toThrow();
    // Drafted, then dismissed: the same.
    pr.files = { ".claude/skills/pr-story/SKILL.md": SKILL };
    await svc.replace(REF);
    await svc.settled();
    v = await svc.view(REF);
    expect([v.state, v.replacing, v.on_pr]).toEqual(["waiting", true, null]);
    await expect(svc.remove(REF, "maya")).rejects.toThrow("nothing of its own");
    await svc.dismiss(REF, "maya");
    expect((await now()).state).toBe("edited");
    // Automatic mode still doesn't take their text for its own.
    await policy("review.auto_description", true);
    await config({ mode: "auto" });
    await svc.replace(REF);
    await svc.settled();
    expect((await now()).state).toBe("waiting");
    expect(pr.body).toBe(theirs);
  });

  test("a comment read late changes nothing that was decided after it", async () => {
    const before = Date.now() - 60_000;
    await draft();
    const at = (await now()).updated_at;
    await expect(svc.apply(REF, "maya", undefined, before)).rejects.toThrow("newer draft");
    await svc.apply(REF, "maya", undefined, at + 1000);
    await svc.remove(REF, "maya");
    expect(await svc.describe(REF, "comment", { at: before })).toMatchObject({ started: false, state: "removed" });
    expect(await svc.describe(REF, "comment", { at: Date.now() + 1000 })).toEqual({ started: true });
    await svc.settled();
  });

  test("taken out by hand: gone, not put back", async () => {
    await applied();
    pr.body = AUTHOR;
    pr.head = "c";
    await draft("push");
    expect((await svc.view(REF)).edit_kind).toBe("gone");
    expect(pr.body).toBe(AUTHOR);
  });

  test("markers corev didn't write, and broken ones, count as someone's text", async () => {
    pr.body = `${AUTHOR}\n\n${blockOf("copied from another PR")}`;
    expect(await draft()).toMatchObject({ started: false, state: "edited" });
    expect(pr.writes).toEqual([]);
    REF = `github.com/acme/app#${++n}`;
    pr.body = `${AUTHOR}\n${START}`;
    expect(await draft()).toMatchObject({ started: false, state: "edited" });
    await svc.replace(REF);
    await svc.settled();
    await svc.apply(REF, "maya");
    expect(pr.body.split(START).length).toBe(2);
    expect(pr.body.startsWith(AUTHOR)).toBe(true);
  });

  test("removed by corev: the author's text is left as it was, and events start nothing", async () => {
    await applied();
    await svc.remove(REF, "maya");
    expect(pr.body).toBe(AUTHOR);
    pr.head = "c";
    expect(await draft("push")).toMatchObject({ started: false, state: "removed" });
    expect(await draft("person")).toEqual({ started: true });
  });
});

test("corev stopped right after someone's Apply reached the host: it finds out from the PR", async () => {
  await draft();
  const { db, t } = store.orm;
  const only = eq(t.pr_descriptions.ref, REF.toLowerCase());
  const waiting = await now();
  await svc.apply(REF, "maya");
  const on = await now();
  const half: DescriptionData = { ...waiting.data, writing_sig: on.data.sig, writing_by: "maya" };
  await db.update(t.pr_descriptions).set({ state: "waiting", data: JSON.stringify(half) }).where(only);
  await svc.recover();
  expect(await svc.view(REF)).toMatchObject({ state: "applied", on_pr: { by: "maya" } });
  // The host never took it: the draft waits, as before.
  pr.body = AUTHOR;
  await db.update(t.pr_descriptions).set({ state: "waiting", data: JSON.stringify(half) }).where(only);
  await svc.recover();
  expect(await now()).toMatchObject({ state: "waiting", data: { writing_sig: null } });
});

describe("automatic", () => {
  beforeEach(() => config({ mode: "auto" }));

  test("off by policy unless an admin allows it: the draft waits", async () => {
    await draft();
    expect((await now()).state).toBe("waiting");
    expect(pr.writes).toEqual([]);
  });

  test("the setting changed while it was written: the new one counts", async () => {
    await policy("review.auto_description", true);
    await svc.describe(REF, "open");
    await config({ mode: "approval" });
    await svc.settled();
    expect((await now()).state).toBe("waiting");
    await config({ mode: "auto" });
    await svc.describe(REF, "person");
    await config({ mode: "off" });
    await svc.settled();
    expect(await svc.view(REF)).toMatchObject({ state: "skipped" });
    expect(pr.writes).toEqual([]);
  });

  test("off for the repo: a draft from before can't be applied, and corev's part can still go", async () => {
    await config();
    await draft();
    await config({ mode: "off" });
    await expect(svc.apply(REF, "maya")).rejects.toThrow("off for this repo");
    await config();
    await svc.apply(REF, "maya");
    await config({ mode: "off" });
    await svc.remove(REF, "maya");
    expect(pr.body).toBe(AUTHOR);
  });

  test("allowed: corev writes its part, and says it did", async () => {
    await policy("review.auto_description", true);
    await draft();
    const v = await svc.view(REF);
    expect([v.state, v.on_pr?.by, v.on_pr?.auto]).toEqual(["applied", "corev", true]);
    expect(pr.writes.length).toBe(1);
  });

  test("the host refuses: it says so, and trying again works", async () => {
    await policy("review.auto_description", true);
    pr.refuse = "GitHub said no";
    await draft();
    expect(await svc.view(REF)).toMatchObject({ state: "failed", on_pr: null });
    expect((await now()).data.error).toContain("GitHub said no");
    pr.refuse = "";
    await draft("person");
    expect((await now()).state).toBe("applied");
  });

  test("corev stopped after the host took it: it still knows its own text", async () => {
    await policy("review.auto_description", true);
    await draft();
    const s = new DescriptionStore(store);
    const row = await now();
    // As if the last save never happened.
    const { db, t } = store.orm;
    const data: DescriptionData = { ...row.data, sig: "none", writing_sig: row.data.sig, on_pr: null };
    await db.update(t.pr_descriptions).set({ state: "writing", data: JSON.stringify(data) });
    await svc.recover();
    await svc.settled();
    expect((await s.get(REF))!.state).toBe("applied");
    expect(pr.body.split(START).length).toBe(2);
    // Stopped a second time: it says so instead of going round for ever.
    await db.update(t.pr_descriptions).set({ state: "writing", data: JSON.stringify({ ...data, attempts: 1 }) });
    await svc.recover();
    expect((await s.get(REF))!.state).toBe("failed");
  });
});

describe("what it goes by", () => {
  test("a PR that changes the skill doesn't use it, and one that adds it doesn't either", async () => {
    pr.path = ".claude/skills/pr-story/SKILL.md";
    await draft();
    expect(await svc.view(REF)).toMatchObject({ state: "skipped" });
    REF = `github.com/acme/app#${++n}`;
    pr.files = {};
    await draft();
    expect((await svc.view(REF)).state).toBe("skipped");
  });

  test("a skill that isn't on the base branch: failed, with the reason", async () => {
    pr.files = {};
    await draft();
    const v = await svc.view(REF);
    expect(v.state).toBe("failed");
    expect(v.error).toContain("isn't on main");
  });

  test("a skill from the library", async () => {
    await new SkillStore(store as never).save("house-style", SKILL.replace("pr-story", "house-style"), { by: "maya", create: true });
    await config({ skill: { source: "library", name: "house-style" } });
    await draft();
    expect((await now()).state).toBe("waiting");
  });

  test("CI results are linked, never claimed", async () => {
    pr.checks = [{ id: "1", name: "unit tests", state: "passed", url: "https://ci.example.com/1" }];
    await draft();
    expect((await now()).data.text).toContain("**Ran in CI:** [unit tests](https://ci.example.com/1)");
  });

  test("the limit per PR stops it, and the last version stays", async () => {
    await store.set("prices", { "mock/mock": { input: 100_000, output: 100_000 } });
    await config({ cap_usd: 0.01 });
    await draft();
    const v = await svc.view(REF);
    expect(v.state).toBe("limit");
    expect(v.error).toContain("$0.01 limit");
    const spent = v.spent_usd;
    await draft("person");
    expect((await svc.view(REF)).spent_usd).toBe(spent);
    expect(pr.writes).toEqual([]);
  });

  test("no room left on the host", async () => {
    pr.body = "x".repeat(HOST_LIMIT.github - 200);
    await draft();
    expect((await svc.view(REF)).error).toContain("no room left");
  });

  test("commits that arrive while it writes: the draft is for the newest", async () => {
    let calls = 0;
    pr.onFetch = () => {
      if (++calls === 1) pr.head = "f";
    };
    await draft();
    expect((await now()).data.head_sha).toBe("f".repeat(40));
    expect((await now()).state).toBe("waiting");
  });
});

describe("policy", () => {
  test("nothing is drafted or applied unless policy lets corev edit descriptions", async () => {
    await draft();
    await policy("review.edit_description", null);
    await expect(svc.apply(REF, "maya")).rejects.toThrow("review.edit_description");
    REF = `github.com/acme/app#${++n}`;
    await expect(svc.describe(REF, "person")).rejects.toThrow("review.edit_description");
    await policy("review.edit_description", true);
    await policy("posting.enabled", false);
    await expect(svc.describe(REF, "person")).rejects.toThrow("keeps corev from posting");
    expect(pr.writes).toEqual([]);
  });

  test("off for the repo", async () => {
    await config({ mode: "off" });
    await expect(svc.describe(REF, "person")).rejects.toThrow("turn it on");
  });
});

test("the setting: checked, defaults off, automatic never by default", async () => {
  expect(DESCRIBE_DEFAULTS).toMatchObject({ mode: "off", cap_usd: 0.5 });
  expect(await describeConfig(store, "github:acme/none")).toEqual(DESCRIBE_DEFAULTS);
  const ok = checkConfig({ mode: "approval", skill: { source: "library", name: "acme/story", x: 1 }, cap_usd: 0.257, extra: 1 });
  expect(ok).toEqual({ ...DESCRIBE_DEFAULTS, mode: "approval", skill: { source: "library", name: "acme/story" }, cap_usd: 0.26 });
  for (const bad of [{ mode: "always" }, { mode: "auto" }, { mode: "off", cap_usd: 0 }, { mode: "off", cap_usd: 1e6 }, { mode: "off", skill: { source: "repo", name: "../x" } }]) expect(() => checkConfig(bad)).toThrow();
  await saveDescribeConfig(store, "github:acme/off", DESCRIBE_DEFAULTS);
  expect([...(await describedRepos(store)).keys()]).toEqual([KEY]);
});
