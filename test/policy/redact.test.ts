import { describe, expect, test } from "bun:test";
import { annotateDiff, type AnnotatedDiff } from "../../src/diff";
import { redactDiff, redactText } from "../../src/policy/redact";
import { BEGIN_PKCS8, BEGIN_RSA, END_PKCS8, END_RSA, generator, negatives, positives, seeded } from "./corpus";
import { fixtureDiff } from "./git";

const lines = (s: string) => s.split("\n").length;

/** annotateDiff output without the code text: what findings anchor to. */
function shape(a: AnnotatedDiff) {
  return {
    files: a.files,
    anchors: Object.fromEntries(
      Object.entries(a.anchors).map(([p, f]) => [p, { old_path: f.old_path, hunks: f.hunks.map((h) => ({ RIGHT: h.RIGHT.map(({ text: _, ...l }) => l), LEFT: h.LEFT.map(({ text: _, ...l }) => l) })) }]),
    ),
  };
}

describe("corpus: every kind is masked", () => {
  for (const c of positives()) {
    test(`${c.name} → ${c.kind}`, () => {
      const r = redactText(c.text, { path: c.path });
      expect(r.text).not.toContain(c.secret);
      expect(r.text).toContain(`«redacted:${c.kind}:1»`);
      expect(r.hits.map((h) => h.kind)).toContain(c.kind);
      expect(lines(r.text)).toBe(lines(c.text));
      // Nothing in the hits can give the value back.
      expect(JSON.stringify(r.hits)).not.toContain(c.secret);
    });
  }

  test("every kind of built-in rule has a case", () => {
    const kinds = new Set(positives().map((c) => c.kind));
    for (const k of ["aws-access-key", "aws-secret-key", "github-token", "gitlab-token", "slack-token", "slack-webhook", "stripe-key", "anthropic-key", "openai-key", "google-api-key", "azure-key", "npm-token", "pypi-token", "private-key", "jwt", "url-credential", "secret"]) {
      expect(kinds.has(k)).toBe(true);
    }
  });

  test("the surrounding text stays readable", () => {
    const [webhook] = positives().filter((c) => c.kind === "slack-webhook");
    expect(redactText(webhook.text).text).toBe("notify: https://hooks.slack.com/services/«redacted:slack-webhook:1»");
    const [pg] = positives().filter((c) => c.name === "Postgres URL");
    expect(redactText(pg.text).text).toBe("DATABASE_URL=postgres://app:«redacted:url-credential:1»@db.internal:5432/app");
  });
});

describe("corpus: false positives stay", () => {
  for (const c of negatives()) {
    test(c.name, () => {
      const r = redactText(c.text, { path: c.path, emails: true });
      expect(r.text).toBe(c.text);
      expect(r.hits).toEqual([]);
    });
  }

  test("unquoted NAME=value is only a secret in config files", () => {
    const g = generator(7);
    const line = `api_token: ${g.alnum(32)}`;
    expect(redactText(line, { path: "config/app.yml" }).hits).toHaveLength(1);
    expect(redactText(line, { path: ".env.local" }).hits).toHaveLength(1);
    expect(redactText(line, { path: "src/app.ts" }).hits).toHaveLength(0);
  });
});

describe("options", () => {
  const g = generator(11);
  const token = "gh" + "p_" + g.alnum(36);

  test("emails are off by default and masked when asked", () => {
    const text = `Reported-by: Jane Doe <jane.doe@acme.io>\nCc: ops@acme.io, user@example.com, git@github.com:acme/app.git, icon@2x.png, lodash@4.17.21`;
    expect(redactText(text).text).toBe(text);
    const r = redactText(text, { emails: true });
    expect(r.text).toBe(
      "Reported-by: Jane Doe <«redacted:email:1»>\nCc: «redacted:email:2», user@example.com, git@github.com:acme/app.git, icon@2x.png, lodash@4.17.21",
    );
    expect(r.hits).toEqual([
      { kind: "email", line: 1 },
      { kind: "email", line: 2 },
    ]);
  });

  test("secrets: false turns the built-in rules off", () => {
    expect(redactText(`t = "${token}"`, { secrets: false }).text).toBe(`t = "${token}"`);
  });

  test("custom patterns mask group 1, or the whole match", () => {
    const r = redactText("ticket ACME-12345678\ninternal_id=abc123", { custom: ["ACME-[0-9]{8}", "internal_id=(\\w+)"] });
    expect(r.text).toBe("ticket «redacted:custom:1»\ninternal_id=«redacted:custom:2»");
    expect(r.hits.map((h) => h.kind)).toEqual(["custom", "custom"]);
  });

  test("a custom pattern that can match nothing doesn't hang", () => {
    expect(redactText("abc", { custom: ["x*"] }).text).toBe("abc");
  });

  test("a broken custom pattern names itself", () => {
    expect(() => redactText("x", { custom: ["(unclosed"] })).toThrow(/guardrails\.redact_patterns: "\(unclosed"/);
  });
});

describe("placeholders", () => {
  const g = generator(21);
  const a = "gh" + "p_" + g.alnum(36);
  const b = "gh" + "p_" + g.alnum(36);

  test("the same value gets the same number; another value the next one", () => {
    const r = redactText(`x = "${a}"\ny = "${b}"\nz = "${a}"`);
    expect(r.text).toBe('x = "«redacted:github-token:1»"\ny = "«redacted:github-token:2»"\nz = "«redacted:github-token:1»"');
  });

  test("numbers count per kind and restart on every call", () => {
    const pw = g.alnum(12);
    const r = redactText(`token = "${a}"\npassword = "${pw}"`);
    expect(r.text).toBe('token = "«redacted:github-token:1»"\npassword = "«redacted:secret:1»"');
    expect(redactText(`k = "${b}"`).text).toBe('k = "«redacted:github-token:1»"');
  });

  test("a value found once is masked wherever else it appears", () => {
    const secret = g.pick("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/+", 39) + "1";
    const r = redactText(`aws_secret_access_key = ${secret}\nconsole.log("${secret}")`);
    expect(r.text).toBe("aws_secret_access_key = «redacted:aws-secret-key:1»\nconsole.log(\"«redacted:aws-secret-key:1»\")");
    expect(r.hits).toEqual([
      { kind: "aws-secret-key", line: 1 },
      { kind: "aws-secret-key", line: 2 },
    ]);
  });

  test("already redacted text comes back unchanged", () => {
    const once = redactText(`token = "${a}"\nDB_PASSWORD=${g.alnum(16)}`).text;
    expect(redactText(once).text).toBe(once);
  });
});

describe("private keys", () => {
  const g = generator(31);
  const body = g.pemBody(5);

  test("a PEM block keeps its markers and its line count", () => {
    const text = ["before", BEGIN_RSA, ...body, END_RSA, "after"].join("\n");
    const r = redactText(text);
    expect(r.text.split("\n")).toEqual(["before", BEGIN_RSA, ...body.map(() => "«redacted:private-key:1»"), END_RSA, "after"]);
    expect(r.hits).toEqual([{ kind: "private-key", line: 2 }]);
  });

  test("indentation survives (YAML block scalars)", () => {
    const text = ["tls:", "  key: |", `    ${BEGIN_PKCS8}`, ...body.map((l) => `    ${l}`), `    ${END_PKCS8}`].join("\n");
    const out = redactText(text, { path: "values.yaml" }).text.split("\n");
    expect(out.slice(3, 3 + body.length)).toEqual(body.map(() => "    «redacted:private-key:1»"));
  });

  test("two different keys get different numbers; the same key twice the same", () => {
    const other = g.pemBody(5);
    const text = [BEGIN_RSA, ...body, END_RSA, BEGIN_RSA, ...other, END_RSA, BEGIN_RSA, ...body, END_RSA].join("\n");
    const out = redactText(text).text;
    expect(out.match(/«redacted:private-key:\d»/g)!.filter((v, i, all) => all.indexOf(v) === i)).toEqual(["«redacted:private-key:1»", "«redacted:private-key:2»"]);
    expect(out.split("\n")[2 * (body.length + 2) + 1]).toBe("«redacted:private-key:1»");
  });

  test("a key cut by hunk edges is masked on both sides of the cut", () => {
    const diff = [
      "diff --git a/k.yaml b/k.yaml",
      "--- a/k.yaml",
      "+++ b/k.yaml",
      "@@ -1,4 +1,4 @@",
      ` ${BEGIN_RSA}`,
      ` ${body[0]}`,
      `-${body[1]}`,
      `+${body[2]}`,
      "@@ -40,3 +40,3 @@",
      `-${body[3]}`,
      `+${body[4]}`,
      ` ${END_RSA}`,
    ].join("\n");
    const r = redactDiff(diff);
    for (const l of body) expect(r.text).not.toContain(l);
    expect(lines(r.text)).toBe(lines(diff));
    expect(r.text).toContain(` ${BEGIN_RSA}`);
    expect(r.text).toContain(` ${END_RSA}`);
  });
});

describe("redactDiff", () => {
  const { diff, secrets } = fixtureDiff();
  const r = redactDiff(diff);

  test("keeps the line count, every prefix and every header", () => {
    const before = diff.split("\n");
    const after = r.text.split("\n");
    expect(after.length).toBe(before.length);
    before.forEach((l, i) => {
      expect(after[i][0]).toBe(l[0]);
      if (/^(diff |index |--- |\+\+\+ |rename |similarity |new file|old mode|new mode|Binary )/.test(l)) expect(after[i]).toBe(l);
    });
  });

  test("annotateDiff sees the same files, hunks and line numbers", () => {
    expect(shape(annotateDiff(r.text))).toEqual(shape(annotateDiff(diff)));
  });

  test("no secret is left, including on removed lines and in the hunk header", () => {
    for (const v of [secrets.oldToken, secrets.newToken, secrets.serviceToken, secrets.oldPassword, secrets.newPassword, secrets.envPassword, ...secrets.keyBody, ...secrets.pemFileBody]) {
      expect(r.text).not.toContain(v);
    }
    expect(r.text).toContain('@@ -18,6 +18,14 @@ export const SERVICE_TOKEN = "«redacted:github-token:1»";');
  });

  test("hits name the file and the diff line", () => {
    const at = (path: string) => r.hits.filter((h) => h.path === path).map((h) => h.kind);
    expect(at("src/app.ts")).toEqual(["github-token", "github-token", "github-token", "private-key"]);
    expect(at("config/app.yaml")).toEqual(["secret", "secret"]);
    expect(at("certs/server.pem")).toEqual(["private-key"]);
    for (const h of r.hits) expect(diff.split("\n")[h.line - 1]).toBeDefined();
  });

  test("random corpus lines under random prefixes keep their shape", () => {
    const rnd = seeded(99);
    const pool = [...positives(1), ...positives(2)].map((c) => c.text).concat(negatives().flatMap((n) => n.text.split("\n")));
    const body: string[] = [];
    for (let i = 0; i < 300; i++) body.push(["+", "-", " "][Math.floor(rnd() * 3)] + pool[Math.floor(rnd() * pool.length)]);
    const old = body.filter((l) => l[0] !== "+").length;
    const neu = body.filter((l) => l[0] !== "-").length;
    const d = ["diff --git a/x.env b/x.env", "--- a/x.env", "+++ b/x.env", `@@ -1,${old} +1,${neu} @@`, ...body].join("\n");
    const out = redactDiff(d).text.split("\n");
    expect(out.length).toBe(d.split("\n").length);
    d.split("\n").forEach((l, i) => expect(out[i][0]).toBe(l[0]));
    expect(shape(annotateDiff(out.join("\n")))).toEqual(shape(annotateDiff(d)));
  });

  test("a removed line that reads like a header is still code", () => {
    const token = "gh" + "p_" + generator(41).alnum(36);
    const d = ["diff --git a/a.sql b/a.sql", "--- a/a.sql", "+++ b/a.sql", "@@ -1,2 +1,1 @@", `--- token ${token}`, " select 1;"].join("\n");
    // "--- token …" is the removed SQL comment "-- token …", not a file header.
    expect(redactDiff(d).text.split("\n")[4]).toBe("--- token «redacted:github-token:1»");
  });

  test("CRLF line endings are kept", () => {
    const g = generator(51);
    const pw = g.alnum(12);
    const d = ["diff --git a/.env.example b/.env.example", "--- a/.env.example", "+++ b/.env.example", "@@ -0,0 +1,2 @@", `+DB_PASSWORD=${pw}\r`, "+PORT=1\r"].join("\n");
    expect(redactDiff(d).text.split("\n").slice(4)).toEqual(["+DB_PASSWORD=«redacted:secret:1»\r", "+PORT=1\r"]);
  });
});
