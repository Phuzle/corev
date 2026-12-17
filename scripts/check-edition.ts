// Keeps Enterprise code out of the Personal edition. src/enterprise/** and web/src/enterprise/** are under
// PolyForm Noncommercial; the Personal binary and page are FSL-1.1-ALv2 and must not contain them.
// Core reaches Enterprise code only through src/edition-ext.ts and web/src/app/edition.ts.
//
//   bun scripts/check-edition.ts                         build the server bundle and the page of each edition
//   bun scripts/check-edition.ts --release dist/release  also check the archives scripts/release-build.sh made
//
// Personal must have no module under src/enterprise or web/src/enterprise (read from the source maps) and
// none of MARKERS. Enterprise must have both, so the check can't pass by finding nothing.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

type Edition = "personal" | "enterprise";

/** Strings found only in Enterprise code, in the server bundle and in the page. */
const SERVER_MARKERS = ["one-time setup link", "only auth.* alerts are raised this way"];
const PAGE_MARKERS = ["one-time setup link", "their API tokens are revoked"];
const MARKERS = [...new Set([...SERVER_MARKERS, ...PAGE_MARKERS])];
const ENTERPRISE_MODULE = /(^|[\\/])src[\\/]enterprise[\\/]/;

const root = join(import.meta.dir, "..");
const tmp = mkdtempSync(join(tmpdir(), "corev-edition-"));
const problems: string[] = [];

function run(cmd: string[], cwd: string, edition: Edition) {
  const r = Bun.spawnSync(cmd, { cwd, env: { ...process.env, COREV_BUILD_EDITION: edition, COREV_BUILD_VERSION: "0.0.0-check" }, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed:\n${r.stdout}${r.stderr}`);
}

function files(dir: string, ext: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(ext))
    .map((f) => join(dir, f));
}

/** Checks one bundle folder: the modules its source maps name, and the markers in its .js files. */
function inspect(what: string, edition: Edition, dir: string, markers: string[]) {
  const sources = files(dir, ".map").flatMap((m) => (JSON.parse(readFileSync(m, "utf8")) as { sources: string[] }).sources.map((s) => relative(root, resolve(dirname(m), s))));
  if (!sources.length) throw new Error(`${what}: no source maps in ${dir}`);
  const ent = [...new Set(sources.filter((s) => ENTERPRISE_MODULE.test(s)))];
  const js = files(dir, ".js").map((f) => readFileSync(f, "utf8")).join("\n");
  const found = markers.filter((m) => js.includes(m));
  if (edition === "personal") {
    if (ent.length) problems.push(`${what} bundles Enterprise modules:\n  ${ent.slice(0, 20).join("\n  ")}`);
    if (found.length) problems.push(`${what} contains Enterprise-only text: ${found.map((m) => JSON.stringify(m)).join(", ")}`);
  } else {
    if (!ent.length) problems.push(`${what} bundles no Enterprise module: is the check still looking in the right place?`);
    if (found.length < markers.length) problems.push(`${what} lacks ${markers.filter((m) => !found.includes(m)).map((m) => JSON.stringify(m)).join(", ")}: update MARKERS`);
  }
  console.log(`${what}: ${ent.length} Enterprise module(s), ${found.length}/${markers.length} marker(s)`);
}

function server(edition: Edition) {
  const out = join(tmp, `server-${edition}`);
  // As scripts/release-build.sh builds it, without --compile.
  run(["bun", "build", "src/main.ts", "--target=bun", "--minify", "--env=COREV_BUILD_*", "--sourcemap=external", "--outdir", out], root, edition);
  inspect(`${edition} server`, edition, out, SERVER_MARKERS);
}

function page(edition: Edition) {
  const out = join(tmp, `web-${edition}`);
  run(["bunx", "vite", "build", "--outDir", out, "--emptyOutDir", "--sourcemap", "--logLevel=error"], join(root, "web"), edition);
  inspect(`${edition} page`, edition, out, PAGE_MARKERS);
}

/** The archives from scripts/release-build.sh: each binary, page included, against every marker. */
function release(dir: string) {
  const archives = readdirSync(dir).filter((f) => /^corev(-enterprise)?_.+\.(tar\.gz|zip)$/.test(f));
  if (!archives.length) throw new Error(`no corev archives in ${dir}`);
  for (const a of archives) {
    const edition: Edition = a.startsWith("corev-enterprise_") ? "enterprise" : "personal";
    const exe = (edition === "enterprise" ? "corev-enterprise" : "corev") + (a.endsWith(".zip") ? ".exe" : "");
    const p = join(dir, a);
    const r = Bun.spawnSync(a.endsWith(".zip") ? ["unzip", "-p", p, exe] : ["tar", "-xzOf", p, exe], { stdout: "pipe", stderr: "pipe", maxBuffer: 1 << 30 });
    if (r.exitCode !== 0 || !r.stdout.length) throw new Error(`can't read ${exe} from ${a}: ${r.stderr}`);
    const found = MARKERS.filter((m) => r.stdout.includes(m));
    if (edition === "personal" && found.length) problems.push(`${a} contains Enterprise-only text: ${found.map((m) => JSON.stringify(m)).join(", ")}`);
    if (edition === "enterprise" && found.length < MARKERS.length) problems.push(`${a} lacks ${MARKERS.filter((m) => !found.includes(m)).map((m) => JSON.stringify(m)).join(", ")}`);
    console.log(`${relative(root, p)}: ${found.length}/${MARKERS.length} marker(s)`);
  }
}

try {
  for (const e of ["personal", "enterprise"] as const) {
    server(e);
    page(e);
  }
  const i = process.argv.indexOf("--release");
  if (i > 0) release(process.argv[i + 1] ?? "dist/release");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`\nEnterprise code reaches the Personal edition (core may reach it only through src/edition-ext.ts and web/src/app/edition.ts):\n\n${problems.join("\n\n")}`);
  process.exit(1);
}
console.log("ok: the Personal edition has no Enterprise code");
