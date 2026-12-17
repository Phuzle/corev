// Prints every worker method name, one per line. Run in its own process (with a fresh
// COREV_HOME) because building the handlers wires tenant state.
await (await import("../../src/edition-ext")).loadEdition();
const { handlers } = await import("../../src/worker/handlers");
console.log(Object.keys(handlers()).sort().join("\n"));
export {};
