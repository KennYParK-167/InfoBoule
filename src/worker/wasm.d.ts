/** Wrangler importe les fichiers `.wasm` comme des modules WebAssembly compilés. */
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
