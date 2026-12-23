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
make install
```

Equivale a `./install.sh`: compila el esquema GSettings y copia la extensión en
`~/.local/share/gnome-shell/extensions/rincon@felipe/`.

## Comandos con Make

```bash
make            # muestra la ayuda
make install    # compila el esquema e instala la extensión
make dev        # instala y abre la sesión de desarrollo con la extensión habilitada
make logs       # sigue los logs de Rincón en la sesión real de GNOME Shell
make enable     # habilita la extensión en la sesión actual
make disable    # deshabilita la extensión en la sesión actual
make uninstall  # deshabilita y elimina la extensión instalada
make schema     # compila solo el esquema GSettings en schemas/
make clean      # elimina artefactos de compilación del repositorio
```

`make dev` ejecuta el equivalente a:

```bash
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland & sleep 8; gnome-extensions disable rincon@felipe 2>/dev/null || true; sleep 1; gnome-extensions enable rincon@felipe; wait'
```

La pausa de 1 segundo entre deshabilitar y habilitar es necesaria en GNOME Shell
50: el gestor de extensiones procesa el cambio de GSettings de forma asíncrona y
un enable inmediato puede dejar la extensión en estado `INACTIVE`.

Tras la primera instalación, GNOME Shell solo descubre la extensión nueva al
iniciar. Para verla en el escritorio real, cierra sesión y vuelve a entrar en
Wayland; en la sesión de desarrollo (`make dev`) aparece directamente.

## Probar con la sesión de desarrollo

La forma más directa es `make dev`, que instala la versión actual y lanza la
sesión de prueba habilitando la extensión dentro del mismo bus D-Bus efímero que
crea `dbus-run-session`. De forma manual sería:

```bash
./install.sh
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland & sleep 8; gnome-extensions disable rincon@felipe 2>/dev/null || true; sleep 1; gnome-extensions enable rincon@felipe; wait'
```

La sesión `--devkit` abre una ventana anidada; los logs de la extensión aparecen
en esa misma terminal (busca `[rincon]` o `JS ERROR`). También puedes lanzarla
como indica el flujo original:

```bash
dbus-run-session gnome-shell --devkit --wayland
```

y, desde otra terminal, ejecutar `gnome-extensions enable rincon@felipe` (esa
terminal usa el bus de tu sesión real, pero comparte la configuración dconf, así
que la extensión también queda habilitada para la sesión de prueba).

Para ver los logs del GNOME Shell de tu sesión real:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[rincon\]|JS ERROR'
```

Para recargar cambios: deshabilita y vuelve a habilitar la extensión
(`gnome-extensions disable rincon@felipe && gnome-extensions enable rincon@felipe`)
o reinicia la sesión de prueba.

### Probar cada fase

Cada fase está etiquetada en Git (`fase-1`, `fase-2`, `fase-3`). Para probar una
fase concreta:

```bash
git checkout fase-1   # o fase-2, fase-3
./install.sh
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland & sleep 8; gnome-extensions disable rincon@felipe 2>/dev/null; sleep 1; gnome-extensions enable rincon@felipe; wait'
```

- **F1**: arrastra la barra desde `⠿` hasta una esquina; cierra la sesión de
  prueba y vuelve a lanzarla. La barra debe aparecer en la misma posición y no
  debe poder salirse de la pantalla. Prueba también con un video en pantalla
  completa: la barra debe ocultarse.
- **F2**: con Chrome (video de YouTube), VLC o Spotify reproduciendo algo, pulsa
  `⏯` en la barra: el video debe pausarse o reanudarse y el icono debe cambiar
  entre pausa y reproducción. Prueba `⏮` y `⏭`. Sin reproductor abierto, los tres
  botones deben verse atenuados y no responder.
- **F3**: compara `CPU` y `RAM` con el Monitor del sistema mientras la barra se
  actualiza cada 2 segundos. La CPU puede variar ligeramente por el muestreo,
  pero debe seguir la misma tendencia; la RAM debe coincidir con la memoria usada.

Al terminar, vuelve a la rama principal: `git checkout main`.

## Uso

- Arrastra la barra desde el asa `⠿` (solo el asa inicia el movimiento).
- Los botones `⏮`, `⏯` y `⏭` controlan el reproductor activo por MPRIS
  (Spotify, Chrome, VLC, etc.). El icono central muestra pausa mientras suena y
  reproducción cuando está pausado. Si no hay reproductor, los botones quedan
  atenuados y desactivados.
- Las etiquetas `CPU`, `RAM` y `SWAP` se actualizan cada 2 segundos leyendo
  `/proc/stat` y `/proc/meminfo` de forma asíncrona. La CPU es el porcentaje de
  uso desde la lectura anterior, la RAM es la memoria usada
  (`MemTotal - MemAvailable`) y la SWAP es la swap usada
  (`SwapTotal - SwapFree`).
- El asa muestra una manita abierta `✋` al pasar el cursor y una manita
  agarrada `✊` mientras se arrastra.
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
- **F3**: CPU, RAM y SWAP leídas de `/proc` cada 2 segundos de forma asíncrona.

## Estructura

| Archivo | Responsabilidad |
|---|---|
| `extension.js` | Ciclo de vida `enable()` / `disable()`. |
| `bar.js` | Actor de la barra, arrastre, límites y GSettings. |
| `media.js` | Cliente MPRIS por D-Bus: reproductores, estado y controles. |
| `stats.js` | Lectura asíncrona de `/proc/stat` y `/proc/meminfo`. |
| `schemas/` | Esquema GSettings de la extensión. |
| `stylesheet.css` | Estilos de la barra. |
| `install.sh` | Instalación local para pruebas. |
