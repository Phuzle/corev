---
name: dependencies
description: Reviews manifest, lockfile and registry changes for supply-chain and upgrade risk, such as typosquats and dependency confusion, loose ranges and branch pins, lockfile drift or tampering, install scripts, licences, unhandled major bumps and misplaced or leftover dependencies.
kind: review
paths: ["package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb", "requirements*.txt", "pyproject.toml", "poetry.lock", "uv.lock", "Pipfile", "Pipfile.lock", "setup.py", "go.mod", "go.sum", "Cargo.toml", "Cargo.lock", "Gemfile", "Gemfile.lock", "composer.json", "composer.lock", "pom.xml", "build.gradle", "build.gradle.kts", "gradle.lockfile", "libs.versions.toml", "*.csproj", "packages.lock.json", "Directory.Packages.props", "Package.swift", "Package.resolved", "Podfile", "Podfile.lock", ".npmrc", ".yarnrc.yml"]
agents: [security, infra]
default: auto
version: 1
---
Read the manifest and lockfile hunks together, then `search` the code for what the change adds, upgrades or removes. You can't see the registry: say what to verify (download counts, maintainers, release notes) instead of stating facts about a package you can't check.

## What to look for

1. **Package identity: typosquats, lookalikes and dependency confusion.**
   - A name one edit away from a popular package, or with a swapped separator, scope or suffix. Real malicious examples: `crossenv` (for `cross-env`), `jeIlyfish` with a capital I (for `jellyfish`), `python3-dateutil`, `colourama`. Compare against the name the code imports and the package's usual spelling.
   - An unscoped internal-looking name (`acme-auth`, `billing-client`) that isn't pinned to a private registry: anyone can publish it publicly with a higher version. pip `--extra-index-url` treats the public index as an equal and installs the highest version found; use `--index-url` to a proxy, uv's default `first-index` strategy, or Poetry `priority = "explicit"`. npm needs a scope mapped in `.npmrc` (`@acme:registry=…`); NuGet `packageSourceMapping`; Bundler scoped `source "…" do` blocks; Go `GOPRIVATE`.
   - A well-known package swapped for a fork or alias (`"npm:some-fork@1.0.0"`, a `replace` to a personal repository) with no reason given.
2. **Lockfile integrity.**
   - `resolved` or registry URLs pointing somewhere new: a local registry (`http://localhost:4873`), plain `http://`, an IP, a tarball on a personal host.
   - `integrity` (npm, pnpm), `checksum` (Yarn Berry, Cargo.lock), `go.sum` hashes or a `Package.resolved` `revision` that changed while the version did not. Public registries don't allow republishing a version, so this means tampering, a moved git tag or a different registry.
   - Lockfile churn with no manifest change and no stated reason: a regenerated lockfile hides hundreds of version changes in one diff.
   - Two lockfiles for one project (`package-lock.json` and `yarn.lock`), or a lock generated on macOS that lacks Linux optional packages (npm then fails in CI with "Cannot find module @rollup/rollup-linux-x64-gnu").
3. **Code that runs at install or build time.**
   - New `preinstall`, `install`, `postinstall` or `prepare` scripts in `package.json`; new lock entries with `"hasInstallScript": true`. Scripts that download and run binaries, `curl | sh`, or read tokens from the environment.
   - Opt-ins that let a dependency's scripts run: Bun `trustedDependencies`, pnpm `onlyBuiltDependencies`, Yarn `dependenciesMeta.<pkg>.built`, Composer `allow-plugins`.
   - `setup.py` doing network calls, subprocesses or writes outside the build; `build.rs` in a new git crate; CocoaPods `prepare_command`.
4. **Version specifiers that let anything in.**
   - `"*"`, `"latest"`, `""`, `>=1.2` with no upper bound, Gradle `+` and `latest.release`, NuGet `*`, Maven `[1.0,)`, `LATEST`, `RELEASE`, `-SNAPSHOT` in a release build, unpinned names in an application's `requirements.txt` with no lock.
   - Git or URL dependencies on a branch: `github:org/repo`, `git+https://…#main`, pip `pkg @ git+https://…@main`, Cargo `branch = "main"`, Bundler `github:` with no `ref:`, SwiftPM `branch:`, CocoaPods `:branch`. Builds change with no diff; pin a tag or commit.
   - 0.x semantics: `^0.3.1` (npm), `"0.3"` (Cargo) and `^0.3` (Poetry) all stop before `0.4.0`, because a 0.x minor release may break. Moving `^0.3` to `^0.4` is a major upgrade; `>=0.3` lets breaking releases in.
5. **Manifest and lockfile out of step.**
   - A dependency edit in the manifest with no lockfile hunk breaks frozen installs: `npm ci` ("can only install packages when your package.json and package-lock.json … are in sync"), `yarn install --immutable`, `pnpm install --frozen-lockfile`, `uv sync --locked`, `cargo build --locked`, Go's "missing go.sum entry".
   - Worse, a CI that runs `npm install` or `bundle install` without frozen mode resolves new versions silently on every build.
   - Lock entries for packages the manifest no longer lists, or a lock whose root section disagrees with the manifest (hand-edited lockfile).
   - Commands per ecosystem: [references/ecosystems.md](references/ecosystems.md).
6. **Major upgrades the code doesn't handle.** For each major bump, `search` for call sites of the APIs it removed or renamed.
   - Pydantic 2 (`.dict()` to `.model_dump()`, `@validator` to `@field_validator`, `orm_mode` to `from_attributes`), SQLAlchemy 2.0 (`engine.execute()` removed), React Router 6 (`Switch` to `Routes`, `useHistory` to `useNavigate`), ESLint 9 (flat config; `.eslintrc*` ignored), Express 5 (new path syntax, `req.param()` removed).
   - ESM-only majors (`chalk` 5, `node-fetch` 3, `got` 12) loaded with `require()` from CommonJS.
   - Go v2+ modules change the import path (`example.com/mod/v3`): a `go.mod` bump without new import paths upgrades nothing, or links both majors.
   - Raised floors (`engines.node`, `requires-python`, `rust-version`, a `go` line raised by `go get`) above what CI, base images or users run.
   - Peer conflicts silenced with `--legacy-peer-deps`, `--force` or `legacy-peer-deps=true` in `.npmrc`.
7. **Dependencies in the wrong section.**
   - Imported at runtime but declared in `devDependencies`, a Poetry or uv `dev` group, `requirements-dev.txt`, Gradle `testImplementation` or `compileOnly`, Maven `test` or `provided` scope: production installs (`npm ci --omit=dev`) fail with "Cannot find module" or `NoClassDefFoundError`.
   - `typescript`, `jest`, `eslint` or `@types/*` in `dependencies` of a service image or published library: larger installs, more attack surface.
   - A plugin or component library listing `react` (or another host that must be a singleton) in `dependencies` instead of `peerDependencies`: two copies, "Invalid hook call".
8. **Licences.** Flag against the project's policy; don't declare a violation.
   - GPL code shipped in something distributed (mobile or desktop app, SDK, CLI, on-prem image); AGPL-3.0 in a network service.
   - SSPL, BUSL (Akka 2.7+) or Commons Clause in a hosted product; `UNLICENSED` or no licence at all.
   - An upgrade that crosses a relicensing. `package-lock.json` and `composer.lock` entries often carry `license`.
9. **Deprecated, abandoned or duplicate packages in new code.**
   - `request`, `moment` (maintenance mode: `date-fns`, `luxon`, `dayjs`), `node-sass` (`sass`), `tslint`, `pycrypto` (`cryptography`), `github.com/dgrijalva/jwt-go` (`github.com/golang-jwt/jwt`), `github.com/pkg/errors` (archived), Log4j 1.x.
   - A second library for a job already covered (`axios` next to `ky`, `moment` next to `date-fns`), or a package for what the platform has (`uuid` vs `crypto.randomUUID()`, `node-fetch` on Node 18+).
   - A large new runtime dependency in a client bundle: ask whether something smaller would do.
10. **Overrides, patches and redirects.**
    - npm `overrides`, Yarn `resolutions`, `pnpm.overrides`, uv `override-dependencies`, Gradle `resolutionStrategy.force`, NuGet `VersionOverride` force a version the parent didn't ask for. Each needs a reason (an advisory id) and must not downgrade a patched version.
    - Go `replace` to a local path (`=> ../lib`) breaks every other checkout and CI; `replace` and `exclude` are ignored when the module is someone else's dependency. Cargo `[patch.crates-io]` with `path` or a git `branch`; npm `file:` and `link:`; Poetry `path` with `develop = true`; Bundler `path:`.
    - Transport: `registry=http://…`, `strict-ssl=false`, pip `--trusted-host`, Gradle `allowInsecureProtocol = true`, a Maven `<repository>` over HTTP. A literal `_authToken=` in `.npmrc` is a leaked secret (use `${NPM_TOKEN}`).
11. **Removed but still used.** A dependency deleted from the manifest that code still imports (`search` for `from "pkg"`, `require("pkg")`, `import pkg`, `use pkg::`), or a new import of a package that is only transitive: a phantom dependency that works until the parent drops it, and fails under pnpm or Yarn PnP.

## How to report

Say which install or build breaks, or what code an attacker would get to run, and on which path (developer machines, CI, production image, end users).

- **critical**: installs code you didn't mean to, or production can't start: a typosquat, an internal name resolvable from a public registry, lockfile URLs or hashes pointing somewhere unexpected, a committed registry token, a new install script that fetches and runs code, a runtime import moved to `devDependencies`.
- **major**: breaks CI or deploys, or changes behaviour unreviewed: manifest without lockfile, `*`, `latest` or branch pins in an application, a major bump with unhandled call sites, a local `replace` or `file:` path, an override that downgrades a fix, insecure registry transport, AGPL or GPL where the policy forbids it.
- **minor**: maintenance risk: a deprecated package in new code, a duplicate library, build tools in `dependencies`, an override with no recorded reason.
- **nit**: manifest key order or formatting, lockfile format churn. Skip.

Good finding:

> **critical** · `package.json:20`: `zod` moved from `dependencies` to `devDependencies`, but `src/routes/orders.ts` imports it to validate every request. The production image installs with `npm ci --omit=dev`, so the server exits at boot with "Cannot find module 'zod'". Move it back to `dependencies`.

Good suggestion:

```json
  "dependencies": {
    "express": "^4.21.2",
    "helmet": "^8.0.0",
    "pino": "^9.5.0",
    "zod": "^3.23.8"
  },
```

## Not a finding

- Lockfile churn the tool makes by itself: `lockfileVersion` bumps, reordering, `"peer": true` or `"dev": true` flags, `resolved` moving between `registry.npmjs.org` and `registry.yarnpkg.com` (both serve npm), `/go.mod` lines in `go.sum` after `go mod tidy`, `// indirect` markers, a Cargo.lock `version` bump.
- Integrity, checksum or hash changes on a line whose version changed too.
- Caret and tilde ranges in an application that commits its lockfile; ranges in a library's manifest (the consumer's lockfile pins them).
- Go `require` versions: they are minimums picked by minimal version selection, not ranges. Pseudo-versions (`v0.0.0-20240101120000-abcdef123456`) pin a commit.
- Routine Renovate or Dependabot patch and minor bumps with the lockfile updated, unless the release notes list a breaking change you can point at.
- Build-only packages in `devDependencies` of a frontend shipped as a static bundle.
- Permissive licences (MIT, Apache-2.0, BSD, ISC, 0BSD), and GPL tools used only at build or test time and not shipped.
- An override that cites an advisory and forces a version inside the parent's range.
- Claims about download counts, maintainers or CVEs you can't see in the change or the repo. Ask the author to check instead.

## References

- [references/ecosystems.md](references/ecosystems.md): lockfiles, frozen-install commands, risky specifiers, override and install-time hooks, and registry settings for each package manager.
