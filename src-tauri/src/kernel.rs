//! Python kernels for note cells: one long-lived `python` process per note,
//! speaking JSON lines (see `kernel/carbon_kernel.py`). Cells only ever run on
//! an explicit request from the frontend, never when a note is opened.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::async_runtime::{self, Sender};
use tauri::{Emitter, Manager};

const SCRIPT: &str = include_str!("../kernel/carbon_kernel.py");

/// Who waits for each run. Every sender gets one message at most, so there is
/// always room for it.
type Pending = Arc<Mutex<HashMap<String, Sender<Value>>>>;

struct Kernel {
  child: Child,
  /// Python has exited and was waited for: its number can belong to someone else now.
  collected: bool,
  stdin: ChildStdin,
  pending: Pending,
  python: PathBuf,
  cwd: PathBuf,
}

impl Kernel {
  /// Send a signal to Python and to everything its cells started. Python
  /// leads a process group of its own (see `command`).
  #[cfg(unix)]
  fn signal(&mut self, signal: libc::c_int) {
    if !self.collected {
      // SAFETY: plain syscall on the group of our own child.
      unsafe { libc::killpg(self.child.id() as libc::pid_t, signal) };
    }
  }
}

impl Drop for Kernel {
  fn drop(&mut self) {
    #[cfg(unix)]
    self.signal(libc::SIGKILL);
    // Windows has no process groups to stop, but knows who started whom.
    #[cfg(windows)]
    if !self.collected {
      let _ = quiet("taskkill").args(["/F", "/T", "/PID", &self.child.id().to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let _ = self.child.kill();
    let _ = self.child.wait();
    fail_all(&self.pending, "The kernel was stopped.");
  }
}

#[derive(Default)]
pub struct Kernels(Mutex<HashMap<String, Kernel>>);

impl Kernels {
  pub fn shutdown_all(&self) {
    // Stopping them takes a moment: let go of the lock first.
    let stopped = std::mem::take(&mut *self.0.lock().unwrap());
    drop(stopped);
  }
}

fn fail_all(pending: &Pending, msg: &str) {
  for (id, tx) in pending.lock().unwrap().drain() {
    let _ = tx.try_send(json!({ "type": "done", "id": id, "ok": false, "count": 0, "outputs": [{ "kind": "error", "text": format!("{msg}\n") }] }));
  }
}

/// A command for `program`. On Windows, one that does not open a console window:
/// Carbon has none its programs could share. In an AppImage, one that does not
/// see the environment made for Carbon itself, in which Python cannot start.
fn quiet(program: impl AsRef<std::ffi::OsStr>) -> Command {
  #[allow(unused_mut)]
  let mut cmd = Command::new(program);
  #[cfg(windows)]
  {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, CREATE_NO_WINDOW);
  }
  #[cfg(target_os = "linux")]
  if let Some(image) = std::env::var_os("APPDIR").and_then(|d| d.into_string().ok()).filter(|d| !d.is_empty()) {
    for (name, value) in std::env::vars_os() {
      let Some(value) = value.to_str().filter(|v| v.contains(&image)) else { continue };
      match outside(value, &image) {
        Some(rest) => cmd.env(name, rest),
        None => cmd.env_remove(name),
      };
    }
  }
  cmd
}

/// What is left of a list of paths without those in the AppImage mounted at `image`.
#[cfg(target_os = "linux")]
fn outside(paths: &str, image: &str) -> Option<String> {
  let rest: Vec<_> = paths.split(':').filter(|p| !p.is_empty() && !Path::new(p).starts_with(image)).collect();
  (!rest.is_empty()).then(|| rest.join(":"))
}

// ---------------------------------------------------------------- finding Python

#[cfg(windows)]
const VENV_BIN: &[&str] = &["Scripts", "python.exe"];
#[cfg(not(windows))]
const VENV_BIN: &[&str] = &["bin", "python"];
#[cfg(windows)]
const NAMES: &[&str] = &["python.exe", "python3.exe"];
#[cfg(not(windows))]
const NAMES: &[&str] = &["python3", "python"];

fn venv_python(dir: &Path) -> Option<PathBuf> {
  for venv in [".venv", "venv", "env"] {
    let mut p = dir.join(venv);
    for part in VENV_BIN {
      p.push(part);
    }
    if p.is_file() {
      return Some(p);
    }
  }
  None
}

/// Whether there is a program at `p`. Python from the Microsoft Store is a link
/// only the system can follow, so on Windows being there is enough.
fn is_program(p: &Path) -> bool {
  p.is_file() || (cfg!(windows) && p.symlink_metadata().is_ok_and(|m| !m.is_dir()))
}

/// Where to look for a base Python. Apps started from Finder get a minimal
/// PATH (`/usr/bin:/bin:…`), whose `/usr/bin/python3` is Apple's old one, so
/// the usual install locations come before the system folders.
#[cfg(not(windows))]
fn search_dirs() -> Vec<PathBuf> {
  let system = |d: &Path| d == Path::new("/usr/bin") || d == Path::new("/bin");
  let path: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
  let mut dirs: Vec<PathBuf> = path.iter().filter(|d| !system(d)).cloned().collect();
  if let Some(home) = std::env::home_dir() {
    for d in [".pyenv/shims", "miniconda3/bin", "anaconda3/bin", "miniforge3/bin", ".local/bin"] {
      dirs.push(home.join(d));
    }
  }
  for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
    dirs.push(PathBuf::from(d));
  }
  dirs
}

/// Where to look for a base Python. Its installer leaves the PATH alone unless
/// told otherwise. Windows itself puts a `python.exe` in `WindowsApps` that only
/// opens the Store when Python is not installed from there, so that comes last.
#[cfg(windows)]
fn search_dirs() -> Vec<PathBuf> {
  let path: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
  let (store, mut dirs): (Vec<_>, Vec<_>) = path.into_iter().partition(|d| d.ends_with("WindowsApps"));
  let installed = |all: PathBuf| {
    let version = |d: &PathBuf| d.file_name().and_then(|n| n.to_str()?.strip_prefix("Python3")?.split('-').next()?.parse::<u32>().ok());
    let mut found: Vec<_> = std::fs::read_dir(all).into_iter().flatten().flatten().map(|e| e.path()).filter(|d| version(d).is_some()).collect();
    found.sort_by_key(|d| std::cmp::Reverse(version(d)));
    found
  };
  if let Some(local) = std::env::var_os("LOCALAPPDATA") {
    dirs.extend(installed(Path::new(&local).join("Programs").join("Python")));
  }
  if let Some(all) = std::env::var_os("ProgramFiles") {
    dirs.extend(installed(all.into()));
  }
  if let Some(home) = std::env::home_dir() {
    dirs.extend(["miniconda3", "anaconda3", "miniforge3"].map(|d| home.join(d)));
  }
  dirs.extend(store);
  dirs
}

/// The first Python 3 found on the machine (used to create virtualenvs).
fn base_python() -> Result<PathBuf, String> {
  for d in search_dirs() {
    for n in NAMES {
      let c = d.join(n);
      if is_program(&c) {
        return Ok(c);
      }
    }
  }
  let how = if cfg!(target_os = "macos") {
    " (for example with Homebrew: brew install python)"
  } else if cfg!(windows) {
    " (from python.org or the Microsoft Store)"
  } else {
    ""
  };
  Err(format!("Python was not found. Install Python 3{how}, or set the interpreter in Settings → Python."))
}

/// The folder's shared virtualenv: `<root>/.venv`.
fn root_venv(root: &Path) -> PathBuf {
  root.join(".venv")
}

/// The interpreter cells use: the configured one, else the opened folder's
/// `.venv` (shared by every note in it), else the machine's Python.
fn resolve_python(configured: &str, root: &Path) -> Result<PathBuf, String> {
  let configured = configured.trim();
  if !configured.is_empty() {
    let p = PathBuf::from(shellexpand_home(configured));
    if p.components().count() > 1 {
      if p.is_dir() {
        return venv_python(&p).or_else(|| in_venv(&p)).ok_or_else(|| format!("No Python found in {}", p.display()));
      }
      return if is_program(&p) { Ok(p) } else { Err(format!("{} does not exist", p.display())) };
    }
    return search_dirs().into_iter().map(|d| d.join(&p)).find(|c| is_program(c)).ok_or_else(|| format!("Could not find “{configured}”"));
  }
  in_venv(&root_venv(root)).map_or_else(base_python, Ok)
}

/// `<venv>/bin/python`, if `venv` is a virtualenv folder. A conda env on Windows
/// has its Python at the top.
fn in_venv(venv: &Path) -> Option<PathBuf> {
  let mut p = venv.to_path_buf();
  for part in VENV_BIN {
    p.push(part);
  }
  let conda = venv.join("python.exe");
  if cfg!(windows) && !p.is_file() && conda.is_file() {
    return Some(conda);
  }
  p.is_file().then_some(p)
}

/// The environment folder an interpreter belongs to, if it is a virtualenv or
/// a conda env (somewhere pip can install into).
fn env_of(python: &Path) -> Option<PathBuf> {
  let dir = python.parent()?;
  if cfg!(windows) && dir.join("conda-meta").is_dir() {
    return Some(dir.to_path_buf());
  }
  let env = dir.parent()?;
  (env.join("pyvenv.cfg").is_file() || env.join("conda-meta").is_dir()).then(|| env.to_path_buf())
}

fn shellexpand_home(p: &str) -> String {
  let rest = p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\").filter(|_| cfg!(windows)));
  match (rest, std::env::home_dir()) {
    (Some(rest), Some(home)) => home.join(rest).to_string_lossy().into_owned(),
    _ => p.to_string(),
  }
}

fn script_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let path = dir.join("carbon_kernel.py");
  if std::fs::read_to_string(&path).ok().as_deref() != Some(SCRIPT) {
    std::fs::write(&path, SCRIPT).map_err(|e| e.to_string())?;
  }
  Ok(path)
}

// ---------------------------------------------------------------- output

/// Longest a piece of output waits for more to go with it: about one frame.
const STREAM_INTERVAL: Duration = Duration::from_millis(16);
/// How much of the end of a running cell's output the note shows (`MAX_STREAM`
/// in src/python/status.ts).
const STREAM_SHOWN: usize = 20_000;

/// Output of one run on its way to the note.
struct Stream {
  run: String,
  text: String,
}

impl Stream {
  fn add(&mut self, more: &str) {
    self.text.push_str(more);
    // Well past what is shown, so this rarely has to move the text.
    if self.text.len() > 16 * STREAM_SHOWN {
      let cut = self.text.char_indices().rev().nth(STREAM_SHOWN - 1).map_or(0, |(i, _)| i);
      self.text.drain(..cut);
    }
  }
}

/// Pass a kernel's messages on in order, until it exits. Each message to the
/// web view runs a script there and `print` alone writes twice, so output that
/// comes in quick succession goes out together. The first piece after a pause
/// is not held back, and whatever is held goes before any other message.
fn forward(messages: Receiver<Value>, mut stream: impl FnMut(Stream), mut other: impl FnMut(Value)) {
  let mut held: Option<Stream> = None;
  let mut sent: Option<Instant> = None;
  loop {
    let next = match (&held, sent) {
      (Some(_), Some(at)) => messages.recv_timeout(STREAM_INTERVAL.saturating_sub(at.elapsed())),
      _ => messages.recv().map_err(|_| RecvTimeoutError::Disconnected),
    };
    let is_stream = matches!(&next, Ok(m) if m["type"] == "stream");
    if let (true, Ok(m)) = (is_stream, &next) {
      let (run, text) = (m["id"].as_str().unwrap_or(""), m["text"].as_str().unwrap_or(""));
      match &mut held {
        Some(h) if h.run == run => h.add(text),
        _ => {
          if let Some(h) = held.take() {
            stream(h);
          }
          held = Some(Stream { run: run.into(), text: text.into() });
        }
      }
    }
    if !is_stream || sent.is_none_or(|at| at.elapsed() >= STREAM_INTERVAL) {
      if let Some(h) = held.take() {
        stream(h);
        sent = Some(Instant::now());
      }
    }
    match next {
      Ok(m) if !is_stream => other(m),
      Err(RecvTimeoutError::Disconnected) => return,
      _ => {}
    }
  }
}

// ---------------------------------------------------------------- commands

/// Run something slow where it may block. An `(async)` command must not: it
/// holds one of the few threads all other commands (saving, reading) share.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
  async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct PythonInfo {
  path: String,
  version: String,
  matplotlib: bool,
  /// The virtualenv / conda env the interpreter belongs to, if any.
  env: Option<String>,
  /// Whether that env is the opened folder's shared `.venv`.
  shared: bool,
}

/// Which interpreter cells would use, its version, and whether matplotlib is installed.
#[tauri::command]
pub async fn python_check(python: String, root: String) -> Result<PythonInfo, String> {
  blocking(move || check(&python, Path::new(&root))).await
}

fn check(python: &str, root: &Path) -> Result<PythonInfo, String> {
  let path = resolve_python(python, root)?;
  let out = quiet(&path)
    .args(["-c", "import sys, importlib.util as u; print(sys.version.split()[0]); print(bool(u.find_spec('matplotlib')))"])
    .output()
    .map_err(|e| format!("Could not run {}: {e}", path.display()))?;
  if !out.status.success() {
    return Err(format!("{} failed: {}", path.display(), String::from_utf8_lossy(&out.stderr).trim()));
  }
  let text = String::from_utf8_lossy(&out.stdout);
  let mut lines = text.lines();
  let version = lines.next().unwrap_or("").to_string();
  if !version.starts_with('3') {
    return Err(format!("{} is Python {version}; Python 3 is required.", path.display()));
  }
  let env = env_of(&path);
  let shared = env.as_deref() == Some(root_venv(root).as_path());
  Ok(PythonInfo {
    path: path.to_string_lossy().into_owned(),
    version,
    matplotlib: lines.next() == Some("True"),
    env: env.map(|e| e.to_string_lossy().into_owned()),
    shared,
  })
}

// ---------------------------------------------------------------- packages

/// Receives each output line of a pip / venv command.
type Log<'a> = &'a dyn Fn(&str);

/// Run a command, passing each output line to `log`. On failure, the error is
/// pip's own error line (or the last lines of output).
fn run_logged(log: Log, mut cmd: Command) -> Result<(), String> {
  log(&format!("$ {:?}", cmd).replace('"', ""));
  let mut child = cmd
    .env("PIP_DISABLE_PIP_VERSION_CHECK", "1")
    .env("PIP_PROGRESS_BAR", "off")
    .env("PYTHONIOENCODING", "utf-8")
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .map_err(|e| e.to_string())?;
  let (tx, rx) = channel::<String>();
  let pump = |r: Box<dyn std::io::Read + Send>| {
    let tx = tx.clone();
    std::thread::spawn(move || {
      for line in BufReader::new(r).lines().map_while(Result::ok) {
        let _ = tx.send(line);
      }
    })
  };
  pump(Box::new(child.stdout.take().unwrap()));
  pump(Box::new(child.stderr.take().unwrap()));
  drop(tx);
  let mut tail: Vec<String> = Vec::new();
  for line in rx {
    log(&line);
    tail.push(line);
    if tail.len() > 6 {
      tail.remove(0);
    }
  }
  let status = child.wait().map_err(|e| e.to_string())?;
  if status.success() {
    return Ok(());
  }
  Err(tail.iter().rev().find(|l| l.contains("ERROR") || l.contains("Error")).cloned().unwrap_or_else(|| tail.join("\n")))
}

fn pip_log(app: &tauri::AppHandle) -> impl Fn(&str) + '_ {
  move |line: &str| {
    let _ = app.emit("pip-output", json!({ "line": line }));
  }
}

/// The Python packages are installed into: the configured interpreter if it is
/// a virtualenv, else the folder's `.venv`, created first if missing.
fn install_target(log: Log, python: &str, root: &Path) -> Result<PathBuf, String> {
  if !python.trim().is_empty() {
    let p = resolve_python(python, root)?;
    return if env_of(&p).is_some() {
      Ok(p)
    } else {
      Err(format!(
        "Cells use {}, which is not a virtualenv, so Carbon will not install into it. Clear the interpreter setting to use this folder's shared .venv.",
        p.display()
      ))
    };
  }
  let venv = root_venv(root);
  if let Some(p) = in_venv(&venv) {
    return Ok(p);
  }
  let mut cmd = quiet(base_python()?);
  cmd.args(["-m", "venv"]).arg(&venv).current_dir(root);
  run_logged(log, cmd)?;
  in_venv(&venv).ok_or_else(|| "The virtualenv was created but has no Python in it.".into())
}

/// `pip install` (or uninstall) into the folder's environment. `args` are pip
/// arguments as typed, e.g. `["numpy", "pandas==2.2"]` or `["-r", "requirements.txt"]`.
#[tauri::command]
pub async fn pip_run(app: tauri::AppHandle, python: String, root: String, args: Vec<String>, uninstall: bool) -> Result<(), String> {
  blocking(move || pip(&pip_log(&app), &python, Path::new(&root), &args, uninstall)).await
}

fn pip(log: Log, python: &str, root: &Path, args: &[String], uninstall: bool) -> Result<(), String> {
  if args.is_empty() {
    return Err("Nothing to install.".into());
  }
  let py = install_target(log, python, root)?;
  let mut cmd = quiet(py);
  cmd.args(["-m", "pip", if uninstall { "uninstall" } else { "install" }]);
  if uninstall {
    cmd.arg("-y");
  }
  cmd.args(args).current_dir(root);
  run_logged(log, cmd)
}

#[derive(Serialize, serde::Deserialize)]
pub struct Package {
  name: String,
  version: String,
}

/// Packages installed in the interpreter cells use.
#[tauri::command]
pub async fn pip_list(python: String, root: String) -> Result<Vec<Package>, String> {
  blocking(move || list_packages(&python, Path::new(&root))).await
}

fn list_packages(python: &str, root: &Path) -> Result<Vec<Package>, String> {
  let py = resolve_python(python, root)?;
  let out = quiet(&py)
    .args(["-m", "pip", "list", "--format=json", "--disable-pip-version-check"])
    .output()
    .map_err(|e| e.to_string())?;
  if !out.status.success() {
    return Err(String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("pip failed").to_string());
  }
  let mut list: Vec<Package> = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
  list.sort_by_key(|p| p.name.to_lowercase());
  Ok(list)
}

/// Start the kernel for `id` (a note), unless one is already running with the
/// same interpreter and folder. Returns the interpreter's version.
#[tauri::command]
pub async fn kernel_start(app: tauri::AppHandle, id: String, python: String, cwd: String, root: String) -> Result<String, String> {
  blocking(move || start(&app, id, &python, PathBuf::from(cwd), Path::new(&root))).await
}

/// Python running the kernel script, in a process group of its own, so that
/// what its cells start (a server, a shell command) stops with it.
fn command(python: &Path, script: &Path, cwd: &Path) -> Command {
  let mut cmd = quiet(python);
  cmd
    .arg("-u")
    .arg(script)
    .current_dir(cwd)
    .env("PYTHONIOENCODING", "utf-8")
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
  #[cfg(unix)]
  std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
  cmd
}

fn start(app: &tauri::AppHandle, id: String, python: &str, cwd: PathBuf, root: &Path) -> Result<String, String> {
  let kernels = app.state::<Kernels>();
  let python = resolve_python(python, root)?;
  let replaced = {
    let mut map = kernels.0.lock().unwrap();
    if let Some(k) = map.get_mut(&id) {
      let alive = matches!(k.child.try_wait(), Ok(None));
      if alive && k.python == python && k.cwd == cwd {
        return Ok(String::new());
      }
      k.collected = !alive;
    }
    map.remove(&id)
  };
  drop(replaced);

  let mut child = command(&python, &script_path(app)?, &cwd)
    .spawn()
    .map_err(|e| format!("Could not start {}: {e}", python.display()))?;
  let stdin = child.stdin.take().unwrap();
  let stdout = child.stdout.take().unwrap();
  let stderr = child.stderr.take().unwrap();
  let pending: Pending = Arc::default();

  // The first line is `ready`; anything else means the script did not start.
  let mut reader = BufReader::new(stdout);
  let mut first = String::new();
  reader.read_line(&mut first).map_err(|e| e.to_string())?;
  let ready: Value = serde_json::from_str(&first).unwrap_or(Value::Null);
  if ready["type"] != "ready" {
    let _ = child.kill();
    let mut err = String::new();
    let _ = BufReader::new(stderr).read_line(&mut err);
    return Err(format!("The Python kernel did not start. {}", err.trim()));
  }
  let version = ready["version"].as_str().unwrap_or("").to_string();

  let (tx, messages) = channel::<Value>();
  std::thread::spawn(move || {
    for line in reader.lines().map_while(Result::ok) {
      if let Ok(msg) = serde_json::from_str(&line) {
        let _ = tx.send(msg);
      }
    }
  });
  {
    let pending = pending.clone();
    let app = app.clone();
    let id = id.clone();
    std::thread::spawn(move || {
      let stream = |s: Stream| {
        let _ = app.emit("kernel-output", json!({ "kernel": id, "id": s.run, "text": s.text }));
      };
      let other = |mut msg: Value| match msg["type"].as_str() {
        Some("input") => {
          msg["kernel"] = json!(id);
          let _ = app.emit("kernel-input", msg);
        }
        Some("done") => {
          let waiting = pending.lock().unwrap().remove(msg["id"].as_str().unwrap_or(""));
          if let Some(tx) = waiting {
            let _ = tx.try_send(msg);
          }
        }
        _ => {}
      };
      forward(messages, stream, other);
      fail_all(&pending, "The Python kernel exited.");
      let _ = app.emit("kernel-exit", json!({ "kernel": id }));
    });
  }
  // Output written straight to file descriptors 1/2 (C extensions, subprocesses).
  std::thread::spawn(move || {
    for line in BufReader::new(stderr).lines().map_while(Result::ok) {
      log::info!("[python] {line}");
    }
  });

  kernels.0.lock().unwrap().insert(id, Kernel { child, collected: false, stdin, pending, python, cwd });
  Ok(version)
}

/// Run one cell; resolves with the `done` message once it has finished.
#[tauri::command]
pub async fn kernel_exec(kernels: tauri::State<'_, Kernels>, id: String, run_id: String, code: String) -> Result<Value, String> {
  let mut rx = {
    let mut map = kernels.0.lock().unwrap();
    let k = map.get_mut(&id).ok_or("The kernel is not running.")?;
    let (tx, rx) = async_runtime::channel(1);
    k.pending.lock().unwrap().insert(run_id.clone(), tx);
    let line = json!({ "id": run_id, "code": code }).to_string();
    if let Err(e) = writeln!(k.stdin, "{line}").and_then(|_| k.stdin.flush()) {
      k.pending.lock().unwrap().remove(&run_id);
      return Err(format!("The kernel is not running: {e}"));
    }
    rx
  };
  // Cells can run for hours: wait without holding a thread.
  rx.recv().await.ok_or_else(|| "The kernel stopped.".to_string())
}

/// Answer a cell waiting in `input()`; `None` ends its input (EOFError).
#[tauri::command(async)]
pub fn kernel_input(kernels: tauri::State<Kernels>, id: String, value: Option<String>) -> Result<(), String> {
  let mut map = kernels.0.lock().unwrap();
  let k = map.get_mut(&id).ok_or("The kernel is not running.")?;
  let line = json!({ "type": "input_reply", "eof": value.is_none(), "value": value.unwrap_or_default() }).to_string();
  writeln!(k.stdin, "{line}").and_then(|_| k.stdin.flush()).map_err(|e| e.to_string())
}

/// Stop the running cell (KeyboardInterrupt), and what it waits for: Python
/// takes no notice while in `os.system`. Windows has no SIGINT for a
/// child process, so there the kernel is stopped instead.
#[tauri::command]
pub fn kernel_interrupt(kernels: tauri::State<Kernels>, id: String) -> Result<(), String> {
  let mut map = kernels.0.lock().unwrap();
  #[cfg(unix)]
  if let Some(k) = map.get_mut(&id) {
    k.signal(libc::SIGINT);
    return Ok(());
  }
  map.remove(&id);
  Ok(())
}

#[tauri::command(async)]
pub fn kernel_shutdown(kernels: tauri::State<Kernels>, id: String) {
  let stopped = kernels.0.lock().unwrap().remove(&id);
  drop(stopped); // after the lock, as stopping it takes a moment
}

#[tauri::command(async)]
pub fn kernel_shutdown_all(kernels: tauri::State<Kernels>) {
  kernels.shutdown_all();
}

#[cfg(test)]
mod tests {
  use super::*;

  /// A fresh, empty temp folder for one test.
  fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("carbon-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
  }

  /// `<dir>/<venv>/bin/python` (or `Scripts\python.exe`) as an empty file, plus pyvenv.cfg.
  fn fake_venv(dir: &Path, venv: &str) -> PathBuf {
    let mut p = dir.join(venv);
    std::fs::create_dir_all(p.join(VENV_BIN[0])).unwrap();
    std::fs::write(p.join("pyvenv.cfg"), "home = /usr/bin\n").unwrap();
    for part in VENV_BIN {
      p.push(part);
    }
    std::fs::write(&p, "").unwrap();
    p
  }

  #[test]
  fn venv_python_prefers_dot_venv_then_venv_then_env() {
    let dir = temp("venv-order");
    assert_eq!(venv_python(&dir), None);
    let env = fake_venv(&dir, "env");
    assert_eq!(venv_python(&dir), Some(env));
    let venv = fake_venv(&dir, "venv");
    assert_eq!(venv_python(&dir), Some(venv));
    let dot = fake_venv(&dir, ".venv");
    assert_eq!(venv_python(&dir), Some(dot));
    std::fs::remove_dir_all(&dir).unwrap();
  }

  #[cfg(target_os = "linux")]
  #[test]
  fn leaves_out_what_is_in_the_appimage() {
    let image = "/tmp/.mount_CarbonX";
    assert_eq!(outside("/tmp/.mount_CarbonX/usr/", image), None);
    assert_eq!(outside("/tmp/.mount_CarbonX/usr/lib/:/tmp/.mount_CarbonX/lib/:", image), None);
    assert_eq!(outside("/tmp/.mount_CarbonX/usr/bin/:/usr/local/bin:/usr/bin", image).as_deref(), Some("/usr/local/bin:/usr/bin"));
    assert_eq!(outside("/tmp/.mount_CarbonXY/bin", image).as_deref(), Some("/tmp/.mount_CarbonXY/bin"));
  }

  #[test]
  fn env_of_recognises_virtualenvs_and_conda() {
    let dir = temp("env-of");
    let py = fake_venv(&dir, ".venv");
    assert_eq!(env_of(&py), Some(dir.join(".venv")));

    let conda = dir.join("conda");
    std::fs::create_dir_all(conda.join("conda-meta")).unwrap();
    std::fs::create_dir_all(conda.join("bin")).unwrap();
    assert_eq!(env_of(&conda.join("bin").join("python")), Some(conda.clone()));

    let plain = dir.join("usr");
    std::fs::create_dir_all(plain.join("bin")).unwrap();
    assert_eq!(env_of(&plain.join("bin").join("python3")), None);
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// A conda env has its Python at the top there, not in `Scripts`.
  #[cfg(windows)]
  #[test]
  fn finds_python_in_a_conda_env_on_windows() {
    let env = temp("conda");
    let python = env.join("python.exe");
    std::fs::write(&python, "").unwrap();
    std::fs::create_dir(env.join("conda-meta")).unwrap();
    assert_eq!(resolve_python(env.to_str().unwrap(), Path::new("C:\\nowhere")).unwrap(), python);
    assert_eq!(env_of(&python), Some(env.clone()));
    std::fs::remove_dir_all(&env).unwrap();
  }

  #[test]
  fn resolve_python_precedence() {
    let root = temp("resolve");
    // The folder's .venv wins over the machine's Python when nothing is configured.
    let shared = fake_venv(&root, ".venv");
    assert_eq!(resolve_python("", &root).unwrap(), shared);
    assert_eq!(resolve_python("   ", &root).unwrap(), shared);

    // A configured env folder resolves to its interpreter.
    let other = temp("resolve-other");
    let other_py = fake_venv(&other, "venv");
    assert_eq!(resolve_python(other.to_str().unwrap(), &root).unwrap(), other_py);
    assert_eq!(resolve_python(other.join("venv").to_str().unwrap(), &root).unwrap(), other_py);
    // A configured interpreter file is used as is.
    assert_eq!(resolve_python(other_py.to_str().unwrap(), &root).unwrap(), other_py);

    // Errors name what is wrong.
    let missing = root.join("nope").join("python");
    assert!(resolve_python(missing.to_str().unwrap(), &root).unwrap_err().contains("does not exist"));
    let empty = temp("resolve-empty");
    assert!(resolve_python(empty.to_str().unwrap(), &root).unwrap_err().contains("No Python found"));
    assert!(resolve_python("carbon-no-such-python-xyz", &root).unwrap_err().contains("Could not find"));
    for d in [root, other, empty] {
      std::fs::remove_dir_all(d).unwrap();
    }
  }

  #[test]
  fn shellexpand_home_only_expands_a_leading_tilde() {
    let home = std::env::home_dir().unwrap();
    assert_eq!(Path::new(&shellexpand_home("~/x/python")), home.join("x/python"));
    assert_eq!(shellexpand_home("/a/~/b"), "/a/~/b");
    assert_eq!(shellexpand_home("~user/x"), "~user/x");
  }

  #[test]
  fn install_target_refuses_non_virtualenvs() {
    let root = temp("install-target");
    let log = |_: &str| {};
    let plain = root.join("bin");
    std::fs::create_dir_all(&plain).unwrap();
    let py = plain.join("python3");
    std::fs::write(&py, "").unwrap();
    let err = install_target(&log, py.to_str().unwrap(), &root).unwrap_err();
    assert!(err.contains("not a virtualenv"), "{err}");

    let venv_py = fake_venv(&root, "myenv");
    assert_eq!(install_target(&log, venv_py.to_str().unwrap(), &root).unwrap(), venv_py);
    // The shared .venv, when it exists, is used without creating anything.
    let shared = fake_venv(&root, ".venv");
    assert_eq!(install_target(&log, "", &root).unwrap(), shared);
    std::fs::remove_dir_all(&root).unwrap();
  }

  #[test]
  fn pip_needs_arguments() {
    let log = |_: &str| {};
    assert_eq!(pip(&log, "", Path::new("/"), &[], false).unwrap_err(), "Nothing to install.");
  }

  #[test]
  fn fail_all_answers_every_pending_run() {
    let pending: Pending = Arc::default();
    let (tx1, rx1) = async_runtime::channel(1);
    let (tx2, rx2) = async_runtime::channel(1);
    pending.lock().unwrap().insert("a".into(), tx1);
    pending.lock().unwrap().insert("b".into(), tx2);
    fail_all(&pending, "The kernel was stopped.");
    for (mut rx, id) in [(rx1, "a"), (rx2, "b")] {
      let msg = rx.try_recv().unwrap();
      assert_eq!(msg["id"], id);
      assert_eq!(msg["ok"], false);
      assert_eq!(msg["outputs"][0]["text"], "The kernel was stopped.\n");
    }
    assert!(pending.lock().unwrap().is_empty());
  }

  /// What `forward` passes on for `messages`, sent with the given pauses (ms) before them.
  fn forwarded(messages: Vec<(u64, Value)>) -> Vec<String> {
    let (tx, rx) = channel();
    let sender = std::thread::spawn(move || {
      for (pause, m) in messages {
        std::thread::sleep(Duration::from_millis(pause));
        tx.send(m).unwrap();
      }
    });
    let out = std::cell::RefCell::new(Vec::new());
    forward(
      rx,
      |s| out.borrow_mut().push(format!("{}:{}", s.run, s.text)),
      |m| out.borrow_mut().push(m["type"].as_str().unwrap().to_string()),
    );
    sender.join().unwrap();
    out.into_inner()
  }

  fn text(run: &str, text: &str) -> Value {
    json!({ "type": "stream", "id": run, "name": "stdout", "text": text })
  }

  #[test]
  fn output_in_quick_succession_goes_out_together() {
    let n = 20_000;
    let mut messages: Vec<_> = (0..n).map(|i| (0, text("a", &format!("{i} ")))).collect();
    messages.push((0, json!({ "type": "done", "id": "a" })));
    let out = forwarded(messages);
    assert_eq!(out[0], "a:0 ", "the first piece is not held back");
    assert!(out.len() < n / 20, "{} messages", out.len());
    assert_eq!(out.last().unwrap(), "done");
  }

  #[test]
  fn held_output_goes_before_anything_else_and_keeps_its_order() {
    let messages = vec![
      (0, text("a", "1")),
      (0, text("a", "2")),
      (0, json!({ "type": "input", "id": "a" })),
      (0, text("a", "3")),
      (0, text("b", "4")),
      (0, json!({ "type": "done", "id": "b" })),
      (0, text("b", "5")), // then the kernel exits
    ];
    let out = forwarded(messages);
    let all = out.join(" ");
    let shown: String = out.iter().filter_map(|m| m.split_once(':')).map(|(_, t)| t).collect();
    assert_eq!(shown, "12345");
    assert!(all.find('2') < all.find("input") && all.find("input") < all.find('3'), "{all}");
    assert!(all.find('4') < all.find("done") && all.find("done") < all.find('5'), "{all}");
  }

  #[test]
  fn output_after_a_pause_is_not_held_until_more_comes() {
    let start = Instant::now();
    let (tx, rx) = channel();
    let seen = std::thread::spawn(move || {
      let mut at = Vec::new();
      forward(rx, |_| at.push(start.elapsed()), |_| {});
      at
    });
    tx.send(text("a", "one")).unwrap();
    tx.send(text("a", "two")).unwrap();
    std::thread::sleep(Duration::from_millis(600));
    drop(tx);
    let at = seen.join().unwrap();
    assert!(at.iter().all(|t| *t < Duration::from_millis(400)), "{at:?}");
  }

  #[test]
  fn a_long_stream_keeps_the_end_that_is_shown() {
    let mut s = Stream { run: "a".into(), text: String::new() };
    let mut all = String::new();
    for i in 0..60_000 {
      let piece = format!("{i} é🙂");
      s.add(&piece);
      all.push_str(&piece);
    }
    assert!(all.ends_with(&s.text));
    assert!(s.text.chars().count() >= STREAM_SHOWN && s.text.len() <= 16 * STREAM_SHOWN);
  }

  /// Whether a process is there and not just waiting to be collected.
  #[cfg(windows)]
  fn is_running(pid: &str) -> bool {
    let out = quiet("tasklist").args(["/NH", "/FI", &format!("PID eq {pid}")]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).split_whitespace().any(|w| w == pid)
  }
  #[cfg(unix)]
  fn is_running(pid: &str) -> bool {
    let out = Command::new("ps").args(["-o", "stat=", "-p", pid]).output().unwrap();
    let state = String::from_utf8_lossy(&out.stdout).trim().to_string();
    !state.is_empty() && !state.starts_with('Z')
  }

  /// A kernel with the real script and Python, and its next message.
  fn real_kernel(dir: &Path) -> (Kernel, impl FnMut() -> Value) {
    let script = dir.join("kernel.py");
    std::fs::write(&script, SCRIPT).unwrap();
    let python = base_python().unwrap();
    let mut child = command(&python, &script, dir).spawn().unwrap();
    let stdin = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut next = move || serde_json::from_str(&lines.next().expect("a message").unwrap()).unwrap();
    assert_eq!(Value::from("ready"), (next() as Value)["type"]);
    (Kernel { child, collected: false, stdin, pending: Arc::default(), python, cwd: dir.into() }, next)
  }

  /// Runs `code`, which prints the pid of a process it started, and returns that.
  fn pid_printed_by(k: &mut Kernel, next: &mut impl FnMut() -> Value, code: &str) -> String {
    writeln!(k.stdin, "{}", json!({ "id": "r", "code": code })).unwrap();
    loop {
      let m = next();
      assert_eq!(m["type"], "stream", "{m}");
      let text = m["text"].as_str().unwrap().trim().to_string();
      if !text.is_empty() {
        assert!(is_running(&text));
        return text;
      }
    }
  }

  #[test]
  fn what_a_cell_started_stops_with_its_kernel() {
    let dir = temp("group");
    let (mut k, mut next) = real_kernel(&dir);
    let pid = pid_printed_by(&mut k, &mut next, "import subprocess, sys; print(subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(300)']).pid)");
    drop(k);
    let end = Instant::now() + Duration::from_secs(5);
    while is_running(&pid) && Instant::now() < end {
      std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!is_running(&pid), "still running");
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// `os.system` makes Python deaf to the interrupt until the command ends.
  #[cfg(unix)]
  #[test]
  fn an_interrupt_reaches_a_shell_command_and_keeps_the_variables() {
    let dir = temp("interrupt");
    let (mut k, mut next) = real_kernel(&dir);
    let code = "import os, threading\nx = 41\ndef say():\n  print(os.popen('pgrep -P %d sleep' % os.getpid()).read())\nthreading.Timer(0.5, say).start()\nos.system('exec sleep 20')";
    pid_printed_by(&mut k, &mut next, code);
    let start = Instant::now();
    k.signal(libc::SIGINT);
    while next()["type"] != "done" {}
    assert!(start.elapsed() < Duration::from_secs(5));
    writeln!(k.stdin, "{}", json!({ "id": "s", "code": "x + 1" })).unwrap();
    let done = next();
    assert_eq!(done["outputs"][0]["text"], "42\n", "{done}");
    drop(k);
    std::fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn kernel_script_is_embedded() {
    assert!(SCRIPT.contains("def main()"));
  }

  /// Creates a folder's shared .venv, installs into it, lists, uninstalls.
  /// Needs Python 3 and network access: `cargo test -- --ignored`.
  #[test]
  #[ignore]
  fn shared_venv_install_list_uninstall() {
    let root = std::env::temp_dir().join(format!("carbon-venv-test-{}", std::process::id()));
    std::fs::create_dir_all(root.join("notes/sub")).unwrap();
    let log = |l: &str| println!("{l}");

    // No venv yet: cells would use the machine's Python.
    let before = resolve_python("", &root).unwrap();
    assert!(env_of(&before).map_or(true, |e| e != root_venv(&root)));

    pip(&log, "", &root, &["six".into()], false).unwrap();
    let after = resolve_python("", &root).unwrap();
    assert_eq!(env_of(&after).as_deref(), Some(root_venv(&root).as_path()), "cells now use <root>/.venv");
    assert!(list_packages("", &root).unwrap().iter().any(|p| p.name == "six"));

    pip(&log, "", &root, &["six".into()], true).unwrap();
    assert!(!list_packages("", &root).unwrap().iter().any(|p| p.name == "six"));

    let err = pip(&log, "", &root, &["carbon-no-such-package-xyz".into()], false).unwrap_err();
    assert!(err.contains("ERROR"), "pip's error is reported: {err}");

    // A system interpreter set explicitly is never installed into.
    let sys = base_python().unwrap();
    assert!(pip(&log, sys.to_str().unwrap(), &root, &["six".into()], false).unwrap_err().contains("not a virtualenv"));

    std::fs::remove_dir_all(&root).unwrap();
  }
}
