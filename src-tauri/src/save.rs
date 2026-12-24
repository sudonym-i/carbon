//! Writing notes so that a crash or power cut midway leaves the old version or
//! the new one, never part of one: the text goes to a file next to the note,
//! which then takes the note's place.

use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::ipc::{InvokeBody, Request};

use crate::access;

/// Write the body (the file's bytes) to the path in the `path` header (percent-encoded).
/// With a `new` header, only if nothing is there.
#[tauri::command]
pub async fn write_note<R: tauri::Runtime>(app: tauri::AppHandle<R>, request: Request<'_>) -> Result<(), String> {
  let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected the file's bytes".into()) };
  let path = request.headers().get("path").ok_or("No path given")?;
  let path = percent_encoding::percent_decode(path.as_bytes()).decode_utf8().map_err(|e| e.to_string())?;
  let path = PathBuf::from(path.as_ref());
  access::check(&app, &path)?;
  let bytes = bytes.clone();
  let write = if request.headers().contains_key("new") { create } else { write };
  // Waiting for the disk must not hold up other commands.
  tauri::async_runtime::spawn_blocking(move || write(&path, &bytes).map_err(|e| format!("Could not write {}: {e}", path.display())))
    .await
    .map_err(|e| e.to_string())?
}

/// Write a file that must not be there yet. Leaves none behind when that fails.
fn create(path: &Path, bytes: &[u8]) -> io::Result<()> {
  let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
  let result = file.write_all(bytes).and_then(|()| file.sync_all());
  drop(file);
  if result.is_err() {
    let _ = fs::remove_file(path);
  }
  result
}

fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
  // A link stays one: what it points to is replaced.
  let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
  let old = match fs::metadata(&target) {
    Ok(m) => Some(m),
    Err(e) if e.kind() == io::ErrorKind::NotFound => None,
    Err(e) => return Err(e),
  };
  if old.is_some() {
    // Replacing would get around a file being read-only.
    OpenOptions::new().write(true).open(&target)?;
  }
  match (replace(&target, old.as_ref(), bytes), old) {
    // Not possible here (a folder that takes no new files, a file with other
    // names or another owner, one held open on Windows): write into the file.
    (Err(e), Some(_)) if !no_room(&e) => overwrite(&target, bytes),
    (result, _) => result,
  }
}

/// The disk cannot take the text, wherever it goes. Writing into the note
/// would then only destroy the version that is there.
fn no_room(e: &io::Error) -> bool {
  use io::ErrorKind::{FileTooLarge, QuotaExceeded, StorageFull, WriteZero};
  #[cfg(unix)]
  if e.raw_os_error() == Some(libc::EIO) {
    return true;
  }
  matches!(e.kind(), StorageFull | QuotaExceeded | FileTooLarge | WriteZero)
}

/// Write into the file itself. When that fails midway, put the old text back:
/// the room it took is not given up before the new one is written.
fn overwrite(target: &Path, bytes: &[u8]) -> io::Result<()> {
  let old = fs::read(target)?;
  let mut file = OpenOptions::new().write(true).open(target)?;
  let mut put = |bytes: &[u8]| {
    file.seek(SeekFrom::Start(0))?;
    file.write_all(bytes)?;
    file.set_len(bytes.len() as u64)?;
    file.sync_all()
  };
  put(bytes).inspect_err(|_| {
    let _ = put(&old);
  })
}

/// Removes the temporary file unless it took the note's place.
struct Temp(PathBuf);
impl Drop for Temp {
  fn drop(&mut self) {
    let _ = fs::remove_file(&self.0);
  }
}

fn replace(target: &Path, old: Option<&Metadata>, bytes: &[u8]) -> io::Result<()> {
  static NEXT: AtomicU32 = AtomicU32::new(0);
  let dir = target.parent().ok_or(io::ErrorKind::InvalidInput)?;
  // Hidden, so neither the file tree nor the watcher takes notice.
  let name = format!(".carbon-{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
  let path = dir.join(name);
  let mut file = OpenOptions::new().write(true).create_new(true).open(&path)?;
  let temp = Temp(path);
  if let Some(old) = old {
    keep_metadata(target, old, &temp.0, &file)?;
  }
  file.write_all(bytes)?;
  file.sync_all()?;
  drop(file);
  fs::rename(&temp.0, target)
}

/// Give the new file what the old one had besides its text. An error when it cannot have all of it.
#[cfg(unix)]
fn keep_metadata(target: &Path, old: &Metadata, temp: &Path, file: &File) -> io::Result<()> {
  use std::os::unix::fs::MetadataExt;
  if old.nlink() > 1 {
    return Err(io::Error::other("the file has other names"));
  }
  copy_metadata(target, old, temp, file)?;
  let new = file.metadata()?;
  if (new.uid(), new.gid(), new.mode()) != (old.uid(), old.gid(), old.mode()) {
    return Err(io::Error::other("the file belongs to someone else"));
  }
  Ok(())
}

/// With Finder's tags and comments, access lists and the creation date.
#[cfg(target_os = "macos")]
fn copy_metadata(target: &Path, old: &Metadata, temp: &Path, file: &File) -> io::Result<()> {
  use std::ffi::CString;
  use std::os::macos::fs::FileTimesExt;
  use std::os::unix::ffi::OsStrExt;
  let from = CString::new(target.as_os_str().as_bytes())?;
  let to = CString::new(temp.as_os_str().as_bytes())?;
  // SAFETY: both are valid C strings, and no state is passed.
  if unsafe { libc::copyfile(from.as_ptr(), to.as_ptr(), std::ptr::null_mut(), libc::COPYFILE_METADATA) } != 0 {
    return Err(io::Error::last_os_error());
  }
  if let Ok(created) = old.created() {
    file.set_times(fs::FileTimes::new().set_created(created))?;
  }
  Ok(())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn copy_metadata(_target: &Path, old: &Metadata, _temp: &Path, file: &File) -> io::Result<()> {
  file.set_permissions(old.permissions())
}

#[cfg(not(unix))]
fn keep_metadata(_target: &Path, _old: &Metadata, _temp: &Path, _file: &File) -> io::Result<()> {
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("carbon-save-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  #[test]
  fn creates_and_replaces_and_leaves_nothing_behind() {
    let dir = temp("replace");
    let note = dir.join("a.typ");
    write(&note, b"a longer first version").unwrap();
    write(&note, b"second").unwrap();
    assert_eq!(fs::read(&note).unwrap(), b"second");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    // The frontend makes the folder when this fails.
    assert_eq!(write(&dir.join("gone/a.typ"), b"x").unwrap_err().kind(), io::ErrorKind::NotFound);
    fs::remove_dir_all(&dir).unwrap();
  }

  #[cfg(unix)]
  #[test]
  fn keeps_links_permissions_and_read_only_files() {
    use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
    let dir = temp("links");
    let note = dir.join("a.typ");
    fs::write(&note, "old").unwrap();
    fs::set_permissions(&note, fs::Permissions::from_mode(0o640)).unwrap();
    symlink(&note, dir.join("link.typ")).unwrap();
    write(&dir.join("link.typ"), b"through the link").unwrap();
    assert!(fs::symlink_metadata(dir.join("link.typ")).unwrap().is_symlink());
    assert_eq!(fs::read(&note).unwrap(), b"through the link");
    assert_eq!(fs::metadata(&note).unwrap().mode() & 0o777, 0o640);

    fs::hard_link(&note, dir.join("twin.typ")).unwrap();
    write(&note, b"both").unwrap();
    assert_eq!(fs::read(dir.join("twin.typ")).unwrap(), b"both");

    fs::set_permissions(&note, fs::Permissions::from_mode(0o440)).unwrap();
    assert!(write(&note, b"no").is_err());
    assert_eq!(fs::read(&note).unwrap(), b"both");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 3);
    fs::remove_dir_all(&dir).unwrap();
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn keeps_finder_tags_and_the_creation_date_but_not_the_old_modification_date() {
    use std::process::Command;
    let dir = temp("tags");
    let note = dir.join("a.typ");
    fs::write(&note, "old").unwrap();
    assert!(Command::new("xattr").args(["-w", "carbon.test", "kept"]).arg(&note).status().unwrap().success());
    let before = fs::metadata(&note).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    write(&note, b"new").unwrap();
    let after = fs::metadata(&note).unwrap();
    assert_eq!(after.created().unwrap(), before.created().unwrap());
    assert!(after.modified().unwrap() > before.modified().unwrap());
    let tag = Command::new("xattr").args(["-p", "carbon.test"]).arg(&note).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&tag.stdout).trim(), "kept");
    fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn a_full_disk_is_no_reason_to_write_into_the_note() {
    for kind in [io::ErrorKind::StorageFull, io::ErrorKind::QuotaExceeded, io::ErrorKind::FileTooLarge] {
      assert!(no_room(&kind.into()), "{kind}");
    }
    #[cfg(unix)]
    for code in [libc::ENOSPC, libc::EDQUOT, libc::EIO] {
      assert!(no_room(&io::Error::from_raw_os_error(code)), "{code}");
    }
    for kind in [io::ErrorKind::PermissionDenied, io::ErrorKind::ReadOnlyFilesystem, io::ErrorKind::Other] {
      assert!(!no_room(&kind.into()), "{kind}");
    }
  }

  #[test]
  fn a_new_note_replaces_nothing() {
    let dir = temp("new");
    let note = dir.join("a.typ");
    create(&note, b"first").unwrap();
    assert_eq!(create(&note, b"second").unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    assert_eq!(fs::read(&note).unwrap(), b"first");
    fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn writing_into_the_file_fits_it_to_the_text() {
    let dir = temp("into");
    let note = dir.join("a.typ");
    fs::write(&note, "a longer first version").unwrap();
    overwrite(&note, b"short").unwrap();
    assert_eq!(fs::read(&note).unwrap(), b"short");
    overwrite(&note, b"longer again").unwrap();
    assert_eq!(fs::read(&note).unwrap(), b"longer again");
    fs::remove_dir_all(&dir).unwrap();
  }

  const SAVING: &str = "CARBON_TEST_SAVING";
  /// One version of a note: large, so that a kill hits every stage of a save.
  fn version(n: usize) -> Vec<u8> {
    vec![b'a' + (n % 26) as u8; 2_000_000 + n % 26]
  }

  /// Not a test by itself: the program that `killed_at_any_moment_leaves_a_whole_note` kills.
  #[test]
  #[ignore = "started by another test"]
  fn saves_until_killed() {
    let Some(note) = std::env::var_os(SAVING) else { return };
    for n in 1.. {
      write(Path::new(&note), &version(n)).unwrap();
    }
  }

  #[cfg(unix)]
  #[test]
  fn killed_at_any_moment_leaves_a_whole_note() {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let dir = temp("killed");
    let note = dir.join("a.typ");
    write(&note, &version(0)).unwrap();
    let mut versions = std::collections::HashSet::new();
    let mut midway = 0;
    for round in 0..40 {
      let before = fs::read(&note).unwrap();
      let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "save::tests::saves_until_killed", "--ignored"])
        .env(SAVING, &note)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
      let end = Instant::now() + Duration::from_secs(10);
      while fs::metadata(&note).unwrap().len() == before.len() as u64 && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(1));
      }
      std::thread::sleep(Duration::from_micros(round * 370));
      child.kill().unwrap();
      child.wait().unwrap();
      let now = fs::read(&note).unwrap();
      let n = usize::from(now[0] - b'a');
      assert!(now == version(n), "round {round}: {} bytes, starts with {:?}", now.len(), now[0] as char);
      versions.insert(n);
      for left in fs::read_dir(&dir).unwrap().flatten().filter(|e| e.path() != note) {
        midway += 1;
        fs::remove_file(left.path()).unwrap();
      }
    }
    fs::remove_dir_all(&dir).unwrap();
    // Otherwise this tested nothing.
    assert!(versions.len() > 1 && midway > 5, "{} versions, {midway} saves cut short", versions.len());
  }

  /// A small disk of its own, filled up.
  #[cfg(target_os = "macos")]
  #[test]
  fn a_full_disk_keeps_the_old_version() {
    use std::process::{Command, Stdio};
    let dir = temp("full");
    let (image, disk) = (dir.join("small.dmg"), dir.join("disk"));
    let hdiutil = |args: &[&str]| assert!(Command::new("hdiutil").args(args).stdout(Stdio::null()).status().unwrap().success(), "{args:?}");
    hdiutil(&["create", "-size", "4m", "-fs", "HFS+", "-volname", "carbon-test", image.to_str().unwrap()]);
    hdiutil(&["attach", "-nobrowse", "-mountpoint", disk.to_str().unwrap(), image.to_str().unwrap()]);
    let result = std::panic::catch_unwind(|| {
      let old = vec![b'o'; 300_000];
      let (note, twin) = (disk.join("a.typ"), disk.join("b.typ"));
      write(&note, &old).unwrap();
      // Has another name, so it can only be written into.
      write(&twin, &old).unwrap();
      fs::hard_link(&twin, disk.join("b2.typ")).unwrap();
      let mut fill = File::create(disk.join("fill")).unwrap();
      while fill.write_all(&[0; 4096]).is_ok() {}
      let _ = fill.sync_all();
      drop(fill);
      let new = vec![b'n'; 3_000_000];
      for path in [&note, &twin] {
        let e = write(path, &new).unwrap_err();
        assert!(no_room(&e), "{e}");
        assert!(fs::read(path).unwrap() == old, "{} was damaged", path.display());
      }
      assert!(no_room(&create(&disk.join("new.typ"), &new).unwrap_err()));
      assert!(!disk.join("new.typ").exists());
      let left = fs::read_dir(&disk).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).count();
      assert_eq!(left, 0);
      // With room again, the same save works.
      fs::remove_file(disk.join("fill")).unwrap();
      write(&note, b"second").unwrap();
      assert_eq!(fs::read(&note).unwrap(), b"second");
    });
    hdiutil(&["detach", "-force", disk.to_str().unwrap()]);
    fs::remove_dir_all(&dir).unwrap();
    if let Err(e) = result {
      std::panic::resume_unwind(e);
    }
  }
}
