//! Reporting outside changes to the open folder or file.
//!
//! The fs plugin's `watch` runs on the app's main thread and starts by reading
//! the file ID of everything in the folder (to pair up renames, which Carbon
//! does not need), so opening a folder with a big `.venv` froze the window.
//! This one starts off the main thread, reads nothing, and sends the events of
//! one pause together instead of one message per file.

use std::path::Path;
use std::time::Duration;

use notify::{Config, Event, RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, NoCache, new_debouncer_opt};
use tauri::ipc::Channel;
use tauri::{Manager, Resource, ResourceId, Webview};
use tauri_plugin_fs::FsExt;

struct Watching(#[allow(dead_code)] Debouncer<RecommendedWatcher, NoCache>);
impl Resource for Watching {}

/// Report changes at `path` (and below it, when `recursive`) once they pause
/// for `delay_ms`. Ends when the returned resource is closed.
#[tauri::command(async)]
pub fn watch_path(webview: Webview, path: String, recursive: bool, delay_ms: u64, on_change: Channel<Vec<Event>>) -> Result<ResourceId, String> {
  let path = Path::new(&path);
  if !webview.fs_scope().is_allowed(path) {
    return Err(format!("Carbon has no access to {}", path.display()));
  }
  let watching = start(path, recursive, delay_ms, move |events| {
    let _ = on_change.send(events);
  })
  .map_err(|e| e.to_string())?;
  Ok(webview.resources_table().add(Watching(watching)))
}

fn start(path: &Path, recursive: bool, delay_ms: u64, send: impl Fn(Vec<Event>) + Send + 'static) -> notify::Result<Debouncer<RecommendedWatcher, NoCache>> {
  let handler = move |result: DebounceEventResult| match result {
    Ok(events) => send(events.into_iter().map(|e| e.event).collect()),
    Err(errors) => errors.iter().for_each(|e| log::error!("file watcher error: {e}")),
  };
  let mut watcher = new_debouncer_opt(Duration::from_millis(delay_ms), None, handler, NoCache::new(), Config::default())?;
  watcher.watch(path, if recursive { RecursiveMode::Recursive } else { RecursiveMode::NonRecursive })?;
  Ok(watcher)
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;
  use std::sync::mpsc;

  #[test]
  fn reports_writes_renames_and_deletes() {
    let root = std::env::temp_dir().join(format!("carbon-watch-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("sub")).unwrap();
    // The system reports real paths, and the temp folder can be behind a symlink.
    let root = root.canonicalize().unwrap();
    let (tx, rx) = mpsc::channel();
    let watcher = start(&root, true, 50, move |events| {
      let _ = tx.send(events);
    })
    .unwrap();
    let saw = |what: &Path| {
      let end = std::time::Instant::now() + Duration::from_secs(10);
      while std::time::Instant::now() < end {
        if let Ok(events) = rx.recv_timeout(Duration::from_millis(200))
          && events.iter().any(|e| e.paths.iter().any(|p| p == what))
        {
          return true;
        }
      }
      false
    };
    let (a, b) = (root.join("sub/a.typ"), root.join("sub/b.typ"));
    fs::write(&a, "one").unwrap();
    assert!(saw(&a), "write");
    fs::rename(&a, &b).unwrap();
    assert!(saw(&b), "rename");
    fs::remove_file(&b).unwrap();
    assert!(saw(&b), "delete");
    drop(watcher);
    fs::remove_dir_all(&root).unwrap();
  }
}
