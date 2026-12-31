import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { paths } from "../paths";

// The environment a tenant worker (and every git/gh/glab it runs) starts with.
// Nothing from the host's environment gets through except what's listed here, and
// every tool that keeps logins or config looks inside the tenant's own home. COREV_HOME
// stays out: the init message names the tenant's own folder, the only one a worker needs.

const PASS = [
  "PATH", "LANG", "LANGUAGE", "TZ", "TERM", "TMPDIR", "TEMP", "TMP",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "ALL_PROXY",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "GIT_SSL_CAINFO", "REQUESTS_CA_BUNDLE",
  // Windows needs these to start processes at all.
  "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "PATHEXT", "SystemDrive",
  // Build/dev flags corev itself reads.
  "COREV_DEV", "COREV_BUILD_EDITION",
  // Source checkouts only: a stand-in for Phuzle/corev-skills to publish to.
  "COREV_SKILLS_REPO",
];

/** Host credentials a Personal workspace may opt into ("use this computer's logins"). */
const HOST_CREDENTIAL_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_PROFILE", "OPENAI_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "GH_HOST", "GITLAB_TOKEN", "GL_TOKEN", "GITLAB_HOST", "SSH_AUTH_SOCK"];

export function tenantHome(tenant: string) {
  return join(paths.tenant(tenant), "home");
}

export function sandboxEnv(tenant: string, opts: { hostCredentials?: boolean; host?: NodeJS.ProcessEnv } = {}): Record<string, string> {
  const host = opts.host ?? process.env;
  const env: Record<string, string> = {};
  for (const k of PASS) if (host[k] !== undefined) env[k] = host[k]!;
  for (const k of Object.keys(host)) if (k.startsWith("LC_")) env[k] = host[k]!;

  const home = tenantHome(tenant);
  for (const d of [".config", ".cache", ".local/share", ".config/gh", ".config/glab-cli", ".config/anthropic"]) mkdirSync(join(home, d), { recursive: true, mode: 0o700 });
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, ".config"),
    LOCALAPPDATA: join(home, ".cache"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local/share"),
    GH_CONFIG_DIR: join(home, ".config/gh"),
    GLAB_CONFIG_DIR: join(home, ".config/glab-cli"),
    ANTHROPIC_CONFIG_DIR: join(home, ".config/anthropic"),
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    COREV_TENANT: tenant,
  });

  if (opts.hostCredentials) {
    // "Use this computer's logins": the real home folder, so gh/glab reach the
    // OS keychain (found through HOME on macOS) and git uses your own config.
    const realHome = host.HOME || homedir();
    for (const k of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "GH_CONFIG_DIR", "GLAB_CONFIG_DIR", "ANTHROPIC_CONFIG_DIR", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) delete env[k];
    env.HOME = realHome;
    for (const k of ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "GH_CONFIG_DIR", "GLAB_CONFIG_DIR", "ANTHROPIC_CONFIG_DIR", "GIT_SSH_COMMAND", ...HOST_CREDENTIAL_VARS]) {
      if (host[k] !== undefined) env[k] = host[k]!;
    }
    env.COREV_HOST_CREDENTIALS = "1";
  }
  return env;
}
