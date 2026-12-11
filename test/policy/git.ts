import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BEGIN_RSA, END_RSA, generator } from "./corpus";

function git(dir: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", "-c", "core.quotePath=true", "-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd: dir,
    // The user's own git config (diff.noprefix, color…) must not change the output.
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", HOME: dir },
  });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

function write(dir: string, path: string, content: string | Uint8Array) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

/**
 * A diff made by git itself from a small repo with secrets in it: modified code,
 * a rename with changes, a pure rename out of a never-send name, binary files,
 * a mode-only change, a quoted non-ASCII name and a file without a final newline.
 */
export function fixtureDiff() {
  const g = generator(0xd1ff);
  const s = {
    oldToken: "gh" + "p_" + g.alnum(36),
    newToken: "gh" + "p_" + g.alnum(36),
    serviceToken: "gh" + "p_" + g.alnum(36),
    oldPassword: g.alnum(14),
    newPassword: g.alnum(14),
    envPassword: g.alnum(20),
    keyBody: g.pemBody(6),
    pemFileBody: g.pemBody(4),
    prodSecret: g.alnum(32),
    stagingSecret: g.alnum(32),
  };
  const dir = mkdtempSync(join(tmpdir(), "corev-policy-git-"));
  try {
    git(dir, "init", "-q");
    // Indented, so git picks the SERVICE_TOKEN line as the hunk header's context.
    const filler = Array.from({ length: 20 }, (_, i) => `  const line${i} = ${i};`);
    write(dir, "src/app.ts", [`export const SERVICE_TOKEN = "${s.serviceToken}";`, ...filler, `const old = "${s.oldToken}";`, "export {};", ""].join("\n"));
    write(dir, "config/settings.yaml", ["server:", "  port: 8080", "  host: 0.0.0.0", "database:", "  user: app", `  password: ${s.oldPassword}`, "  pool: 5", "logging:", "  level: info", ""].join("\n"));
    write(dir, ".env", `DB_PASSWORD=${s.envPassword}\nPORT=3000\n`);
    write(dir, ".env.staging", `STAGING_SECRET=${s.stagingSecret}\n`);
    write(dir, "secrets/prod.json", `{"secret": "${s.prodSecret}"}\n`);
    write(dir, "scripts/id_rsa_helper.sh", "#!/bin/sh\necho hi\n");
    write(dir, "assets/logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 0, 4]));
    write(dir, "README.md", "# app\n\nRun it.");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");

    write(dir, "src/app.ts", [`export const SERVICE_TOKEN = "${s.serviceToken}";`, ...filler.slice(0, 19), "  const line19 = 190;", `const fresh = "${s.newToken}";`, "const key = `" + BEGIN_RSA, ...s.keyBody, END_RSA + "`;", "export {};", ""].join("\n"));
    rmSync(join(dir, "config/settings.yaml"));
    write(dir, "config/app.yaml", ["server:", "  port: 8080", "  host: 0.0.0.0", "database:", "  user: app", `  password: ${s.newPassword}`, "  pool: 5", "logging:", "  level: info", ""].join("\n"));
    write(dir, ".env", `DB_PASSWORD=${s.envPassword}x\nPORT=3000\n`);
    renameSync(join(dir, ".env.staging"), join(dir, "staging.txt"));
    write(dir, "secrets/prod.json", `{"secret": "${s.prodSecret}y"}\n`);
    chmodSync(join(dir, "scripts/id_rsa_helper.sh"), 0o755);
    write(dir, "assets/logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9, 0, 4]));
    write(dir, "README.md", "# app\n\nRun it with bun.");
    write(dir, "certs/server.pem", [BEGIN_RSA, ...s.pemFileBody, END_RSA, ""].join("\n"));
    write(dir, "docs/clé.pem", "not really a key\n");
    write(dir, "keys/deploy.p12", new Uint8Array([0x30, 0x82, 0, 1, 2]));
    git(dir, "add", "-A");
    // Windows has no exec bit: set the mode in the index so every OS sees the same change.
    git(dir, "update-index", "--chmod=+x", "scripts/id_rsa_helper.sh");
    const diff = git(dir, "diff", "--cached", "-M", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "HEAD");
    return { diff, secrets: s };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
