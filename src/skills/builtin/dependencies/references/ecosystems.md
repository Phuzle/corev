# Package managers at a glance

Use this to check that a manifest change comes with the right lockfile change, that CI installs from the lock, and where overrides, install-time code and registry settings live.

## Lockfiles and frozen installs

| Ecosystem | Manifest | Lockfile | Install that fails on a stale lock |
| --- | --- | --- | --- |
| npm | `package.json` | `package-lock.json` (`npm-shrinkwrap.json` if published) | `npm ci` |
| Yarn 1 | `package.json` | `yarn.lock` | `yarn install --frozen-lockfile` |
| Yarn 2+ | `package.json` | `yarn.lock` | `yarn install --immutable` (default on CI) |
| pnpm | `package.json`, `pnpm-workspace.yaml` | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` (default on CI) |
| Bun | `package.json` | `bun.lock` (text, Bun 1.2+), `bun.lockb` (older, binary) | `bun install --frozen-lockfile` |
| pip | `requirements*.txt` | the same file when compiled with pins and `--hash` (pip-tools) | `pip install --require-hashes -r requirements.txt` |
| Poetry | `pyproject.toml` | `poetry.lock` | `poetry install` refuses a lock that no longer matches; `poetry check --lock` |
| uv | `pyproject.toml` | `uv.lock` | `uv sync --locked` (`--frozen` skips the check) |
| Pipenv | `Pipfile` | `Pipfile.lock` | `pipenv install --deploy` |
| Go | `go.mod` | `go.sum` | builds use `-mod=readonly` by default; `go mod verify` |
| Cargo | `Cargo.toml` | `Cargo.lock` | `cargo build --locked` |
| Bundler | `Gemfile` | `Gemfile.lock` | `bundle config set frozen true`, or `BUNDLE_FROZEN=true` |
| Composer | `composer.json` | `composer.lock` | `composer install` warns on a stale lock; `composer validate` |
| Maven | `pom.xml` | none | pin exact versions; no ranges |
| Gradle | `build.gradle(.kts)`, `gradle/libs.versions.toml` | `gradle.lockfile` (opt-in `dependencyLocking`) | locked builds fail on mismatch; `--write-locks` to update |
| NuGet | `*.csproj`, `Directory.Packages.props` | `packages.lock.json` (opt-in `RestorePackagesWithLockFile`) | `dotnet restore --locked-mode` |
| SwiftPM | `Package.swift` | `Package.resolved` | `xcodebuild -disableAutomaticPackageResolution` |
| CocoaPods | `Podfile` | `Podfile.lock` | `pod install --deployment` |

A diff that changes a manifest's dependency list with no lockfile hunk is incomplete in every row that has a lockfile. Check the CI config if it's in the repo: `npm install` instead of `npm ci` (or `bundle install` without frozen mode) means a stale lock is silently rewritten on every build.

## Risky specifiers

| Ecosystem | Accepts anything | Moves without a diff |
| --- | --- | --- |
| npm, Yarn, pnpm, Bun | `*`, `latest`, `x`, `""`, `>=1.0` | `github:org/repo`, `git+https://…#main`, `https://…/x.tgz` |
| pip, Poetry, uv | bare names, `>=1.0`, Poetry `*` | `pkg @ git+https://…@main`, `{ git = "…", branch = "main" }` |
| Go | n/a (minimum versions) | n/a (pseudo-versions pin a commit) |
| Cargo | `"*"`, `">=1"` | `{ git = "…", branch = "main" }` |
| Bundler | no constraint, `>= 1.0` | `github:` or `git:` without `ref:`/`tag:` |
| Composer | `*`, `>=1.0` | `dev-main` |
| Maven | `[1.0,)`, `LATEST`, `RELEASE` | `-SNAPSHOT` |
| Gradle | `+`, `1.+`, `latest.release` | `-SNAPSHOT` |
| NuGet | `*`, `1.*` | floating versions |
| SwiftPM | `from: "0.1.0"` on a 0.x package (allows `0.2`, `0.3`, …) | `branch: "main"` |
| CocoaPods | no version | `:git` with `:branch` |

Caret on 0.x: npm `^0.3.1` is `>=0.3.1 <0.4.0`, Cargo `"0.3"` and Poetry `^0.3` are `>=0.3.0, <0.4.0`, and `^0.0.3` allows only `0.0.3`. Treat a 0.x minor bump as a major one.

## Overrides, install-time code and registries

| Ecosystem | Force a transitive version | Code that runs on install or build | Registry and source settings |
| --- | --- | --- | --- |
| npm | `overrides` | lifecycle scripts; lock shows `hasInstallScript` | `.npmrc` `registry=`, `@scope:registry=`, `//host/:_authToken=` |
| Yarn 2+ | `resolutions` | scripts unless `enableScripts: false`; `dependenciesMeta.<pkg>.built` | `.yarnrc.yml` `npmRegistryServer`, `npmScopes` |
| pnpm | `pnpm.overrides` | dependency scripts only for `onlyBuiltDependencies` (pnpm 10) | `.npmrc` |
| Bun | `overrides`, `resolutions` | dependency scripts only for `trustedDependencies` | `bunfig.toml` `[install]`, `.npmrc` |
| pip, uv | constraints files (`-c`), uv `override-dependencies` | sdist builds run `setup.py` or the build backend | `--index-url`, `--extra-index-url`, `pip.conf`, uv `[[tool.uv.index]]` |
| Poetry | add it as a direct dependency | build backend | `[[tool.poetry.source]]` with `priority` |
| Go | `replace`, `exclude` (main module only) | none at download; `go generate` is manual | `GOPROXY`, `GOPRIVATE`, `GONOSUMDB` |
| Cargo | `[patch.crates-io]` | `build.rs`, proc macros | `.cargo/config.toml` `[source]`, `[registries]` |
| Bundler | list the gem in the `Gemfile` | native extensions (`extconf.rb`) | `source` lines; scope private gems with `source "…" do` |
| Composer | root `require`, `conflict` | root `scripts` only; plugins need `allow-plugins` | `repositories` (`vcs`, `path`, `composer`) |
| Maven | `<dependencyManagement>`, `<exclusions>` | build plugins | `<repositories>`, `settings.xml` mirrors; HTTP blocked since 3.8.1 |
| Gradle | `resolutionStrategy.force`, `constraints {}` | build plugins | `repositories {}`; `allowInsecureProtocol` |
| NuGet | `VersionOverride` (central management) | MSBuild `.props`/`.targets` shipped in packages | `nuget.config` `packageSources`, `packageSourceMapping` |
| CocoaPods | none | podspec `prepare_command`, `script_phases` | `source` lines |

## Lockfile red flags, by example

```diff
# package-lock.json: same version, new integrity and a new host
   "node_modules/left-pad": {
     "version": "1.3.0",
-    "resolved": "https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz",
-    "integrity": "sha512-<hash A>"
+    "resolved": "https://npm.example-mirror.io/left-pad/-/left-pad-1.3.0.tgz",
+    "integrity": "sha512-<hash B>"
   },
```

```diff
# go.mod: a replace that only works on the author's machine
+replace github.com/acme/ledger => ../ledger
```

```diff
# requirements.txt: internal package plus an index that pip treats as equal to PyPI
+--extra-index-url https://pypi.internal.example.com/simple
+acme-telemetry==2.3.0
```
