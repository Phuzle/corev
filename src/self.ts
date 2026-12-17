import { statSync } from "node:fs";
import { homedir } from "node:os";
import { HttpError } from "./exec";

const isCompiled = () => Bun.main.startsWith("/$bunfs/") || /^[A-Z]:[\\/]~BUN[\\/]/i.test(Bun.main);

/** How to start this same program again: the compiled binary, or bun + this file. */
export function selfCommand(): string[] {
  return isCompiled() ? [process.execPath] : [process.execPath, Bun.main];
}

function stamp(path: string): string {
  try {
    const s = statSync(path);
    return `${s.ino}:${s.size}:${s.mtimeMs}`;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

/**
 * Returns a check that throws 503 once the file at `path` is no longer the one seen now.
 * Workers start from the binary on disk, so after an upgrade replaces it a running server
 * would start workers of another version.
 */
export function binaryGuard(path: string): () => void {
  const first = stamp(path);
  return () => {
    if (stamp(path) !== first) throw new HttpError(503, "corev's binary changed since this server started, probably an upgrade: run corev down, then corev, to start the new version");
  };
}

/** The guard for this process's own binary; none when running from source. */
export const selfBinaryGuard = (): (() => void) | null => (isCompiled() ? binaryGuard(process.execPath) : null);

/** The real user's home, also inside a tenant worker (whose HOME is its sandbox). */
export function userHome(): string {
  return process.env.COREV_USER_HOME || homedir();
}
