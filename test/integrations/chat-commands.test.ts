import { describe, expect, test } from "bun:test";
import { parseChatCommand, refsIn, unwrapLinks } from "../../src/integrations/chat/commands";

describe("chat commands", () => {
  test("review with links, a group and post", () => {
    expect(parseChatCommand("review https://github.com/acme/web/pull/12 deep post")).toEqual({ cmd: "review", refs: ["https://github.com/acme/web/pull/12"], group: "deep", post: true });
    expect(parseChatCommand("@corev review acme/web#12 acme/docs#3")).toEqual({ cmd: "review", refs: ["acme/web#12", "acme/docs#3"], post: false });
  });

  test("Slack links and mentions are unwrapped", () => {
    expect(unwrapLinks("<@U123> review <https://gitlab.com/g/p/-/merge_requests/7|g/p!7>")).toBe("  review https://gitlab.com/g/p/-/merge_requests/7");
    expect(parseChatCommand("<@U123> review <https://github.com/acme/web/pull/12>, quick")).toEqual({ cmd: "review", refs: ["https://github.com/acme/web/pull/12"], group: "quick", post: false });
  });

  test("a bare link is a review; other verbs; unknown words get help", () => {
    expect(parseChatCommand("can you look at acme/web#4?")).toEqual({ cmd: "review", refs: ["acme/web#4"], post: false });
    expect(parseChatCommand("status")).toEqual({ cmd: "status" });
    expect(parseChatCommand("LINK")).toEqual({ cmd: "link" });
    expect(parseChatCommand("unlink")).toEqual({ cmd: "unlink" });
    expect(parseChatCommand("")).toEqual({ cmd: "help" });
    expect(parseChatCommand("dance")).toEqual({ cmd: "help", unknown: "dance" });
  });

  test("refs: no duplicates, trailing punctuation dropped, hosts with ports", () => {
    expect(refsIn("see https://x.test/a/b/pull/1. and https://x.test/a/b/pull/1 and git.acme.test:8443/a/b!9")).toEqual(["https://x.test/a/b/pull/1", "git.acme.test:8443/a/b!9"]);
  });
});
