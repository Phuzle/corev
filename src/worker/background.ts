// Background duties of a tenant worker: polling repos for triggers, a chat bot's socket.
// While any is held, main keeps the worker running (no idle stop) and starts it again
// after a restart or an eviction, so the duty doesn't silently end after 15 idle minutes.

const reasons = new Set<string>();
let sender: ((reasons: string[]) => void) | null = null;

/** Called once by the worker's startup: how to tell main. Sends the current set. */
export function setBackgroundSender(fn: (reasons: string[]) => void) {
  sender = fn;
  fn([...reasons]);
}

/** Holds (`on`) or lets go of a named duty, e.g. "triggers.poll" or "chat:slack:<id>". */
export function holdBackground(reason: string, on: boolean) {
  if (reasons.has(reason) === on) return;
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  sender?.([...reasons]);
}

export const backgroundReasons = () => [...reasons];
