//! Renaming and moving notes and folders without ever replacing what has the
//! new name already. The system's plain rename does so without a word, and
//! looking first leaves a moment for another program to put something there.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use tauri_plugin_fs::FsExt;

/// Rename or move `from` to `to`, making the folders above it. Only within what
/// the user gave Carbon access to.
#[tauri::command(async)]
pub fn rename_item(app: tauri::AppHandle, from: PathBuf, to: PathBuf) -> Result<(), String> {
  let scope = app.fs_scope();
  for path in [&from, &to] {
    if !scope.is_allowed(path) {
      return Err(format!("Carbon has no access to {}", path.display()));
    }
  }
  rename(&from, &to).map_err(|e| match e.kind() {
    io::ErrorKind::AlreadyExists => format!("Something is already at {}", to.display()),
    _ => format!("Could not rename {}: {e}", from.display()),
  })
}

fn rename(from: &Path, to: &Path) -> io::Result<()> {
  // The same entry, named in another case.
  if is_same(from, to) {
    return fs::rename(from, to);
  }
  if let Some(dir) = to.parent() {
    fs::create_dir_all(dir)?;
  }
  match rename_new(from, to) {
    // Not every file system can do both at once (network drives, exFAT).
    Err(e) if cannot(&e) => {
      if to.symlink_metadata().is_ok() {
        return Err(io::ErrorKind::AlreadyExists.into());
      }
      fs::rename(from, to)
    }
    result => result,
  }
}

#[cfg(unix)]
fn is_same(a: &Path, b: &Path) -> bool {
  use std::os::unix::fs::MetadataExt;
  // Not through links: they are what is renamed. Two names of one file are two entries.
  match (a.symlink_metadata(), b.symlink_metadata()) {
    (Ok(x), Ok(y)) => (x.dev(), x.ino()) == (y.dev(), y.ino()) && (x.is_dir() || x.nlink() == 1),
    _ => false,
  }
}

#[cfg(not(unix))]
fn is_same(a: &Path, b: &Path) -> bool {
  matches!((a.canonicalize(), b.canonicalize()), (Ok(x), Ok(y)) if x == y)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
  use std::ffi::CString;
  use std::os::unix::ffi::OsStrExt;
  let from = CString::new(from.as_os_str().as_bytes())?;
  let to = CString::new(to.as_os_str().as_bytes())?;
  // SAFETY: both are valid C strings.
  #[cfg(target_os = "macos")]
  let failed = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } != 0;
  // SAFETY: as above.
  #[cfg(target_os = "linux")]
  let failed = unsafe { libc::renameat2(libc::AT_FDCWD, from.as_ptr(), libc::AT_FDCWD, to.as_ptr(), libc::RENAME_NOREPLACE) } != 0;
  if failed { Err(io::Error::last_os_error()) } else { Ok(()) }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn rename_new(_from: &Path, _to: &Path) -> io::Result<()> {
  Err(io::ErrorKind::Unsupported.into())
}

fn cannot(e: &io::Error) -> bool {
  #[cfg(unix)]
  if e.raw_os_error() == Some(libc::EINVAL) || e.raw_os_error() == Some(libc::ENOTSUP) {
    return true;
  }
  e.kind() == io::ErrorKind::Unsupported
}

#[cfg(test)]
mod tests {
  use super::*;

  fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("carbon-rename-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  #[test]
  fn moves_into_new_folders_and_never_replaces() {
    let dir = temp("move");
    let (a, b) = (dir.join("a.typ"), dir.join("b.typ"));
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();
    assert_eq!(rename(&a, &b).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    assert_eq!((fs::read(&a).unwrap(), fs::read(&b).unwrap()), (b"a".to_vec(), b"b".to_vec()));
    rename(&a, &dir.join("new/deep/a.typ")).unwrap();
    assert_eq!(fs::read(dir.join("new/deep/a.typ")).unwrap(), b"a");
    // Folders, empty ones too: the system would replace those.
    fs::create_dir(dir.join("empty")).unwrap();
    assert_eq!(rename(&dir.join("new"), &dir.join("empty")).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    rename(&dir.join("new"), &dir.join("moved")).unwrap();
    assert!(dir.join("moved/deep/a.typ").exists());
    assert_eq!(rename(&dir.join("gone"), &dir.join("x")).unwrap_err().kind(), io::ErrorKind::NotFound);
    fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn names_that_differ_in_case_or_accents_only() {
    let dir = temp("case");
    let names = || {
      let mut all: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
      all.sort();
      all
    };
    fs::write(dir.join("a.typ"), "a").unwrap();
    rename(&dir.join("a.typ"), &dir.join("A.typ")).unwrap();
    assert_eq!(names(), ["A.typ"]);
    fs::write(dir.join("cafe\u{301}.typ"), "nfd").unwrap();
    // Where the disk takes them for the same name, it is taken.
    if dir.join("CAF\u{c9}.typ").exists() {
      assert_eq!(rename(&dir.join("A.typ"), &dir.join("CAF\u{c9}.typ")).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
      assert_eq!(fs::read(dir.join("cafe\u{301}.typ")).unwrap(), b"nfd");
    }
    fs::remove_dir_all(&dir).unwrap();
  }
}
