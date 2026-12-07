# Paquete AUR (`lumencode-bin`) para Arch Linux / CachyOS

Este `PKGBUILD` instala LumenCode en Arch Linux, CachyOS, EndeavourOS y Manjaro usando el binario oficial del release `.deb` enlazado directamente contra el `webkit2gtk-4.1` y Mesa nativos del sistema (sin AppImage ni librerías viejas empaquetadas).

## Probar localmente en CachyOS / Arch
```bash
cd packaging/aur
makepkg -si
```

## Publicar o actualizar en AUR
1. Clona el repo del paquete en AUR (requiere cuenta y llave SSH en https://aur.archlinux.org):
   ```bash
   git clone ssh://aur@aur.archlinux.org/lumencode-bin.git /tmp/lumencode-bin
   ```
2. Copia el `PKGBUILD` actualizado y genera `.SRCINFO`:
   ```bash
   cp packaging/aur/PKGBUILD /tmp/lumencode-bin/
   cd /tmp/lumencode-bin
   updpkgsums   # opcional: actualiza sha256sums automáticamente al cambiar pkgver
   makepkg --printsrcinfo > .SRCINFO
   ```
3. Haz commit y push al AUR:
   ```bash
   git add PKGBUILD .SRCINFO
   git commit -m "Release v0.8.0"
   git push
   ```

Una vez publicado, cualquier usuario de Arch / CachyOS podrá instalarlo con:
```bash
paru -S lumencode-bin
# o
yay -S lumencode-bin
```
