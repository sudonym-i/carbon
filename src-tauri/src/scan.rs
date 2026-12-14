//! Listing an opened folder: its notes and subfolders, in one call instead of
//! one round trip to the webview per folder.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri_plugin_fs::FsExt;

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Listing {
  /// `.typ` files, relative to the folder, with `/` separators.
  pub files: Vec<String>,
  /// Every visible subfolder, including ones without notes.
  folders: Vec<String>,
}

/// Every `.typ` file and folder under `root`, skipping hidden entries and
/// `node_modules`. Symlinks are not followed. In no particular order: the
/// frontend sorts by the user's locale.
#[tauri::command(async)]
pub fn scan_folder(app: tauri::AppHandle, path: String) -> Result<Listing, String> {
  let scope = app.fs_scope();
  scan(Path::new(&path), &|p| scope.is_allowed(p))
}

pub fn scan(root: &Path, allowed: &dyn Fn(&Path) -> bool) -> Result<Listing, String> {
  let mut out = Listing::default();
  let mut todo: Vec<(PathBuf, String)> = vec![(root.to_path_buf(), String::new())];
  while let Some((dir, prefix)) = todo.pop() {
    if !allowed(&dir) {
      // A folder deleted while we walk is not a permission problem.
      if !prefix.is_empty() && !dir.exists() {
        continue;
      }
      return Err(if dir.exists() { format!("Carbon has no access to {}", dir.display()) } else { format!("Folder not found: {}", dir.display()) });
    }
    let entries = match std::fs::read_dir(&dir) {
      Ok(entries) => entries,
      Err(e) if e.kind() == ErrorKind::NotFound && !prefix.is_empty() => continue,
      Err(e) => return Err(format!("Could not read {}: {e}", dir.display())),
    };
    for entry in entries.flatten() {
      let Ok(name) = entry.file_name().into_string() else { continue };
      if name.starts_with('.') || name == "node_modules" {
        continue;
      }
      let Ok(kind) = entry.file_type() else { continue };
      if kind.is_dir() {
        let rel = format!("{prefix}{name}");
        todo.push((entry.path(), format!("{rel}/")));
        out.folders.push(rel);
      } else if kind.is_file() && name.ends_with(".typ") {
        out.files.push(format!("{prefix}{name}"));
      }
    }
  }
  Ok(out)
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("carbon-scan-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  fn sorted(mut l: Listing) -> Listing {
    l.files.sort();
    l.folders.sort();
    l
  }

  #[test]
  fn lists_notes_and_folders_but_nothing_hidden() {
    let root = temp("tree");
    for d in ["a/deep", "empty", ".carbon/out", "node_modules/x", "a/.git", "looks.typ"] {
      fs::create_dir_all(root.join(d)).unwrap();
    }
    for f in ["top.typ", "a/one.typ", "a/deep/two.typ", "a/pic.png", "a/UPPER.TYP", ".hidden.typ", ".carbon/out/x.typ", "node_modules/x/y.typ", "a/.git/z.typ"] {
      fs::write(root.join(f), "").unwrap();
    }
    let l = sorted(scan(&root, &|_| true).unwrap());
    assert_eq!(l.files, ["a/deep/two.typ", "a/one.typ", "top.typ"]);
    assert_eq!(l.folders, ["a", "a/deep", "empty", "looks.typ"]);
    fs::remove_dir_all(&root).unwrap();
  }

  #[cfg(unix)]
  #[test]
  fn does_not_follow_symlinks() {
    let root = temp("links");
    let outside = temp("links-outside");
    fs::write(outside.join("secret.typ"), "").unwrap();
    fs::write(root.join("real.typ"), "").unwrap();
    std::os::unix::fs::symlink(&outside, root.join("dir-link")).unwrap();
    std::os::unix::fs::symlink(root.join("real.typ"), root.join("file-link.typ")).unwrap();
    std::os::unix::fs::symlink(&root, root.join("loop")).unwrap();
    let l = scan(&root, &|_| true).unwrap();
    assert_eq!(l, Listing { files: vec!["real.typ".into()], folders: vec![] });
    fs::remove_dir_all(&root).unwrap();
    fs::remove_dir_all(&outside).unwrap();
  }

  #[test]
  fn refuses_folders_outside_the_scope_and_missing_ones() {
    let root = temp("scope");
    fs::create_dir_all(root.join("no")).unwrap();
    assert!(scan(&root, &|_| false).unwrap_err().contains("no access"));
    assert!(scan(&root, &|p| !p.ends_with("no")).unwrap_err().contains("no access"));
    assert!(scan(&root.join("gone"), &|_| false).unwrap_err().contains("not found"));
    assert!(scan(&root.join("gone"), &|_| true).is_err());
    fs::remove_dir_all(&root).unwrap();
  }
}
