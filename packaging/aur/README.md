# Paquete nativo de Arch Linux / CachyOS (`lumencode-bin`)

Este paquete instala LumenCode en Arch Linux, CachyOS, EndeavourOS y Manjaro usando el binario oficial enlazado directamente contra el `webkit2gtk-4.1` y Mesa/NVIDIA nativos del sistema (sin AppImage ni librerías viejas empaquetadas).

## Opción 1 (Recomendada): Repositorio `pacman` con actualizaciones automáticas

En cada release, GitHub Actions genera automáticamente el `.pkg.tar.zst` y actualiza la rama `gh-pages` (activa **Settings → Pages → Deploy from branch: `gh-pages`** en GitHub una sola vez).

1. Agrega el repositorio al final de `/etc/pacman.conf`:
   ```ini
   [lumencode]
   SigLevel = Optional TrustAll
   Server = https://ogeiddev.github.io/LumenCode/arch/$arch
   ```
2. Instala LumenCode:
   ```bash
   sudo pacman -Syu lumencode-bin
   ```
3. A partir de ahí, **`sudo pacman -Syu`** actualizará LumenCode automáticamente junto con el resto de tu sistema en cada nuevo release.

## Opción 2: Instalar el `.pkg.tar.zst` directo desde GitHub Releases

Descarga `lumencode-bin-<versión>-1-x86_64.pkg.tar.zst` desde los Releases de GitHub e instálalo con:
```bash
sudo pacman -U lumencode-bin-*.pkg.tar.zst
```

## Opción 3: Compilar el paquete localmente con `PKGBUILD`
```bash
cd packaging/aur
makepkg -si
```

## Publicar o actualizar en AUR (cuando haya cuenta en `aur.archlinux.org`)
1. Clona el repo del paquete en AUR (requiere cuenta y llave SSH en https://aur.archlinux.org):
   ```bash
   git clone ssh://aur@aur.archlinux.org/lumencode-bin.git /tmp/lumencode-bin
   ```
2. Copia el `PKGBUILD` actualizado y genera `.SRCINFO`:
   ```bash
   cp packaging/aur/PKGBUILD /tmp/lumencode-bin/
   cd /tmp/lumencode-bin
   updpkgsums
   makepkg --printsrcinfo > .SRCINFO
   ```
3. Haz commit y push al AUR:
   ```bash
   git add PKGBUILD .SRCINFO
   git commit -m "Release vX.Y.Z"
   git push
   ```
