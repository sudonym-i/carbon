mod kernel;

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{Emitter, Manager};
use tauri_plugin_fs::FsExt;

/// Paths the OS asked us to open (Finder double-click, `open -a`, argv) before
/// the frontend was ready to receive them. The frontend drains this on startup.
#[derive(Default)]
struct PendingOpens(Mutex<Vec<String>>);

#[tauri::command]
fn take_opened_paths(pending: tauri::State<PendingOpens>) -> Vec<String> {
  std::mem::take(&mut *pending.0.lock().unwrap())
}

/// Let the frontend read and write a file or folder the OS handed us, then
/// queue it and tell the frontend (if it is already listening).
fn handle_opened(app: &tauri::AppHandle, paths: Vec<PathBuf>) {
  let scope = app.fs_scope();
  let mut out = Vec::new();
  for p in paths {
    let ok = if p.is_dir() { scope.allow_directory(&p, true) } else { scope.allow_file(&p) };
    if ok.is_ok() {
      out.push(p.to_string_lossy().into_owned());
    }
  }
  if out.is_empty() {
    return;
  }
  app.state::<PendingOpens>().0.lock().unwrap().extend(out.iter().cloned());
  let _ = app.emit("open-paths", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let app = tauri::Builder::default()
    .manage(PendingOpens::default())
    .manage(kernel::Kernels::default())
    .plugin(tauri_plugin_fs::init())
    // After fs: restores the folders the user granted in earlier sessions.
    .plugin(tauri_plugin_persisted_scope::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      take_opened_paths,
      kernel::python_check,
      kernel::venv_create,
      kernel::pip_run,
      kernel::pip_list,
      kernel::kernel_start,
      kernel::kernel_exec,
      kernel::kernel_input,
      kernel::kernel_interrupt,
      kernel::kernel_shutdown,
      kernel::kernel_shutdown_all
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
      }
      // Windows / Linux pass files to open as arguments.
      let args: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).filter(|p| p.exists()).collect();
      if !args.is_empty() {
        handle_opened(app.handle(), args);
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building Carbon");

  app.run(|_app, _event| {
    if let tauri::RunEvent::Exit = _event {
      _app.state::<kernel::Kernels>().shutdown_all();
    }
    // macOS delivers file-association opens as an event, both at launch and while running.
    #[cfg(target_os = "macos")]
    if let tauri::RunEvent::Opened { urls } = _event {
      let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect();
      handle_opened(_app, paths);
    }
  });
}
