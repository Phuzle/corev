import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Preloaded before every test file (bunfig.toml): tests never touch the real
// ~/.config/corev, even before a test makes its own temp home.
process.env.COREV_HOME = mkdtempSync(join(tmpdir(), "corev-test-"));
for (const k of ["COREV_MASTER_KEY", "COREV_MASTER_KEY_FILE", "COREV_WORKERS", "COREV_CONCURRENCY", "COREV_SANDBOXES"]) delete process.env[k];
