// Evita que se abra una ventana de consola extra en Windows (release).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        // En AppImage compilado en Ubuntu 22.04 corriendo bajo Wayland (ej. Hyprland/Arch/CachyOS),
        // el renderizador DMABUF de WebKitGTK puede causar ghosting, lag y transparencia rota.
        // Solo se aplica dentro de AppImage + Wayland y respetando si el usuario definió la variable.
        let is_appimage = std::env::var_os("APPIMAGE").is_some();
        let is_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE")
                .map(|v| v.eq_ignore_ascii_case("wayland"))
                .unwrap_or(false);
        if is_appimage
            && is_wayland
            && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
        {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    lumen_lib::run()
}
