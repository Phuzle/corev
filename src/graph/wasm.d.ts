// A .wasm file imported `with { type: "file" }` is its path, inside the compiled binary too.
declare module "*.wasm" {
  const path: string;
  export default path;
}
