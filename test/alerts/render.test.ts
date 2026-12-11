import { describe, expect, test } from "bun:test";
import { EVENT_TYPES } from "../../src/alerts/events";
import { defaultPath, linkTo, render, renderAll, renderSignInEmail, renderTest, scrub, scrubText } from "../../src/alerts/render";
import { CHANNEL_TYPES } from "../../src/alerts/types";
import { sample } from "./helpers";

const OPTS = { baseUrl: "https://corev.acme.dev", tenantName: "Acme" };

// Values that must never reach a rendered alert.
const SECRETS = [
  "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  "glpat-abcdefghijklmnopqrst",
  "xoxb-1234567890-abcdefghijkl",
  "AKIAABCDEFGHIJKLMNOP",
  "T000/B000/XXXXSECRETXXXX",
  "plainsecretvalue123",
  "s3cr3t-pa55",
  "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
];

const leaky = () =>
  sample("agents.connector.error", {
    data: {
      connector: "anthropic-prod",
      model: "claude-opus-5-5",
      error:
        "401 Unauthorized: Authorization: Bearer sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA (token ghp_abcdefghijklmnopqrstuvwxyz0123456789, glpat-abcdefghijklmnopqrst, xoxb-1234567890-abcdefghijkl, AKIAABCDEFGHIJKLMNOP) posting to https://hooks.slack.com/services/T000/B000/XXXXSECRETXXXX via https://bot:s3cr3t-pa55@git.acme.dev/x -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY----- jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      api_key: "plainsecretvalue123",
    } as never,
  });

describe("render: every event on every channel", () => {
  for (const type of EVENT_TYPES)
    test(type, () => {
      const e = sample(type);
      const all = renderAll(e, CHANNEL_TYPES, OPTS);
      expect(Object.keys(all).sort()).toEqual([...CHANNEL_TYPES].sort());
      const link = `https://corev.acme.dev${defaultPath(e)}`;
      for (const t of CHANNEL_TYPES) expect(JSON.stringify(all[t])).toContain(JSON.stringify(link).slice(1, -1));
      expect(all.email!.subject.startsWith("[corev] ")).toBe(true);
      expect(all.email!.text).not.toContain("undefined");
      expect(all.email!.html).not.toContain("undefined");
      expect(all.slack!.text).not.toContain("undefined");
    });
});

describe("render: snapshots", () => {
  const SNAP = ["review.critical_finding", "auth.signin.failed", "limits.budget.100"] as const;
  for (const t of CHANNEL_TYPES)
    for (const type of SNAP)
      test(`${t} / ${type}`, () => {
        expect(render(sample(type), t, OPTS)).toMatchSnapshot();
      });

  test("sign-in email", () => {
    expect(renderSignInEmail({ link: "https://corev.acme.dev/auth/email?t=abc123", code: "482-913", expiresMin: 15, instance: "Acme corev" })).toMatchSnapshot();
  });

  test("test message (slack)", () => {
    const r = renderTest("slack", { baseUrl: "https://corev.acme.dev", tenant: "acme" });
    expect(r.text).toContain("corev test alert");
    expect(JSON.stringify(r)).toContain("https://corev.acme.dev/w/acme/alerts");
  });
});

describe("render: no secrets", () => {
  test("secret-looking values and keys never reach any channel", () => {
    const all = renderAll(leaky(), CHANNEL_TYPES, OPTS);
    const out = JSON.stringify(all);
    for (const s of SECRETS) expect(out).not.toContain(s);
    expect(out).toContain("[redacted]");
    // The rest of the message survives.
    expect(all.email!.text).toContain("401 Unauthorized");
    expect(all.webhook!.body.data.api_key).toBe("[redacted]");
  });

  test("scrub masks keys and values but keeps the shape", () => {
    expect(scrub({ a: { password: "x", token: "y", name: "ci-bot", list: ["ghp_abcdefghijklmnopqrstuvwxyz0123456789"] } })).toEqual({
      a: { password: "[redacted]", token: "[redacted]", name: "ci-bot", list: ["[redacted]"] },
    });
    expect(scrubText("see https://chat.googleapis.com/v1/spaces/X/messages?key=AIzaSyA-abcdefghijklmnopqrstuvwxyz123456&token=tok123")).not.toContain("tok123");
    expect(scrubText("https://discord.com/api/webhooks/123/abcDEF")).toBe("[redacted]");
    expect(scrubText("nothing to see")).toBe("nothing to see");
  });
});

describe("render: escaping", () => {
  const nasty = () =>
    sample("review.critical_finding", {
      data: { review_id: "rv_1", finding: '<script>alert(1)</script> & <!channel> @everyone [click](https://evil.example) *bold*', title: "<b>x</b>" },
    });

  test("email HTML is escaped", () => {
    const r = render(nasty(), "email", OPTS);
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp;");
    expect(r.text).toContain("<script>alert(1)</script>");
  });

  test("Slack can't be made to ping or link", () => {
    const out = JSON.stringify(render(nasty(), "slack", OPTS));
    expect(out).not.toContain("<!channel>");
    expect(out).toContain("&lt;!channel&gt;");
  });

  test("Discord and Mattermost: no mentions, no injected links", () => {
    const d = render(nasty(), "discord", OPTS);
    expect(d.allowed_mentions).toEqual({ parse: [] });
    const desc = String(d.embeds[0]!.description);
    expect(desc).not.toContain("@everyone");
    expect(desc).toContain("\\[click\\](https://evil.example)");
    const m = JSON.stringify(render(nasty(), "mattermost", OPTS));
    expect(m).not.toContain("@everyone");
  });

  test("Teams and Google Chat", () => {
    expect(JSON.stringify(render(nasty(), "teams", OPTS))).not.toContain("](https://evil");
    const g = render(nasty(), "googlechat", OPTS);
    expect(JSON.stringify(g)).not.toContain("<script>");
  });
});

describe("render: links and sign-in email", () => {
  test("linkTo keeps a base path and refuses odd bases", () => {
    expect(linkTo("https://x.dev/corev/", "/w/acme/reviews/1")).toBe("https://x.dev/corev/w/acme/reviews/1");
    expect(linkTo("http://localhost:4985", "//evil.example/x")).toBe("http://localhost:4985/evil.example/x");
    expect(() => linkTo("javascript:alert(1)", "/x")).toThrow();
  });

  test("pathFor overrides the default link", () => {
    const r = render(sample("review.started"), "webhook", { ...OPTS, pathFor: (e) => `/t/${e.tenant}/r` });
    expect(r.body.url).toBe("https://corev.acme.dev/t/acme/r");
  });

  test("review ids are URL-encoded", () => {
    expect(defaultPath(sample("review.started", { data: { review_id: "a/b?c" } }))).toBe("/w/acme/reviews/a%2Fb%3Fc");
  });

  test("sign-in email: link only, code only, and bad input", () => {
    const l = renderSignInEmail({ link: "https://corev.acme.dev/auth/email?t=1", expiresMin: 10, instance: "corev" });
    expect(l.text).toContain("The link expires in 10 minutes");
    expect(l.html).not.toContain("Or enter this code");
    const c = renderSignInEmail({ code: "ABC123", expiresMin: 1, instance: "corev" });
    expect(c.text).toContain("Enter this code to sign in: ABC123");
    expect(c.text).toContain("1 minute and");
    expect(() => renderSignInEmail({ expiresMin: 5, instance: "x" })).toThrow("a link or a code");
    expect(() => renderSignInEmail({ link: "javascript:alert(1)", expiresMin: 5, instance: "x" })).toThrow("http(s)");
    expect(() => renderSignInEmail({ code: "<b>", expiresMin: 5, instance: "x" })).toThrow();
    expect(renderSignInEmail({ code: "ABCD", expiresMin: 5, instance: "<Acme>" }).html).toContain("&lt;Acme&gt;");
  });
});
