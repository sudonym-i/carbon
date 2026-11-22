//! Python kernels for note cells: one long-lived `python` process per note,
//! speaking JSON lines (see `kernel/carbon_kernel.py`). Cells only ever run on
//! an explicit request from the frontend, never when a note is opened.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{Emitter, Manager};

const SCRIPT: &str = include_str!("../kernel/carbon_kernel.py");

type Pending = Arc<Mutex<HashMap<String, Sender<Value>>>>;

struct Kernel {
  child: Child,
  stdin: ChildStdin,
  pending: Pending,
  python: PathBuf,
  cwd: PathBuf,
}

impl Drop for Kernel {
  fn drop(&mut self) {
    let _ = self.child.kill();
    let _ = self.child.wait();
    fail_all(&self.pending, "The kernel was stopped.");
  }
}

#[derive(Default)]
pub struct Kernels(Mutex<HashMap<String, Kernel>>);

impl Kernels {
  pub fn shutdown_all(&self) {
    self.0.lock().unwrap().clear();
  }
}

fn fail_all(pending: &Pending, msg: &str) {
  for (id, tx) in pending.lock().unwrap().drain() {
    let _ = tx.send(json!({ "type": "done", "id": id, "ok": false, "count": 0, "outputs": [{ "kind": "error", "text": format!("{msg}\n") }] }));
  }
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

/// Where to look for a base Python. Apps started from Finder get a minimal
/// PATH (`/usr/bin:/bin:…`), whose `/usr/bin/python3` is Apple's old one, so
/// the usual install locations come before the system folders.
fn search_dirs() -> Vec<PathBuf> {
  let system = |d: &Path| d == Path::new("/usr/bin") || d == Path::new("/bin");
  let path: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
  let mut dirs: Vec<PathBuf> = path.iter().filter(|d| !system(d)).cloned().collect();
  if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
    for d in [".pyenv/shims", "miniconda3/bin", "anaconda3/bin", "miniforge3/bin", ".local/bin"] {
      dirs.push(home.join(d));
    }
  }
  for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
    dirs.push(PathBuf::from(d));
  }
  dirs
}

/// The first Python 3 found on the machine (used to create virtualenvs).
fn base_python() -> Result<PathBuf, String> {
  for d in search_dirs() {
    for n in NAMES {
      let c = d.join(n);
      if c.is_file() {
        return Ok(c);
      }
    }
  }
  Err("Python was not found. Install Python 3 (for example with Homebrew: brew install python), or set the interpreter in Settings → Python.".into())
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
      return if p.is_file() { Ok(p) } else { Err(format!("{} does not exist", p.display())) };
    }
    return search_dirs().into_iter().map(|d| d.join(&p)).find(|c| c.is_file()).ok_or_else(|| format!("Could not find “{configured}”"));
  }
  in_venv(&root_venv(root)).map_or_else(base_python, Ok)
}

/// `<venv>/bin/python`, if `venv` is a virtualenv folder.
fn in_venv(venv: &Path) -> Option<PathBuf> {
  let mut p = venv.to_path_buf();
  for part in VENV_BIN {
    p.push(part);
  }
  p.is_file().then_some(p)
}

/// The environment folder an interpreter belongs to, if it is a virtualenv or
/// a conda env (somewhere pip can install into).
fn env_of(python: &Path) -> Option<PathBuf> {
  let env = python.parent()?.parent()?;
  (env.join("pyvenv.cfg").is_file() || env.join("conda-meta").is_dir()).then(|| env.to_path_buf())
}

fn shellexpand_home(p: &str) -> String {
  match (p.strip_prefix("~/"), std::env::var("HOME")) {
    (Some(rest), Ok(home)) => format!("{home}/{rest}"),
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

// ---------------------------------------------------------------- commands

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
#[tauri::command(async)]
pub fn python_check(python: String, root: String) -> Result<PythonInfo, String> {
  let root = Path::new(&root);
  let path = resolve_python(&python, root)?;
  let out = Command::new(&path)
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
  let mut cmd = Command::new(base_python()?);
  cmd.args(["-m", "venv"]).arg(&venv).current_dir(root);
  run_logged(log, cmd)?;
  in_venv(&venv).ok_or_else(|| "The virtualenv was created but has no Python in it.".into())
}

/// `pip install` (or uninstall) into the folder's environment. `args` are pip
/// arguments as typed, e.g. `["numpy", "pandas==2.2"]` or `["-r", "requirements.txt"]`.
#[tauri::command(async)]
pub fn pip_run(app: tauri::AppHandle, python: String, root: String, args: Vec<String>, uninstall: bool) -> Result<(), String> {
  pip(&pip_log(&app), &python, Path::new(&root), &args, uninstall)
}

fn pip(log: Log, python: &str, root: &Path, args: &[String], uninstall: bool) -> Result<(), String> {
  if args.is_empty() {
    return Err("Nothing to install.".into());
  }
  let py = install_target(log, python, root)?;
  let mut cmd = Command::new(py);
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
#[tauri::command(async)]
pub fn pip_list(python: String, root: String) -> Result<Vec<Package>, String> {
  list_packages(&python, Path::new(&root))
}

fn list_packages(python: &str, root: &Path) -> Result<Vec<Package>, String> {
  let py = resolve_python(python, root)?;
  let out = Command::new(&py)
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
#[tauri::command(async)]
pub fn kernel_start(app: tauri::AppHandle, kernels: tauri::State<Kernels>, id: String, python: String, cwd: String, root: String) -> Result<String, String> {
  let cwd = PathBuf::from(cwd);
  let python = resolve_python(&python, Path::new(&root))?;
  {
    let mut map = kernels.0.lock().unwrap();
    if let Some(k) = map.get_mut(&id) {
      let alive = matches!(k.child.try_wait(), Ok(None));
      if alive && k.python == python && k.cwd == cwd {
        return Ok(String::new());
      }
      map.remove(&id);
    }
  }

  let mut child = Command::new(&python)
    .arg("-u")
    .arg(script_path(&app)?)
    .current_dir(&cwd)
    .env("PYTHONIOENCODING", "utf-8")
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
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

  {
    let pending = pending.clone();
    let app = app.clone();
    let id = id.clone();
    std::thread::spawn(move || {
      for line in reader.lines() {
        let Ok(line) = line else { break };
        let Ok(mut msg) = serde_json::from_str::<Value>(&line) else { continue };
        match msg["type"].as_str() {
          Some("stream") => {
            msg["kernel"] = json!(id);
            let _ = app.emit("kernel-output", msg);
          }
          Some("input") => {
            msg["kernel"] = json!(id);
            let _ = app.emit("kernel-input", msg);
          }
          Some("done") => {
            let rid = msg["id"].as_str().unwrap_or("").to_string();
            if let Some(tx) = pending.lock().unwrap().remove(&rid) {
              let _ = tx.send(msg);
            }
          }
          _ => {}
        }
      }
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

  kernels.0.lock().unwrap().insert(id, Kernel { child, stdin, pending, python, cwd });
  Ok(version)
}

/// Run one cell; resolves with the `done` message once it has finished.
#[tauri::command(async)]
pub fn kernel_exec(kernels: tauri::State<Kernels>, id: String, run_id: String, code: String) -> Result<Value, String> {
  let rx = {
    let mut map = kernels.0.lock().unwrap();
    let k = map.get_mut(&id).ok_or("The kernel is not running.")?;
    let (tx, rx) = channel();
    k.pending.lock().unwrap().insert(run_id.clone(), tx);
    let line = json!({ "id": run_id, "code": code }).to_string();
    if let Err(e) = writeln!(k.stdin, "{line}").and_then(|_| k.stdin.flush()) {
      k.pending.lock().unwrap().remove(&run_id);
      return Err(format!("The kernel is not running: {e}"));
    }
    rx
  };
  rx.recv().map_err(|_| "The kernel stopped.".to_string())
}

/// Answer a cell waiting in `input()`; `None` ends its input (EOFError).
#[tauri::command]
pub fn kernel_input(kernels: tauri::State<Kernels>, id: String, value: Option<String>) -> Result<(), String> {
  let mut map = kernels.0.lock().unwrap();
  let k = map.get_mut(&id).ok_or("The kernel is not running.")?;
  let line = json!({ "type": "input_reply", "eof": value.is_none(), "value": value.unwrap_or_default() }).to_string();
  writeln!(k.stdin, "{line}").and_then(|_| k.stdin.flush()).map_err(|e| e.to_string())
}

/// Stop the running cell (KeyboardInterrupt). Windows has no SIGINT for a
/// child process, so there the kernel is stopped instead.
#[tauri::command]
pub fn kernel_interrupt(kernels: tauri::State<Kernels>, id: String) -> Result<(), String> {
  let mut map = kernels.0.lock().unwrap();
  #[cfg(unix)]
  if let Some(k) = map.get(&id) {
    // SAFETY: plain syscall on our own child's pid.
    unsafe { libc::kill(k.child.id() as libc::pid_t, libc::SIGINT) };
    return Ok(());
  }
  map.remove(&id);
  Ok(())
}

#[tauri::command]
pub fn kernel_shutdown(kernels: tauri::State<Kernels>, id: String) {
  kernels.0.lock().unwrap().remove(&id);
}

#[tauri::command]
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
    let home = std::env::var("HOME").unwrap();
    assert_eq!(shellexpand_home("~/x/python"), format!("{home}/x/python"));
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
    let (tx1, rx1) = channel();
    let (tx2, rx2) = channel();
    pending.lock().unwrap().insert("a".into(), tx1);
    pending.lock().unwrap().insert("b".into(), tx2);
    fail_all(&pending, "The kernel was stopped.");
    for (rx, id) in [(rx1, "a"), (rx2, "b")] {
      let msg = rx.recv().unwrap();
      assert_eq!(msg["id"], id);
      assert_eq!(msg["ok"], false);
      assert_eq!(msg["outputs"][0]["text"], "The kernel was stopped.\n");
    }
    assert!(pending.lock().unwrap().is_empty());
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
