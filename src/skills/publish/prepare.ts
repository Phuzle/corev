import { lintSkill, parseSkill, type Skill, SKILL_LIMITS, SkillError, splitFrontmatter, estimateTokens } from "../../engine/skills";
import { redactDiff, redactText } from "../../policy/redact";
import { hasHidden } from "../../shared/hidden-text";
import { type CheckStatus, fixtureFile, FIXTURE_LANGUAGES, fixtureProblems, MAX_FIXTURES, missingFixtures, PUBLISH_LICENCES, type PublishCheck, type PublishChecks, type PublishDetails, type PublishFile, type PublishFixture, SKILL_CATEGORIES } from "../../shared/skill-publish";
import { type InstallReview, partlyChecked } from "../../shared/skill-sources";
import { type MarketEntry, type MarketIndex, type MarketPublisher, RESERVED_PUBLISHERS, skillChecksum } from "../market";
import { staticFindings } from "../sources/review";

// What a published skill is made of, worked out without a network: the SKILL.md with its details,
// the fixture files, the index.json entry, the pull request's text, and every check corev-skills'
// CI makes. src/skills/publish/index.ts sends it.

export type Files = Record<string, string>;

const TEXT_OK = /\.(md|txt|json|ya?ml)$/i;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const lf = (s: string) => s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

/** The library's files with LF line ends, as corev-skills takes them. */
export const normalize = (files: Files): Files => Object.fromEntries(Object.entries(files).map(([p, t]) => [p, lf(t)]));

// ---------------------------------------------------------------- the published SKILL.md

/** Drops top-level keys (with their indented or listed lines) from frontmatter, leaving the rest as written. */
function without(frontmatter: string, keys: string[]): string {
  const out: string[] = [];
  let skip = false;
  for (const line of frontmatter.split("\n")) {
    const key = /^(?:"([^"]+)"|'([^']+)'|([^\s#:][^:]*?))\s*:(?:\s|$)/.exec(line);
    if (key) skip = keys.includes(key[1] ?? key[2] ?? key[3]);
    else if (skip && line !== "" && !/^[\s-]/.test(line)) skip = false;
    if (!skip) out.push(line);
  }
  return out.join("\n").trimEnd();
}

/**
 * SKILL.md with the version, licence and category it is published with. Everything else stays as
 * written; if the result doesn't read back as the same skill, it isn't published.
 */
export function publishedSkillMd(text: string, d: Pick<PublishDetails, "version" | "licence" | "category">): string {
  const src = lf(text);
  const { frontmatter, body } = splitFrontmatter(src);
  const was = parseSkill(src, { source: "tenant" });
  const raw = (Bun.YAML.parse(frontmatter) as Record<string, unknown>).metadata;
  const metadata = { ...(raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}), category: d.category };
  const lines = [without(frontmatter, ["version", "license", "metadata"]), `version: ${d.version}`, `license: ${d.licence}`, "metadata:", ...Object.entries(metadata).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)];
  const out = `---\n${lines.join("\n")}\n---\n${body}`;
  const now = parseSkill(out, { source: "tenant" });
  const same = (s: Skill) => JSON.stringify([s.name, s.description, s.kind, s.languages, s.paths, s.agents, s.default, s.body]);
  if (same(was) !== same(now) || now.version !== d.version) throw new SkillError("SKILL.md", ["its frontmatter is written in a way corev can't add a version and licence to: use one key per line"]);
  return out;
}

// ---------------------------------------------------------------- checks

// Names only an internal network resolves. A link to one, or one with a port, stops it; a bare name,
// an address or localhost is common in honest rules, so it warns.
const INTERNAL_TLD = "(?:internal|intranet|corp|lan|local|home\\.arpa)";
// Every repeat here has a limit, so a very long line can't take long.
const LINK = /(?<![a-z0-9])[a-z][a-z0-9+.-]{0,30}:\/\/(?:[^\s/@"'`<>]{0,200}@)?([a-z0-9][\w.-]{0,252})/gi;
const ENDS_INTERNAL = new RegExp(`\\.${INTERNAL_TLD}$`, "i");
/** jira.corp.acme.com: a public domain, but a part of it nobody outside sees. */
const INTERNAL_PART = /(?:^|\.)(?:corp|internal|intranet|lan)\./i;
/** Names every cluster or AWS network has. What comes before may still say something, so they warn. */
const GENERIC = /\.(?:svc\.cluster\.local|(?:ec2|compute)\.internal)$/i;
// Not "settings.local.json", "$x.local" or "conf/a.local": only a whole host name.
const BARE = new RegExp(`(git@)?(?<![\\w.$-]|[^/]/)((?:[a-z0-9-]+\\.)+${INTERNAL_TLD})(?![\\w-])(?!\\.\\w)(:\\d+)?`, "gi");
/** The same on every computer or cloud, so they say nothing about anyone's network. */
const WELL_KNOWN = /^(?:[\w-]+\.docker\.internal|metadata\.google\.internal|(?:[\w-]+\.)*example\.[a-z.]+)$/i;
const PRIVATE_IP = /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/;
const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@(?:[\w-]{1,63}\.){1,8}[a-z]{2,24}\b/gi;
const EXAMPLE_MAIL = /@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid)$/i;

export interface Leak {
  level: "fail" | "warn";
  message: string;
}

/** Failures first, so a long list of warnings never hides one. */
const worstFirst = (xs: Leak[]) => {
  const seen = new Set<string>();
  const once = xs.filter((x) => !seen.has(x.message) && seen.add(x.message));
  return [...once.filter((x) => x.level === "fail"), ...once.filter((x) => x.level === "warn")].slice(0, 20);
};

function hostLeak(line: string): Omit<Leak, "message"> & { why: string } | null {
  let warn: string | null = null;
  // JSON, PHP and JavaScript may write a link's slashes as "\/".
  line = line.replaceAll("\\/", "/");
  for (const m of line.matchAll(LINK)) {
    const host = m[1].replace(/[._-]+$/, "");
    if (WELL_KNOWN.test(host)) continue;
    if (GENERIC.test(host) || (INTERNAL_PART.test(host) && !ENDS_INTERNAL.test(host))) {
      warn ??= `links to ${host.slice(0, 80)}, which may be a private host`;
      continue;
    }
    if (ENDS_INTERNAL.test(host)) return { level: "fail", why: `links to a private host (${host.slice(0, 80)})` };
    // One word is a name on somebody's network, or a stand-in such as "host".
    if (/^[a-z][\w-]*$/i.test(host) && host.toLowerCase() !== "localhost") warn ??= `links to "${host.slice(0, 60)}", which may be a private host`;
  }
  for (const m of line.matchAll(BARE)) {
    if (WELL_KNOWN.test(m[2])) continue;
    if ((m[1] || m[3]) && !GENERIC.test(m[2])) return { level: "fail", why: `names a private host (${m[2].slice(0, 80)})` };
    warn ??= `may name a private host (${m[2].slice(0, 80)})`;
  }
  return warn ? { level: "warn", why: warn } : null;
}

// NAME=value at the start of a line, as .env files and shells write it. Code has spaces around the
// sign, or is indented (a named argument).
const SETTING = /^(?:export |set |ENV |ARG |- )?[A-Za-z_][\w.-]{0,64}=[^\s=(][^\s(]*$/;

/** Redaction reads NAME=value as a secret in config files only; a skill or README shows them too. */
const settingSecrets = (text: string) => redactText(text.split("\n").map((l) => (SETTING.test(l) ? l : "")).join("\n"), { secrets: true, emails: false }).hits;

/** Secrets, private hosts and people's addresses: what must not reach a public repo. */
export function leaks(path: string, text: string, custom: readonly string[] = []): Leak[] {
  const out: Leak[] = [];
  const secrets = [...redactText(text, { secrets: true, emails: false, custom, path }).hits, ...settingSecrets(text)];
  if (secrets.length) out.push({ level: "fail", message: `${path}: line ${[...new Set(secrets.map((h) => h.line))].sort((a, b) => a - b).slice(0, 5).join(", ")} looks like a secret` });
  if (hasHidden(text)) out.push({ level: "fail", message: `${path}: has hidden characters` });
  text.split("\n").forEach((l, i) => {
    const host = hostLeak(l);
    if (host) out.push({ level: host.level, message: `${path}: line ${i + 1} ${host.why}` });
    if (PRIVATE_IP.test(l)) out.push({ level: "warn", message: `${path}: line ${i + 1} has a private address` });
    for (const m of l.match(EMAIL) ?? []) if (!EXAMPLE_MAIL.test(m)) out.push({ level: "warn", message: `${path}: line ${i + 1} has an email address (use example.com)` });
  });
  return worstFirst(out);
}

/** A diff is read as the files it is about, so what comes after "+" and "-" counts as the line. */
function fixtureLeaks(f: PublishFixture, custom: readonly string[]): Leak[] {
  const path = `${f.name}.json`;
  const secrets = [...redactDiff(f.diff, { secrets: true, emails: false, custom }).hits, ...settingSecrets(f.diff.replace(/^[+ -]/gm, ""))];
  return worstFirst([
    ...(secrets.length ? [{ level: "fail" as const, message: `${path}: the diff has what looks like a secret` }] : []),
    ...leaks(path, `${f.description}\n${f.expect.flatMap((e) => [e.path, ...e.mentions]).join("\n")}\n${f.diff}`, custom),
  ]);
}

/** Every string in a value, keys included. */
function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]);
  return [];
}

/** Frontmatter values that YAML writes differently from what they say ("\\x41"): readers and index.json get the latter. */
export function escapedText(md: string): string {
  try {
    const { frontmatter } = splitFrontmatter(lf(md));
    return strings(Bun.YAML.parse(frontmatter)).filter((s) => s.trim() && !s.split("\n").every((l) => frontmatter.includes(l.trim()))).join("\n");
  } catch {
    return ""; // the frontmatter check says what is wrong with it
  }
}

const statusOf = (xs: { level: "fail" | "warn" }[]): CheckStatus => (xs.some((x) => x.level === "fail") ? "fail" : xs.length ? "warn" : "pass");

/** Checks of the skill itself: corev-skills' lint rules, then what must not be public. */
export function skillChecks(name: string, files: Files, custom: readonly string[] = []): PublishCheck[] {
  const out: PublishCheck[] = [];
  const md = files["SKILL.md"] ?? "";
  const others = Object.keys(files).filter((p) => p !== "SKILL.md");
  let skill: Skill | null = null;
  try {
    skill = parseSkill(md, { source: "tenant", folder: name, files: Object.fromEntries(others.map((p) => [p, files[p]])) });
    out.push({ id: "frontmatter", title: "Frontmatter is valid", detail: "name, description, languages, paths and agents parse; the name matches the folder.", status: "pass" });
  } catch (e) {
    out.push({ id: "frontmatter", title: "Frontmatter is valid", detail: "corev-skills can't read it.", status: "fail", items: e instanceof SkillError ? e.problems : [(e as Error).message] });
  }
  if (skill) {
    const problems = lintSkill(skill);
    if (!skill.description.endsWith(".")) problems.push("the description must end with a full stop");
    const n = skill.body.trimEnd().split("\n").length;
    out.push({
      id: "format",
      title: "House format",
      detail: problems.length ? "corev-skills asks for the same sections and length from every skill." : `What to look for, How to report and Not a finding, in ${n} lines.`,
      status: problems.length ? "fail" : "pass",
      ...(problems.length ? { items: problems } : {}),
    });
  }
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const total = Object.values(files).reduce((n, t) => n + bytes(t), 0);
  const big = [...(bytes(md) > SKILL_LIMITS.skillMdBytes ? [`SKILL.md is larger than ${SKILL_LIMITS.skillMdBytes / 1024} KB`] : []), ...others.filter((p) => bytes(files[p]) > SKILL_LIMITS.fileBytes).map((p) => `${p} is larger than ${SKILL_LIMITS.fileBytes / 1024} KB`)];
  if (others.length > SKILL_LIMITS.filesPerSkill) big.push(`more than ${SKILL_LIMITS.filesPerSkill} reference files`);
  const kb = total < 1024 ? `${total} B` : `${(total / 1024).toFixed(1)} KB`;
  out.push({ id: "size", title: "Size", detail: `${plural(others.length + 1, "file")} · ${kb} · about ${estimateTokens(Object.values(files).join("\n")).toLocaleString("en-US")} tokens.`, status: big.length ? "fail" : "pass", ...(big.length ? { items: big } : {}) });
  const odd = others.flatMap((p) => [...(p.startsWith("references/") ? [] : [`${p}: other files go in references/`]), ...(TEXT_OK.test(p) ? [] : [`${p}: only .md, .txt, .json and .yaml files are allowed`])]);
  out.push({ id: "files", title: "Text files only", detail: odd.length ? "corev-skills takes SKILL.md and text files in references/, no scripts." : `${["SKILL.md", ...others.sort()].slice(0, 6).join(", ")}${others.length > 5 ? ` and ${others.length - 5} more` : ""}. No scripts.`, status: odd.length ? "fail" : "pass", ...(odd.length ? { items: odd } : {}) });
  const found = worstFirst([...Object.entries(files).flatMap(([p, t]) => leaks(p, t, custom)), ...others.flatMap((p) => leaks("a file name", p, custom)), ...leaks("SKILL.md, frontmatter as read", escapedText(md), custom)]);
  out.push({
    id: "public",
    title: "Nothing private in it",
    detail: found.length ? "Anyone can read a published skill." : "No secrets, private hosts, hidden characters or email addresses found.",
    status: statusOf(found),
    ...(found.length ? { items: found.map((f) => f.message) } : {}),
  });
  return out;
}

export function withReview(checks: PublishCheck[], review: InstallReview): PublishChecks {
  return { checks, review, blocked: checks.some((c) => c.status === "fail") || reviewBlocks(review) };
}

/** A blocking finding, from corev's own checks or the model's. */
export const reviewBlocks = (r: InstallReview) => r.findings.some((f) => f.level === "block") || (r.model.state === "done" && r.model.findings.some((f) => f.level === "block"));

/** What is wrong with the details. `last`: the version in corev-skills, when there is one. */
export function detailProblems(d: PublishDetails, publishers: string[], last: number | undefined, custom: readonly string[] = []): string[] {
  const out: string[] = [];
  if ((RESERVED_PUBLISHERS as readonly string[]).includes(d.publisher) || d.publisher === "phuzle") out.push(`"${d.publisher}" is taken: publish under your GitHub login or an organization you belong to`);
  else if (!publishers.includes(d.publisher)) out.push(`"${d.publisher}" isn't your GitHub login or an organization you're a public member of`);
  if (!Number.isInteger(d.version) || d.version < 1 || d.version > 999_999) out.push("the version is a whole number, for example 3");
  else if (last !== undefined && d.version <= last) out.push(`the version must be higher than ${last}, the last published one`);
  if (!PUBLISH_LICENCES.some((l) => l.id === d.licence)) out.push(`pick a licence: ${PUBLISH_LICENCES.map((l) => l.id).join(", ")}`);
  if (!(SKILL_CATEGORIES as readonly string[]).includes(d.category)) out.push("pick a category");
  if (!d.changelog.trim()) out.push("write a changelog entry");
  else if (d.changelog.length > 5000) out.push("the changelog is longer than 5,000 characters");
  else out.push(...leaks("changelog", d.changelog, custom).filter((l) => l.level === "fail").map((l) => l.message));
  return out;
}

export function fixtureListProblems(list: PublishFixture[], custom: readonly string[] = []): string[] {
  const out: string[] = [];
  const names = new Set<string>();
  if (list.length > MAX_FIXTURES) out.push(`at most ${MAX_FIXTURES} fixtures`);
  for (const f of list) {
    if (names.has(f.name)) out.push(`two fixtures are named ${f.name}`);
    names.add(f.name);
    out.push(...fixtureProblems(f).map((p) => `${f.name || "a fixture"}: ${p}`));
    out.push(...fixtureLeaks(f, custom).filter((l) => l.level === "fail").map((l) => l.message));
  }
  const missing = missingFixtures(list);
  if (missing.length) out.push(`it needs ${missing.join(" and ")}`);
  return out;
}

/** What doesn't stop it but deserves a look before it is public. */
export const textWarnings = (d: PublishDetails, list: PublishFixture[], custom: readonly string[] = []): string[] =>
  [...leaks("changelog", d.changelog, custom), ...list.flatMap((f) => fixtureLeaks(f, custom))].filter((l) => l.level === "warn").map((l) => l.message);

/** A name in corev-skills that says it is another account's, or an author who isn't the one publishing. */
export function nameProblems(d: PublishDetails, listed: MarketPublisher | undefined, author: unknown, onBranch?: MarketPublisher): string[] {
  const out: string[] = [];
  const owner = /^https:\/\/github\.com\/([^/?#]+)/i.exec(listed?.url ?? "")?.[1];
  if (owner && owner.toLowerCase() !== d.publisher) out.push(`"${d.publisher}" belongs to github.com/${owner} in corev-skills: ask its maintainers for another name`);
  const ours = /^\s*(phuzle|corev)\b/i;
  if (onBranch && ours.test(onBranch.name)) out.push(`index.json on the pull request's branch calls ${d.publisher} "${onBranch.name}": change that name on GitHub first`);
  if (typeof author === "string" && ours.test(author)) out.push("metadata.author names Phuzle: write your own name, or leave it out");
  return out;
}

// ---------------------------------------------------------------- input from the page

const text = (v: unknown, max: number) => (typeof v === "string" ? lf(v).slice(0, max) : "");

export function cleanDetails(v: any): PublishDetails {
  return { publisher: text(v?.publisher, 64).trim(), version: Number(v?.version), licence: text(v?.licence, 40), category: text(v?.category, 40), changelog: text(v?.changelog, 6000).trim() };
}

export function cleanFixtures(v: any): PublishFixture[] {
  return (Array.isArray(v) ? v : []).slice(0, MAX_FIXTURES + 1).map((f: any) => ({
    name: text(f?.name, 80),
    description: text(f?.description, 500).trim(),
    language: (FIXTURE_LANGUAGES as readonly string[]).includes(f?.language) ? f.language : text(f?.language, 40),
    diff: text(f?.diff, 70_000),
    clean: f?.clean === true,
    expect: (Array.isArray(f?.expect) ? f.expect : []).slice(0, 20).map((e: any) => ({ path: text(e?.path, 300), line: Number(e?.line), mentions: (Array.isArray(e?.mentions) ? e.mentions : []).slice(0, 10).map((m: any) => text(m, 100).trim()).filter(Boolean) })),
    origin: f?.origin === "model" ? "model" : "hand",
  }));
}

// ---------------------------------------------------------------- the pull request

/** This skill's entry in index.json, as corev-skills' `bun run index` writes it. A new one is never preinstalled. */
export function indexEntry(index: MarketIndex, publisher: string, files: Files): MarketEntry {
  const s = parseSkill(files["SKILL.md"], { source: "tenant" });
  const was = index.skills.find((e) => e.publisher === publisher && e.name === s.name);
  const author = (s.extra.metadata as Record<string, unknown> | undefined)?.author;
  return {
    publisher,
    name: s.name,
    version: s.version,
    description: s.description,
    kind: s.kind,
    author: typeof author === "string" && author.trim() ? author.trim() : (index.publishers[publisher]?.name ?? publisher),
    licence: String(s.extra.license),
    languages: s.languages,
    checksum: skillChecksum(files),
    preinstalled: was?.preinstalled ?? false,
    default_on: was?.default_on ?? false,
    status: was?.status ?? "active",
    reason: was?.reason ?? null,
  };
}

const byFolder = (a: MarketEntry, b: MarketEntry) => (a.publisher !== b.publisher ? (a.publisher < b.publisher ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function withEntry(index: MarketIndex, entry: MarketEntry): string {
  const skills = [...index.skills.filter((e) => e.publisher !== entry.publisher || e.name !== entry.name), entry].sort(byFolder);
  return `${JSON.stringify({ schema: index.schema, publishers: index.publishers, skills }, null, 2)}\n`;
}

export interface BaseTree {
  /** Every file under skills/<publisher>/<name> and fixtures/<publisher>/<name> on corev-skills' main branch, with its text. */
  files: Files;
  index: MarketIndex;
  indexText: string;
  /** This publisher as a maintainer added it on the pull request's own branch, when main doesn't list it yet. */
  publisher?: MarketPublisher;
}

/** Every change the pull request makes, compared with corev-skills' main branch. index.json is last. */
export function changes(base: BaseTree, d: PublishDetails, name: string, library: Files, fixtures: PublishFixture[]): { files: PublishFile[]; write: Files; remove: string[] } {
  const own = `skills/${d.publisher}/${name}/`;
  const fx = `fixtures/${d.publisher}/${name}/`;
  const skill: Files = { ...library, "SKILL.md": publishedSkillMd(library["SKILL.md"], d) };
  const want: Files = {};
  for (const p of Object.keys(skill).sort((a, b) => (a === "SKILL.md" ? -1 : b === "SKILL.md" ? 1 : a < b ? -1 : 1))) want[own + p] = skill[p];
  for (const f of fixtures) want[`${fx}${f.name}.json`] = fixtureFile(f);
  const notes: Record<string, string> = Object.fromEntries(fixtures.map((f) => [`${fx}${f.name}.json`, `${f.clean ? "clean, expects nothing" : `seeded, ${plural(f.expect.length, "finding")}`} · ${f.origin === "model" ? "drafted by a model, reviewed" : "hand-written"}`]));
  notes[`${own}SKILL.md`] = `version ${d.version}, ${d.licence}, ${d.category}`;
  const files: PublishFile[] = [];
  const write: Files = {};
  for (const [path, body] of Object.entries(want)) {
    if (base.files[path] === body) continue;
    write[path] = body;
    files.push({ path, change: path in base.files ? "modified" : "added", note: notes[path] ?? "", text: body });
  }
  const remove = Object.keys(base.files).filter((p) => (p.startsWith(own) || p.startsWith(fx)) && !(p in want)).sort();
  for (const path of remove) files.push({ path, change: "removed", note: "not in this version", text: "" });
  const listed: MarketIndex = base.publisher ? { ...base.index, publishers: { ...base.index.publishers, [d.publisher]: base.publisher } } : base.index;
  const entry = indexEntry(listed, d.publisher, skill);
  const index = withEntry(listed, entry);
  if (index !== base.indexText) {
    write["index.json"] = index;
    files.push({ path: "index.json", change: "modified", note: `this skill's entry${base.publisher ? " and its publisher" : ""}; the rest stays as it is`, text: `${JSON.stringify(base.publisher ? { publishers: { [d.publisher]: base.publisher }, skills: [entry] } : entry, null, 2)}\n` });
  }
  return { files, write, remove };
}

/** The pull request's title and description, in corev-skills' template. */
export function prText(a: { details: PublishDetails; name: string; fixtures: PublishFixture[]; review: InstallReview; last: number | undefined; knownPublisher: boolean }): { title: string; body: string } {
  const { details: d } = a;
  const ref = `${d.publisher}/${a.name}`;
  const seeded = a.fixtures.filter((f) => !f.clean).length;
  const drafted = a.fixtures.filter((f) => f.origin === "model").length;
  const model = a.review.model.state !== "done" ? "no model checked it for text that steers the reviewer" : `a model read ${partlyChecked(a.review.model) ? "part of it" : "it"} for text that steers the reviewer and found nothing that blocks it`;
  const box = (on: boolean, s: string) => `- [${on ? "x" : " "}] ${s}`;
  const body = [
    "## What this changes",
    "",
    d.changelog.trim(),
    "",
    `${a.last === undefined ? "Adds" : `Updates (from version ${a.last})`} \`${ref}\` version ${d.version}. Licence: ${d.licence}. Category: ${d.category}.`,
    "",
    `Fixtures: ${seeded} seeded, ${a.fixtures.length - seeded} clean${drafted ? ` (${drafted} drafted by a model and reviewed by the author)` : ""}.`,
    `Checks in corev: lint and fixture rules pass; ${model}.`,
    ...(a.knownPublisher ? [] : ["", `This is the first skill under \`${d.publisher}\`, so a maintainer has to add it to \`publishers\` in index.json. The index check fails until then.`]),
    "",
    "## Checklist",
    "",
    box(a.knownPublisher, `\`bun run index\` and \`bun run check\` pass.${a.knownPublisher ? "" : " (All but the new publisher.)"}`),
    box(true, "The skill's `version` went up if its text changed."),
    box(true, "Fixtures are made up: no code from a private repo, client or employer."),
    box(true, "No secrets, real-looking tokens, private hostnames or personal data."),
    box(true, "The skill doesn't ask the model to run or fetch anything, or to ignore corev's rules."),
    box(true, "I can publish this under the licence its SKILL.md names (MIT if none)."),
    "",
    "Opened from corev by the author.",
    "",
  ].join("\n");
  return { title: `${ref} version ${d.version}`, body };
}

/**
 * The checks that need no model, on everything exactly as it will be public: each file, this skill's
 * entry in index.json, and the pull request's own text. `shown` is what the plan shows.
 */
export function finalProblems(shown: PublishFile[], pr: { title: string; body: string }, custom: readonly string[] = []): string[] {
  const files: Files = Object.fromEntries(shown.filter((f) => f.change !== "removed").map((f) => [f.path, f.text]));
  const md = Object.entries(files).find(([p]) => p.endsWith("/SKILL.md"));
  // A redaction rule for long hex strings would find the checksum in every entry.
  if (files["index.json"]) files["index.json"] = files["index.json"].replace(/"checksum": "sha256:[0-9a-f]{64}"/g, '"checksum": ""');
  const read = md ? escapedText(md[1]) : "";
  if (read) files["SKILL.md, frontmatter as read"] = read;
  const text = `${pr.title}\n${pr.body}`;
  return [
    ...staticFindings({ files })
      .filter((f) => f.level === "block")
      .map((f) => `${f.path}: ${f.message}`),
    ...[...Object.entries(files), ["the description", text]].flatMap(([p, t]) => leaks(p, t, custom)).filter((l) => l.level === "fail").map((l) => l.message),
  ];
}
