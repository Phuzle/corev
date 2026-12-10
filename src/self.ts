import { homedir } from "node:os";

/** How to start this same program again: the compiled binary, or bun + this file. */
export function selfCommand(): string[] {
  const compiled = Bun.main.startsWith("/$bunfs/") || /^[A-Z]:[\\/]~BUN[\\/]/i.test(Bun.main);
  return compiled ? [process.execPath] : [process.execPath, Bun.main];
}

/** The real user's home, also inside a tenant worker (whose HOME is its sandbox). */
export function userHome(): string {
  return process.env.COREV_USER_HOME || homedir();
}
