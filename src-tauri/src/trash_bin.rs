//! Deleting notes and folders by moving them to the system trash, from where
//! the user can put them back.

use std::path::{Path, PathBuf};

use tauri_plugin_fs::FsExt;

/// Move a note or folder to the trash. Only what the user already gave Carbon
/// access to. Never deletes for good: where there is no trash (some network
/// drives), this fails and the item stays.
#[tauri::command(async)]
pub fn trash_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
  let path = PathBuf::from(path);
  let scope = app.fs_scope();
  check(&path, |p| scope.is_allowed(p))?;
  move_to_trash(&path).map_err(|e| format!("Could not move it to the trash: {e}"))
}

fn check(path: &Path, allowed: impl Fn(&Path) -> bool) -> Result<(), String> {
  if !allowed(path) {
    return Err(format!("Carbon has no access to {}", path.display()));
  }
  // Not `exists`, which is false for a dangling link.
  if path.symlink_metadata().is_err() {
    return Err(format!("No longer there: {}", path.display()));
  }
  Ok(())
}

#[cfg(target_os = "macos")]
fn move_to_trash(path: &Path) -> Result<(), trash::Error> {
  use trash::macos::{DeleteMethod, TrashContextExtMacos};
  let mut ctx = trash::TrashContext::new();
  // The default asks Finder to do it, which needs the user's permission to control Finder.
  ctx.set_delete_method(DeleteMethod::NsFileManager);
  ctx.delete(path)
}

#[cfg(not(target_os = "macos"))]
fn move_to_trash(path: &Path) -> Result<(), trash::Error> {
  trash::delete(path)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn refuses_what_carbon_has_no_access_to() {
    let file = std::env::temp_dir().join(format!("carbon-trash-{}.typ", std::process::id()));
    std::fs::write(&file, "= A").unwrap();
    assert!(check(&file, |_| false).unwrap_err().contains("no access"));
    assert!(check(&file, |p| p == file).is_ok());
    std::fs::remove_file(&file).unwrap();
    assert!(check(&file, |_| true).unwrap_err().contains("No longer there"));
  }

  /// Leaves a small file in the real trash, so only on request:
  /// `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored`
  #[test]
  #[ignore]
  fn moves_a_folder_to_the_real_trash() {
    let dir = std::env::temp_dir().join(format!("carbon-trash-test-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("a.typ"), "= A").unwrap();
    move_to_trash(&dir).unwrap();
    assert!(!dir.exists());
  }
}
