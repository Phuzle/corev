// `bun run local`: builds corev and corev-enterprise for this machine and puts
// them in ~/.local/bin (or $COREV_INSTALL_DIR), so you can try them like a release.
import { $ } from "bun";
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dir = process.env.COREV_INSTALL_DIR || join(homedir(), ".local", "bin");
const sha = (await $`git -C ${root} rev-parse --short HEAD`.nothrow().text()).trim() || "local";
const version = `0.0.0-local+${sha}`;
const exe = process.platform === "win32" ? ".exe" : "";

mkdirSync(dir, { recursive: true });
for (const edition of ["personal", "enterprise"] as const) {
  // Each edition has its own page: the Personal one leaves out web/src/enterprise.
  await $`cd ${join(root, "web")} && bun run build`.env({ ...process.env, COREV_BUILD_EDITION: edition });
  await $`bun ${join(root, "scripts", "embed.ts")}`.env({ ...process.env, COREV_BUILD_EDITION: edition });
  const out = join(dir, (edition === "enterprise" ? "corev-enterprise" : "corev") + exe);
  await $`bun build ${join(root, "src", "main.ts")} --compile --minify ${"--env=COREV_BUILD_*"} --outfile ${out}`.env({
    ...process.env,
    COREV_BUILD_VERSION: version,
    COREV_BUILD_EDITION: edition,
    COREV_BUILD_YEAR: String(new Date().getFullYear()),
  });
  if (process.platform !== "win32") chmodSync(out, 0o755);
  console.log(`built ${out}`);
}
await $`bun ${join(root, "scripts", "embed.ts")}`.env({ ...process.env, COREV_BUILD_EDITION: "personal" });
console.log(`\ncorev ${version} is in ${dir}.${(process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":").includes(dir) ? "" : ` Add it to your PATH to run \`corev\`.`}`);
console.log("corev-enterprise needs COREV_MASTER_KEY (openssl rand -base64 32).");
