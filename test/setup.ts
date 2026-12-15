import { setDefaultTimeout } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Preloaded before every test file (bunfig.toml): tests never touch the real
// ~/.config/corev, even before a test makes its own temp home.
process.env.COREV_HOME = mkdtempSync(join(tmpdir(), "corev-test-"));
for (const k of ["COREV_MASTER_KEY", "COREV_MASTER_KEY_FILE", "COREV_WORKERS", "COREV_CONCURRENCY", "COREV_SANDBOXES"]) delete process.env[k];

// Many suites start real worker processes in their hooks, and a Bun process takes about a
// second to start on a Windows runner (more when it's busy), against ~0.2s elsewhere. Give
// tests and hooks there the headroom the 5s default leaves on macOS and Linux.
if (process.platform === "win32") setDefaultTimeout(15_000);
