#[cfg(target_os = "macos")]
mod alloc;
mod app_icon;
mod boot;
mod compiler;
mod kernel;
mod quit;
mod rename;
mod save;
mod scan;
mod trash_bin;
mod watch;

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{Emitter, Manager};
use tauri_plugin_fs::FsExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

#[cfg(target_os = "macos")]
#[global_allocator]
static ALLOCATOR: alloc::ReturnBigBlocks = alloc::ReturnBigBlocks;

/// Paths the OS asked us to open (Finder double-click, `open -a`, argv) before
/// the frontend was ready to receive them. The frontend drains this on startup.
#[derive(Default)]
struct PendingOpens(Mutex<Vec<String>>);

impl PendingOpens {
  fn take(&self) -> Vec<String> {
    std::mem::take(&mut *self.0.lock().unwrap())
  }
}

#[tauri::command]
fn take_opened_paths(pending: tauri::State<PendingOpens>) -> Vec<String> {
  pending.take()
}

/// When the process started, for launch timing.
struct Started(std::time::SystemTime);

/// Launch milestones from the frontend (Unix epoch ms). Written as JSON, in ms
/// since the process started, to the file named by `CARBON_LAUNCH_LOG`; dropped
/// when that is not set. Used by scripts/launch-time.mjs.
#[tauri::command(async)]
fn launch_milestones(started: tauri::State<Started>, at: std::collections::BTreeMap<String, f64>) {
  let Some(file) = std::env::var_os("CARBON_LAUNCH_LOG") else { return };
  let start = started.0.duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0);
  let since: std::collections::BTreeMap<_, _> = at.into_iter().map(|(k, v)| (k, v - start)).collect();
  if let Ok(json) = serde_json::to_string(&since) {
    let _ = std::fs::write(file, json);
  }
}

/// Open a folder in the system file manager (Finder on macOS). Only folders
/// the user already gave Carbon access to, so the webview can't launch
/// arbitrary files or apps through it.
#[tauri::command]
fn open_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
  let p = PathBuf::from(&path);
  if !p.is_dir() {
    return Err(format!("Not a folder: {path}"));
  }
  if !app.fs_scope().is_allowed(&p) {
    return Err(format!("Carbon has no access to {path}"));
  }
  app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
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

/// A macOS web view only marks misspelled words once its app says so, whatever
/// the page asks for. Registered as a default, so the user's own choice in the
/// system's spelling menu still wins. Must run before the web view is made.
#[cfg(target_os = "macos")]
fn allow_spellcheck() {
  use objc2_foundation::{ns_string, NSDictionary, NSNumber, NSUserDefaults};
  let on = NSNumber::new_bool(true);
  let defaults = NSDictionary::from_slices(&[ns_string!("WebContinuousSpellCheckingEnabled")], &[&****on]);
  unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[cfg(target_os = "macos")]
  allow_spellcheck();
  let builder = tauri::Builder::default();
  #[cfg(target_os = "macos")]
  let builder = builder.menu(quit::menu).on_menu_event(|app, event| {
    if event.id() == quit::QUIT {
      quit::request(app);
    }
  });
  let app = builder
    .manage(Started(std::time::SystemTime::now()))
    .manage(compiler::Unpacking::start())
    .manage(PendingOpens::default())
    .manage(kernel::Kernels::default())
    .manage(quit::Quitting::default())
    .on_window_event(|window, event| {
      if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        quit::request(window.app_handle());
      }
    })
    .plugin(tauri_plugin_fs::init())
    // After fs: restores the folders the user granted in earlier sessions.
    .plugin(tauri_plugin_persisted_scope::init())
    // Reopens the window at the size and place it had when Carbon last quit.
    .plugin(
      tauri_plugin_window_state::Builder::default()
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED | StateFlags::FULLSCREEN)
        .build(),
    )
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .register_asynchronous_uri_scheme_protocol("compiler", compiler::serve)
    .invoke_handler(tauri::generate_handler![
      launch_milestones,
      take_opened_paths,
      open_folder,
      app_icon::set_app_icon,
      boot::boot,
      quit::finish_quit,
      rename::rename_item,
      save::write_note,
      scan::scan_folder,
      trash_bin::trash_path,
      watch::watch_path,
      kernel::python_check,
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
      app_icon::restore(app.handle());
      // Created hidden, so it first appears at the size it had last time.
      if let Some(window) = app.get_webview_window("main") {
        window.show()?;
      }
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

  app.run(|app, event| {
    if let tauri::RunEvent::Exit = event {
      app.state::<kernel::Kernels>().shutdown_all();
    }
    // macOS delivers file-association opens as an event, both at launch and while running.
    #[cfg(target_os = "macos")]
    if let tauri::RunEvent::Opened { urls } = event {
      let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect();
      handle_opened(app, paths);
    }
  });
}
