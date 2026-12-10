import { describe, expect, test } from "bun:test";
import { detectLanguage, groupByLanguage, isLanguageId, LANGUAGES, languagesOf } from "../../src/engine/languages";

describe("detectLanguage", () => {
  const cases: [string, string | null, string?][] = [
    // extensions
    ["src/app.ts", "typescript"],
    ["web/src/App.tsx", "typescript"],
    ["types/index.d.ts", "typescript"],
    ["lib/x.mjs", "javascript"],
    ["a/b.cjs", "javascript"],
    ["tools/gen.py", "python"],
    ["notebooks/eda.ipynb", "python"],
    ["cmd/main.go", "go"],
    ["src/lib.rs", "rust"],
    ["App.java", "java"],
    ["Main.kt", "kotlin"],
    ["build.gradle.kts", "kotlin"],
    ["Program.cs", "csharp"],
    ["Views/Home.cshtml", "csharp"],
    ["src/x.c", "c"],
    ["include/x.h", "c"],
    ["src/x.cpp", "cpp"],
    ["include/x.hpp", "cpp"],
    ["app/models/user.rb", "ruby"],
    ["index.php", "php"],
    ["resources/views/home.blade.php", "php"],
    ["Sources/App.swift", "swift"],
    ["db/001_init.sql", "sql"],
    ["scripts/run.sh", "shell"],
    ["infra/main.tf", "terraform"],
    ["infra/prod.tfvars", "terraform"],
    ["infra/main.tf.json", "terraform"],
    ["terragrunt.hcl", "terraform"],
    ["styles/a.scss", "css"],
    ["public/index.html", "html"],
    ["app/views/home.html.erb", "html"],
    ["templates/base.njk", "html"],
    ["README.md", "markdown"],
    ["docs/guide.mdx", "markdown"],
    ["package.json", "json"],
    ["tsconfig.json", "json"],
    ["config/app.yaml", "yaml"],
    ["docker-compose.yml", "yaml"],
    // file names
    ["Dockerfile", "dockerfile"],
    ["services/api/Dockerfile", "dockerfile"],
    ["Dockerfile.dev", "dockerfile"],
    ["api.Dockerfile", "dockerfile"],
    ["Containerfile", "dockerfile"],
    ["Makefile", "shell"],
    ["build/rules.mk", "shell"],
    ["Gemfile", "ruby"],
    ["Rakefile", "ruby"],
    ["go.mod", "go"],
    ["Cargo.toml", "rust"],
    ["pyproject.toml", "python"],
    ["requirements-dev.txt", "python"],
    ["pom.xml", "java"],
    ["Jenkinsfile", "ci"],
    [".zshrc", "shell"],
    [".babelrc", "json"],
    // paths: CI
    [".github/workflows/ci.yml", "ci"],
    [".github/workflows/release.yaml", "ci"],
    [".github/actions/setup/action.yml", "ci"],
    ["action.yml", "ci"],
    [".gitlab-ci.yml", "ci"],
    [".circleci/config.yml", "ci"],
    ["azure-pipelines.yml", "ci"],
    [".github/dependabot.yml", "yaml"],
    // paths: Kubernetes
    ["k8s/deployment.yaml", "kubernetes"],
    ["deploy/kubernetes/api/service.yml", "kubernetes"],
    ["charts/api/values.yaml", "kubernetes"],
    ["charts/api/templates/deployment.yaml", "kubernetes"],
    ["overlays/prod/kustomization.yaml", "kubernetes"],
    ["Chart.yaml", "kubernetes"],
    // unknown
    ["logo.png", null],
    ["LICENSE", null],
    ["bun.lock", null],
    ["notes.txt", null],
    ["install.ps1", null],
  ];
  for (const [path, want] of cases) {
    test(`${path} → ${want}`, () => expect(detectLanguage(path)).toBe(want as never));
  }

  test("Windows separators and ./ prefixes", () => {
    expect(detectLanguage(".\\.github\\workflows\\ci.yml")).toBe("ci");
    expect(detectLanguage("./src/a.go")).toBe("go");
  });

  test("YAML with apiVersion and kind is Kubernetes anywhere", () => {
    const manifest = "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n";
    expect(detectLanguage("manifests/api.yaml", manifest)).toBe("kubernetes");
    expect(detectLanguage("manifests/api.yaml")).toBe("yaml");
    expect(detectLanguage("config/app.yaml", "name: x\nkind: thing\n")).toBe("yaml");
  });

  test("shebang decides files without an extension", () => {
    expect(detectLanguage("bin/deploy", "#!/usr/bin/env bash\nset -euo pipefail\n")).toBe("shell");
    expect(detectLanguage("bin/tool", "#!/bin/sh\necho hi\n")).toBe("shell");
    expect(detectLanguage("bin/tool", "#!/usr/bin/env python3\nprint(1)\n")).toBe("python");
    expect(detectLanguage("bin/tool", "#!/usr/local/bin/python3.12\n")).toBe("python");
    expect(detectLanguage("bin/tool", "#!/usr/bin/env node\n")).toBe("javascript");
    expect(detectLanguage("bin/tool", "#!/usr/bin/env -S deno run --allow-net\n")).toBe("typescript");
    expect(detectLanguage("bin/tool", "#!/usr/bin/env bun\n")).toBe("typescript");
    expect(detectLanguage("bin/tool", "#!/usr/bin/env ruby\n")).toBe("ruby");
    expect(detectLanguage("bin/tool", "#!/usr/bin/perl\n")).toBeNull();
    expect(detectLanguage("bin/tool", "no shebang\n")).toBeNull();
  });

  test("the extension wins over a shebang", () => {
    expect(detectLanguage("scripts/x.py", "#!/bin/sh\n")).toBe("python");
  });

  test("single-file components follow their script lang", () => {
    expect(detectLanguage("src/A.vue", '<script setup lang="ts">\nconst a = 1\n</script>')).toBe("typescript");
    expect(detectLanguage("src/A.vue", "<script>\nexport default {}\n</script>")).toBe("javascript");
    expect(detectLanguage("src/A.svelte")).toBe("javascript");
    expect(detectLanguage("src/pages/index.astro")).toBe("typescript");
  });

  test(".h with C++ syntax is cpp", () => {
    expect(detectLanguage("include/a.h", "namespace foo {\nclass Bar {};\n}\n")).toBe("cpp");
    expect(detectLanguage("include/a.h", "int add(int a, int b);\n")).toBe("c");
  });
});

describe("languagesOf and groupByLanguage", () => {
  const files = ["src/a.ts", "src/b.ts", "cmd/main.go", ".github/workflows/ci.yml", "README.md", "logo.png", { path: "bin/run", content: "#!/bin/bash\n" }];

  test("unique ids in LANGUAGES order", () => {
    expect(languagesOf(files)).toEqual(["typescript", "go", "shell", "ci", "markdown"]);
    expect(languagesOf([])).toEqual([]);
  });

  test("groups files by language and drops unknown ones", () => {
    const g = groupByLanguage(files);
    expect([...g.keys()]).toEqual(["typescript", "go", "shell", "ci", "markdown"]);
    expect(g.get("typescript")).toEqual(["src/a.ts", "src/b.ts"]);
    expect(g.get("shell")).toEqual(["bin/run"]);
  });

  test("isLanguageId", () => {
    expect(LANGUAGES.length).toBe(24);
    expect(isLanguageId("go")).toBe(true);
    expect(isLanguageId("golang")).toBe(false);
  });
});
