fn main() {
  // Made by scripts/app-assets.mjs for a release build; development does without.
  let packed = std::path::Path::new("compiler/compiler.wasm.br");
  if !packed.exists() {
    std::fs::create_dir_all("compiler").and_then(|_| std::fs::write(packed, [])).expect("could not create compiler/compiler.wasm.br");
  }
  tauri_build::build()
}
