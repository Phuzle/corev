// GitLab runs lines like `/approve` in what an account posts. corev's text is partly a model's,
// and the model reads the merge request, so none of it may reach GitLab as a command.

import { afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { gitlab } from "../../src/providers/gitlab";
import { noQuickActions } from "../../src/providers/quick-actions";
import { fixtureJson, replay } from "./replay";

/** GitLab's own rule (lib/gitlab/quick_actions/extractor.rb): returns go, then a slash first on a line. */
const runs = (text: string) => /^\/(approve|merge|assign|close|label)\b/im.test(text.replaceAll("\r", ""));

describe("noQuickActions", () => {
  test.each([
    "/approve",
    "Looks fine.\n/approve\nThanks",
    "/MERGE",
    "/label ~security",
    "a\r\n/close",
    "a\n\r/approve",
    "a\n/\rapprove",
    "```\n/approve\n```",
    "```a`b\n/approve",
  ])("%j isn't a command any more", (text) => {
    expect(runs(text)).toBe(true);
    expect(runs(noQuickActions(text))).toBe(false);
  });

  test("other text stays as it is", () => {
    for (const t of ["Use /approve with care", "/usr/bin/env node", "// a comment", "/** doc */", "- /merge", " /approve", "a/b"]) expect(noQuickActions(t)).toBe(t);
  });
});

describe("what corev sends to GitLab", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const MR = "https://gitlab.com/api/v4/projects/acme%2Fshop%2Fapi/merge_requests/5";
  const REF = "gitlab.com/acme/shop/api!5";
  const fx = (name: string) => fixtureJson("gitlab", name);
  const w = newWorkspace("t", "t");
  w.gitlab.actor = "token";
  w.gitlab.token = "oauth-test";
  const bad = "Fine.\n/approve\n/merge";
  const good = "Fine.\n /approve\n /merge";

  test("a summary, a line comment, a reply and a description", async () => {
    const sent: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (init?.body) sent.push(((b) => b.body ?? b.description)(JSON.parse(String(init.body))));
      const json = path.includes("/diffs") ? fx("diffs.json") : !init?.body ? fx("mr.json") : path.endsWith("/discussions") ? (sent.length === 1 ? {} : fx("discussion-general.json")) : { id: 1, web_url: "x" };
      return Response.json(json);
    }) as unknown as typeof fetch;
    const mr = fx("mr.json") as { diff_refs: { head_sha: string; base_sha: string; start_sha: string } };
    await gitlab.post!(w, { ref: REF, ...mr.diff_refs, body: bad, comments: [{ path: "src/cart.ts", old_path: "src/cart.ts", side: "RIGHT", line: 13, start_line: 0, body: bad }] });
    await gitlab.reply!(w, REF, "6a9c1750b37d513a43987b574953fceb50b03ce7", bad);
    await gitlab.updateDescription!(w, REF, { body: bad });
    expect(sent).toEqual([good, good, good, good]);
  });

  test("a line comment GitLab refuses goes out as a thread, also without commands", async () => {
    const mr = fx("mr.json") as { diff_refs: { head_sha: string; base_sha: string; start_sha: string } };
    const r = replay(
      [
        { url: MR, json: mr },
        { url: `${MR}/diffs?per_page=100&page=1`, json: fx("diffs.json") },
        { method: "POST", url: `${MR}/discussions`, status: 400, json: fx("position-refused.json") },
        { method: "POST", url: `${MR}/discussions`, body: { body: `${good}\n\n_On \`src/cart.ts\` line 13: GitLab didn't accept it as a line comment._` }, json: fx("discussion-general.json") },
        { method: "POST", url: `${MR}/notes`, body: { body: "s" }, json: { id: 1 } },
      ],
      "Bearer oauth-test",
    );
    globalThis.fetch = r.fetch as typeof fetch;
    await gitlab.post!(w, { ref: REF, ...mr.diff_refs, body: "s", comments: [{ path: "src/cart.ts", old_path: "src/cart.ts", side: "RIGHT", line: 13, start_line: 0, body: bad }] });
    r.done();
  });
});
