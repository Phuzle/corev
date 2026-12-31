import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LANGUAGES } from "../../src/engine/languages";
import { builtinSkills } from "../../src/engine/skills";
import {
  applyProposal,
  detectStack,
  diffProfiles,
  proposeSetup,
  RULE_FILES,
  STACK_LIMITS,
  TECH_RULES,
  type Catalog,
  type ProposalItem,
  type StackInput,
  type StackProfile,
} from "../../src/engine/stack";
import { cleanVersion, parseFile, parseToml } from "../../src/engine/stack/manifests";

const ROOT = join(import.meta.dir, "../..");
const FIXTURES = join(import.meta.dir, "../fixtures/stacks");

/** Loads a `.tree` fixture (format in test/fixtures/stacks/README.md) and counts its reads. */
function tree(name: string): StackInput & { reads: string[] } {
  const text = readFileSync(join(FIXTURES, `${name}.tree`), "utf8");
  const [head, ...sections] = text.split(/^=== /m);
  const files = head!.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const contents = new Map<string, string>();
  for (const s of sections) {
    const nl = s.indexOf("\n");
    contents.set(s.slice(0, nl).trim(), s.slice(nl + 1));
  }
  const reads: string[] = [];
  return {
    files: [...files, ...contents.keys()],
    reads,
    read: async (path) => {
      reads.push(path);
      return contents.get(path) ?? null;
    },
  };
}

async function selfInput(): Promise<StackInput> {
  const files = (await Bun.$`git -C ${ROOT} ls-files`.quiet().text()).trim().split("\n");
  return {
    files,
    read: async (path) => {
      const f = Bun.file(join(ROOT, path));
      return (await f.exists()) ? f.text() : null;
    },
  };
}

const CATALOG: Catalog = {
  agents: [
    ...["lead", "correctness", "security", "performance", "tests", "api", "docs", "data", "infra", "style"].map((id) => ({ id })),
    ...LANGUAGES.map((l) => ({ id: `lang-${l}`, languages: [l] })),
  ],
  groups: ["quick", "standard", "deep"],
  skills: builtinSkills().map((s) => ({ name: s.name, languages: s.languages, paths: s.paths })),
  marketplace: [
    { name: "xstate-v5", matches: ["xstate"] },
    { name: "nest-guards", matches: ["npm:@nestjs/core"] },
    { name: "rails-way", matches: ["rails"] },
  ],
};

const ids = (p: StackProfile) => p.tech.map((t) => t.id);
const tech = (p: StackProfile, id: string) => p.tech.find((t) => t.id === id);
const item = (items: ProposalItem[], key: string) => items.find((i) => i.key === key);
const agentOn = (items: ProposalItem[], id: string) => {
  const i = item(items, `agent:${id}`);
  return i?.kind === "agent" ? i.enabled : undefined;
};

describe("rule table", () => {
  test("ids are unique and dependency patterns name an ecosystem", () => {
    const seen = new Set<string>();
    for (const r of TECH_RULES) {
      expect(seen.has(r.id)).toBe(false);
      seen.add(r.id);
      expect(r.deps || r.files || r.code || r.langs).toBeTruthy();
      for (const d of r.deps ?? []) expect(d).toMatch(/^[a-z-]+:\S/);
    }
  });

  test("every brand is a BrandIcon id", () => {
    const icons = readFileSync(join(ROOT, "web/src/components/brand-icon.tsx"), "utf8");
    const simple = icons.slice(icons.indexOf("const simple = {"), icons.indexOf("} satisfies"));
    const official = readFileSync(join(ROOT, "web/src/assets/brands/index.ts"), "utf8");
    const brands = new Set([...simple.matchAll(/^\s+(\w+):/gm), ...official.matchAll(/^\s+\| "(\w+)"/gm)].map((m) => m[1]));
    expect(brands.size).toBeGreaterThan(100);
    for (const b of [...TECH_RULES.map((r) => r.brand), ...RULE_FILES.map((r) => r.brand)]) if (b) expect([b, brands.has(b)]).toEqual([b, true]);
  });
});

describe("manifest parsers", () => {
  test("cleanVersion keeps the first version number", () => {
    expect(cleanVersion("^19.3.1")).toBe("19.3.1");
    expect(cleanVersion("~> 7.1")).toBe("7.1");
    expect(cleanVersion(">=4.2,<5")).toBe("4.2");
    expect(cleanVersion("workspace:*")).toBeUndefined();
  });

  test("TOML: tables, multi-line arrays, inline tables, comments and skipped multi-line strings", () => {
    const t = parseToml(`
name = "x" # trailing
description = """
[not.a.table]
"""
[deps]
a = { version = "1.2", features = ["x"] }
list = [
  "one", # c
  'two',
]
[target.'cfg(unix)'.dependencies]
libc = "0.2"
`);
    expect(t.get("")!.get("name")).toBe("x");
    expect(t.has("not.a.table")).toBe(false);
    expect((t.get("deps")!.get("a") as Map<string, string>).get("version")).toBe("1.2");
    expect(t.get("deps")!.get("list")).toEqual(["one", "two"]);
    expect(t.get("target.cfg(unix).dependencies")!.get("libc")).toBe("0.2");
  });

  test("package.json: deps, packageManager, engines, scripts and workspaces", () => {
    const p = parseFile("package.json", JSON.stringify({
      name: "x",
      dependencies: { react: "^19.0.0" },
      devDependencies: { vitest: "2.1.0" },
      packageManager: "pnpm@9.1.0",
      engines: { node: ">=20" },
      scripts: { test: "NODE_ENV=test bun test --coverage && npx eslint ." },
      workspaces: { packages: ["apps/*"] },
    }));
    const deps = p.deps.map((d) => `${d.eco}:${d.name}${d.version ? `@${d.version}` : ""}`);
    expect(deps).toEqual(expect.arrayContaining(["npm:react@19.0.0", "npm:vitest@2.1.0", "pm:pnpm@9.1.0", "engine:node@20", "run:bun", "run:bun test", "run:eslint"]));
    expect(p.members).toEqual(["apps/*"]);
    expect(p.monorepo).toBe("npm-workspaces");
  });

  test("package.json that doesn't parse throws SyntaxError", () => {
    expect(() => parseFile("package.json", "{ nope")).toThrow(SyntaxError);
  });

  test("pyproject: PEP 621, dependency groups, Poetry and tool tables", () => {
    const p = parseFile("pyproject", `
[project]
name = "svc"
dependencies = ["FastAPI[all]>=0.110", "SQLAlchemy==2.0.30 ; python_version >= '3.10'"]
[dependency-groups]
dev = ["pytest>=8"]
[tool.poetry.dependencies]
python = "^3.12"
Flask_Login = { version = "^0.6" }
[tool.mypy]
strict = true
`);
    const deps = p.deps.map((d) => `${d.eco}:${d.name}`);
    expect(p.name).toBe("svc");
    expect(deps).toEqual(expect.arrayContaining(["pypi:fastapi", "pypi:sqlalchemy", "pypi:pytest", "pypi:flask-login", "tool:poetry", "tool:mypy"]));
    expect(deps).not.toContain("pypi:python");
  });

  test("go.mod skips indirect requirements", () => {
    const p = parseFile("go.mod", "module x\n\nrequire github.com/a/b v1.2.0\nrequire (\n\tgithub.com/c/d v0.1.0\n\tgithub.com/e/f v1.0.0 // indirect\n)\n");
    expect(p.name).toBe("x");
    expect(p.deps.map((d) => d.name)).toEqual(["github.com/a/b", "github.com/c/d"]);
  });

  test("Gemfile, composer.json, *.csproj, Package.swift, deno.json", () => {
    expect(parseFile("gemfile", `source "https://rubygems.org"\ngem "rails", "~> 7.1"\n  gem 'devise'\n`).deps.map((d) => `${d.name}@${d.version}`)).toEqual(["rails@7.1", "devise@undefined"]);
    expect(parseFile("composer", JSON.stringify({ require: { php: "^8.2", "ext-json": "*", "Laravel/Framework": "^11.0" } })).deps.map((d) => d.name)).toEqual(["laravel/framework"]);
    const cs = parseFile("csproj", `<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><PackageReference Version="8.0.1" Include="Microsoft.EntityFrameworkCore" /></ItemGroup></Project>`);
    expect(cs.deps.map((d) => `${d.name}@${d.version ?? ""}`)).toEqual(["Microsoft.NET.Sdk.Web@", "Microsoft.EntityFrameworkCore@8.0.1"]);
    const swift = parseFile("swift", `let package = Package(\n  name: "App",\n  dependencies: [\n    .package(url: "https://github.com/vapor/vapor.git", from: "4.92.0"),\n  ]\n)`);
    expect(swift.name).toBe("App");
    expect(swift.deps).toEqual([{ eco: "swift", name: "vapor", version: "4.92.0" }]);
    const deno = parseFile("deno", `{ // comment\n "imports": { "hono": "jsr:@hono/hono@^4.6", "zod": "npm:zod@3.23", "fresh/": "https://deno.land/x/fresh@1.6.8/" },\n "tasks": { "test": "deno test -A" },\n}`);
    expect(deno.deps.map((d) => `${d.eco}:${d.name}`)).toEqual(["jsr:@hono/hono", "npm:zod", "denox:fresh", "run:deno", "run:deno test"]);
  });

  test("Maven, Gradle and the Gradle version catalog", () => {
    const pom = parseFile("pom", `<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.3.0</version></parent>
<artifactId>orders</artifactId><modules><module>api</module><module>core</module></modules>
<dependencies><dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId></dependency></dependencies><dependency>`);
    expect(pom.name).toBe("orders");
    expect(pom.members).toEqual(["api", "core"]);
    expect(pom.deps.map((d) => d.name)).toEqual(["org.postgresql:postgresql", "org.springframework.boot:spring-boot-starter-parent"]);
    const gradle = parseFile("gradle", `plugins {\n  id("org.springframework.boot") version "3.3.0"\n  kotlin("jvm")\n}\ndependencies {\n  implementation("io.ktor:ktor-server-core:2.3.12")\n  testImplementation 'org.junit.jupiter:junit-jupiter'\n  implementation(platform("org.jetbrains.kotlin:kotlin-bom:2.0.0"))\n}`);
    expect(gradle.deps.map((d) => `${d.eco}:${d.name}`)).toEqual([
      "maven:io.ktor:ktor-server-core", "maven:org.junit.jupiter:junit-jupiter", "maven:org.jetbrains.kotlin:kotlin-bom",
      "gradle-plugin:org.springframework.boot", "gradle-plugin:org.jetbrains.kotlin.jvm",
    ]);
    const catalog = parseFile("gradle-catalog", `[libraries]\nflyway = { module = "org.flywaydb:flyway-core", version.ref = "flyway" }\nokhttp = "com.squareup.okhttp3:okhttp:4.12.0"\n[plugins]\nandroid = { id = "com.android.application", version = "8.5.0" }\n`);
    expect(catalog.deps.map((d) => `${d.eco}:${d.name}`)).toEqual(["maven:org.flywaydb:flyway-core", "maven:com.squareup.okhttp3:okhttp", "gradle-plugin:com.android.application"]);
  });

  test("hostile input stays linear", () => {
    const start = performance.now();
    parseFile("pom", "<dependency>".repeat(20_000));
    parseFile("gradle", `implementation${" ".repeat(100_000)}x`);
    parseFile("compose", "\n".repeat(200_000) + "x");
    parseFile("swift", ".package(".repeat(20_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("detectStack", () => {
  test("this repo: Bun, Hono, React 19, Vite, Tailwind, SQLite, GitHub Actions", async () => {
    const input = await selfInput();
    const p = await detectStack(input);
    expect(ids(p)).toEqual(expect.arrayContaining(["bun", "bun-install", "hono", "react", "vite", "tailwindcss", "sqlite", "github-actions", "docker", "bun-test"]));
    expect(tech(p, "react")!.version!.split(".")[0]).toBe("19");
    expect(tech(p, "react")!.packages).toEqual(["web"]);
    expect(tech(p, "sqlite")!.evidence.some((e) => e.startsWith("src/store/"))).toBe(true);
    expect(p.languages[0]!.id).toBe("typescript");
    expect(p.packages.map((x) => x.path)).toEqual(["", "web"]);
    expect(p.monorepo).toEqual({ kinds: ["npm-workspaces"] });
    // Fixture manifests are not packages of corev.
    expect(p.packages.some((x) => x.path.includes("fixtures"))).toBe(false);
    const agentFiles = input.files.filter((f) => /^(AGENTS|CLAUDE)\.md$/.test(f)).sort();
    expect(p.ruleFiles.filter((r) => r.kind === "agents" || r.kind === "claude").map((r) => r.path)).toEqual(agentFiles);
    expect(p.read.files.length).toBeLessThanOrEqual(STACK_LIMITS.reads + STACK_LIMITS.sniffCode + STACK_LIMITS.sniffYaml);
  });

  test("Django app", async () => {
    const input = tree("django");
    const p = await detectStack(input);
    expect(ids(p)).toEqual(expect.arrayContaining(["django", "django-rest-framework", "django-orm", "celery", "pytest", "ruff", "pip", "postgresql", "redis", "docker", "docker-compose", "github-actions", "pre-commit"]));
    expect(tech(p, "django")!.version).toBe("5.0");
    expect(tech(p, "postgresql")!.evidence).toEqual(expect.arrayContaining(["requirements/base.txt", "docker-compose.yml"]));
    expect(p.packages.map((x) => x.path)).toEqual([""]);
    expect(p.packages[0]!.manifests).toEqual(["pyproject.toml", "requirements/base.txt", "requirements/dev.txt"]);
    expect(p.monorepo).toBeUndefined();
    expect(p.languages[0]!.id).toBe("python");
    expect(p.migrations).toEqual(["accounts/migrations", "shop/migrations"]);
    expect(p.ruleFiles).toEqual([{ path: ".cursorrules", kind: "cursor" }]);
    expect(p.sensitive).toEqual([{ pattern: "local_settings.py", paths: ["config/local_settings.py"] }]);
  });

  test("Go service with Docker and Kubernetes", async () => {
    const p = await detectStack(tree("go-service"));
    expect(ids(p)).toEqual(expect.arrayContaining(["go-modules", "gin", "postgresql", "redis", "prometheus", "testify", "golangci-lint", "make", "docker", "docker-compose", "kubernetes", "helm", "github-actions", "dependabot"]));
    // An indirect requirement is not a dependency of the service.
    expect(ids(p)).not.toContain("stripe");
    // deploy/overlays is no Kubernetes folder: the manifest was read and recognised by its content.
    expect(tech(p, "kubernetes")!.evidence.length).toBeGreaterThan(0);
    expect(p.languages.find((l) => l.id === "kubernetes")!.files).toBe(8);
    expect(p.migrations).toEqual(["migrations"]);
    expect(p.ruleFiles).toEqual([{ path: "AGENTS.md", kind: "agents" }]);
    expect(p.sensitive.map((s) => s.pattern)).toEqual(["*secret*.yaml"]);
  });

  test("pnpm monorepo: Next.js app and NestJS API on Prisma", async () => {
    const p = await detectStack(tree("pnpm-monorepo"));
    expect(p.packages.map((x) => x.path)).toEqual(["", "apps/api", "apps/web", "packages/eslint-config", "packages/ui"]);
    expect(p.monorepo!.kinds).toEqual(["pnpm-workspace"]);
    const pkg = (path: string) => p.packages.find((x) => x.path === path)!;
    expect(pkg("apps/web").name).toBe("@acme/web");
    expect(pkg("apps/web").tech.map((t) => t.id)).toEqual(expect.arrayContaining(["nextjs", "react", "tailwindcss", "tanstack-query", "xstate", "authjs", "vitest", "testing-library"]));
    expect(pkg("apps/api").tech.map((t) => t.id)).toEqual(expect.arrayContaining(["nestjs", "prisma", "stripe", "jwt", "bullmq", "jest", "docker", "nodejs", "postgresql"].filter((id) => id !== "postgresql")));
    expect(pkg("apps/api").tech.map((t) => t.id)).not.toContain("nextjs");
    expect(pkg("").tech.map((t) => t.id)).toEqual(expect.arrayContaining(["pnpm", "turborepo", "prettier", "github-actions"]));
    expect(tech(p, "pnpm")!.version).toBe("9.12.0");
    expect(tech(p, "react")!.packages).toEqual(["apps/web", "packages/ui"]);
    expect(tech(p, "nextjs")!.version).toBe("15.0.2");
    expect(p.migrations).toEqual(["apps/api/prisma/migrations"]);
    expect(p.ruleFiles.map((r) => `${r.kind}:${r.path}`)).toEqual(["codeowners:.github/CODEOWNERS", "copilot:.github/copilot-instructions.md", "agents:apps/web/AGENTS.md"]);
    // test/fixtures/secrets is already never-send; nothing to add.
    expect(p.sensitive).toEqual([]);
    expect(p.dependencies).toContain("npm:xstate");
  });

  test("Rust Cargo workspace", async () => {
    const p = await detectStack(tree("rust-workspace"));
    expect(p.packages.map((x) => [x.path, x.name])).toEqual([["", undefined], ["crates/cli", "orders-cli"], ["crates/core", "orders-core"], ["crates/server", "orders-server"]]);
    expect(p.monorepo!.kinds).toEqual(["cargo-workspace"]);
    expect(ids(p)).toEqual(expect.arrayContaining(["cargo", "tokio", "serde", "axum", "sqlx", "clap", "proptest", "clippy", "rustfmt", "github-actions"]));
    expect(tech(p, "serde")!.packages).toEqual(["", "crates/core"]);
    expect(tech(p, "proptest")!.version).toBe("1.5");
    expect(p.migrations).toEqual(["crates/server/migrations"]);
    expect(p.languages[0]!.id).toBe("rust");
  });

  test("Terraform-only repo", async () => {
    const p = await detectStack(tree("terraform"));
    expect(ids(p)).toEqual(["tflint", "terraform", "gitlab-ci"]);
    expect(p.languages.map((l) => l.id)).toEqual(["terraform", "ci", "markdown"]);
    expect(p.packages).toHaveLength(1);
    expect(p.sensitive).toEqual([{ pattern: "*.tfvars", paths: ["envs/prod/terraform.tfvars", "envs/staging/terraform.tfvars"] }]);
  });

  test("empty repo", async () => {
    const p = await detectStack({ files: [], read: async () => null });
    expect(p).toMatchObject({ files: 0, languages: [], tech: [], packages: [], migrations: [], ruleFiles: [], dependencies: [] });
    expect(p.monorepo).toBeUndefined();
  });

  test("reads manifests and config only, within the caps", async () => {
    const input = tree("pnpm-monorepo");
    await detectStack(input);
    for (const r of input.reads) expect(r).toMatch(/package\.json$|pnpm-workspace\.yaml$|Dockerfile$|schema\.prisma$/);
    expect(input.reads).not.toContain("apps/api/prisma/schema.prisma");

    const many = Array.from({ length: STACK_LIMITS.reads + 50 }, (_, i) => `pkgs/p${i}/package.json`);
    const reads: string[] = [];
    const p = await detectStack({ files: many, read: async (path) => (reads.push(path), "{}") });
    expect(reads.length).toBe(STACK_LIMITS.reads);
    expect(p.read.skipped.filter((s) => s.why === "read limit reached")).toHaveLength(50);
  });

  test("skips oversized and malformed files", async () => {
    const p = await detectStack({
      files: ["package.json", "web/package.json", "api/package.json"],
      sizes: { "package.json": 10, "web/package.json": STACK_LIMITS.fileBytes + 1, "api/package.json": 5 },
      read: async (path) => (path === "package.json" ? `{"dependencies":{"hono":"4"}}` : path === "api/package.json" ? "{ broken" : "x".repeat(STACK_LIMITS.fileBytes + 1)),
    });
    expect(ids(p)).toEqual(["hono"]);
    expect(p.read.skipped).toEqual(expect.arrayContaining([{ path: "web/package.json", why: "too large" }, { path: "api/package.json", why: "does not parse" }]));
    expect(p.bytes).toBe(STACK_LIMITS.fileBytes + 16);
  });

  test("paths named like Object.prototype keys are plain paths", async () => {
    const p = await detectStack({ files: ["constructor", "__proto__/package.json", "src/a.ts"], sizes: {}, read: async () => `{"name":"x"}` });
    expect(p.packages.map((x) => x.path)).toEqual(["", "__proto__"]);
    expect(p.bytes).toBe(0);
  });
});

describe("proposeSetup", () => {
  test("this repo: deep group for its Helm chart, language agents, style off for oxlint", async () => {
    const { items } = proposeSetup(await detectStack(await selfInput()), CATALOG);
    expect(item(items, "group")).toMatchObject({ group: "deep", reason: expect.stringContaining("Helm") });
    expect(item(items, "effort")).toMatchObject({ effort: "high" });
    expect(agentOn(items, "lang-typescript")).toBe(true);
    expect(agentOn(items, "infra")).toBe(true);
    expect(agentOn(items, "data")).toBe(true);
    expect(agentOn(items, "api")).toBe(true);
    expect(agentOn(items, "style")).toBe(false);
    expect(item(items, "skill:ui")).toBeDefined();
    expect(item(items, "route:web")).toMatchObject({ kind: "route", folder: "web" });
  });

  test("Django: standard, API and data on, never-send local settings, Cursor rules imported", async () => {
    const { items } = proposeSetup(await detectStack(tree("django")), CATALOG);
    expect(item(items, "group")).toMatchObject({ group: "standard" });
    for (const a of ["lead", "correctness", "security", "performance", "tests", "api", "data", "infra", "lang-python"]) expect([a, agentOn(items, a)]).toEqual([a, true]);
    expect(agentOn(items, "style")).toBe(false);
    expect(agentOn(items, "lang-markdown")).toBeUndefined();
    for (const k of ["skill:api-design", "skill:data-migrations", "skill:concurrency", "skill:lang-python", "skill:dependencies", "skill:testing"]) expect([k, item(items, k) !== undefined]).toEqual([k, true]);
    expect(item(items, "never-send:local_settings.py")?.reason).toContain("config/local_settings.py");
    expect(item(items, "rules:.cursorrules")).toMatchObject({ kind: "import-rules", skill: "repo-cursorrules", paths: [] });
    expect(items.some((i) => i.kind === "route")).toBe(false);
    expect(items.some((i) => i.kind === "marketplace")).toBe(false);
  });

  test("Go service: deep for Kubernetes and Helm, Kubernetes secrets never sent", async () => {
    const { items } = proposeSetup(await detectStack(tree("go-service")), CATALOG);
    expect(item(items, "group")?.reason).toMatch(/infra: Kubernetes, Helm/);
    expect(item(items, "group")).toMatchObject({ group: "deep" });
    expect(item(items, "effort")).toMatchObject({ effort: "high" });
    expect(agentOn(items, "lang-go")).toBe(true);
    expect(agentOn(items, "lang-kubernetes")).toBe(true);
    expect(agentOn(items, "style")).toBe(false);
    expect(item(items, "skill:infra-ci")).toBeDefined();
    // General skills come only from tags, and CI file names don't trigger the statechart skill.
    for (const k of ["skill:statechart", "skill:feature-flags", "skill:privacy", "skill:error-handling"]) expect([k, item(items, k)]).toEqual([k, undefined]);
    expect(item(items, "never-send:*secret*.yaml")).toBeDefined();
    expect(item(items, "rules:AGENTS.md")).toMatchObject({ skill: "repo-agents-md", paths: [] });
  });

  test("pnpm monorepo: deep for payments and auth, per-folder routes, marketplace matches", async () => {
    const { items } = proposeSetup(await detectStack(tree("pnpm-monorepo")), CATALOG);
    expect(item(items, "group")).toMatchObject({ group: "deep" });
    expect(item(items, "group")!.reason).toMatch(/payments: Stripe/);
    expect(item(items, "marketplace:xstate-v5")).toMatchObject({ skill: "xstate-v5", reason: "XState is used (apps/web)." });
    expect(item(items, "marketplace:nest-guards")?.reason).toBe("@nestjs/core is a dependency.");
    expect(item(items, "marketplace:rails-way")).toBeUndefined();
    const api = item(items, "route:apps/api");
    expect(api).toMatchObject({ kind: "route", agents: ["lang-typescript", "lang-sql", "api", "data", "infra", "tests"] });
    expect(api?.kind === "route" && api.skills).toEqual(expect.arrayContaining(["api-design", "data-migrations", "i18n-time-money", "security", "concurrency"]));
    const web = item(items, "route:apps/web");
    expect(web?.kind === "route" && web.skills).toEqual(expect.arrayContaining(["ui", "accessibility", "statechart", "security", "testing"]));
    expect(web?.reason).toBe("apps/web: React, Next.js.");
    expect(item(items, "rules:apps/web/AGENTS.md")).toMatchObject({ skill: "repo-apps-web-agents-md", paths: ["apps/web/**"] });
    expect(item(items, "rules:.github/copilot-instructions.md")).toMatchObject({ paths: [] });
    expect(item(items, "rules:.github/CODEOWNERS")).toBeUndefined();
  });

  test("Rust workspace: routes per crate", async () => {
    const { items } = proposeSetup(await detectStack(tree("rust-workspace")), CATALOG);
    expect(item(items, "group")).toMatchObject({ group: "standard" });
    expect(agentOn(items, "lang-rust")).toBe(true);
    expect(agentOn(items, "style")).toBe(false);
    expect(item(items, "route:crates/server")).toMatchObject({ agents: ["lang-rust", "api", "data"] });
    expect(item(items, "route:crates/cli")).toMatchObject({ agents: ["lang-rust"] });
  });

  test("Terraform only: infra on, app agents off, tfvars never sent", async () => {
    const { items } = proposeSetup(await detectStack(tree("terraform")), CATALOG);
    expect(item(items, "group")).toMatchObject({ group: "deep" });
    expect(agentOn(items, "correctness")).toBe(true);
    expect(agentOn(items, "infra")).toBe(true);
    expect(agentOn(items, "lang-terraform")).toBe(true);
    for (const a of ["performance", "tests", "api", "data", "docs"]) expect([a, agentOn(items, a)]).toEqual([a, false]);
    expect(item(items, "never-send:*.tfvars")).toBeDefined();
    expect(item(items, "skill:lang-terraform")).toBeDefined();
    expect(item(items, "skill:lang-python")).toBeUndefined();
  });

  test("empty repo: group and effort only", async () => {
    const { items } = proposeSetup(await detectStack({ files: [], read: async () => null }), CATALOG);
    expect(items.map((i) => i.key)).toEqual(["group", "effort"]);
    expect(item(items, "group")).toMatchObject({ group: "standard" });
  });

  test("keys are unique, every item has a reason, and only catalog ids appear", async () => {
    const agentIds = new Set(CATALOG.agents.map((a) => a.id));
    const skillNames = new Set(CATALOG.skills.map((s) => s.name));
    for (const name of ["django", "go-service", "pnpm-monorepo", "rust-workspace", "terraform"]) {
      const { items } = proposeSetup(await detectStack(tree(name)), CATALOG);
      expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
      for (const i of items) {
        expect(i.reason.length).toBeGreaterThan(5);
        if (i.kind === "agent") expect(agentIds.has(i.agent)).toBe(true);
        if (i.kind === "skill") expect(skillNames.has(i.skill)).toBe(true);
        if (i.kind === "route") for (const a of i.agents) expect(agentIds.has(a)).toBe(true);
      }
    }
  });

  test("a catalog without Deep falls back to Standard; custom agents follow their languages", async () => {
    const profile = await detectStack(tree("go-service"));
    const { items } = proposeSetup(profile, { ...CATALOG, groups: ["quick", "standard"], agents: [{ id: "go-perf", languages: ["go"] }, { id: "php-only", languages: ["php"] }] });
    expect(item(items, "group")).toMatchObject({ group: "standard" });
    expect(agentOn(items, "go-perf")).toBe(true);
    expect(agentOn(items, "php-only")).toBe(false);
  });
});

describe("diffProfiles", () => {
  test("reports added tech, packages, rule files and migrations; nothing for an unchanged repo", async () => {
    const before = await detectStack(tree("go-service"));
    expect(diffProfiles(before, before)).toEqual([]);
    const input = tree("go-service");
    const after = await detectStack({
      ...input,
      files: [...input.files.filter((f) => f !== "AGENTS.md"), "tools/seed/go.mod", "tools/seed/main.go", "db/migrations/0003.sql", "CLAUDE.md"],
      read: async (path) => (path === "tools/seed/go.mod" ? "module seed\nrequire gorm.io/gorm v1.25.0\n" : input.read(path)),
    });
    const changes = diffProfiles(before, after);
    expect(changes.map((c) => c.key)).toEqual(expect.arrayContaining([
      "added:tech:gorm", "added:package:tools/seed", "added:rule-file:CLAUDE.md", "removed:rule-file:AGENTS.md", "added:migrations:db/migrations",
    ]));
    expect(changes.find((c) => c.key === "added:tech:gorm")!.reason).toBe("GORM added (tools/seed/go.mod).");
    expect(changes.some((c) => c.what === "language")).toBe(false);
  });
});

describe("applyProposal", () => {
  const proposal = {
    items: [
      { kind: "group", key: "group", group: "deep", reason: "r" },
      { kind: "effort", key: "effort", effort: "high", reason: "r" },
      { kind: "agent", key: "agent:style", agent: "style", enabled: false, reason: "r" },
      { kind: "agent", key: "agent:data", agent: "data", enabled: true, reason: "r" },
      { kind: "skill", key: "skill:statechart", skill: "statechart", reason: "r" },
      { kind: "marketplace", key: "marketplace:xstate-v5", skill: "xstate-v5", reason: "r" },
      { kind: "route", key: "route:apps/web", folder: "apps/web", agents: ["lang-typescript"], skills: ["ui"], reason: "r" },
      { kind: "route", key: "route:__proto__", folder: "__proto__", agents: ["lang-go"], skills: [], reason: "r" },
      { kind: "never-send", key: "never-send:*.tfvars", pattern: "*.tfvars", reason: "r" },
      { kind: "never-send", key: "never-send:*.har", pattern: "*.har", reason: "r" },
      { kind: "import-rules", key: "rules:AGENTS.md", path: "AGENTS.md", skill: "repo-agents-md", paths: [], reason: "r" },
    ] satisfies ProposalItem[],
  };

  test("writes what nobody edited, skips edits, reports locks and holds marketplace skills", () => {
    const current = { group: "standard", agents: { style: true, data: true }, skills: {}, routes: {}, never_send: ["*.har"], rule_imports: {} };
    const before = structuredClone(current);
    const r = applyProposal(proposal, current, ["agent:style", "group"], ["effort"]);
    expect(current).toEqual(before);
    expect(r.settings.group).toBe("standard");
    expect(r.settings.effort).toBeUndefined();
    expect(r.settings.agents).toEqual({ style: true, data: true });
    expect(r.settings.skills).toEqual({ statechart: true });
    expect(r.settings.never_send).toEqual(["*.har", "*.tfvars"]);
    expect(r.settings.routes["apps/web"]).toEqual({ agents: ["lang-typescript"], skills: ["ui"] });
    expect(r.settings.rule_imports).toEqual({ "AGENTS.md": { skill: "repo-agents-md", paths: [] } });
    expect(r.locked).toEqual(["effort"]);
    expect(r.skipped).toEqual([
      { key: "group", why: "edited" },
      { key: "agent:style", why: "edited" },
      { key: "agent:data", why: "unchanged" },
      { key: "never-send:*.har", why: "unchanged" },
    ]);
    expect(r.pending.map((p) => p.key)).toEqual(["marketplace:xstate-v5"]);
    expect(r.applied).toEqual(["skill:statechart", "route:apps/web", "route:__proto__", "never-send:*.tfvars", "rules:AGENTS.md"]);
  });

  test("a folder named __proto__ is a plain key", () => {
    const r = applyProposal(proposal, {}, []);
    expect(Object.getPrototypeOf(r.settings.routes)).toBe(Object.prototype);
    expect(Object.keys(r.settings.routes)).toEqual(["apps/web", "__proto__"]);
    expect(JSON.parse(JSON.stringify(r.settings.routes)).__proto__).toEqual({ agents: ["lang-go"], skills: [] });
  });

  test("applying the same proposal twice changes nothing the second time", async () => {
    const p = proposeSetup(await detectStack(tree("pnpm-monorepo")), CATALOG);
    const first = applyProposal(p, {}, []);
    const second = applyProposal(p, first.settings, []);
    expect(second.applied).toEqual([]);
    expect(second.settings).toEqual(first.settings);
  });
});
