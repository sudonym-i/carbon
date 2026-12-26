//! Which paths the frontend may use: what the user opened, and what is in it.

use std::io;
use std::path::{Path, PathBuf};

use tauri::{Manager, Runtime};
use tauri_plugin_fs::FsExt;

/// Whether the user gave Carbon access to `path`, wherever links on the way lead.
pub fn allowed<R: Runtime>(app: &impl Manager<R>, path: &Path) -> bool {
  real(path, 0).is_ok_and(|p| app.fs_scope().is_allowed(p))
}

pub fn check<R: Runtime>(app: &impl Manager<R>, path: &Path) -> Result<(), String> {
  if allowed(app, path) { Ok(()) } else { Err(format!("Carbon has no access to {}", path.display())) }
}

/// The path the system will use. Tauri's scope takes one that is not there yet
/// as it is written, so a new file in a linked folder could end up anywhere; and
/// it looks for what a relative link leads to in the wrong folder.
fn real(path: &Path, links: u32) -> io::Result<PathBuf> {
  match path.canonicalize() {
    Err(e) if e.kind() == io::ErrorKind::NotFound => {}
    result => return result,
  }
  let not_found = || io::Error::from(io::ErrorKind::NotFound);
  // Fails for `..`: where that leads depends on what is not there.
  let (dir, name) = (path.parent().ok_or_else(not_found)?, path.file_name().ok_or_else(not_found)?);
  match path.read_link() {
    // To something that is not there. Writing would make it.
    Ok(_) if links == 40 => Err(io::Error::other("too many links")),
    Ok(to) => real(&dir.join(to), links + 1),
    Err(_) => Ok(real(dir, links)?.join(name)),
  }
}

/// Every command that takes a path, called the way the frontend does.
#[cfg(test)]
mod tests {
  use std::fs;
  #[cfg(unix)]
  use std::os::unix::fs::symlink;
  use std::path::{Path, PathBuf};

  use serde_json::{json, Value};
  use tauri::ipc::{CallbackFn, InvokeBody};
  use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
  use tauri::webview::InvokeRequest;
  use tauri::WebviewWindow;
  use tauri_plugin_fs::FsExt;

  fn window(open: &Path) -> WebviewWindow<MockRuntime> {
    let app = mock_builder()
      .manage(crate::PendingOpens::default())
      .plugin(tauri_plugin_fs::init())
      .plugin(tauri_plugin_opener::init())
      // In parentheses: scripts/web-parity.mjs looks for the app's own list, in brackets.
      .invoke_handler(tauri::generate_handler!(
        crate::open_folder,
        crate::boot::boot,
        crate::rename::rename_item,
        crate::save::write_note,
        crate::scan::scan_folder,
        crate::trash_bin::trash_path,
        crate::watch::watch_path
      ))
      .build(mock_context(noop_assets()))
      .unwrap();
    app.fs_scope().allow_directory(open, true).unwrap();
    tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap()
  }

  fn call(window: &WebviewWindow<MockRuntime>, cmd: &str, body: InvokeBody, path: Option<&Path>) -> Result<Value, String> {
    let mut headers = tauri::http::HeaderMap::new();
    if let Some(path) = path {
      headers.insert("path", path.to_str().unwrap().parse().unwrap());
    }
    let request = InvokeRequest { cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1), url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(), body, headers, invoke_key: INVOKE_KEY.into() };
    get_ipc_response(window, request).map(|b| b.deserialize().unwrap_or(Value::Null)).map_err(|e| e.to_string())
  }

  /// Every command, on one path. What it does with it, or why it does not.
  #[cfg(unix)]
  fn all(w: &WebviewWindow<MockRuntime>, path: &Path, free: &Path) -> Vec<(&'static str, Result<Value, String>)> {
    let json = |v| InvokeBody::Json(v);
    vec![
      ("write_note", call(w, "write_note", InvokeBody::Raw(b"theirs".to_vec()), Some(path))),
      ("scan_folder", call(w, "scan_folder", json(json!({ "path": path })), None)),
      ("watch_path", call(w, "watch_path", json(json!({ "path": path, "recursive": true, "delayMs": 1, "onChange": "__CHANNEL__:1" })), None)),
      ("rename_item from", call(w, "rename_item", json(json!({ "from": path, "to": free })), None)),
      ("rename_item to", call(w, "rename_item", json(json!({ "from": free, "to": path })), None)),
      ("trash_path", call(w, "trash_path", json(json!({ "path": path })), None)),
      ("open_folder", call(w, "open_folder", json(json!({ "path": path })), None)),
    ]
  }

  fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("carbon-access-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("open/sub")).unwrap();
    fs::create_dir_all(dir.join("private")).unwrap();
    fs::write(dir.join("open/a.typ"), "a").unwrap();
    fs::write(dir.join("private/secret.typ"), "secret").unwrap();
    dir
  }

  #[cfg(unix)] // making links takes special rights on Windows
  #[test]
  fn nothing_outside_the_opened_folder_is_reached() {
    let dir = temp("outside");
    let open = dir.join("open");
    symlink(dir.join("private"), open.join("link")).unwrap();
    symlink("../private", open.join("relative")).unwrap();
    symlink(dir.join("private/new.typ"), open.join("dangling.typ")).unwrap();
    let w = window(&open);
    let outside = [
      dir.join("private"),
      dir.join("private/secret.typ"),
      dir.join("private/new.typ"),
      open.join("../private"),
      open.join("../private/secret.typ"),
      open.join("../private/new.typ"),
      open.join("sub/../../private/new.typ"),
      open.join("gone/../../private/new.typ"),
      open.join("link"),
      open.join("link/secret.typ"),
      open.join("link/new.typ"),
      open.join("link/new/new.typ"),
      open.join("relative/new.typ"),
      open.join("dangling.typ"),
      dir.join("open2/new.typ"),
    ];
    let mut reached = Vec::new();
    for path in &outside {
      for (command, result) in all(&w, path, &open.join("a.typ")) {
        // Some are refused for another reason first, which is as good.
        if !result.as_ref().is_err_and(|e| ["no access", "not found", "Not a folder"].iter().any(|why| e.contains(why))) {
          reached.push(format!("{command} {}: {result:?}", path.strip_prefix(&dir).unwrap().display()));
        }
      }
      let last = json!({ "last": { "kind": "file", "path": path, "notes": [] } });
      let boot = call(&w, "boot", InvokeBody::Json(last), None).unwrap();
      if boot["last"] != Value::Null {
        reached.push(format!("boot {}: {boot}", path.display()));
      }
    }
    let left: Vec<_> = fs::read_dir(dir.join("private")).unwrap().map(|e| e.unwrap().file_name()).collect();
    let secret = fs::read_to_string(dir.join("private/secret.typ"));
    fs::remove_dir_all(&dir).unwrap();
    assert!(reached.is_empty(), "{}", reached.join("\n"));
    assert_eq!((left, secret.unwrap().as_str()), (vec!["secret.typ".into()], "secret"));
  }

  #[test]
  fn what_is_in_the_opened_folder_can_be_used() {
    let dir = temp("inside");
    // Also through links: the one the user opened may be relative.
    #[cfg(unix)]
    symlink("open", dir.join("relative")).unwrap();
    #[cfg(unix)]
    symlink(dir.join("open"), dir.join("absolute")).unwrap();
    for name in if cfg!(unix) { &["open", "relative", "absolute"][..] } else { &["open"] } {
      let open = dir.join(name);
      let w = window(&open);
      let ok = |cmd: &str, body: InvokeBody, path: Option<&Path>| call(&w, cmd, body, path).unwrap_or_else(|e| panic!("{name}: {cmd}: {e}"));
      ok("write_note", InvokeBody::Raw(b"b".to_vec()), Some(&open.join("sub/b.typ")));
      ok("write_note", InvokeBody::Raw(b"b2".to_vec()), Some(&open.join("sub/b.typ")));
      assert_eq!(ok("scan_folder", InvokeBody::Json(json!({ "path": open })), None)["files"].as_array().unwrap().len(), 2);
      ok("rename_item", InvokeBody::Json(json!({ "from": open.join("sub/b.typ"), "to": open.join("new/c.typ") })), None);
      ok("watch_path", InvokeBody::Json(json!({ "path": open, "recursive": true, "delayMs": 1, "onChange": "__CHANNEL__:1" })), None);
      let boot = ok("boot", InvokeBody::Json(json!({ "last": { "kind": "folder", "path": open, "notes": ["new/c.typ"] } })), None);
      assert_eq!(boot["last"]["note"]["text"], "b2", "{name}");
      fs::remove_dir_all(open.join("new")).unwrap();
    }
    fs::remove_dir_all(&dir).unwrap();
  }
}
