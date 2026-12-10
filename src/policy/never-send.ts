import { globToRegExp } from "../engine/skills";

// Files that never reach a model: not their diff, not their contents. The
// built-in list always applies; policy (guardrails.never_send_paths) can only
// add to it, so a lower layer can't re-include what a higher one left out.
//
// Pattern syntax, matched case-insensitively against the repo path:
//   *.pem         no slash: the file name, in any directory
//   secrets/**    with a slash: that path under any directory
//   /config/*.yml leading slash: from the repo root only
//   *  ? [abc] {a,b}  as in shell globs; ** crosses directories.
// A pattern that matches a directory also covers everything inside it.

export const NEVER_SEND_DEFAULTS: readonly string[] = [
  ".env*",
  "*.pem",
  "*.key",
  "id_rsa*",
  "id_dsa*",
  "id_ecdsa*",
  "id_ed25519*",
  "*.p12",
  "*.pfx",
  "*.jks",
  "*.keystore",
  "secrets/**",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".git-credentials",
  "*.tfstate*",
  "credentials*.json",
  "service-account*.json",
];

// Templates people commit on purpose so others know which variables to set.
const ENV_TEMPLATES = /(^|\/)\.env\.(example|sample)$/i;

// Whether `rule` covers `path`, with the semantics above, built on the skill
// globs (globToRegExp in engine/skills): `x` is tried as `**/x/**`, `/x` as `x/**`.
export function ruleMatches(rule: string, path: string): boolean {
  let body = rule.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  const rooted = body.startsWith("/");
  body = body.replace(/^\/+/, "");
  if (!body) throw new Error(`never-send pattern ${JSON.stringify(rule)} is empty`);
  if (!rooted && body !== "**" && !body.startsWith("**/")) body = `**/${body}`;
  if (body !== "**" && !body.endsWith("/**")) body += "/**";
  return globToRegExp(body).test(path.replace(/\\/g, "/").replace(/^\.?\/+/, ""));
}

/** The rule that keeps `path` from a model, or null when it may be sent. */
export function neverSend(path: string, patterns: readonly string[] = []): string | null {
  for (const rule of NEVER_SEND_DEFAULTS) {
    if (ruleMatches(rule, path) && !(rule === ".env*" && ENV_TEMPLATES.test(path))) return rule;
  }
  for (const rule of patterns) {
    if (rule.trim().startsWith("!")) throw new Error(`never-send pattern ${JSON.stringify(rule)}: patterns can only add files, not bring them back with "!"`);
    if (ruleMatches(rule, path)) return rule;
  }
  return null;
}

export interface Stripped {
  diff: string;
  left_out: { path: string; pattern: string }[];
}

// Extended header lines that say what happened to the file without showing any of it.
const KEEP = /^(old mode |new mode |deleted file mode |new file mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to )/;
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/**
 * Removes never-send files from a unified diff. Each one keeps its `diff --git`
 * line and mode/rename lines, then a `# corev: left out by never-send rule <pattern>`
 * line; its ---/+++ lines, hunks and binary data go. A rename is left out when
 * either name matches, so renaming `.env` to `env.txt` doesn't leak it.
 */
export function stripNeverSend(diff: string, patterns: readonly string[] = []): Stripped {
  const lines = diff.split("\n");
  const out: string[] = [];
  const left_out: Stripped["left_out"] = [];
  for (const section of fileSections(lines)) {
    const body = lines.slice(section.start, section.end);
    let rule: string | null = null;
    let matched = "";
    for (const p of sectionPaths(body)) {
      rule = neverSend(p, patterns);
      if (rule) {
        matched = p;
        break;
      }
    }
    if (!rule) {
      out.push(...body);
      continue;
    }
    left_out.push({ path: matched, pattern: rule });
    if (body[0].startsWith("diff --git ")) out.push(body[0], ...body.slice(1).filter((l) => KEEP.test(l)));
    else out.push(...body.filter((l) => l.startsWith("--- ") || l.startsWith("+++ ")).slice(0, 2));
    out.push(`# corev: left out by never-send rule ${rule}`);
  }
  let text = out.join("\n");
  if (diff.endsWith("\n") && !text.endsWith("\n")) text += "\n";
  return { diff: text, left_out };
}

/**
 * Splits a diff into the lines before the first file and one range per file.
 * A file starts at `diff --git`, or for plain `diff -u` output at a `---` line
 * outside a hunk. Hunk line counts decide what is inside a hunk, so a removed
 * line that reads "-- x" (shown as "--- x") never starts a file.
 */
function fileSections(lines: string[]) {
  const starts: number[] = [];
  let oldLeft = 0;
  let newLeft = 0;
  let sawMinus = true;
  lines.forEach((l, i) => {
    if (oldLeft > 0 || newLeft > 0) {
      const t = l[0];
      if (t === "+" || t === "-" || t === " " || l === "") {
        if (t !== "+") oldLeft--;
        if (t !== "-") newLeft--;
        return;
      }
      if (t !== "\\") oldLeft = newLeft = 0;
    }
    const h = HUNK.exec(l);
    if (h) {
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      newLeft = h[2] === undefined ? 1 : Number(h[2]);
      return;
    }
    if (l.startsWith("diff --git ")) {
      starts.push(i);
      sawMinus = false;
    } else if (l.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      if (sawMinus) starts.push(i);
      sawMinus = true;
    }
  });
  const sections: { start: number; end: number }[] = [];
  if (!starts.length || starts[0] > 0) sections.push({ start: 0, end: starts[0] ?? lines.length });
  starts.forEach((s, k) => sections.push({ start: s, end: starts[k + 1] ?? lines.length }));
  return sections;
}

/** Every name a file section mentions: old and new, from whichever lines it has. */
function sectionPaths(body: string[]): string[] {
  const paths = new Set<string>();
  const add = (p: string | null) => {
    if (p && p !== "/dev/null") paths.add(p);
  };
  for (const l of body) {
    if (l.startsWith("@@")) break;
    if (l.startsWith("diff --git ")) for (const p of gitHeaderPaths(l.slice(11))) add(p);
    else if (/^(rename|copy) (from|to) /.test(l)) add(unquote(l.replace(/^\S+ \S+ /, "")));
    else if (l.startsWith("--- ") || l.startsWith("+++ ")) add(dropSide(unquote(l.slice(4).replace(/\t.*$/, ""))));
    else if (l.startsWith("Binary files ")) {
      const m = /^Binary files (.+) and (.+) differ$/.exec(l);
      if (m) for (const p of [m[1], m[2]]) add(dropSide(unquote(p)));
    }
  }
  return [...paths];
}

function dropSide(p: string) {
  return p.replace(/^[ab]\//, "");
}

/** `a/x b/y` → x and y. Unquoted names can contain " b/", so every split is tried. */
function gitHeaderPaths(rest: string): string[] {
  if (rest.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest);
    if (m) return [dropSide(unquote(m[1])), dropSide(unquote(m[2]))];
  }
  if (!rest.startsWith("a/")) return [];
  const splits: [string, string][] = [];
  for (let k = rest.indexOf(" b/"); k >= 0; k = rest.indexOf(" b/", k + 1)) splits.push([rest.slice(2, k), rest.slice(k + 3)]);
  const same = splits.find(([a, b]) => a === b);
  // Not the same name on both sides: a rename, whose rename lines name it exactly; keep every reading to be safe.
  return same ? [same[0]] : splits.flat();
}

/** Git quotes names with special characters: "a/caf\303\251.pem". */
function unquote(p: string): string {
  if (!p.startsWith('"') || !p.endsWith('"') || p.length < 2) return p;
  const bytes: number[] = [];
  const s = p.slice(1, -1);
  const esc: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "\\") {
      bytes.push(...new TextEncoder().encode(s[i]));
      continue;
    }
    const oct = /^[0-7]{3}/.exec(s.slice(i + 1));
    if (oct) {
      bytes.push(parseInt(oct[0], 8));
      i += 3;
    } else {
      bytes.push(esc[s[i + 1]] ?? s.charCodeAt(i + 1));
      i++;
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
