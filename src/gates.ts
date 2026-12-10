// Hooks a tenant worker installs so every subprocess and model call waits for a
// capacity slot (instance-wide, granted by the main process, and per tenant).
// Outside a worker (tests, CLI) they just run the call.

export type Gate = <T>(fn: () => Promise<T>) => Promise<T>;

const passthrough: Gate = (fn) => fn();

export const gates: { sandbox: Gate; model: Gate } = { sandbox: passthrough, model: passthrough };
