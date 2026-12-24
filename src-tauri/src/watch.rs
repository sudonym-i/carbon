//! Reporting outside changes to the open folder or file.
//!
//! The fs plugin's `watch` runs on the app's main thread and starts by reading
//! the file ID of everything in the folder (to pair up renames, which Carbon
//! does not need), so opening a folder with a big `.venv` froze the window.
//! This one starts off the main thread, reads nothing, leaves out what Carbon
//! never shows, and sends the events of one pause together instead of one
//! message per file. While nothing changes, it sleeps.

use std::collections::HashSet;
use std::path::{Component, Path};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::ipc::Channel;
use tauri::{Manager, Resource, ResourceId, Webview};
use tauri_plugin_fs::FsExt;

struct Watching(#[allow(dead_code)] RecommendedWatcher);
impl Resource for Watching {}

/// Report changes at `path` (and below it, when `recursive`) once they pause
/// for `delay_ms`. Ends when the returned resource is closed.
#[tauri::command(async)]
pub fn watch_path(webview: Webview, path: String, recursive: bool, delay_ms: u64, on_change: Channel<Vec<Event>>) -> Result<ResourceId, String> {
  let path = Path::new(&path);
  if !webview.fs_scope().is_allowed(path) {
    return Err(format!("Carbon has no access to {}", path.display()));
  }
  let watching = start(path, recursive, Duration::from_millis(delay_ms), move |events| {
    let _ = on_change.send(events);
  })
  .map_err(|e| e.to_string())?;
  Ok(webview.resources_table().add(Watching(watching)))
}

fn start(path: &Path, recursive: bool, delay: Duration, send: impl Fn(Vec<Event>) + Send + 'static) -> notify::Result<RecommendedWatcher> {
  let root = path.to_path_buf();
  let real = path.canonicalize().ok().filter(|real| *real != root);
  let (tx, rx) = channel();
  // Filtered before it wakes the thread below: an install into `.venv` is tens of thousands of events.
  let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| match result {
    Ok(mut event) => {
      if let Some(real) = &real {
        as_opened(&mut event, real, &root);
      }
      if matters(&root, &event) {
        let _ = tx.send(event);
      }
    }
    Err(e) => log::error!("file watcher error: {e}"),
  })?;
  watcher.watch(path, if recursive { RecursiveMode::Recursive } else { RecursiveMode::NonRecursive })?;
  std::thread::spawn(move || collect(&rx, delay, send));
  Ok(watcher)
}

/// The system reports real paths. The frontend only knows the one the user
/// opened, which can lead through a link (`~/Notes` → a synced folder), or be
/// written in another case.
fn as_opened(event: &mut Event, real: &Path, root: &Path) {
  for path in &mut event.paths {
    if let Ok(rel) = path.strip_prefix(real) {
      // Joining an empty path would add a separator.
      *path = if rel.as_os_str().is_empty() { root.to_path_buf() } else { root.join(rel) };
    }
  }
}

/// Send the events of `rx` in groups, each different one once: when none came
/// for `delay`, or after twice that when they keep coming. Ends with the watcher.
fn collect(rx: &Receiver<Event>, delay: Duration, send: impl Fn(Vec<Event>)) {
  while let Ok(first) = rx.recv() {
    let end = Instant::now() + 2 * delay;
    let mut seen = HashSet::new();
    let mut events = Vec::new();
    let mut next = Some(first);
    while let Some(event) = next {
      if seen.insert((event.kind, event.paths.clone())) {
        events.push(event);
      }
      next = rx.recv_timeout(delay.min(end.saturating_duration_since(Instant::now()))).ok();
    }
    send(events);
  }
}

/// What a note can show from a folder the file tree leaves out: plots from
/// `.carbon/out`, or an image or note someone keeps there.
const SHOWN: [&str; 7] = ["typ", "png", "jpg", "jpeg", "gif", "svg", "webp"];

/// Whether Carbon can have any use for an event. It has none for what happens
/// in hidden folders and `node_modules` (`unlisted` in src/app/notes.ts),
/// except to files a note shows.
fn matters(root: &Path, event: &Event) -> bool {
  if event.need_rescan() {
    return true;
  }
  event.kind != EventKind::Other && event.paths.iter().any(|p| {
    let Ok(rel) = p.strip_prefix(root) else { return true };
    let unlisted = |c: Component| c.as_os_str().to_str().is_some_and(|c| c.starts_with('.') || c == "node_modules");
    let shown = || p.extension().and_then(|e| e.to_str()).is_some_and(|e| SHOWN.iter().any(|s| e.eq_ignore_ascii_case(s)));
    !rel.components().any(unlisted) || shown()
  })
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
    // Not made canonical: the temp folder is behind a symlink on macOS.
    let (tx, rx) = mpsc::channel();
    let watcher = start(&root, true, Duration::from_millis(50), move |events| {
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

  #[cfg(unix)]
  #[test]
  fn reports_a_linked_folder_and_file_under_the_paths_that_were_opened() {
    let dir = std::env::temp_dir().join(format!("carbon-watch-link-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("real")).unwrap();
    fs::write(dir.join("real/a.typ"), "one").unwrap();
    std::os::unix::fs::symlink(dir.join("real"), dir.join("folder")).unwrap();
    std::os::unix::fs::symlink(dir.join("real/a.typ"), dir.join("file.typ")).unwrap();
    for (opened, recursive, reported) in [("folder", true, "folder/a.typ"), ("file.typ", false, "file.typ")] {
      let (tx, rx) = mpsc::channel();
      let watcher = start(&dir.join(opened), recursive, Duration::from_millis(50), move |events| {
        let _ = tx.send(events);
      })
      .unwrap();
      std::thread::sleep(Duration::from_millis(200));
      while rx.try_recv().is_ok() {}
      fs::write(dir.join("real/a.typ"), opened).unwrap();
      let mut seen = Vec::new();
      let end = Instant::now() + Duration::from_secs(10);
      while Instant::now() < end && !seen.contains(&dir.join(reported)) {
        seen.extend(rx.recv_timeout(Duration::from_millis(200)).into_iter().flatten().flat_map(|e| e.paths));
      }
      assert!(seen.contains(&dir.join(reported)), "{opened}: {seen:?}");
      drop(watcher);
    }
    fs::remove_dir_all(&dir).unwrap();
  }

  fn event(path: &str) -> Event {
    Event::new(EventKind::Any).add_path(path.into())
  }

  #[test]
  fn leaves_out_hidden_folders_but_not_what_notes_show() {
    let root = Path::new("/home/.me/notes");
    for (path, expected) in [
      ("/home/.me/notes", true),
      ("/home/.me/notes/a.typ", true),
      ("/home/.me/notes/sub/data.csv", true),
      ("/elsewhere/.x/y", true),
      ("/home/.me/notes/.venv/lib/six.py", false),
      ("/home/.me/notes/sub/node_modules/x/index.js", false),
      ("/home/.me/notes/.DS_Store", false),
      ("/home/.me/notes/.carbon/out/a/plot.svg", true),
      ("/home/.me/notes/.drafts/a.typ", true),
      ("/home/.me/notes/.drafts/A.PNG", true),
    ] {
      assert_eq!(matters(root, &event(path)), expected, "{path}");
    }
    assert!(!matters(root, &Event::new(EventKind::Other).add_path("/home/.me/notes/a.typ".into())));
    assert!(matters(root, &Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan)));
  }

  #[test]
  fn a_burst_comes_together_and_a_long_one_is_not_held_back() {
    let (tx, rx) = mpsc::channel();
    let (out, groups) = mpsc::channel();
    let delay = Duration::from_millis(200);
    let thread = std::thread::spawn(move || collect(&rx, delay, |events| out.send((Instant::now(), events)).unwrap()));
    for path in ["/a", "/b", "/a", "/a"] {
      tx.send(event(path)).unwrap();
    }
    let (_, events) = groups.recv().unwrap();
    assert_eq!(events, [event("/a"), event("/b")]);

    let start = Instant::now();
    while start.elapsed() < 5 * delay {
      tx.send(event("/c")).unwrap();
      std::thread::sleep(Duration::from_millis(5));
    }
    let (at, _) = groups.recv().unwrap();
    assert!(at - start < 4 * delay, "{:?}", at - start);
    drop(tx);
    thread.join().unwrap();
  }
}
