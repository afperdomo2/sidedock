# Rincón

Barra flotante para GNOME Shell, pensada para Ubuntu en Wayland. Se arrastra desde
el asa `⠿`, recuerda su posición, se oculta en pantalla completa, controla el
reproductor activo (carátula, controles, ecualizador y volumen del sistema),
muestra CPU, RAM y SWAP con iconos y mini-barras, vigila Docker (contenedores
activos, RAM y disco) con un panel para iniciar, detener y reiniciar contenedores
y muestra el estado del clima local.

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
make dev        # instala y abre la sesión de desarrollo aislada con la extensión habilitada
make dev-stop   # cierra la sesión de desarrollo abierta
make logs       # sigue los logs de Rincón en la sesión real de GNOME Shell
make enable     # fuerza la extensión activa en la sesión actual
make disable    # deshabilita la extensión en la sesión actual
make reload     # recarga estilos y estado (no recarga cambios de JS)
make uninstall  # deshabilita y elimina la extensión instalada
make schema     # compila solo el esquema GSettings en schemas/
make clean      # elimina artefactos de compilación del repositorio
```

`make dev` cierra cualquier devkit anterior y ejecuta el equivalente a:

```bash
GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$(mktemp -d)" \
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland --mode=ubuntu & sleep 8; gnome-extensions enable rincon@felipe; wait'
```

La sesión de desarrollo usa su propia configuración GSettings temporal, así que
no modifica la configuración ni las extensiones habilitadas de tu sesión real.
En esa configuración aislada se coloca el dock abajo (`dock-position 'BOTTOM'`) y
compacto (`extend-height false`) para que la ventana de desarrollo se parezca a
tu escritorio.

**Importante sobre recargar cambios:** GNOME Shell 50 carga las extensiones con
`import()` y GJS cachea los módulos ES durante toda la vida del proceso. Por eso
`disable` + `enable` no recarga cambios en `.js`: destruye la barra y vuelve a
crear la versión vieja desde la caché. Para ver cambios de código:

- En la sesión real: cierra sesión y vuelve a entrar en Wayland.
- En desarrollo: `make dev` (proceso nuevo); `make dev-stop` cierra el devkit actual.

`make reload` solo sirve para recargar estilos CSS o forzar el estado activo.

Tras la primera instalación, GNOME Shell solo descubre la extensión nueva al
iniciar. Para verla en el escritorio real, cierra sesión y vuelve a entrar en
Wayland; en la sesión de desarrollo (`make dev`) aparece directamente.

## Probar con la sesión de desarrollo

La forma más directa es `make dev`, que instala la versión actual y lanza la
sesión de prueba aislada habilitando la extensión dentro del mismo bus D-Bus
efímero que crea `dbus-run-session`. De forma manual sería:

```bash
./install.sh
DEV_CONFIG=$(mktemp -d)
GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$DEV_CONFIG" \
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland --mode=ubuntu & sleep 8; gnome-extensions enable rincon@felipe; wait'
```

La sesión `--devkit` abre una ventana anidada; los logs de la extensión aparecen
en esa misma terminal (busca `[rincon]` o `JS ERROR`). También puedes lanzarla
como indica el flujo original:

```bash
dbus-run-session gnome-shell --devkit --wayland --mode=ubuntu
```

y, desde otra terminal con el mismo `DBUS_SESSION_BUS_ADDRESS` y
`GSETTINGS_BACKEND=keyfile`/`XDG_CONFIG_HOME`, ejecutar
`gnome-extensions enable rincon@felipe`. Lo más sencillo es usar `make dev`.

Para ver los logs del GNOME Shell de tu sesión real:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[rincon\]|JS ERROR'
```

Para ver cambios de código en la sesión real reinicia la sesión (Wayland); en
desarrollo, relanza con `make dev` (o `make dev-stop` y `make dev`). `make reload`
solo recarga estilos CSS y el estado de la extensión.

### Probar cada fase

Cada fase está etiquetada en Git (`fase-1` … `fase-6`). Para probar una
fase concreta:

```bash
git checkout fase-1   # o fase-2, fase-3
make dev
```

- **F1**: arrastra la barra desde `⠿` hasta una esquina; cierra la sesión de
  prueba y vuelve a lanzarla. La barra debe aparecer en la misma posición y no
  debe poder salirse de la pantalla. Prueba también con un video en pantalla
  completa: la barra debe ocultarse.
- **F2**: con Chrome (video de YouTube), VLC o Spotify reproduciendo algo, pulsa
  `⏯` en la barra: el video debe pausarse o reanudarse y el icono debe cambiar
  entre pausa y reproducción. Prueba `⏮` y `⏭`. Sin reproductor abierto, los tres
  botones deben verse atenuados y no responder.
- **F3**: compara los valores de CPU, RAM y SWAP con el Monitor del sistema
  mientras la barra se actualiza cada 2 segundos. La CPU puede variar ligeramente
  por el muestreo, pero debe seguir la misma tendencia; la RAM y la SWAP deben
  coincidir con la memoria usada.
- **F4**: reproduce música y comprueba la carátula, el título/artista y el
  ecualizador animado; ajusta el volumen con la barra o la rueda del ratón y
  silencia con el icono de altavoz. Sin reproductor, los controles quedan
  atenuados y la carátula muestra el icono musical.
- **F5**: con Docker corriendo, el bloque `Docker` muestra contenedores activos,
  RAM y disco. Al hacer clic se abre la lista; prueba **Parar**, **Iniciar** y
  **Reiniciar** con un contenedor que puedas detener.
- **F6**: comprueba que la barra queda compacta y que el bloque del clima
  muestra icono, temperatura, condición y ciudad; con red debe actualizarse al
  activar la extensión.

Al terminar, vuelve a la rama principal: `git checkout main`.

## Uso

La barra es una sola fila compacta, de altura similar al dock: a la izquierda el
reproductor y el volumen del sistema; a la derecha las estadísticas apiladas,
Docker y el clima.

- Arrastra la barra desde el asa `⠿` (solo el asa inicia el movimiento).
- **Reproductor**: muestra la carátula, el título y el artista del reproductor
  activo por MPRIS (Chrome, VLC, Spotify, etc.) y los botones `⏮`, `⏯`, `⏭` y el
  volumen debajo de los datos de la pista, junto a un ecualizador de píxeles con
  degradado y un punto flotante que se anima mientras suena. Si no hay
  reproductor, los controles quedan atenuados y desactivados, la carátula muestra
  un icono musical y el ecualizador queda quieto.
- **Volumen del sistema**: icono de altavoz (clic para silenciar/activar) y barra
  arrastrable; la rueda del ratón sobre el bloque sube o baja el volumen en
  pasos del 5 %. Usa Gvc, el mismo mezclador que GNOME Shell.
- **CPU, RAM y SWAP**: cada valor lleva un icono y una mini-barra de progreso.
  Se actualizan cada 2 segundos leyendo `/proc/stat` y `/proc/meminfo` de forma
  asíncrona. La CPU es el porcentaje de uso desde la lectura anterior, la RAM es
  la memoria usada (`MemTotal - MemAvailable`) y la SWAP es la swap usada
  (`SwapTotal - SwapFree`).
- **Docker**: muestra contenedores activos, RAM usada por los contenedores en
  ejecución y espacio total en disco (imágenes, contenedores, volúmenes y caché
  de build). Al hacer clic se abre un panel oscuro con la lista de contenedores
  y botones **Parar**, **Iniciar** y **Reiniciar**. Habla con la API de Docker
  por el socket Unix `/var/run/docker.sock` de forma asíncrona, sin lanzar el
  comando `docker`; si Docker no está disponible muestra `Docker --` sin
  errores.
- **Clima**: muestra icono, temperatura, condición y ciudad. Obtiene la ubicación
  aproximada por IP (cacheada 12 h en `~/.cache/rincon/weather-location.json`) y
  consulta Open-Meteo cada 10 minutos mediante Soup, sin API key ni dependencias
  externas. Si no hay red conserva la última lectura y, si aún no tiene datos,
  muestra `--°` y `Clima --`.
- El puntero del ratón cambia a mano abierta (`grab`) sobre el asa y a mano
  agarrada (`grabbing`) mientras se arrastra; el icono `⠿` del asa no cambia.
- La barra no se sale del monitor y puede arrastrarse encima del dock (se limita
  a los límites del monitor, no al área de trabajo que excluye el dock). Se
  recoloca si cambian los monitores o el área de trabajo.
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
- **F4**: carátula, título/artista, ecualizador, volumen del sistema (Gvc),
  iconos y mini-barras de CPU/RAM/SWAP y layout de dos filas.
- **F5**: cliente Docker por socket Unix, métricas de contenedores activos, RAM,
  disco y panel de acciones para contenedores.
- **F6**: barra compacta en una fila, ecualizador de píxeles, panel de Docker con
  contraste oscuro y estado del clima.

## Estructura

| Archivo | Responsabilidad |
|---|---|
| `extension.js` | Ciclo de vida `enable()` / `disable()`. |
| `bar.js` | Actor de la barra, filas, arrastre, límites y GSettings. |
| `media.js` | Cliente MPRIS por D-Bus: reproductores, metadatos y controles. |
| `volume.js` | Volumen del sistema mediante Gvc. |
| `stats.js` | Lectura asíncrona de `/proc/stat` y `/proc/meminfo`. |
| `docker.js` | Cliente y monitor asíncrono de Docker por socket Unix. |
| `dockerPopup.js` | Panel de contenedores con acciones de inicio/parada/reinicio. |
| `weather.js` | Clima actual vía Open-Meteo y ubicación aproximada por IP. |
| `icons/` | Iconos SVG symbolic propios (CPU, RAM, SWAP, Docker). |
| `schemas/` | Esquema GSettings de la extensión. |
| `stylesheet.css` | Estilos de la barra y del panel de Docker. |
| `install.sh` | Instalación local para pruebas. |
