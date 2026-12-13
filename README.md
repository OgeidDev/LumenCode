<div align="center">

# LumenCode

**Un editor de código minimalista, rápido y nativo pensado para escribir sin distracciones.**

<br />

<img src="docs/assets/lumencode-preview.jpg" alt="Vista previa de LumenCode mostrando sus distintos temas visuales, explorador de archivos y resaltado de sintaxis" width="100%" />

<sub><i>LumenCode en distintos temas visuales: interfaz limpia, ligera y enfocada en el código.</i></sub>

</div>

<br />

LumenCode reúne lo esencial de un editor moderno en una interfaz ligera y coherente: edición cómoda, navegación de proyectos, control de versiones, terminal integrada y herramientas de análisis en tiempo real, todo sin la sobrecarga de los entornos tradicionales.

---

## Instalación

Descarga la última versión desde **[GitHub Releases](https://github.com/OgeidDev/LumenCode/releases/latest)** según tu sistema operativo:

### Windows

1. Descarga el instalador `.exe` (NSIS) o `.msi` desde [GitHub Releases](https://github.com/OgeidDev/LumenCode/releases/latest).
2. Ejecuta el instalador y sigue el asistente.

### macOS

1. Descarga el archivo `.dmg` correspondiente a tu Mac desde [GitHub Releases](https://github.com/OgeidDev/LumenCode/releases/latest):
   - **Apple Silicon (M1/M2/M3/M4):** `aarch64`
   - **Intel:** `x64`
2. Abre el `.dmg` y arrastra **LumenCode** a la carpeta **Aplicaciones**.

### Linux

#### Arch Linux / CachyOS / EndeavourOS / Manjaro *(Recomendado: repositorio `pacman`)*

Agrega el repositorio oficial una sola vez (funciona en `bash`, `zsh` y `fish`):

```bash
printf '\n[lumencode]\nSigLevel = Optional TrustAll\nServer = https://ogeiddev.github.io/LumenCode/arch/$arch\n' | sudo tee -a /etc/pacman.conf
sudo pacman -Syu lumencode-bin
```

> Si prefieres instalar manualmente sin agregar el repositorio, descarga `lumencode-bin-*.pkg.tar.zst` desde [Releases](https://github.com/OgeidDev/LumenCode/releases/latest) y ejecuta `sudo pacman -U lumencode-bin-*.pkg.tar.zst`.

#### Ubuntu / Debian / Linux Mint (`.deb`)

Descarga el paquete `.deb` desde [Releases](https://github.com/OgeidDev/LumenCode/releases/latest) e instálalo con:

```bash
sudo apt install ./LumenCode_*_amd64.deb
```

#### Fedora / openSUSE (`.rpm`)

Descarga el paquete `.rpm` desde [Releases](https://github.com/OgeidDev/LumenCode/releases/latest) e instálalo con:

```bash
sudo dnf install ./LumenCode-*.rpm
```

#### Cualquier distribución (`.AppImage`)

Descarga el `.AppImage` desde [Releases](https://github.com/OgeidDev/LumenCode/releases/latest), dale permisos de ejecución y ábrelo:

```bash
chmod +x LumenCode_*.AppImage
./LumenCode_*.AppImage
```

---

### Actualizaciones

| Plataforma / Formato | ¿Se actualiza sola? | Cómo actualizar |
| --- | :---: | --- |
| **Windows** (`.exe` / `.msi`) | ✅ Sí | Automático desde el botón **Actualizar** dentro de LumenCode. |
| **macOS** (`.dmg`) | ✅ Sí | Automático desde el botón **Actualizar** dentro de LumenCode. |
| **Linux (`.AppImage`)** | ✅ Sí | Automático desde el botón **Actualizar** dentro de LumenCode. |
| **Arch / CachyOS** (repo `pacman`) | 🔔 Aviso en la app | Ejecuta `sudo pacman -Syu` (actualiza junto con el sistema). |
| **Linux nativo** (`.deb`, `.rpm`, `.pkg.tar.zst` manual) | 🔔 Aviso en la app | Haz clic en **Actualizar** para abrir el último Release e instala el paquete nuevo con `apt`, `dnf` o `pacman -U`. |

> **¿Por qué Linux nativo no sobrescribe el binario automáticamente?**  
> En instalaciones del sistema (`/usr/bin/lumen`), el ejecutable pertenece al gestor de paquetes (`pacman`, `apt`, `dnf`) y está enlazado a tu `webkit2gtk` y drivers GPU nativos. Por seguridad y estabilidad (especialmente en Wayland/NVIDIA), LumenCode te avisa cuando hay una versión nueva en lugar de sobrescribirlo con un AppImage.

---

## Nuestra visión

Queremos un editor que se sienta inmediato y que deje el protagonismo al código. Nuestros objetivos son:

- **Rapidez real:** abrir, editar y navegar sin esperas ni interfaces que se interpongan.
- **Foco:** una experiencia limpia, con la información justa en el momento justo.
- **Potencia sin ruido:** autocompletado, diagnósticos, Git y terminal integrados, sin convertir el editor en un laberinto de paneles.
- **Sensación nativa:** un comportamiento ágil y consistente en cada sistema operativo.
- **Personalización:** temas, iconos, tipografía y comportamiento adaptables a cada persona.
- **Evolución abierta:** un proyecto que crece de forma transparente y con la comunidad.

---

## Funcionalidades

### Edición de código

- Resaltado de sintaxis para una amplia variedad de lenguajes.
- Pestañas con indicador de cambios sin guardar.
- Autocompletado contextual, incluidos **auto-imports** y fragmentos de código.
- Diagnósticos en tiempo real: errores y advertencias señalados directamente en el editor y reunidos en el panel de **Problemas**.
- Soporte de servidores de lenguaje para completado, errores, información al pasar el cursor y navegación a definiciones.
- Búsqueda y reemplazo, selección múltiple, plegado de código, deshacer y rehacer.
- Apertura de archivos individuales o de proyectos completos.
- Vista previa integrada de imágenes.
- Soporte de dotfiles (por ejemplo `.env`): el scope del plugin FS permite componentes que empiezan por punto.

### Explorador de proyectos

- Árbol de archivos y carpetas con navegación clara.
- Crear, renombrar y eliminar archivos o carpetas.
- Actualización, expansión y colapso del árbol.
- Acceso rápido a los archivos abiertos y al proyecto actual.

### Control de versiones

- Estado de los cambios del proyecto en tiempo real.
- Preparar y quitar cambios del área de staging.
- Descartar modificaciones y crear commits.
- Deshacer el último commit.
- Gestión de ramas y operaciones con repositorios remotos: actualizar, traer, subir cambios.
- Historial de commits y diferencias lado a lado.
- Resolución de conflictos de fusión.
- Añadir archivos al archivo de exclusiones del repositorio.

### Terminal integrada

- Terminal dentro del editor, sincronizada con el directorio del proyecto.
- Ejecución de comandos sin salir de la aplicación.
- Historial de salida y conservación del directorio de trabajo.

### Apariencia y personalización

- Temas claros y oscuros, y paletas de la comunidad.
- Temas de iconos para archivos y carpetas, incluidos temas personalizados.
- Ajustes de tipografía, tamaño de fuente, cursor y comportamiento del editor.
- Catálogo de extensiones de apariencia.
- Animaciones discretas que respetan la preferencia de movimiento reducido del sistema.

### Preferencias

Un panel de preferencias integrado reúne la configuración de edición, apariencia, extensiones y atajos, con buscador para encontrar cada opción rápidamente.

---

## Lenguajes

LumenCode reconoce y resalta, entre otros:

JavaScript, TypeScript, JSX/TSX, HTML, CSS, JSON, Markdown, Python, Rust, C/C++, Java, C#, Go, PHP, SQL, YAML, XML, TOML, Kotlin, Swift, Dart, Ruby, Lua, Shell, PowerShell, Dockerfile y archivos de configuración habituales.

La lista crece con el proyecto.

---

## Atajos principales

| Acción | Atajo |
| --- | --- |
| Abrir archivo | `Ctrl/Cmd + O` |
| Abrir carpeta de proyecto | `Ctrl/Cmd + Shift + O` |
| Nuevo archivo | `Ctrl/Cmd + N` |
| Guardar | `Ctrl/Cmd + S` |
| Guardar como | `Ctrl/Cmd + Shift + S` |
| Cerrar pestaña | `Ctrl/Cmd + W` |
| Mostrar u ocultar explorador | `Ctrl/Cmd + B` |
| Mostrar u ocultar control de versiones | `Ctrl/Cmd + Shift + G` |
| Mostrar u ocultar terminal | Ctrl/Cmd + \` (acento grave) |
| Buscar | `Ctrl/Cmd + F` |
| Aumentar tamaño de fuente | `Ctrl/Cmd + +` |
| Disminuir tamaño de fuente | `Ctrl/Cmd + -` |
| Restablecer tamaño de fuente | `Ctrl/Cmd + 0` |
| Preferencias | `Ctrl/Cmd + ,` |

Además, el editor incorpora atajos de edición habituales: selección múltiple, plegado de código, autocompletado, búsqueda y navegación.

---

## Estado del proyecto

LumenCode está en **desarrollo activo**. La aplicación evoluciona de forma constante: se añaden funcionalidades, se pulen detalles de la experiencia y se mejora el rendimiento. Algunos comportamientos y atajos pueden cambiar entre versiones.

---

## Licencia

LumenCode se distribuye bajo la **Licencia Pública General de GNU v3.0 (GPL-3.0)**. Consulta el archivo [LICENSE](LICENSE) para más detalles.
