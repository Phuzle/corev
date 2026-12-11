import type { MonorepoKind } from "./types";

// Dependency readers for manifests and a few config files. Input is repo content
// from the base branch: untrusted, so only Maps hold its keys, every regex is
// linear, and nothing here runs or follows what a file says. JSON that fails to
// parse throws SyntaxError; the caller records the file as skipped.

export interface Dep {
  /** Ecosystem, as in the rule table: npm, pypi, go, cargo, gem, maven, gradle-plugin, … */
  eco: string;
  name: string;
  version?: string;
}

export interface Parsed {
  name?: string;
  deps: Dep[];
  /** Workspace globs or member folders the file declares, relative to its folder. */
  members?: string[];
  monorepo?: MonorepoKind;
}

/** First version number in a range: "^19.3.1" → "19.3.1", "~> 7.1" → "7.1", "workspace:*" → undefined. */
export function cleanVersion(range: string | undefined): string | undefined {
  if (typeof range !== "string") return undefined;
  return /\d+(?:\.\d+){0,3}/.exec(range)?.[0];
}

/** PEP 503: case-insensitive, runs of `-_.` are one `-`. */
function pypiName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/** One PEP 508 requirement: `Django[argon2]>=4.2,<5 ; python_version>"3.8"`. */
function pep508(spec: string): Dep | null {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*([^;]*)/.exec(spec);
  if (!m) return null;
  return { eco: "pypi", name: pypiName(m[1]!), version: cleanVersion(m[2]) };
}

// ---------------------------------------------------------------------------
// JSON with comments (deno.jsonc, tsconfig-style files)

function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

function parseJson(text: string, comments = false): unknown {
  return JSON.parse(comments ? stripJsonComments(text) : text);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function entries(v: unknown): [string, unknown][] {
  return isRecord(v) ? Object.entries(v) : [];
}

// ---------------------------------------------------------------------------
// TOML, as much as manifests need: tables, strings, arrays of strings
// (multi-line too) and one level of inline tables. Multi-line strings are skipped.

export type TomlValue = string | string[] | Map<string, string>;

function stripTomlComment(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}

function bracketDepth(text: string): number {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
  }
  return depth;
}

function quoted(text: string): string[] {
  return [...text.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");
}

function tomlValue(raw: string): TomlValue {
  const v = raw.trim();
  if (v.startsWith("[")) return quoted(v);
  if (v.startsWith("{")) {
    const table = new Map<string, string>();
    for (const m of v.slice(1, -1).matchAll(/\s*("[^"]*"|[\w.-]+)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^,}]*)/g)) {
      const value = m[2]!.trim();
      table.set(m[1]!.replace(/"/g, ""), /^["']/.test(value) ? value.slice(1, -1) : value);
    }
    return table;
  }
  if (/^["']/.test(v)) return quoted(v)[0] ?? "";
  return v;
}

/** Table name ("" for the top) → key → value. Dotted keys stay dotted: `serde.workspace`. */
export function parseToml(text: string): Map<string, Map<string, TomlValue>> {
  const tables = new Map<string, Map<string, TomlValue>>([["", new Map()]]);
  let current = tables.get("")!;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]!).trim();
    if (!line) continue;
    const header = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (header) {
      const name = header[1]!.replace(/["']/g, "").replace(/\s*\.\s*/g, ".").trim();
      current = tables.get(name) ?? new Map();
      tables.set(name, current);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).replace(/["']/g, "").replace(/\s*\.\s*/g, ".").trim();
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"""') || value.startsWith("'''")) {
      const q = value.slice(0, 3);
      if (!value.slice(3).includes(q)) while (i + 1 < lines.length && !lines[++i]!.includes(q));
      continue;
    }
    while (bracketDepth(value) > 0 && i + 1 < lines.length) value += "\n" + stripTomlComment(lines[++i]!);
    current.set(key, tomlValue(value));
  }
  return tables;
}

function tomlString(v: TomlValue | undefined): string | undefined {
  return typeof v === "string" ? v : undefined;
}

// ---------------------------------------------------------------------------
// Manifests

function packageJson(text: string): Parsed {
  const pkg = parseJson(text);
  if (!isRecord(pkg)) return { deps: [] };
  const deps: Dep[] = [];
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, range] of entries(pkg[field])) deps.push({ eco: "npm", name, version: cleanVersion(range as string) });
  }
  if (typeof pkg.packageManager === "string") {
    const [pm, version] = pkg.packageManager.split("@");
    deps.push({ eco: "pm", name: pm!, version: cleanVersion(version) });
  }
  for (const [engine, range] of entries(pkg.engines)) deps.push({ eco: "engine", name: engine, version: cleanVersion(range as string) });
  for (const [, script] of entries(pkg.scripts)) if (typeof script === "string") deps.push(...scriptCommands(script));
  const ws = Array.isArray(pkg.workspaces) ? strings(pkg.workspaces) : isRecord(pkg.workspaces) ? strings(pkg.workspaces.packages) : [];
  return {
    name: typeof pkg.name === "string" ? pkg.name : undefined,
    deps,
    ...(ws.length ? { members: ws, monorepo: "npm-workspaces" as const } : {}),
  };
}

/** `run:<cmd>` and `run:<cmd> <sub>` for each command in a script: "bun test && tsc" → run:bun, run:bun test, run:tsc. */
function scriptCommands(script: string): Dep[] {
  const out: Dep[] = [];
  for (const segment of script.slice(0, 500).split(/&&|\|\||[;|]/)) {
    const words = segment.trim().split(/\s+/).filter((w) => !/^\w+=/.test(w));
    if (["npx", "bunx", "pnpx", "dlx"].includes(words[0] ?? "")) words.shift();
    const [cmd, sub] = words;
    if (!cmd || !/^[\w@./-]+$/.test(cmd)) continue;
    out.push({ eco: "run", name: cmd });
    if (sub && /^[a-z][\w:-]*$/.test(sub)) out.push({ eco: "run", name: `${cmd} ${sub}` });
  }
  return out;
}

function goMod(text: string): Parsed {
  const deps: Dep[] = [];
  let inBlock = false;
  let name: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("module ")) name = line.slice(7).trim();
    if (/^require\s*\($/.test(line)) inBlock = true;
    else if (inBlock && line === ")") inBlock = false;
    const m = inBlock ? /^(\S+)\s+(v\S+)(.*)$/.exec(line) : /^require\s+(\S+)\s+(v\S+)(.*)$/.exec(line);
    if (m && !m[3]!.includes("// indirect")) deps.push({ eco: "go", name: m[1]!, version: cleanVersion(m[2]) });
  }
  return { name, deps };
}

function goWork(text: string): Parsed {
  const members: string[] = [];
  let inBlock = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (/^use\s*\($/.test(line)) inBlock = true;
    else if (inBlock && line === ")") inBlock = false;
    else if (inBlock && line) members.push(line);
    else if (/^use\s+\S/.test(line)) members.push(line.slice(4).trim());
  }
  return { deps: [], members, monorepo: "go-work" };
}

function pyproject(text: string): Parsed {
  const toml = parseToml(text);
  const deps: Dep[] = [];
  const add = (specs: TomlValue | undefined) => {
    if (Array.isArray(specs)) for (const s of specs) { const d = pep508(s); if (d) deps.push(d); }
  };
  add(toml.get("project")?.get("dependencies"));
  add(toml.get("build-system")?.get("requires"));
  for (const table of ["project.optional-dependencies", "dependency-groups", "tool.pdm.dev-dependencies"]) {
    for (const v of toml.get(table)?.values() ?? []) add(v);
  }
  for (const [table, keys] of toml) {
    if (table.startsWith("tool.")) deps.push({ eco: "tool", name: table.split(".")[1]! });
    if (table === "tool.poetry.dependencies" || table === "tool.poetry.dev-dependencies" || /^tool\.poetry\.group\.[^.]+\.dependencies$/.test(table)) {
      for (const [name, v] of keys) {
        if (name === "python") continue;
        deps.push({ eco: "pypi", name: pypiName(name), version: cleanVersion(typeof v === "string" ? v : v instanceof Map ? v.get("version") : undefined) });
      }
    }
  }
  const name = tomlString(toml.get("project")?.get("name")) ?? tomlString(toml.get("tool.poetry")?.get("name"));
  return { name, deps };
}

function requirements(text: string): Parsed {
  const deps: Dep[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s#.*$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("-")) continue;
    const d = pep508(line);
    if (d) deps.push(d);
  }
  return { deps };
}

function pipfile(text: string): Parsed {
  const toml = parseToml(text);
  const deps: Dep[] = [];
  for (const table of ["packages", "dev-packages"]) {
    for (const [name, v] of toml.get(table) ?? []) deps.push({ eco: "pypi", name: pypiName(name), version: cleanVersion(typeof v === "string" ? v : undefined) });
  }
  return { deps };
}

function setupPy(text: string): Parsed {
  const block = /install_requires\s*=\s*\[([^\]]*)\]/.exec(text)?.[1] ?? "";
  return { deps: quoted(block).map(pep508).filter((d): d is Dep => d !== null) };
}

function cargo(text: string): Parsed {
  const toml = parseToml(text);
  const deps: Dep[] = [];
  for (const [table, keys] of toml) {
    // [dependencies], [dev-dependencies], [workspace.dependencies], [target.'cfg(unix)'.dependencies]
    if (/(^|\.)((dev|build)-)?dependencies$/.test(table)) {
      for (const [key, v] of keys) {
        const version = typeof v === "string" ? v : v instanceof Map ? v.get("version") : undefined;
        deps.push({ eco: "cargo", name: key.split(".")[0]!, version: cleanVersion(version) });
      }
    }
    // [dependencies.serde] version = "1"
    const dotted = /(^|\.)((dev|build)-)?dependencies\.([^.]+)$/.exec(table);
    if (dotted) deps.push({ eco: "cargo", name: dotted[4]!, version: cleanVersion(tomlString(keys.get("version"))) });
  }
  const members = toml.get("workspace")?.get("members");
  return {
    name: tomlString(toml.get("package")?.get("name")),
    deps,
    ...(Array.isArray(members) ? { members, monorepo: "cargo-workspace" as const } : {}),
  };
}

function gemfile(text: string): Parsed {
  const deps = [...text.matchAll(/^[ \t]*gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/gm)].map((m) => ({ eco: "gem", name: m[1]!, version: cleanVersion(m[2]) }));
  return { deps };
}

function xmlTag(block: string, tag: string): string | undefined {
  return new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(block)?.[1]?.trim();
}

/** Contents of each `<tag>…</tag>`, found with indexOf so an unclosed tag costs one scan. */
function xmlBlocks(text: string, tag: string): { start: number; end: number; body: string }[] {
  const out: { start: number; end: number; body: string }[] = [];
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at)) {
    const end = text.indexOf(close, at + open.length);
    if (end < 0) break;
    out.push({ start: at, end: end + close.length, body: text.slice(at + open.length, end) });
    at = end + close.length;
  }
  return out;
}

function pom(text: string): Parsed {
  const deps: Dep[] = [];
  for (const tag of ["dependency", "parent", "plugin"]) {
    for (const { body } of xmlBlocks(text, tag)) {
      const group = xmlTag(body, "groupId");
      const artifact = xmlTag(body, "artifactId");
      if (group && artifact) deps.push({ eco: "maven", name: `${group}:${artifact}`, version: cleanVersion(xmlTag(body, "version")) });
    }
  }
  const modules = xmlBlocks(text, "module").map((b) => b.body.trim()).filter(Boolean);
  // The project's own artifactId: the first one outside nested sections.
  let own = text;
  for (const tag of ["parent", "dependencies", "dependencyManagement", "build", "profiles"]) {
    for (const b of xmlBlocks(own, tag).reverse()) own = own.slice(0, b.start) + own.slice(b.end);
  }
  return { name: xmlTag(own, "artifactId"), deps, ...(modules.length ? { members: modules, monorepo: "maven-modules" as const } : {}) };
}

const GRADLE_CONFIGS = "implementation|api|compileOnly|runtimeOnly|testImplementation|testRuntimeOnly|testCompileOnly|androidTestImplementation|kapt|ksp|annotationProcessor|classpath|developmentOnly";

function gradle(text: string): Parsed {
  const deps: Dep[] = [];
  const coord = new RegExp(`\\b(?:${GRADLE_CONFIGS})\\s*(?:\\(\\s*)?(?:platform\\s*\\(\\s*)?["']([^"':\\s]+):([^"':\\s]+)(?::([^"'\\s]+))?["']`, "g");
  for (const m of text.matchAll(coord)) deps.push({ eco: "maven", name: `${m[1]}:${m[2]}`, version: cleanVersion(m[3]) });
  for (const m of text.matchAll(/\bid\s*(?:\(\s*)?["']([\w.-]+)["']/g)) deps.push({ eco: "gradle-plugin", name: m[1]! });
  for (const m of text.matchAll(/\bkotlin\s*\(\s*["']([\w.-]+)["']\s*\)/g)) deps.push({ eco: "gradle-plugin", name: `org.jetbrains.kotlin.${m[1]}` });
  for (const m of text.matchAll(/\bapply\s+plugin\s*:\s*["']([\w.-]+)["']/g)) deps.push({ eco: "gradle-plugin", name: m[1]! });
  return { deps };
}

function gradleCatalog(text: string): Parsed {
  const toml = parseToml(text);
  const deps: Dep[] = [];
  for (const v of toml.get("libraries")?.values() ?? []) {
    const module = typeof v === "string" ? v : v instanceof Map ? (v.get("module") ?? (v.get("group") && v.get("name") ? `${v.get("group")}:${v.get("name")}` : undefined)) : undefined;
    const [group, artifact, version] = (module ?? "").split(":");
    if (group && artifact) deps.push({ eco: "maven", name: `${group}:${artifact}`, version: cleanVersion(version ?? (v instanceof Map ? v.get("version") : undefined)) });
  }
  for (const v of toml.get("plugins")?.values() ?? []) {
    const id = typeof v === "string" ? v.split(":")[0] : v instanceof Map ? v.get("id") : undefined;
    if (id) deps.push({ eco: "gradle-plugin", name: id });
  }
  return { deps };
}

function composer(text: string): Parsed {
  const pkg = parseJson(text);
  if (!isRecord(pkg)) return { deps: [] };
  const deps: Dep[] = [];
  for (const field of ["require", "require-dev"]) {
    for (const [name, range] of entries(pkg[field])) {
      if (name === "php" || name.startsWith("ext-")) continue;
      deps.push({ eco: "composer", name: name.toLowerCase(), version: cleanVersion(range as string) });
    }
  }
  return { name: typeof pkg.name === "string" ? pkg.name : undefined, deps };
}

function csproj(text: string): Parsed {
  const deps: Dep[] = [];
  const sdk = /<Project\s+[^>]*\bSdk="([^"]+)"/.exec(text)?.[1];
  if (sdk) deps.push({ eco: "nuget", name: sdk });
  for (const m of text.matchAll(/<PackageReference\b([^>]*)>/g)) {
    const name = /\bInclude="([^"]+)"/.exec(m[1]!)?.[1];
    if (name) deps.push({ eco: "nuget", name, version: cleanVersion(/\bVersion="([^"]+)"/.exec(m[1]!)?.[1]) });
  }
  return { deps };
}

function packageSwift(text: string): Parsed {
  const deps: Dep[] = [];
  for (const m of text.matchAll(/\.package\s*\(([^)]{0,500})\)/g)) {
    const url = /url:\s*"([^"]+)"/.exec(m[1]!)?.[1];
    if (!url) continue;
    const name = url.replace(/\.git$/, "").split("/").pop()!.toLowerCase();
    deps.push({ eco: "swift", name, version: cleanVersion(/(?:from|exact):\s*"([^"]*)"/.exec(m[1]!)?.[1]) });
  }
  return { name: /Package\s*\(\s*name:\s*"([^"]+)"/.exec(text)?.[1], deps };
}

function denoJson(text: string): Parsed {
  const cfg = parseJson(text, true);
  if (!isRecord(cfg)) return { deps: [] };
  const deps: Dep[] = [];
  for (const [, spec] of entries(cfg.imports)) {
    if (typeof spec !== "string") continue;
    const m = /^(npm|jsr):(@?[^@\s]+)(?:@(.+))?$/.exec(spec);
    if (m) deps.push({ eco: m[1]!, name: m[2]!, version: cleanVersion(m[3]) });
    const x = /^https:\/\/deno\.land\/x\/([\w-]+)@([^/]+)/.exec(spec);
    if (x) deps.push({ eco: "denox", name: x[1]!, version: cleanVersion(x[2]) });
  }
  for (const [, task] of entries(cfg.tasks)) if (typeof task === "string") deps.push(...scriptCommands(task));
  const ws = strings(cfg.workspace);
  return { name: typeof cfg.name === "string" ? cfg.name : undefined, deps, ...(ws.length ? { members: ws, monorepo: "npm-workspaces" as const } : {}) };
}

function mixExs(text: string): Parsed {
  return { deps: [...text.matchAll(/\{\s*:(\w+)\s*,\s*"([^"]*)"/g)].map((m) => ({ eco: "hex", name: m[1]!, version: cleanVersion(m[2]) })) };
}

function pnpmWorkspace(text: string): Parsed {
  const members: string[] = [];
  let inPackages = false;
  for (const raw of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(raw)) inPackages = true;
    else if (/^\S/.test(raw)) inPackages = false;
    else if (inPackages) {
      const m = /^\s*-\s*["']?([^"'#\s]+)["']?/.exec(raw);
      if (m) members.push(m[1]!);
    }
  }
  return { deps: [], members, monorepo: "pnpm-workspace" };
}

function lerna(text: string): Parsed {
  const cfg = parseJson(text);
  const members = isRecord(cfg) ? strings(cfg.packages) : [];
  return { deps: [], members, monorepo: "lerna" };
}

/** `postgres:16-alpine` → postgres, `ghcr.io/org/app@sha256:…` → app, `oven/bun:1` → bun. */
function imageName(ref: string): string {
  return ref.replace(/[@:][^/]*$/, "").split("/").pop()!.toLowerCase();
}

function dockerfile(text: string): Parsed {
  const deps = [...text.matchAll(/^[ \t]*FROM\s+(?:--platform=\S+\s+)?(\S+)/gim)]
    .filter((m) => !m[1]!.includes("$"))
    .map((m) => ({ eco: "image", name: imageName(m[1]!), version: cleanVersion(/:([^@/]+)$/.exec(m[1]!)?.[1]) }));
  return { deps };
}

function compose(text: string): Parsed {
  const deps = [...text.matchAll(/^[ \t]*image:[ \t]*["']?([^\s"'#]+)/gm)]
    .filter((m) => !m[1]!.includes("$"))
    .map((m) => ({ eco: "image", name: imageName(m[1]!) }));
  return { deps };
}

const PARSERS: Record<string, (text: string) => Parsed> = {
  "package.json": packageJson,
  "go.mod": goMod,
  pyproject,
  requirements,
  pipfile,
  "setup.py": setupPy,
  cargo,
  gemfile,
  pom,
  gradle,
  composer,
  csproj,
  swift: packageSwift,
  deno: denoJson,
  mix: mixExs,
  "pnpm-workspace": pnpmWorkspace,
  "go.work": goWork,
  lerna,
  "gradle-catalog": gradleCatalog,
  dockerfile,
  compose,
};

/** Parses one file of a kind from MANIFESTS or CONFIG_FILES. Throws SyntaxError on malformed JSON. */
export function parseFile(kind: string, text: string): Parsed {
  const parse = PARSERS[kind];
  if (!parse) throw new Error(`no parser for ${kind}`);
  return parse(text);
}
