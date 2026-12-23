//! Quitting and closing the window wait for the frontend to save what was
//! typed last (`saveBeforeQuit` in src/app/notes.ts).

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

/// Quit without an answer after this long: the page may be stuck.
const PATIENCE: Duration = Duration::from_secs(5);

/// The request being answered, if any, and how many there were.
#[derive(Default)]
struct Asked {
  open: Option<u32>,
  count: u32,
}

impl Asked {
  /// A new request's number, or None while one is open.
  fn ask(&mut self) -> Option<u32> {
    if self.open.is_some() {
      return None;
    }
    self.count += 1;
    self.open = Some(self.count);
    self.open
  }
}

#[derive(Default)]
pub struct Quitting(Mutex<Asked>);

/// Quit once everything is saved.
pub fn request(app: &AppHandle) {
  let Some(n) = app.state::<Quitting>().0.lock().unwrap().ask() else { return };
  let _ = app.emit("save-before-quit", ());
  let app = app.clone();
  std::thread::spawn(move || {
    std::thread::sleep(PATIENCE);
    if app.state::<Quitting>().0.lock().unwrap().open == Some(n) {
      app.exit(0);
    }
  });
}

/// The frontend's answer: `quit`, or stay open.
#[tauri::command]
pub fn finish_quit(app: AppHandle, quit: bool) {
  // Only an answer: the page cannot close Carbon by itself.
  if app.state::<Quitting>().0.lock().unwrap().open.take().is_some() && quit {
    app.exit(0);
  }
}

/// Tauri's default menu, but with a Quit that asks first: the system's own ends the app at once.
#[cfg(target_os = "macos")]
pub fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
  use tauri::menu::{Menu, MenuItem};
  let menu = Menu::default(app)?;
  if let Some(first) = menu.items()?.first().and_then(|i| i.as_submenu().cloned()) {
    // Quit is the last item of the app's own menu.
    first.remove_at(first.items()?.len() - 1)?;
    first.append(&MenuItem::with_id(app, QUIT, format!("Quit {}", app.package_info().name), true, Some("Cmd+Q"))?)?;
  }
  Ok(menu)
}
#[cfg(target_os = "macos")]
pub const QUIT: &str = "quit";

#[cfg(test)]
mod tests {
  use super::Asked;

  #[test]
  fn one_request_at_a_time_and_a_new_one_after_an_answer() {
    let mut asked = Asked::default();
    assert_eq!(asked.ask(), Some(1));
    assert_eq!(asked.ask(), None);
    asked.open.take();
    assert_eq!(asked.ask(), Some(2));
  }
}
