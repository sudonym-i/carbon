//! What the frontend needs to show the last note at launch, in one call
//! instead of a round trip for each piece.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri_plugin_fs::FsExt;

use crate::PendingOpens;
use crate::scan::{Listing, scan};

/// The folder or file that was open when Carbon last quit.
#[derive(Deserialize)]
pub struct Last {
  kind: String,
  path: String,
  /// Notes to show, best first, relative to the folder. The first that exists is read.
  notes: Vec<String>,
}

#[derive(Serialize)]
pub struct Opened {
  path: String,
  kind: &'static str,
}

/// Every part is optional: the frontend reads what is missing itself, and
/// reports what is wrong with it.
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Contents {
  listing: Option<Listing>,
  /// `.carbon/typst.json`.
  settings: Option<String>,
  note: Option<Note>,
}

#[derive(Serialize, Debug, PartialEq)]
struct Note {
  path: String,
  text: String,
}

#[derive(Serialize)]
pub struct Boot {
  /// Files and folders the OS started Carbon with. They win over `last`.
  opened: Vec<Opened>,
  /// None when there is no last folder or file, or it is gone.
  last: Option<Contents>,
}

#[tauri::command(async)]
pub fn boot(app: tauri::AppHandle, pending: tauri::State<PendingOpens>, last: Option<Last>) -> Boot {
  let opened: Vec<Opened> = pending
    .take()
    .into_iter()
    .map(|path| Opened { kind: if Path::new(&path).is_dir() { "folder" } else { "file" }, path })
    .collect();
  let scope = app.fs_scope();
  let last = if opened.is_empty() { last.and_then(|l| contents(&l, &|p| scope.is_allowed(p))) } else { None };
  Boot { opened, last }
}

fn contents(last: &Last, allowed: &dyn Fn(&Path) -> bool) -> Option<Contents> {
  let root = Path::new(&last.path);
  if !allowed(root) || !root.exists() {
    return None;
  }
  // As it is on disk, byte order mark included: the frontend writes it back the
  // same way. Nothing if it is not UTF-8, which the frontend then reports.
  let read = |p: &Path| allowed(p).then(|| std::fs::read(p).ok()).flatten().and_then(|bytes| String::from_utf8(bytes).ok());
  if last.kind == "file" {
    let name = root.file_name()?.to_string_lossy().into_owned();
    return Some(Contents { note: read(root).map(|text| Note { path: name, text }), ..Default::default() });
  }
  let listing = scan(root, allowed).ok();
  let listed = |n: &&String| listing.as_ref().is_some_and(|l| l.files.contains(n));
  let note = last.notes.iter().find(listed).and_then(|n| Some(Note { text: read(&root.join(n))?, path: n.clone() }));
  let settings = read(&root.join(".carbon/typst.json")).map(|s| s.trim_start_matches('\u{feff}').to_owned());
  Some(Contents { settings, listing, note })
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  #[test]
  fn gathers_the_last_folder() {
    let root = std::env::temp_dir().join(format!("carbon-boot-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join(".carbon")).unwrap();
    fs::write(root.join(".carbon/typst.json"), "{}").unwrap();
    fs::write(root.join("a.typ"), "= A").unwrap();
    fs::write(root.join("bom.typ"), "\u{feff}= B").unwrap();
    fs::write(root.join("secret.txt"), "no").unwrap();
    let last = |kind: &str, path: &Path, notes: &[&str]| Last { kind: kind.into(), path: path.to_string_lossy().into_owned(), notes: notes.iter().map(|s| s.to_string()).collect() };

    let c = contents(&last("folder", &root, &["gone.typ", "a.typ"]), &|_| true).unwrap();
    assert_eq!(c.note, Some(Note { path: "a.typ".into(), text: "= A".into() }));
    assert_eq!(c.settings.as_deref(), Some("{}"));
    assert_eq!(c.listing.unwrap().files.len(), 2);
    assert_eq!(contents(&last("folder", &root, &["bom.typ"]), &|_| true).unwrap().note.unwrap().text, "\u{feff}= B");
    // Read with replacement characters, it would be saved with them.
    fs::write(root.join("latin1.typ"), b"= Caf\xe9").unwrap();
    assert_eq!(contents(&last("folder", &root, &["latin1.typ"]), &|_| true).unwrap().note, None);
    fs::remove_file(root.join("latin1.typ")).unwrap();
    // Only listed notes are read.
    for n in ["secret.txt", "../x.typ"] {
      assert_eq!(contents(&last("folder", &root, &[n]), &|_| true).unwrap().note, None, "{n}");
    }
    let file = root.join("a.typ");
    let c = contents(&last("file", &file, &[]), &|_| true).unwrap();
    assert_eq!(c, Contents { note: Some(Note { path: "a.typ".into(), text: "= A".into() }), ..Default::default() });
    // Out of scope, or gone.
    assert!(contents(&last("folder", &root, &[]), &|_| false).is_none());
    assert!(contents(&last("folder", &root.join("gone"), &[]), &|_| true).is_none());
    fs::remove_dir_all(&root).unwrap();
  }
}
