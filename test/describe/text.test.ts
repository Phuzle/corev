import { describe, expect, test } from "bun:test";
import { blockOf, dropBlock, END, putBlock, roomFor, sameText, splitBody, START } from "../../src/describe/block";
import { byHand, canMove, heldBy, STATES } from "../../src/describe/machine";
import { CHART_NOTE, clean, cutTo, fit, HOST_LIMIT, NOT_RUN, parts, problems, strangeLinks, withChecks } from "../../src/describe/text";

const S = { seen: ["See https://docs.example.com/retry"], prUrl: "https://github.com/acme/app/pull/4", author: "Adds retries. Fixes #12. cc @dana" };

describe("corev's part of a description", () => {
  const AUTHOR = "Webhooks that fail are lost.  \r\n\r\nCloses PAY-412.\n";

  test("added at the end, then replaced in place, and the author's text never changes", () => {
    const one = putBlock(AUTHOR, "first");
    expect(one).toBe(`${AUTHOR}\n${blockOf("first")}`);
    const later = `Intro.\n${one}\n\nReviewers: look at the wait times.\t`;
    const two = putBlock(later, "second");
    expect(two).toBe(later.replace("first", "second"));
    const s = splitBody(two);
    if (s.kind !== "block") throw new Error(s.kind);
    expect([s.before, s.inner.trim(), s.after]).toEqual([`Intro.\n${AUTHOR}\n`, "second", "\n\nReviewers: look at the wait times.\t"]);
    expect(putBlock(two, "second")).toBe(two);
  });

  test("text with $ and markers in it", () => {
    expect(putBlock(`a\n\n${blockOf("x")}`, "costs $& and $1")).toBe(`a\n\n${blockOf("costs $& and $1")}`);
  });

  test("an empty description is just the part; taking it out leaves the author's text", () => {
    expect(putBlock("  \n", "x")).toBe(blockOf("x"));
    expect(dropBlock(putBlock(AUTHOR, "x"))).toBe(AUTHOR.trimEnd());
    expect(dropBlock(`a\n\n${blockOf("x")}\n\nb`)).toBe("a\n\n\nb");
    expect(dropBlock("no part")).toBe("no part");
  });

  test("damaged markers are never guessed at", () => {
    for (const b of [START, END, `${END} a ${START}`, `${START}a${START}b${END}`, `${blockOf("a")}\n${blockOf("b")}`]) {
      expect(splitBody(b).kind).toBe("broken");
      expect(() => putBlock(b, "x")).toThrow("damaged");
      expect(dropBlock(b)).toBe(b);
    }
    expect(putBlock(`mine\n${START}\nhalf`, "x", { repair: true })).toBe(`mine\n\nhalf\n\n${blockOf("x")}`);
  });

  test("what a host does to spaces isn't an edit; a word is", () => {
    expect(sameText("a  \r\nb\r\n", "a\nb")).toBe(true);
    expect(sameText("a\nb", "a\nc")).toBe(false);
  });

  test("room: the author's text and the markers count", () => {
    const body = "x".repeat(100);
    const room = roomFor(body, 200);
    expect(putBlock(body, "y".repeat(room)).length).toBe(200);
    expect(putBlock(putBlock(body, "z"), "y".repeat(roomFor(putBlock(body, "z"), 200))).length).toBe(200);
    expect(roomFor(body, 50)).toBe(0);
  });
});

describe("what a model wrote, made safe", () => {
  test("links: only what it was shown, or the PR's own host", () => {
    expect(strangeLinks("https://docs.example.com/retry. https://github.com/acme/app/actions/1 https://evil.test/?q=secret", S)).toEqual(["https://evil.test/?q=secret"]);
    const out = clean("![x](https://evil.test/p.png?d=abc) and [docs](https://docs.example.com/retry) and https://evil.test/p.png", S);
    expect(out).toBe("x (link removed) and [docs](https://docs.example.com/retry) and (link removed)");
  });

  test("hidden comments and corev's own markers go, even nested ones", () => {
    expect(clean(`a <!-- hi --> b ${START} c`, S)).toBe("a  b  c");
    expect(clean("a <!<!-- x -->-- hidden --> b", S)).not.toContain("<!--");
    expect(splitBody(putBlock("mine", clean(`${END}\nowned\n${START}`, S))).kind).toBe("block");
    const sneaky = clean("<!-- corev:<!-- corev:end -->end -->", S);
    expect(splitBody(putBlock("mine", sneaky)).kind).toBe("block");
  });

  test("nobody is pinged and no issue is closed, unless the author said so", () => {
    expect(clean("Ask @lee or @acme/core. Thanks @dana. a@b.com", S)).toBe("Ask `@lee` or `@acme/core`. Thanks @dana. a@b.com");
    expect(clean("Fixes #12. Fixes #13. Closes acme/x#4", S)).toBe("Fixes #12. Fixes the issue in #13. Closes the issue in acme/x#4");
    expect(clean("`@lee` and\n```\n@lee fixes #13\n```", S)).toBe("`@lee` and\n```\n@lee fixes #13\n```");
  });

  test("no line is a command", () => {
    expect(clean("ok\n/approve\n/merge now", S)).toBe("ok\n /approve\n /merge now");
  });

  test("a chart says it wasn't model-checked, once", () => {
    const chart = "## States\n\n```mermaid\nstateDiagram-v2\n```";
    const out = clean(chart, S);
    expect(out).toContain(`${CHART_NOTE}\n\n\`\`\`mermaid`);
    expect(clean(out, S)).toBe(out);
    expect(clean("Not model-checked:\n```mermaid\ngraph\n```", S)).not.toContain(CHART_NOTE);
    expect(clean("```ts\nx\n```", S)).toBe("```ts\nx\n```");
  });

  test("problems the model is asked to fix", () => {
    expect(problems("fine", S, 100)).toEqual([]);
    expect(problems("", S, 100)).toEqual(["the text is empty"]);
    expect(problems("x".repeat(101), S, 100)[0]).toContain("at most 100 fit");
    expect(problems("We ran the tests.", S, 100)[0]).toContain("never runs code");
    expect(problems("`we ran` is a string", S, 100)[0]).toContain("never runs code");
    expect(problems("The job is run nightly", S, 100)).toEqual([]);
  });

  test("CI checks and what wasn't run are added when the draft leaves them out", () => {
    const ci = [{ name: "unit tests", url: "https://ci.test/1", state: "passed" }];
    expect(withChecks("Body", ["A load\n test"], ci)).toBe(`Body\n\n**Ran in CI:** [unit tests](https://ci.test/1)\n\n**Not run:**\n- A load test\n\n${NOT_RUN}`);
    const own = `[unit tests](https://ci.test/1) passed. A load test: not run. ${NOT_RUN}`;
    expect(withChecks(own, ["A load test"], ci)).toBe(own);
    // Named without its link: the link is added. One that would break out of the markdown can't.
    expect(withChecks("unit tests passed.", [], ci)).toBe("unit tests passed.\n\n**Ran in CI:** [unit tests](https://ci.test/1)");
    expect(withChecks("x", [], [{ ...ci[0]!, url: "https://ci.test/1) [y](z" }])).toContain("(https://ci.test/1%29%20[y]%28z)");
    expect(withChecks("Body", [], [])).toBe("Body");
  });
});

describe("fitting the host", () => {
  test("parts keeps code whole", () => {
    const md = "a\n```x\n# not a heading\n```\nb";
    expect(parts(md).map((p) => p.code)).toEqual([false, true, false]);
    expect(parts(md).map((p) => p.text).join("\n")).toBe(md);
    expect(parts("```\nopen").at(-1)).toEqual({ code: true, text: "```\nopen" });
  });

  test("a cut drops whole sections and never leaves half a chart", () => {
    const md = "Intro.\n\n## One\n\nText one.\n\n```mermaid\ngraph TD\n```\n\n## Two\n\nText two.";
    for (let n = 0; n <= md.length; n++) {
      const c = cutTo(md, n);
      expect(c.length).toBeLessThanOrEqual(n);
      expect((c.match(/```/g) ?? []).length % 2).toBe(0);
    }
    expect(cutTo(md, 40)).toBe("Intro.\n\n## One\n\nText one.");
  });

  test("Azure's 4,000: shortened, says so, and never over", () => {
    const body = Array.from({ length: 80 }, (_, i) => `## Part ${i}\n\n${"word ".repeat(20)}`).join("\n\n");
    const r = fit({ body, header: "By corev.", left_out: "", room: roomFor("x".repeat(500), HOST_LIMIT.azure), host: "azure" })!;
    expect(r.text).toContain("Shortened: Azure DevOps takes 4,000 characters.");
    expect(putBlock("x".repeat(500), r.text).length).toBeLessThanOrEqual(4000);
    expect(fit({ body: "Short.", header: "h", left_out: "", room: 100, host: "azure" })).toEqual({ text: "h\n\nShort.", left_out: null });
    expect(fit({ body: "Short.", header: "h", left_out: "The chart is left out.", room: 1000, host: "azure" })?.left_out).toBe("The chart is left out.");
    expect(fit({ body, header: "h", left_out: "", room: 60, host: "azure" })).toBeNull();
  });
});

describe("states", () => {
  test("every state can be left, and writing can end in any other", () => {
    for (const s of STATES) if (s !== "writing") {
      expect(canMove("writing", s)).toBe(true);
      expect(canMove(s, "writing")).toBe(true);
    }
  });

  test("a person's words are safe from events, not from people", () => {
    for (const s of ["edited", "kept", "removed"] as const) {
      expect(heldBy(s, "push")).toBeTruthy();
      expect(heldBy(s, "open")).toBeTruthy();
      expect(heldBy(s, "person")).toBeNull();
      expect(canMove(s === "removed" ? "kept" : s, "waiting")).toBe(false);
    }
    expect(heldBy("dismissed", "push")).toBeNull();
    expect(heldBy(undefined, "open")).toBeNull();
    expect([byHand("label"), byHand("push")]).toEqual([true, false]);
  });
});
