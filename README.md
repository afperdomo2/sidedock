# Rincón

Barra flotante para GNOME Shell, pensada para Ubuntu en Wayland. Se arrastra desde
el asa `⠿`, recuerda su posición, se oculta en pantalla completa y (en las fases
siguientes) controla el reproductor activo y muestra CPU y RAM.

> Nombre provisional. UUID de la extensión: `rincon@felipe`.

## Requisitos

- Ubuntu 26.04 con GNOME Shell 50 en Wayland.
- GJS con módulos ES (sin dependencias externas).
- Para la sesión de pruebas: `mutter-dev-bin` y `gnome-shell-extension-manager`.

```bash
sudo apt install gnome-shell-extension-manager mutter-dev-bin
gnome-shell --version
```

## Instalación

```bash
./install.sh
```

El script compila el esquema GSettings y copia la extensión en
`~/.local/share/gnome-shell/extensions/rincon@felipe/`.

## Probar con la sesión de desarrollo

Desde la raíz del repositorio:

```bash
dbus-run-session gnome-shell --devkit --wayland
```

En otra terminal, apuntando al mismo bus D-Bus de la sesión de prueba, habilita la
extensión:

```bash
gnome-extensions enable rincon@felipe
```

Para ver los logs de la sesión de prueba:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell
```

Si la sesión `--devkit` se lanzó con `dbus-run-session`, los logs también aparecen
en la terminal donde se ejecutó. Para recargar cambios: deshabilita y vuelve a
habilitar la extensión, o reinicia la sesión de prueba.

## Uso

- Arrastra la barra desde el asa `⠿` (solo el asa inicia el movimiento).
- Los botones `⏮`, `⏯` y `⏭` controlan el reproductor activo por MPRIS
  (Spotify, Chrome, VLC, etc.). El icono central muestra pausa mientras suena y
  reproducción cuando está pausado. Si no hay reproductor, los botones quedan
  atenuados y desactivados.
- La barra no se sale del área visible del monitor y se recoloca si cambian los
  monitores o el área de trabajo.
- Se oculta automáticamente cuando hay una ventana en pantalla completa.
- La posición se guarda en GSettings (`org.gnome.shell.extensions.rincon`) y se
  restaura al reiniciar la sesión.

Para inspeccionar o reiniciar la posición guardada:

```bash
gsettings --schemadir ~/.local/share/gnome-shell/extensions/rincon@felipe/schemas \
  get org.gnome.shell.extensions.rincon has-position
gsettings --schemadir ~/.local/share/gnome-shell/extensions/rincon@felipe/schemas \
  reset-recursively org.gnome.shell.extensions.rincon
```

## Estado por fases

- **F1**: barra visible, arrastrable y con posición persistente.
- **F2**: controles del reproductor por MPRIS con estado en tiempo real.
- **F3**: CPU y RAM (pendiente).

## Estructura

| Archivo | Responsabilidad |
|---|---|
| `extension.js` | Ciclo de vida `enable()` / `disable()`. |
| `bar.js` | Actor de la barra, arrastre, límites y GSettings. |
| `media.js` | Cliente MPRIS por D-Bus: reproductores, estado y controles. |
| `stats.js` | Lectura asíncrona de `/proc` (F3). |
| `schemas/` | Esquema GSettings de la extensión. |
| `stylesheet.css` | Estilos de la barra. |
| `install.sh` | Instalación local para pruebas. |
