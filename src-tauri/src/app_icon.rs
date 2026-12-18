//! The icon the user picked in place of Carbon's own (src/app/appIcon.ts).
//!
//! Kept as a PNG in the app's config folder and shown from launch on: in the
//! Dock on macOS, on the window (taskbar) elsewhere. The icon in the app bundle
//! itself stays as it is, so Finder and a Dock that Carbon is not running in
//! still show the default.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, Runtime};

fn saved(app: &AppHandle<impl Runtime>) -> Option<PathBuf> {
  app.path().app_config_dir().ok().map(|d| d.join("app-icon.png"))
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

/// Show `png` as the app's icon, or the default when it is empty, and keep it
/// for the next launch. The body is the PNG's bytes.
#[tauri::command]
pub fn set_app_icon(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
  let png = match request.body() {
    tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
    tauri::ipc::InvokeBody::Json(_) => return Err("Expected the icon's bytes".into()),
  };
  if !png.is_empty() && !png.starts_with(PNG) {
    return Err("The icon is not a PNG".into());
  }
  show(&app, &png)?;
  let path = saved(&app).ok_or("No config folder")?;
  if png.is_empty() {
    match std::fs::remove_file(&path) {
      Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
      _ => {}
    }
  } else {
    if let Some(dir) = path.parent() {
      std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, &png).map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// At launch, before the window shows: the icon picked last time, if any.
pub fn restore(app: &AppHandle) {
  let Some(png) = saved(app).and_then(|p| std::fs::read(p).ok()) else { return };
  if png.starts_with(PNG) {
    let _ = show(app, &png);
  }
}

#[cfg(target_os = "macos")]
fn show(app: &AppHandle, png: &[u8]) -> Result<(), String> {
  use objc2::AnyThread;
  use objc2_app_kit::{NSApplication, NSImage};
  use objc2_foundation::{MainThreadMarker, NSData};
  let png = png.to_vec();
  app
    .run_on_main_thread(move || {
      let Some(mtm) = MainThreadMarker::new() else { return };
      let image = if png.is_empty() { None } else { NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(&png)) };
      // None puts back the icon from the app bundle.
      unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(image.as_deref()) };
    })
    .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
fn show(app: &AppHandle, png: &[u8]) -> Result<(), String> {
  let icon = if png.is_empty() {
    app.default_window_icon().cloned().ok_or("No default icon")?
  } else {
    tauri::image::Image::from_bytes(png).map_err(|e| e.to_string())?.to_owned()
  };
  for window in app.webview_windows().values() {
    window.set_icon(icon.clone()).map_err(|e| e.to_string())?;
  }
  Ok(())
}
