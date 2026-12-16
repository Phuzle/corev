import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { seed } from "../../src/dev/seed";
import { tempHome, testInstance, W } from "../helpers";
import { rpc, tool } from "./mcp-helpers";

// The pull request and PR group tools on corev's MCP server (src/integrations/mcp/pr-tools.ts),
// against the Demo workspace's PR snapshot through real workers.

let home: ReturnType<typeof tempHome>;
let inst: Awaited<ReturnType<typeof testInstance>>;
let token = "";

beforeAll(async () => {
  home = tempHome("corev-mcp-prs-");
  inst = await testInstance({ workers: 1 });
  const ws = await seed(inst.control, inst.vault);
  const r = await inst.app.request(`/api/w/${ws}/mcp/tokens`, { method: "POST", headers: W, body: JSON.stringify({ name: "Claude Code" }) });
  token = ((await r.json()) as any).token;
});
afterAll(async () => {
  await inst.close();
  home.done();
});

describe("MCP: pull requests and PR groups", () => {
  test("the tools are listed, the writing ones marked so", async () => {
    const tools = (await rpc(inst.app, "tools/list", {}, { token })).body.result.tools as any[];
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_pull_requests", "list_repositories", "list_pr_groups", "get_pr_group", "create_pr_group", "update_pr_group", "add_to_pr_group", "remove_from_pr_group", "delete_pr_group", "suggest_pr_groups"]));
    expect(tools.find((t) => t.name === "delete_pr_group").annotations.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === "list_pr_groups").annotations.readOnlyHint).toBe(true);
  });

  test("list_pull_requests: next steps, filters", async () => {
    const r = await tool(inst.app, "list_pull_requests", { who: "mine", next_step: ["fix-ci"] }, { token });
    expect(r.isError).toBe(false);
    expect(r.data.pull_requests.map((p: any) => [p.ref, p.next_step, p.failing_checks])).toEqual([["github.com/acme/api#1184", "fix-ci", ["test (ubuntu-latest)"]]]);
    const bb = await tool(inst.app, "list_pull_requests", { repo: ["bitbucket:bitbucket.org/acme/mobile"] }, { token });
    expect(bb.data.pull_requests[0].unresolved_threads).toBe("the host can't say");
  });

  test("a group's life: create, add, remove, archive, list, delete", async () => {
    let r = await tool(inst.app, "create_pr_group", { name: "Refunds", description: "PAY-412", prs: ["acme/api#1188"] }, { token });
    expect(r.isError).toBe(false);
    expect(r.data.group).toMatchObject({ name: "Refunds", progress: "0 of 1 merged" });
    r = await tool(inst.app, "add_to_pr_group", { group: "refunds", prs: ["https://github.com/acme/payments/pull/486"] }, { token });
    expect(r.data.group.pull_requests.map((p: any) => p.ref).sort()).toEqual(["github.com/acme/api#1188", "github.com/acme/payments#486"]);
    r = await tool(inst.app, "remove_from_pr_group", { group: "Refunds", prs: ["acme/api#1188"] }, { token });
    expect(r.data.group.pull_requests).toHaveLength(1);
    r = await tool(inst.app, "update_pr_group", { group: "Refunds", archived: true }, { token });
    expect(r.data.group.archived).toBe(true);
    expect((await tool(inst.app, "list_pr_groups", {}, { token })).data.groups.map((g: any) => g.name)).not.toContain("Refunds");
    expect((await tool(inst.app, "list_pr_groups", { include_archived: true }, { token })).data.groups.map((g: any) => g.name)).toContain("Refunds");
    r = await tool(inst.app, "delete_pr_group", { group: "Refunds" }, { token });
    expect(r.data.deleted).toMatchObject({ name: "Refunds", prs: ["github.com/acme/payments#486"] });
    r = await tool(inst.app, "get_pr_group", { group: "Refunds" }, { token });
    expect(r.isError).toBe(true);
    expect(r.message).toContain("no PR group");
  });

  test("suggest_pr_groups and list_repositories", async () => {
    const s = await tool(inst.app, "suggest_pr_groups", {}, { token });
    expect(s.data.suggestions.find((x: any) => x.name === "PAY-412")).toMatchObject({ why: "same ticket key" });
    const repos = await tool(inst.app, "list_repositories", {}, { token });
    expect(repos.isError).toBe(false);
    expect(Array.isArray(repos.data.repos)).toBe(true);
  });

  test("a bad PR ref is a tool error naming it", async () => {
    const r = await tool(inst.app, "create_pr_group", { name: "Bad", prs: ["nonsense"] }, { token });
    expect(r.isError).toBe(true);
    expect(r.message).toContain("nonsense");
  });
});
