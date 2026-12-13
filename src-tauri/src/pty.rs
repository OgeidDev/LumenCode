use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

static NEXT_PTY_ID: AtomicU32 = AtomicU32::new(1);

const PTY_READ_BUF_BYTES: usize = 8192;
const PTY_WRITE_QUEUE_CAP: usize = 512;

struct PtySession {
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    stdin_tx: Option<SyncSender<Vec<u8>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
}

#[derive(Default)]
pub struct PtyRegistry(Arc<Mutex<HashMap<u32, PtySession>>>);

#[derive(Serialize)]
pub struct PtySpawnInfo {
    pub id: u32,
    pub os: &'static str,
    pub shell: String,
    pub shell_name: String,
    pub cwd: String,
}

#[derive(Serialize, Clone)]
struct PtyDataEvent {
    id: u32,
    data: String,
}

#[derive(Serialize, Clone)]
struct PtyExitEvent {
    id: u32,
    code: Option<u32>,
}

fn force_kill_pid(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("kill")
            .args(["-9", "--", &format!("-{pid}")])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = Command::new("kill")
            .args(["-9", "--", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

fn terminate_session(mut session: PtySession) {
    drop(session.stdin_tx.take());
    if let Some(pid) = session.pid {
        force_kill_pid(pid);
    }
    let _ = session.killer.kill();
    drop(session.master);
}

#[cfg(target_os = "windows")]
fn find_in_path(exe: &str) -> Option<String> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(exe);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn resolve_unix_shell_from(env_shell: Option<&str>) -> String {
    if let Some(raw) = env_shell {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && Path::new(trimmed).is_file() {
            return trimmed.to_string();
        }
    }

    #[cfg(target_os = "macos")]
    const FALLBACKS: &[&str] = &["/bin/zsh", "/bin/bash", "/bin/sh"];
    #[cfg(not(target_os = "macos"))]
    const FALLBACKS: &[&str] = &[
        "/bin/bash",
        "/usr/bin/bash",
        "/bin/zsh",
        "/usr/bin/zsh",
        "/bin/fish",
        "/usr/bin/fish",
        "/bin/sh",
        "/usr/bin/sh",
    ];

    for candidate in FALLBACKS {
        if Path::new(candidate).is_file() {
            return (*candidate).to_string();
        }
    }
    "/bin/sh".to_string()
}

fn resolve_default_shell() -> (String, Vec<String>) {
    #[cfg(target_os = "windows")]
    {
        if let Some(pwsh) = find_in_path("pwsh.exe") {
            return (pwsh, vec!["-NoLogo".to_string()]);
        }
        if let Some(ps) = find_in_path("powershell.exe") {
            return (ps, vec!["-NoLogo".to_string()]);
        }
        let comspec = std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string());
        return (comspec, vec![]);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let env_shell = std::env::var("SHELL").ok();
        let shell = resolve_unix_shell_from(env_shell.as_deref());
        let name = shell_display_name(&shell);
        // En macOS las apps GUI no heredan PATH de Homebrew/nvm sin shell de login (-l).
        #[cfg(target_os = "macos")]
        let args = if matches!(name.as_str(), "zsh" | "bash" | "fish") {
            vec!["-l".to_string()]
        } else {
            vec![]
        };
        #[cfg(not(target_os = "macos"))]
        let args = {
            let _ = &name;
            vec![]
        };
        (shell, args)
    }
}

fn shell_display_name(shell_path: &str) -> String {
    let raw = Path::new(shell_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("shell");
    let lower = raw.to_ascii_lowercase();
    lower.strip_suffix(".exe").unwrap_or(&lower).to_string()
}

fn is_appimage_mount_path(path: &Path) -> bool {
    let s = path.to_string_lossy();
    if s.starts_with("/tmp/.mount_") {
        return true;
    }
    if let Ok(appdir) = std::env::var("APPDIR") {
        let trimmed = appdir.trim();
        if !trimmed.is_empty() && path.starts_with(trimmed) {
            return true;
        }
    }
    false
}

fn resolve_valid_cwd(cwd: Option<&str>) -> String {
    if let Some(raw) = cwd {
        let trimmed = raw.trim();
        let candidate = Path::new(trimmed);
        if !trimmed.is_empty() && candidate.is_dir() && !is_appimage_mount_path(candidate) {
            return clean_win_path(trimmed.to_string());
        }
    }
    // Sin proyecto abierto, abre siempre en la carpeta personal del usuario
    // (nunca en la carpeta del ejecutable de LumenCode, `/` ni `/tmp/.mount_...`).
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok()
        .filter(|p| {
            let path = Path::new(p);
            path.is_dir() && !is_appimage_mount_path(path)
        })
        .map(clean_win_path)
        .unwrap_or_else(|| {
            if cfg!(target_os = "windows") {
                "C:\\".to_string()
            } else {
                "/".to_string()
            }
        })
}

fn clean_win_path(s: String) -> String {
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

/**
 * Decodifica bytes acumulados en UTF-8 válido preservando secuencias multibyte
 * incompletas al final del buffer para la siguiente lectura del PTY.
 */
fn drain_utf8_chunks(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    while !pending.is_empty() {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    if let Ok(prefix) = std::str::from_utf8(&pending[..valid_up_to]) {
                        out.push_str(prefix);
                    }
                }
                match err.error_len() {
                    None => {
                        // Secuencia UTF-8 válida pero cortada al final del chunk: conservar hasta el siguiente read()
                        if valid_up_to > 0 {
                            pending.drain(..valid_up_to);
                        }
                        break;
                    }
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..valid_up_to + invalid_len);
                    }
                }
            }
        }
    }
    out
}

fn clamp_pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 1000),
        rows: rows.clamp(1, 500),
        pixel_width: 0,
        pixel_height: 0,
    }
}

#[tauri::command]
pub async fn pty_spawn(
    app: AppHandle,
    state: State<'_, PtyRegistry>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<PtySpawnInfo, String> {
    let registry = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let size = clamp_pty_size(cols, rows);
        let effective_cwd = resolve_valid_cwd(cwd.as_deref());
        let (shell, args) = resolve_default_shell();
        let shell_name = shell_display_name(&shell);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(size)
            .map_err(|e| format!("No se pudo abrir PTY: {e}"))?;

        let mut cmd = CommandBuilder::new(&shell);
        for arg in &args {
            cmd.arg(arg);
        }
        cmd.cwd(&effective_cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "LumenCode");
        cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
        #[cfg(not(target_os = "windows"))]
        if std::env::var_os("LANG").is_none() {
            cmd.env("LANG", "en_US.UTF-8");
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("No se pudo iniciar el shell '{shell}': {e}"))?;
        // Cierra el descriptor esclavo en el padre para que EOF llegue al terminar el hijo.
        drop(pair.slave);

        let pid = child.process_id();
        let killer = child.clone_killer();
        let mut reader = match pair.master.try_clone_reader() {
            Ok(r) => r,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("No se pudo clonar lector PTY: {e}"));
            }
        };
        let mut writer = match pair.master.take_writer() {
            Ok(w) => w,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("No se pudo abrir escritor PTY: {e}"));
            }
        };

        let (stdin_tx, stdin_rx) = sync_channel::<Vec<u8>>(PTY_WRITE_QUEUE_CAP);
        std::thread::spawn(move || {
            while let Ok(chunk) = stdin_rx.recv() {
                if writer.write_all(&chunk).is_err() || writer.flush().is_err() {
                    break;
                }
            }
        });

        let id = NEXT_PTY_ID.fetch_add(1, Ordering::Relaxed);
        let session = PtySession {
            master: Arc::new(Mutex::new(pair.master)),
            stdin_tx: Some(stdin_tx),
            killer,
            pid,
        };

        {
            let mut map = registry.lock().map_err(|e| e.to_string())?;
            map.insert(id, session);
        }

        let reg_for_thread = registry.clone();
        let app_for_thread = app.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; PTY_READ_BUF_BYTES];
            let mut pending = Vec::<u8>::with_capacity(64);
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let text = drain_utf8_chunks(&mut pending);
                        if !text.is_empty() {
                            let _ = app_for_thread.emit("pty:data", PtyDataEvent { id, data: text });
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            if !pending.is_empty() {
                let tail = String::from_utf8_lossy(&pending).into_owned();
                if !tail.is_empty() {
                    let _ = app_for_thread.emit("pty:data", PtyDataEvent { id, data: tail });
                }
            }

            // Quita la sesión del registro ANTES de child.wait() para evitar PID reuse race con force_kill_pid.
            let removed = reg_for_thread
                .lock()
                .ok()
                .and_then(|mut map| map.remove(&id));
            drop(removed);

            let exit_code = child.wait().ok().map(|s| s.exit_code());

            let _ = app_for_thread.emit("pty:exit", PtyExitEvent { id, code: exit_code });
        });

        Ok(PtySpawnInfo {
            id,
            os: std::env::consts::OS,
            shell,
            shell_name,
            cwd: effective_cwd,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pty_write(
    state: State<'_, PtyRegistry>,
    id: u32,
    data: String,
) -> Result<(), String> {
    let tx = {
        let map = state.0.lock().map_err(|e| e.to_string())?;
        map.get(&id).and_then(|s| s.stdin_tx.clone())
    };
    let Some(tx) = tx else {
        return Err("Sesión de terminal cerrada".to_string());
    };
    match tx.try_send(data.into_bytes()) {
        Ok(()) => Ok(()),
        Err(TrySendError::Full(bytes)) => {
            tauri::async_runtime::spawn_blocking(move || {
                tx.send(bytes)
                    .map_err(|_| "Sesión de terminal cerrada".to_string())
            })
            .await
            .map_err(|e| e.to_string())?
        }
        Err(TrySendError::Disconnected(_)) => Err("Sesión de terminal cerrada".to_string()),
    }
}

#[tauri::command]
pub async fn pty_resize(
    state: State<'_, PtyRegistry>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let master = {
        let map = state.0.lock().map_err(|e| e.to_string())?;
        map.get(&id).map(|s| s.master.clone())
    };
    let Some(master) = master else {
        return Ok(());
    };
    let size = clamp_pty_size(cols, rows);
    tauri::async_runtime::spawn_blocking(move || {
        let guard = master.lock().map_err(|e| e.to_string())?;
        guard.resize(size).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pty_kill(state: State<'_, PtyRegistry>, id: u32) -> Result<(), String> {
    let removed = {
        let mut map = state.0.lock().map_err(|e| e.to_string())?;
        map.remove(&id)
    };
    if let Some(session) = removed {
        tauri::async_runtime::spawn_blocking(move || terminate_session(session))
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn pty_kill_all(state: State<'_, PtyRegistry>) -> Result<(), String> {
    let sessions: Vec<PtySession> = {
        let mut map = state.0.lock().map_err(|e| e.to_string())?;
        map.drain().map(|(_, s)| s).collect()
    };
    if !sessions.is_empty() {
        tauri::async_runtime::spawn_blocking(move || {
            for session in sessions {
                terminate_session(session);
            }
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn stop_all_sessions(registry: &PtyRegistry) {
    let sessions: Vec<PtySession> = match registry.0.lock() {
        Ok(mut map) => map.drain().map(|(_, s)| s).collect(),
        Err(_) => return,
    };
    for session in sessions {
        terminate_session(session);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drain_utf8_chunks_preserves_split_multibyte_and_recovers_invalid() {
        // "ñ" (2 bytes: C3 B1), Nerd Font icon "\u{e795}" (3 bytes: EE 9E 95), "🚀" (4 bytes: F0 9F 9A 80)
        let full = "hola ñ \u{e795} 🚀 fin";
        let bytes = full.as_bytes();
        let mut pending = Vec::new();
        let mut reconstructed = String::new();
        // Alimenta de 1 byte en 1 byte para forzar cortes en todos los caracteres multibyte
        for &b in bytes {
            pending.push(b);
            reconstructed.push_str(&drain_utf8_chunks(&mut pending));
        }
        assert!(pending.is_empty());
        assert_eq!(reconstructed, full);

        // Byte inválido aislado seguido de texto válido
        pending.extend_from_slice(&[b'A', 0xFF, b'B']);
        let recovered = drain_utf8_chunks(&mut pending);
        assert!(pending.is_empty());
        assert_eq!(recovered, "A\u{FFFD}B");
    }

    #[test]
    fn clamp_and_display_name_helpers_work() {
        let s = clamp_pty_size(0, 0);
        assert_eq!(s.cols, 2);
        assert_eq!(s.rows, 1);

        let big = clamp_pty_size(9999, 9999);
        assert_eq!(big.cols, 1000);
        assert_eq!(big.rows, 500);

        assert_eq!(shell_display_name("/usr/bin/fish"), "fish");
        assert_eq!(shell_display_name("powershell.exe"), "powershell");
        assert_eq!(shell_display_name("pwsh.exe"), "pwsh");

        let valid = resolve_valid_cwd(Some("/definitely/does/not/exist/lumen_pty"));
        assert!(Path::new(&valid).is_dir());

        assert!(is_appimage_mount_path(Path::new("/tmp/.mount_lumenc08niKl/usr")));
        assert!(!is_appimage_mount_path(Path::new("/home/user/projects")));
        let from_mount = resolve_valid_cwd(Some("/tmp/.mount_lumenc08niKl/usr"));
        assert!(!from_mount.starts_with("/tmp/.mount_"));
        assert!(Path::new(&from_mount).is_dir());

        // Sin proyecto (None), debe resolver al directorio personal del usuario si existe
        let default_cwd = resolve_valid_cwd(None);
        assert!(Path::new(&default_cwd).is_dir());
        if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
            if Path::new(&home).is_dir() {
                assert_eq!(default_cwd, clean_win_path(home));
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn real_pty_spawns_resizes_and_outputs() {
        let pty_system = native_pty_system();
        let pair = pty_system.openpty(clamp_pty_size(80, 24)).expect("openpty failed");
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", "echo LUMEN_PTY_REAL_OK"]);
        let mut child = pair.slave.spawn_command(cmd).expect("spawn failed");
        drop(pair.slave);

        pair.master.resize(clamp_pty_size(120, 30)).expect("resize failed");
        let mut reader = pair.master.try_clone_reader().expect("reader failed");
        drop(pair.master);

        let mut raw = Vec::new();
        let _ = reader.read_to_end(&mut raw);
        let status = child.wait().expect("wait failed");
        assert!(status.success());
        let output = String::from_utf8_lossy(&raw);
        assert!(output.contains("LUMEN_PTY_REAL_OK"), "unexpected pty output: {output:?}");

        // Si eza está instalado (como en CachyOS con alias ls=eza), verifica que en un PTY real
        // eza SÍ produce salida (porque stdin es un TTY real y no /dev/null).
        if Path::new("/usr/bin/eza").is_file() {
            let pair2 = pty_system.openpty(clamp_pty_size(100, 24)).expect("openpty eza failed");
            let mut eza_cmd = CommandBuilder::new("/usr/bin/eza");
            eza_cmd.args(["-al", "--color=always", "--group-directories-first"]);
            let mut eza_child = pair2.slave.spawn_command(eza_cmd).expect("eza spawn failed");
            drop(pair2.slave);
            let mut eza_reader = pair2.master.try_clone_reader().expect("eza reader failed");
            drop(pair2.master);
            let mut eza_raw = Vec::new();
            let _ = eza_reader.read_to_end(&mut eza_raw);
            let eza_status = eza_child.wait().expect("eza wait failed");
            assert!(eza_status.success());
            let eza_out = String::from_utf8_lossy(&eza_raw);
            assert!(!eza_out.trim().is_empty(), "eza produced empty output in PTY");
        }
    }
}
