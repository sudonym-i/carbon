//! The Typst compiler (WebAssembly) for the page, at `compiler://localhost/`.
//!
//! It is 28 MB, packed to 7 by scripts/app-assets.mjs. Unpacking starts with
//! the app, next to the web view starting up, so it is ready when asked for.

use std::sync::Mutex;
use std::thread::{JoinHandle, spawn};

use tauri::http::{Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

/// Empty in development, where the dev server has the compiler (see build.rs).
static PACKED: &[u8] = include_bytes!("../compiler/compiler.wasm.br");

/// The compiler being unpacked for the first request.
pub struct Unpacking(Mutex<Option<JoinHandle<Option<Vec<u8>>>>>);

impl Unpacking {
  pub fn start() -> Self {
    Self(Mutex::new(Some(spawn(|| unpack(PACKED)))))
  }

  /// The first call takes what was unpacked at launch. Later ones (a fresh
  /// compiler replacing one that holds too much memory) unpack it again,
  /// rather than keeping 28 MB around.
  fn take(&self) -> Option<Vec<u8>> {
    let started = self.0.lock().unwrap().take();
    started.map_or_else(|| unpack(PACKED), |t| t.join().ok().flatten())
  }
}

fn unpack(mut packed: &[u8]) -> Option<Vec<u8>> {
  if packed.is_empty() {
    return None;
  }
  let mut out = Vec::with_capacity(32 << 20);
  brotli_decompressor::BrotliDecompress(&mut packed, &mut out).ok()?;
  Some(out)
}

pub fn serve<R: Runtime>(ctx: UriSchemeContext<'_, R>, _request: tauri::http::Request<Vec<u8>>, responder: UriSchemeResponder) {
  let app = ctx.app_handle().clone();
  spawn(move || {
    let wasm = app.state::<Unpacking>().take();
    let status = if wasm.is_some() { StatusCode::OK } else { StatusCode::NOT_FOUND };
    let response = Response::builder()
      .status(status)
      .header(header::CONTENT_TYPE, "application/wasm")
      .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
      .body(wasm.unwrap_or_default());
    if let Ok(response) = response {
      responder.respond(response);
    }
  });
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn unpacks_on_every_request() {
    if PACKED.is_empty() {
      return; // not built: `pnpm build && node scripts/app-assets.mjs`
    }
    let unpacking = Unpacking::start();
    for _ in 0..2 {
      assert_eq!(&unpacking.take().unwrap()[..4], b"\0asm");
    }
  }

  #[test]
  fn nothing_to_unpack() {
    assert!(unpack(&[]).is_none());
    assert!(unpack(b"not brotli").is_none());
  }
}
