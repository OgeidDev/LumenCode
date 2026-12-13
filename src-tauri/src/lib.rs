mod git;
mod lsp;
mod pty;

use std::process::Command;
use tauri::Manager;

fn validate_external_url(url: &str) -> Result<&str, String> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| "URL no permitida".to_string())?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty()
        || url
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '\\' | '<' | '>'))
    {
        return Err("URL inválida".to_string());
    }
    Ok(url)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let valid_url = validate_external_url(&url)?;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut child = Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", valid_url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    #[cfg(target_os = "macos")]
    {
        let mut child = Command::new("open")
            .arg(valid_url)
            .spawn()
            .map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        use std::process::Stdio;
        let mut child = Command::new("xdg-open")
            .arg(valid_url)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    Ok(())
}

/// Indica si la app debe usar auto-update integrado ("auto") o actualización externa
/// gestionada por el gestor de paquetes del sistema ("external", ej. pacman/apt/dnf en Linux nativo).
#[tauri::command]
fn get_update_mode() -> &'static str {
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("APPIMAGE").is_none() {
            return "external";
        }
    }
    "auto"
}

#[tauri::command]
fn set_window_appearance(window: tauri::WebviewWindow, blur: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::window::{Effect, EffectsBuilder};
        if blur {
            let acrylic = EffectsBuilder::new().effect(Effect::Acrylic).build();
            if window.set_effects(Some(acrylic)).is_err() {
                let fallback = EffectsBuilder::new().effect(Effect::Blur).build();
                let _ = window.set_effects(Some(fallback));
            }
        } else {
            let _ = window.set_effects(None);
        }
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::window::{Effect, EffectsBuilder};
        if blur {
            let vibrancy = EffectsBuilder::new().effect(Effect::HudWindow).build();
            let _ = window.set_effects(Some(vibrancy));
        } else {
            let _ = window.set_effects(None);
        }
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let _ = (&window, blur);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(pty::PtyRegistry::default())
        .manage(lsp::LspRegistry::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("LumenCode")
            .inner_size(1100.0, 720.0)
            .min_inner_size(520.0, 360.0)
            .center()
            .visible(false)
            .transparent(true)
            .disable_drag_drop_handler()
            .devtools(false);

            #[cfg(target_os = "macos")]
            let builder = builder
                .decorations(true)
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);

            #[cfg(not(target_os = "macos"))]
            let builder = builder.decorations(false);

            let window = builder.build()?;

            let fallback_win = window.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(2500));
                if !fallback_win.is_visible().unwrap_or(true) {
                    let _ = fallback_win.show();
                }
            });

            #[cfg(target_os = "windows")]
            {
                let _ = window.with_webview(|webview| unsafe {
                    use webview2_com::AcceleratorKeyPressedEventHandler;
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                    use windows::core::Interface;
                    use windows::Win32::UI::Input::KeyboardAndMouse::{
                        GetKeyState, VK_CONTROL, VK_F5, VK_F7, VK_SHIFT,
                    };

                    let controller = webview.controller();
                    if let Ok(core) = controller.CoreWebView2() {
                        if let Ok(settings) = core.Settings() {
                            let _ = settings.SetAreDevToolsEnabled(false);
                            let _ = settings.SetIsZoomControlEnabled(false);
                            if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                                let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                            }
                        }
                    }

                    let mut token = 0i64;
                    let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
                        move |_ctrl, args| {
                            if let Some(args) = args {
                                let mut vkey = 0u32;
                                if args.VirtualKey(&mut vkey).is_ok() {
                                    let ctrl = GetKeyState(VK_CONTROL.0 as i32) < 0;
                                    let shift = GetKeyState(VK_SHIFT.0 as i32) < 0;
                                    let is_devtools_combo = ctrl
                                        && shift
                                        && matches!(vkey, 0x49 | 0x4A); // I, J (C libre para Ctrl+Shift+C en terminal)
                                    let is_blocked_fn =
                                        vkey == VK_F5.0 as u32 || vkey == VK_F7.0 as u32;

                                    if is_devtools_combo || is_blocked_fn {
                                        let _ = args.SetHandled(true);
                                    }
                                }
                            }
                            Ok(())
                        },
                    ));
                    let _ = controller.add_AcceleratorKeyPressed(&handler, &mut token);
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::pty_kill_all,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            lsp::lsp_stop_all,
            git::git_status,
            git::git_init,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_commit,
            git::git_undo_last_commit,
            git::git_branches,
            git::git_checkout,
            git::git_rename_branch,
            git::git_delete_branch,
            git::git_remote_op,
            git::git_show_file,
            git::git_apply_patch,
            git::git_stash_list,
            git::git_stash_push,
            git::git_stash_op,
            git::git_log,
            git::git_commit_files,
            git::git_add_gitignore,
            open_external_url,
            get_update_mode,
            set_window_appearance
        ])
        .build(tauri::generate_context!())
        .expect("error al construir la aplicación Lumen")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let pty_reg = app_handle.state::<pty::PtyRegistry>();
                pty::stop_all_sessions(&pty_reg);
                let registry = app_handle.state::<lsp::LspRegistry>();
                lsp::stop_all_processes(&registry);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_external_url_enforces_http_and_rejects_control_chars() {
        assert!(validate_external_url("https://example.com/?a=1&b=2").is_ok());
        assert!(validate_external_url("http://localhost:3000/test?x=1&y=2").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_url("https://").is_err());
        assert!(validate_external_url("https:///path").is_err());
        assert!(validate_external_url("https://example.com/a\"b").is_err());
        assert!(validate_external_url("https://example.com/a\\b").is_err());
        assert!(validate_external_url("https://example.com/a\ncalc").is_err());
        assert!(validate_external_url("https://example.com/a b").is_err());
    }
}
