// Masks secrets (and, when asked, email addresses) in diffs and files before a
// model sees them. A masked value becomes «redacted:<kind>:<n>»: the same value
// gets the same n within one call, so the model can still tell two uses of one
// key apart from two different keys, but nothing in the output or the hits can
// give the value back.
//
// Masking happens inside lines only: line count, diff prefixes and headers stay
// as they were, so `annotateDiff` numbers the redacted diff exactly like the
// original and findings anchor to the same lines.

export interface RedactOptions {
  /** Keys, tokens, private keys and named secrets (guardrails.redact_secrets). Default true. */
  secrets?: boolean;
  /** Email addresses (guardrails.redact_emails). Default false. */
  emails?: boolean;
  /** Extra regexes from policy, case-sensitive. Group 1 is masked when the pattern has one, else the whole match. */
  custom?: readonly string[];
  /** Where the text came from. Config files (.env, YAML, INI…) also get `NAME=value` lines without quotes masked. */
  path?: string;
}

export interface RedactHit {
  kind: string;
  /** 1-based line in the text that was passed in. */
  line: number;
  /** The file, for diffs. */
  path?: string;
}

export interface Redacted {
  text: string;
  hits: RedactHit[];
}

export function redactText(text: string, opts: RedactOptions = {}): Redacted {
  const rows = text.split("\n").map((content): Row => ({ keep: "", content, path: opts.path, barrier: false }));
  return redactRows(rows, opts);
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/** Redacts the code in a unified diff; headers and file names are left alone. */
export function redactDiff(diff: string, opts: RedactOptions = {}): Redacted {
  const rows: Row[] = [];
  let path: string | undefined;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of diff.split("\n")) {
    const tag = raw[0];
    if (oldLeft > 0 || newLeft > 0) {
      // Inside a hunk by its line counts, so "--- x" here is a removed line, not a header.
      if (tag === "+" || tag === "-" || tag === " " || raw === "") {
        if (tag !== "+") oldLeft--;
        if (tag !== "-") newLeft--;
        rows.push({ keep: raw.slice(0, 1), content: raw.slice(1), path, barrier: false });
        continue;
      }
      if (tag !== "\\") oldLeft = newLeft = 0;
    }
    const h = HUNK.exec(raw);
    if (h) {
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      newLeft = h[2] === undefined ? 1 : Number(h[2]);
      // The text after the second @@ is a line of code (the enclosing function): redact it too.
      rows.push({ keep: h[0], content: raw.slice(h[0].length), path, barrier: true });
      continue;
    }
    if (raw.startsWith("diff --git ")) path = gitHeaderPath(raw) ?? path;
    else if (raw.startsWith("+++ ") && !raw.startsWith("+++ /dev/null")) path = stripPrefix(raw.slice(4));
    const header = isHeader(raw);
    // A line that looks like hunk content where the counts say it isn't (a hand-made
    // diff with wrong counts) is still treated as code: annotateDiff shows it as code.
    if (!header && (tag === "+" || tag === "-" || tag === " ")) rows.push({ keep: tag, content: raw.slice(1), path, barrier: false });
    else rows.push({ keep: raw, content: "", path, barrier: true });
  }
  return redactRows(rows, opts);
}

function isHeader(raw: string) {
  return /^(diff |index |--- |\+\+\+ |old mode |new mode |deleted file mode |new file mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to |Binary files |GIT binary patch|literal |delta |\\ )/.test(raw);
}

function gitHeaderPath(raw: string) {
  const m = /^diff --git (?:"?a\/)(.+?)"? (?:"?b\/)(.+?)"?$/.exec(raw);
  return m ? m[2] : undefined;
}

function stripPrefix(p: string) {
  return p.replace(/\t.*$/, "").replace(/^"|"$/g, "").replace(/^[ab]\//, "");
}

// ---------------------------------------------------------------- detectors

interface Row {
  /** Kept as is: the diff prefix or header. */
  keep: string;
  /** Scanned and masked. */
  content: string;
  path?: string;
  /** A header: private-key blocks don't continue across it. */
  barrier: boolean;
}

interface Detector {
  kind: string;
  /** Global with indices. The masked part is group `s` (or s1–s3), else group 1 for custom patterns, else the whole match. */
  re: RegExp;
  /** Cheap test that must pass before `re` runs on a line. */
  hint?: RegExp;
  ok?: (value: string, m: RegExpExecArray, row: Row) => boolean;
  /** Mask other copies of a found value elsewhere in the text. */
  spread?: boolean;
}

const hasDigit = (v: string) => /\d/.test(v);

const SECRET_DETECTORS: Detector[] = [
  {
    kind: "private-key",
    // A whole key on one line: JSON with \n escapes (service-account files), or a squashed PEM.
    re: /-----BEGIN[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----(?<s>.+?)-----END[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/dg,
    hint: /PRIVATE KEY/,
    ok: (v) => /[A-Za-z0-9+/]{16}/.test(v),
  },
  {
    kind: "aws-access-key",
    re: /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA|A3T[A-Z0-9])[A-Z0-9]{16}(?![A-Za-z0-9])/dg,
    hint: /A(?:KIA|SIA|BIA|CCA|3T)/,
  },
  {
    kind: "aws-secret-key",
    re: /(?:aws.{0,20}?secret|secret.?access.?key)[\w"'\]]{0,30}\s*(?::=|=>|=|:)\s*["']?(?<s>[A-Za-z0-9/+]{40})(?![A-Za-z0-9/+])/dgi,
    hint: /secret/i,
  },
  {
    kind: "github-token",
    re: /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,251}|github_pat_[A-Za-z0-9_]{22,250})(?![A-Za-z0-9_])/dg,
    hint: /gh[pousr]_|github_pat_/,
  },
  {
    kind: "gitlab-token",
    re: /(?<![A-Za-z0-9_-])gl(?:pat|dt|ptt|rt|cbt|imt|ft|soat|oas|agent)-[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]+)*/dg,
    hint: /gl[a-z]{2,5}-/,
  },
  {
    kind: "slack-webhook",
    re: /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/(?<s>[A-Za-z0-9_/]+)/dg,
    hint: /hooks\.slack\.com/,
  },
  {
    kind: "slack-token",
    re: /(?<![A-Za-z0-9])(?:xox[abposre](?:\.xox[a-z])?-|xapp-)[A-Za-z0-9-]{10,}/dg,
    hint: /xox|xapp-/,
    ok: hasDigit,
  },
  {
    kind: "stripe-key",
    re: /(?<![A-Za-z0-9_])(?:(?:sk|rk)_live_[A-Za-z0-9]{20,}|whsec_[A-Za-z0-9+/=]{24,})/dg,
    hint: /_live_|whsec_/,
  },
  { kind: "anthropic-key", re: /(?<![A-Za-z0-9_-])sk-ant-[a-z]+\d*-[A-Za-z0-9_-]{20,}/dg, hint: /sk-ant-/ },
  { kind: "openrouter-key", re: /(?<![A-Za-z0-9_-])sk-or-v1-[a-f0-9]{64}/dg, hint: /sk-or-/ },
  {
    kind: "openai-key",
    re: /(?<![A-Za-z0-9_-])sk-(?:(?:proj|svcacct|admin|None)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]*T3BlbkFJ[A-Za-z0-9_-]+)/dg,
    hint: /sk-/,
  },
  { kind: "groq-key", re: /(?<![A-Za-z0-9_])gsk_[A-Za-z0-9]{48,}/dg, hint: /gsk_/ },
  { kind: "xai-key", re: /(?<![A-Za-z0-9_-])xai-[A-Za-z0-9]{70,}/dg, hint: /xai-/ },
  { kind: "huggingface-token", re: /(?<![A-Za-z0-9_])hf_[A-Za-z0-9]{30,}(?![A-Za-z0-9_])/dg, hint: /hf_/ },
  { kind: "google-api-key", re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/dg, hint: /AIza/ },
  { kind: "google-oauth", re: /(?<![A-Za-z0-9_-])(?:GOCSPX-[A-Za-z0-9_-]{28}|ya29\.[A-Za-z0-9_-]{30,})/dg, hint: /GOCSPX-|ya29\./ },
  {
    kind: "azure-key",
    // Storage, Service Bus and Event Hubs connection strings, and the signature in SAS URLs.
    re: /(?:\b(?:AccountKey|SharedAccessKey|SharedSecret)=(?<s1>[A-Za-z0-9+/]{20,}={0,2})|[?&;]sig=(?<s2>[A-Za-z0-9%+/=]{20,}))/dgi,
    hint: /key=|secret=|sig=/i,
  },
  {
    kind: "npm-token",
    re: /(?:(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9_])|:_(?:authToken|auth|password)\s*=\s*(?<s>[^\s"'`$][^\s"'`]*))/dg,
    hint: /npm_|:_auth|:_password/,
  },
  { kind: "pypi-token", re: /(?<![A-Za-z0-9_-])pypi-AgE[A-Za-z0-9_-]{50,}/dg, hint: /pypi-/ },
  {
    kind: "jwt",
    re: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/dg,
    hint: /eyJ/,
  },
  {
    kind: "bearer-token",
    re: /\b(?:Bearer|Basic)\s+(?<s>[A-Za-z0-9_\-.~+/]{16,}=*)/dgi,
    hint: /bearer|basic/i,
    ok: (v, m, row) => (/^bearer/i.test(m[0]) ? hasDigit(v) : /authorization/i.test(row.content)),
  },
  {
    kind: "url-credential",
    // scheme://user:password@host, and scheme://token@host for long tokens used as the user name.
    re: /\b[a-z][a-z0-9+.-]{0,20}:\/\/(?:[^\s/:@'"`<>]{0,200}:(?<s1>[^\s/@'"`<>]{1,500})|(?<s2>[A-Za-z0-9_\-.~%]{20,200}))@(?=[A-Za-z0-9[])/dgi,
    hint: /:\/\//,
    ok: (v, m) => (m.groups?.s2 ? hasDigit(v) : !isReference(v)),
  },
  {
    kind: "password",
    // ADO.NET / ODBC connection strings: Server=…;User ID=…;Password=…;
    re: /(?:^|[;\s"'])(?:Password|Pwd)\s*=\s*(?<s>[^;'"\s]+)/dgi,
    hint: /pwd|password/i,
    ok: (v, _m, row) => !isReference(v) && /\b(?:Server|Data Source|Host|User ID|Uid|Initial Catalog|Database)\s*=/i.test(row.content),
  },
  {
    kind: "secret",
    // A quoted literal assigned to a name that says it's a secret, in code or config:
    // apiKey = "…", "password": "…", PASSWORD := "…", 'token' => '…', --password="…".
    // A quoted name must be quoted on both sides, and the value's closing quote can't run
    // into a word or another string, so text inside a string ("Set passphrase",
    // ask("passphrase: ")) isn't taken for a name.
    re: /(?<![\w.])(?:(?<oq>["'])(?<qname>[A-Za-z_][\w.-]{0,64})\k<oq>|(?<name>[A-Za-z_][\w.-]{0,64}))\]?\s*(?::=|=>|=|:)\s*(?:"(?<s1>[^"\n]{0,1000})"|'(?<s2>[^'\n]{0,1000})'|`(?<s3>[^`$\n]{0,1000})`)(?![\w]|\s*["'`])/dg,
    hint: /pass|pwd|secret|token|key|cred|auth/i,
    ok: (v, m) => namedSecret(m.groups!.qname ?? m.groups!.name, v),
  },
  {
    kind: "secret",
    // NAME=value without quotes, only in config files (.env, YAML, INI, shell):
    // in code the right-hand side is an expression, not a value.
    re: /^\s*(?:-\s+)?(?:export\s+|set\s+|ENV\s+|ARG\s+)?(?<name>[A-Za-z_][\w.-]{0,64})\s*[=:]\s*(?<s>[^\s#"'`][^\s]*?)\s*(?:\s#.*)?$/dg,
    hint: /pass|pwd|secret|token|key|cred|auth/i,
    ok: (v, m, row) => (!row.path || isConfigPath(row.path)) && namedSecret(m.groups!.name, v),
  },
];

const EMAIL: Detector = {
  kind: "email",
  re: /(?<![A-Za-z0-9._%+-])(?<s>(?<local>[A-Za-z0-9._%+-]+)@(?<domain>(?:[A-Za-z0-9-]+\.)+(?<tld>[A-Za-z]{2,24})))(?![A-Za-z0-9-])/dg,
  hint: /@/,
  ok: (_v, m) => {
    const g = m.groups!;
    if (g.local.toLowerCase() === "git") return false; // git@github.com:org/repo
    if (/(^|\.)example\.(com|org|net)$|\.(test|example|invalid|localhost|local)$/i.test(g.domain)) return false;
    // icon@2x.png, chunk@1.js
    return !/^(png|jpe?g|gif|svg|webp|ico|js|mjs|cjs|ts|tsx|jsx|css|scss|json|md|html?|txt|ya?ml|lock)$/i.test(g.tld);
  },
};

// Spans no detector may claim: base64 images and lockfile integrity hashes are long
// random-looking strings that would otherwise trip the token patterns by chance.
const IGNORE = /data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+|\bsha(?:1|256|384|512)-[A-Za-z0-9+/=]{20,}/g;

function customDetectors(patterns: readonly string[]): Detector[] {
  return patterns.map((src) => {
    let re: RegExp;
    try {
      re = new RegExp(src, "dg");
    } catch (err) {
      throw new Error(`guardrails.redact_patterns: ${JSON.stringify(src)} isn't a valid regular expression (${(err as Error).message})`);
    }
    return { kind: "custom", re };
  });
}

// ---------------------------------------------------------------- named secrets

const PASSWORD_WORDS = new Set(["password", "passwd", "pwd", "pass", "passphrase"]);
const KEY_WORDS = new Set(["secret", "token", "key", "apikey", "credential", "credentials", "auth"]);
// Names that end in a secret word but hold something else: sort_key, page_token…
const NOT_SECRET_BEFORE: Record<string, Set<string>> = {
  key: new Set(["primary", "foreign", "sort", "partition", "cache", "public", "publishable", "idempotency", "hash", "range", "row", "unique", "lookup", "map", "object", "composite", "dedupe", "group", "index", "i18n", "translation", "route", "react", "storage", "hot", "shortcut", "sequence", "order"]),
  token: new Set(["next", "page", "continuation", "pagination", "cancellation", "cancel", "max", "min", "total", "num", "count", "prompt", "input", "output", "completion", "end", "start", "sync", "last", "first", "stop", "special", "eos", "bos", "pad", "unk", "mask", "sep", "cls"]),
};

function words(name: string) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** Whether `name = value` assigns a literal secret. */
function namedSecret(name: string, value: string): boolean {
  const w = words(name.split(".").pop()!);
  const last = w.at(-1) ?? "";
  const prev = w.at(-2) ?? "";
  let kind: "password" | "key" | null = null;
  if (PASSWORD_WORDS.has(last)) kind = "password";
  else if (KEY_WORDS.has(last) && !NOT_SECRET_BEFORE[last]?.has(prev)) kind = "key";
  else if (last === "base" && prev === "key" && w.includes("secret")) kind = "key"; // SECRET_KEY_BASE
  if (!kind) return false;

  const v = value.trim();
  if (!v || isPlaceholder(v) || isReference(v)) return false;
  if (/^(true|false|yes|no|on|off|null|nil|none|undefined|required|optional)$/i.test(v)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^(\.{0,2}\/|~\/|[A-Za-z]:\\)/.test(v)) return false; // URLs (their credentials have their own rule), paths
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(v)) return false; // the name of another variable: GITHUB_TOKEN
  if (kind === "password") return v.length >= 4 && !/^\d{1,5}$/.test(v);
  if (v.length < 8 || /\s/.test(v)) return false;
  // Words: my-app-secret, Content-Type, app.kubernetes.io/name, guardrails.forbidden_suggestions.
  if (/^[A-Za-z]+(?:[-_./:][A-Za-z]+)+$/.test(v) || (/^[A-Za-z]+$/.test(v) && v.length < 32)) return false;
  return !/\.(pem|key|json|crt|cer|p12|pfx|txt|ya?ml)$/i.test(v);
}

/** xxx, <token>, changeme, your_api_key, ****: a stand-in, not a secret. */
function isPlaceholder(v: string): boolean {
  const masked = (v.match(/[xX*]/g)?.length ?? 0) >= Math.max(3, v.length / 2);
  return (
    masked ||
    /<[^>]*>|\{\{|\}\}|\.\.\.|…|change[_-]?me|placeholder|example|dummy|redacted|replace[_-]?me|your[_\-\s]/i.test(v) ||
    /^(fake|test|sample|todo|tbd|secret|password|token)$/i.test(v)
  );
}

/** ${DB_PASSWORD}, $TOKEN, process.env.X, {{ vault }}, !Ref Secret, *alias: points at a secret, doesn't hold one. */
function isReference(v: string): boolean {
  return /^\$[A-Z_][A-Z0-9_]*$|^\$[({]|\$\{|\{\{|<%|%\(|#\{|^%[A-Za-z_]\w*%$|^![A-Za-z]|^[&*][A-Za-z_][\w-]*$|\bprocess\.env\b|\bos\.environ|\bgetenv\b|\benv\(|\bENV\[|\bsecrets\.|^vault:|^op:\/\/|^arn:aws:/.test(v);
}

function isConfigPath(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return /(^|\.)(env|envrc|ini|cfg|conf|config|properties|ya?ml|toml|tfvars|hcl|sh|bash|zsh|cnf|npmrc|pypirc)$|^\.env|^(dockerfile|containerfile)$/i.test(base);
}

// ---------------------------------------------------------------- private-key blocks

const BEGIN = /-----BEGIN[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const END = /-----END[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const MAX_KEY_LINES = 400;

/** A line of PEM body (base64, or a header like Proc-Type:), maybe inside a string literal, or a blank line. */
function keyish(content: string) {
  const s = content.replace(/\\[nr]|["'`,;+\s]/g, "");
  return s === "" || /^[A-Za-z0-9/=]{16,}$/.test(s) || /^(Proc-Type|DEK-Info|Comment|Version|Hash):/.test(s);
}

interface Span {
  start: number;
  end: number;
  kind: string;
  value: string;
  /** Counted in hits. Body lines of a key block after the first aren't. */
  hit: boolean;
}

/**
 * Masks every body line of a PEM private key that spans lines, keeping the
 * BEGIN/END lines so the model still sees that a key is there. In a diff a block
 * may be cut by a hunk edge: a BEGIN without END masks key-looking lines up to
 * the edge, and an END without BEGIN masks them back to it.
 */
function keyBlocks(rows: Row[], spans: Span[][], hits: RedactHit[]) {
  const maskBody = (from: number, to: number, beginRow: number) => {
    const value = rows.slice(from, to).map((r) => r.content.trim()).join("\n");
    let any = false;
    for (let j = from; j < to; j++) {
      const c = rows[j].content;
      const lead = c.length - c.trimStart().length;
      if (c.trim()) {
        spans[j].push({ start: lead, end: c.length, kind: "private-key", value, hit: false });
        any = true;
      }
    }
    if (any) hits.push(hit("private-key", beginRow, rows[beginRow]));
  };
  const closed = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    const b = BEGIN.exec(rows[i].content);
    if (!b || END.test(rows[i].content.slice(b.index + b[0].length))) continue;
    let end = -1;
    for (let j = i + 1; j < rows.length && j <= i + MAX_KEY_LINES && !rows[j].barrier; j++) {
      if (BEGIN.test(rows[j].content)) break;
      if (END.test(rows[j].content)) {
        end = j;
        break;
      }
    }
    let stop = end;
    if (end < 0) {
      stop = i + 1;
      while (stop < rows.length && stop <= i + MAX_KEY_LINES && !rows[stop].barrier && keyish(rows[stop].content) && !BEGIN.test(rows[stop].content)) stop++;
    } else closed.add(end);
    maskBody(i + 1, stop, i);
    i = Math.max(i, stop - 1);
  }
  for (let j = 0; j < rows.length; j++) {
    const e = END.exec(rows[j].content);
    if (!e || closed.has(j) || BEGIN.test(rows[j].content.slice(0, e.index))) continue;
    let start = j;
    while (start > 0 && j - start < MAX_KEY_LINES && !rows[start - 1].barrier && keyish(rows[start - 1].content) && !spans[start - 1].length) start--;
    if (start < j) maskBody(start, j, start);
  }
}

// ---------------------------------------------------------------- the pass

function overlaps(list: Span[], start: number, end: number) {
  return list.some((s) => start < s.end && end > s.start);
}

function secretSpan(m: RegExpExecArray, custom: boolean): [number, number] | null {
  const g = m.indices!.groups;
  const span = g?.s ?? g?.s1 ?? g?.s2 ?? g?.s3 ?? (custom ? m.indices![1] : undefined) ?? m.indices![0];
  return span ?? null;
}

function redactRows(rows: Row[], opts: RedactOptions): Redacted {
  const detectors = [
    ...(opts.secrets === false ? [] : SECRET_DETECTORS),
    ...(opts.emails ? [EMAIL] : []),
    ...customDetectors(opts.custom ?? []),
  ];
  const spans: Span[][] = rows.map(() => []);
  const ignored: Span[][] = rows.map((row) =>
    [...row.content.matchAll(IGNORE)].map((m) => ({ start: m.index, end: m.index + m[0].length, kind: "", value: "", hit: false })),
  );
  const hits: RedactHit[] = [];
  if (opts.secrets !== false) keyBlocks(rows, spans, hits);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const line = row.content;
    if (!line) continue;
    const taken = spans[i];
    for (const d of detectors) {
      if (d.hint && !d.hint.test(line)) continue;
      d.re.lastIndex = 0;
      for (let m = d.re.exec(line); m; m = d.re.exec(line)) {
        if (!m[0]) {
          d.re.lastIndex++;
          continue;
        }
        const span = secretSpan(m, d.kind === "custom");
        if (!span || span[1] <= span[0]) continue;
        const value = line.slice(span[0], span[1]);
        if (d.kind !== "custom" && isPlaceholder(value)) continue;
        if (d.ok && !d.ok(value, m, row)) continue;
        if (overlaps(taken, span[0], span[1]) || overlaps(ignored[i], span[0], span[1])) continue;
        taken.push({ start: span[0], end: span[1], kind: d.kind, value, hit: true });
      }
    }
  }

  // A value found once is masked everywhere it appears, even where no rule would
  // catch it (`const s = "<the AWS secret from line 3>"`).
  const known = new Map<string, string>();
  for (const list of spans) for (const s of list) if (s.hit && s.kind !== "custom" && s.value.length >= 8) known.set(s.value, s.kind);
  if (known.size) {
    const any = new RegExp([...known.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join("|"), "g");
    rows.forEach((row, i) => {
      for (const m of row.content.matchAll(any)) {
        const end = m.index + m[0].length;
        if (!overlaps(spans[i], m.index, end) && !overlaps(ignored[i], m.index, end)) spans[i].push({ start: m.index, end, kind: known.get(m[0])!, value: m[0], hit: true });
      }
    });
  }

  const placeholders = new Map<string, string>();
  const counts = new Map<string, number>();
  const placeholder = (s: Span) => {
    let p = placeholders.get(s.value);
    if (!p) {
      const n = (counts.get(s.kind) ?? 0) + 1;
      counts.set(s.kind, n);
      p = `«redacted:${s.kind}:${n}»`;
      placeholders.set(s.value, p);
    }
    return p;
  };
  const out = rows.map((row, i) => {
    const list = spans[i].sort((a, b) => a.start - b.start);
    if (!list.length) return row.keep + row.content;
    let text = "";
    let pos = 0;
    for (const s of list) {
      text += row.content.slice(pos, s.start) + placeholder(s);
      pos = s.end;
      if (s.hit) hits.push(hit(s.kind, i, row));
    }
    return row.keep + text + row.content.slice(pos);
  });
  hits.sort((a, b) => a.line - b.line);
  return { text: out.join("\n"), hits };
}

function hit(kind: string, i: number, row: Row): RedactHit {
  return row.path ? { kind, line: i + 1, path: row.path } : { kind, line: i + 1 };
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
