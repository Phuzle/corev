/**
 * Language detection for changed files. Used to route skills and to fan out
 * one language agent (`lang-<id>`) per language present in a change.
 *
 * Order of checks: path rules (CI, Kubernetes), file names (Dockerfile,
 * Makefile…), extensions, content sniffing for YAML and ambiguous headers,
 * and the shebang last.
 */

export const LANGUAGES = [
  "typescript",
  "javascript",
  "python",
  "go",
  "rust",
  "java",
  "kotlin",
  "csharp",
  "c",
  "cpp",
  "ruby",
  "php",
  "swift",
  "sql",
  "shell",
  "terraform",
  "dockerfile",
  "kubernetes",
  "ci",
  "css",
  "html",
  "markdown",
  "json",
  "yaml",
] as const;

export type LanguageId = (typeof LANGUAGES)[number];

/** A changed file: its repo-relative path and, when known, its new content (or just the first lines). */
export interface FileRef {
  path: string;
  content?: string;
}

export function isLanguageId(id: string): id is LanguageId {
  return (LANGUAGES as readonly string[]).includes(id);
}

const EXTENSIONS: Record<string, LanguageId> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  py: "python", pyi: "python", pyw: "python", ipynb: "python",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin", kts: "kotlin",
  cs: "csharp", csx: "csharp", cshtml: "csharp", razor: "csharp",
  c: "c", h: "c",
  cc: "cpp", cpp: "cpp", cxx: "cpp", "c++": "cpp", hh: "cpp", hpp: "cpp", hxx: "cpp", "h++": "cpp", ipp: "cpp", inl: "cpp", tpp: "cpp", cu: "cpp", cuh: "cpp", ino: "cpp",
  rb: "ruby", rake: "ruby", gemspec: "ruby", ru: "ruby", erb: "ruby",
  php: "php", phtml: "php",
  swift: "swift",
  sql: "sql", psql: "sql", pgsql: "sql", ddl: "sql",
  sh: "shell", bash: "shell", zsh: "shell", ksh: "shell", dash: "shell", fish: "shell", bats: "shell", envrc: "shell",
  tf: "terraform", tfvars: "terraform", hcl: "terraform",
  dockerfile: "dockerfile", containerfile: "dockerfile",
  css: "css", scss: "css", sass: "css", less: "css", styl: "css", pcss: "css", postcss: "css",
  html: "html", htm: "html", xhtml: "html", hbs: "html", handlebars: "html", mustache: "html", ejs: "html", njk: "html", jinja: "html", jinja2: "html", liquid: "html", twig: "html",
  md: "markdown", markdown: "markdown", mdx: "markdown", mdown: "markdown", mkd: "markdown",
  json: "json", jsonc: "json", json5: "json", geojson: "json", webmanifest: "json",
  yml: "yaml", yaml: "yaml",
};

/** Exact base names (case-sensitive first, then lower-cased). */
const FILE_NAMES: Record<string, LanguageId> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "shell",
  gnumakefile: "shell",
  jenkinsfile: "ci",
  ".gitlab-ci.yml": "ci",
  ".gitlab-ci.yaml": "ci",
  ".travis.yml": "ci",
  ".drone.yml": "ci",
  "azure-pipelines.yml": "ci",
  "azure-pipelines.yaml": "ci",
  "bitbucket-pipelines.yml": "ci",
  "cloudbuild.yaml": "ci",
  "cloudbuild.yml": "ci",
  "appveyor.yml": "ci",
  "kustomization.yaml": "kubernetes",
  "kustomization.yml": "kubernetes",
  "skaffold.yaml": "kubernetes",
  "chart.yaml": "kubernetes",
  gemfile: "ruby",
  rakefile: "ruby",
  podfile: "ruby",
  fastfile: "ruby",
  appfile: "ruby",
  brewfile: "ruby",
  vagrantfile: "ruby",
  guardfile: "ruby",
  "go.mod": "go",
  "go.work": "go",
  "cargo.toml": "rust",
  "pyproject.toml": "python",
  pipfile: "python",
  "setup.cfg": "python",
  "pom.xml": "java",
  "build.gradle": "java",
  "settings.gradle": "java",
  ".bashrc": "shell",
  ".bash_profile": "shell",
  ".zshrc": "shell",
  ".zprofile": "shell",
  ".profile": "shell",
  ".envrc": "shell",
  ".babelrc": "json",
  ".eslintrc": "json",
  ".prettierrc": "json",
  ".swcrc": "json",
};

/**
 * Directory names whose YAML files are Kubernetes or Helm manifests. Other
 * YAML (e.g. under a generic `manifests/`) counts only when its content has
 * top-level `apiVersion:` and `kind:`.
 */
const K8S_DIRS = new Set(["k8s", "kubernetes", "kube", "helm", "charts", "kustomize"]);

const SHEBANGS: [RegExp, LanguageId][] = [
  [/^(ba|z|k|da|a)?sh$|^fish$/, "shell"],
  [/^python[0-9.]*$|^pypy[0-9.]*$|^uv$/, "python"],
  [/^node(js)?$/, "javascript"],
  [/^(ts-node|tsx|deno|bun)$/, "typescript"],
  [/^ruby[0-9.]*$/, "ruby"],
  [/^php[0-9.]*$/, "php"],
  [/^swift$/, "swift"],
];

function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? path : path.slice(i + 1);
}

function looksLikeK8s(content: string): boolean {
  return /^apiVersion:\s*\S/m.test(content) && /^kind:\s*\S/m.test(content);
}

function shebangLanguage(content: string): LanguageId | null {
  if (!content.startsWith("#!")) return null;
  const first = content.slice(2, content.indexOf("\n") < 0 ? undefined : content.indexOf("\n")).trim();
  const parts = first.split(/\s+/);
  let prog = baseName(parts[0] ?? "");
  if (prog === "env") {
    // `#!/usr/bin/env -S deno run` or `#!/usr/bin/env python3`
    prog = parts.slice(1).find((p) => !p.startsWith("-") && !p.includes("=")) ?? "";
    prog = baseName(prog);
  }
  for (const [re, id] of SHEBANGS) if (re.test(prog)) return id;
  return null;
}

/**
 * Detects the language of one file, or null when it is none of the known ones
 * (images, lockfiles, plain text…). `content` is optional: pass the new file
 * content (or its first few KB) to enable shebang and manifest sniffing.
 */
export function detectLanguage(path: string, content?: string): LanguageId | null {
  const p = path.replace(/\\/g, "/").replace(/^\.\//, "");
  const segments = p.split("/");
  const name = segments[segments.length - 1] ?? "";
  const lower = name.toLowerCase();
  const dirs = segments.slice(0, -1);
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  const isYaml = ext === "yml" || ext === "yaml";

  // CI configuration by location.
  if (isYaml) {
    const dir = dirs.join("/");
    if (/(^|\/)\.github\/workflows$/.test(dir)) return "ci";
    if (/(^|\/)\.github\/actions(\/|$)/.test(dir) && /^action\.ya?ml$/.test(lower)) return "ci";
    if (dirs.length === 0 && /^action\.ya?ml$/.test(lower)) return "ci";
    if (/(^|\/)(\.circleci|\.buildkite|\.gitlab\/ci|\.gitlab-ci|\.woodpecker|\.tekton)(\/|$)/.test(dir)) return "ci";
  }

  // Exact file names.
  const byName = FILE_NAMES[name] ?? FILE_NAMES[lower];
  if (byName) return byName;
  if (/^(dockerfile|containerfile)[.-]/.test(lower) || /\.(dockerfile|containerfile)$/.test(lower)) return "dockerfile";
  if (/^requirements([-_.].*)?\.(txt|in)$/.test(lower)) return "python";
  if (/^(makefile|.*\.mk)$/.test(lower)) return "shell";
  if (lower.endsWith(".tf.json")) return "terraform";
  if (/\.html\.(erb|j2)$/.test(lower)) return "html";
  if (/^docker-compose.*\.ya?ml$|^compose\.ya?ml$/.test(lower)) return "yaml";

  // Kubernetes and Helm manifests.
  if (isYaml) {
    if (content !== undefined && looksLikeK8s(content)) return "kubernetes";
    return dirs.some((d) => K8S_DIRS.has(d.toLowerCase())) ? "kubernetes" : "yaml";
  }

  // Single-file components: typed when the script block says so.
  if (ext === "vue" || ext === "svelte" || ext === "astro") {
    if (ext === "astro") return "typescript";
    return content !== undefined && /<script[^>]*\blang=["']ts["']/.test(content) ? "typescript" : "javascript";
  }

  // `.h` is shared by C and C++: look for C++-only syntax when content is known.
  if (ext === "h" && content !== undefined && /^\s*(class\s+\w+[^;]*\{|namespace\s+\w+|template\s*<)|std::/m.test(content)) return "cpp";

  const byExt = ext ? EXTENSIONS[ext] : undefined;
  if (byExt) return byExt;

  if (content !== undefined) return shebangLanguage(content);
  return null;
}

function toRef(f: string | FileRef): FileRef {
  return typeof f === "string" ? { path: f } : f;
}

/** The languages present in `files`, unique, in the order of LANGUAGES. */
export function languagesOf(files: Iterable<string | FileRef>): LanguageId[] {
  const seen = new Set<LanguageId>();
  for (const f of files) {
    const r = toRef(f);
    const id = detectLanguage(r.path, r.content);
    if (id) seen.add(id);
  }
  return LANGUAGES.filter((id) => seen.has(id));
}

/** Changed files grouped by language (for the language router node). Files with no known language are left out. */
export function groupByLanguage(files: Iterable<string | FileRef>): Map<LanguageId, string[]> {
  const groups = new Map<LanguageId, string[]>();
  for (const f of files) {
    const r = toRef(f);
    const id = detectLanguage(r.path, r.content);
    if (!id) continue;
    const list = groups.get(id) ?? [];
    list.push(r.path);
    groups.set(id, list);
  }
  return new Map(LANGUAGES.filter((id) => groups.has(id)).map((id) => [id, groups.get(id)!]));
}
