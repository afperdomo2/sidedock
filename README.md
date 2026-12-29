# 🪟 Sidedock

[![CI](https://github.com/afperdomo2/sidedock/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/afperdomo2/sidedock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/afperdomo2/sidedock?display_name=tag&sort=semver)](https://github.com/afperdomo2/sidedock/releases)
[![Cobertura](https://img.shields.io/badge/cobertura-src%2Flib_%E2%89%A590%25-brightgreen)](CONTRIBUTING.md)
[![Licencia](https://img.shields.io/badge/licencia-MIT-green)](LICENSE)

Barra flotante para GNOME Shell, pensada para Ubuntu en Wayland. Se arrastra
desde el asa `⠿`, recuerda su posición, se oculta en pantalla completa, controla
el reproductor activo (carátula, controles, ecualizador y volumen del sistema),
muestra CPU, RAM y SWAP con iconos y mini-barras (el disco queda en el panel de
consumos), vigila Docker (contenedores activos, RAM y disco) con un panel para
iniciar, detener y reiniciar contenedores, vigila los puertos TCP en escucha
con un panel para abrir, matar procesos o detener contenedores, muestra el
consumo mensual de OpenCode Go con los límites de 5 horas, semanal y mensual, y
muestra el estado del clima local con ubicación seleccionable.

> UUID de la extensión: `sidedock@felipe`.

## 📸 Capturas

Vista principal de la barra flotante sobre el escritorio de Ubuntu y sus paneles, con datos de ejemplo.

![Barra flotante de Sidedock en la parte inferior del escritorio, con reproductor, consumos, OpenCode Go, Puertos, Docker, Pomodoro y clima](docs/screenshots/barra.webp)

| Consumos del sistema | Puertos |
|---|---|
| <img src="docs/screenshots/consumos.webp" alt="Panel de consumos del sistema con tarjetas de CPU, disco, RAM y SWAP, carga media y procesos con más CPU y RAM"> | <img src="docs/screenshots/puertos.webp" alt="Panel de puertos en uso con filtros Todos y Dev, servicios conocidos, procesos, contenedores Docker y acciones"> |
| CPU, disco, RAM, SWAP, carga media y procesos principales. | Puertos TCP en escucha con filtros, apertura, copia, kill y parada de contenedores. |

| Docker | OpenCode Go |
|---|---|
| <img src="docs/screenshots/docker.webp" alt="Panel de Docker con resumen de disco, filtros Activos y Todos, contenedores agrupados por proyecto y acciones"> | <img src="docs/screenshots/opencode-go.webp" alt="Panel de OpenCode Go con los límites de 5 horas, semanal y mensual, y el historial mensual"> |
| Contenedores agrupados por proyecto, desglose de disco y acciones. | Límites de 5 horas, semanal y mensual, con historial mensual. |

| Clima | Pomodoro |
|---|---|
| <img src="docs/screenshots/clima.webp" alt="Panel del clima con temperatura, condición, sensación térmica, humedad, viento, pronóstico y buscador de municipios"> | <img src="docs/screenshots/pomodoro.webp" alt="Panel de Pomodoro con modos de trabajo y descanso, presets, cuenta atrás, barra de progreso y sesiones completadas"> |
| Clima actual, pronóstico y búsqueda de municipios. | Modos, presets, cuenta atrás y sesiones completadas. |

> Capturas de la extensión ejecutándose en GNOME Shell 50 con datos de ejemplo. Viven en
> [`docs/screenshots`](docs/screenshots).

## 🏗️ Arquitectura

![Diagrama de arquitectura de Sidedock](docs/architecture/sidedock-arquitectura.png)

La extensión se ejecuta dentro de GNOME Shell 50: `SidedockBar` construye la
interfaz `St`/`Clutter` y orquesta monitores asíncronos (`src/monitors/`) y
paneles (`src/popups/`). La configuración vive en GSettings y las credenciales
de OpenCode Go solo se mantienen en memoria.

- Explicación completa: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Diagrama HTML offline y versión oscura:
  [`docs/architecture/`](docs/architecture/README.md)
- Contexto para agentes de IA: [`docs/AGENTS.md`](docs/AGENTS.md)

## ✨ Características

### 🧲 Barra flotante

- Una sola fila compacta, de altura similar al dock y con fondo negro puro para
  pantallas OLED.
- A la izquierda el reproductor (con carátula, título con ecualizador inline,
  progreso y una fila de transporte y volumen); a la derecha las estadísticas
  apiladas y una tira de notificación: arriba OpenCode, Puertos y Docker
  separados por puntos, y debajo el clima en dos líneas.
- Arrastre desde el asa `⠿` (solo el asa inicia el movimiento); los límites se
  calculan una vez al empezar y se pausan las animaciones durante el arrastre
  para mantenerlo fluido.
- La barra no se sale del monitor y puede arrastrarse encima del dock (se limita
  a los límites del monitor, no al área de trabajo que excluye el dock). Se
  recoloca si cambian los monitores o el área de trabajo.
- Se oculta automáticamente cuando hay una ventana en pantalla completa.
- La posición se guarda en GSettings
  (`org.gnome.shell.extensions.sidedock`) y se restaura al reiniciar la sesión.
- El puntero cambia a mano abierta (`grab`) sobre el asa y a mano agarrada
  (`grabbing`) mientras se arrastra; el icono `⠿` no cambia.

### 🎵 Reproductor

- Muestra la carátula y el título del reproductor activo por MPRIS (Chrome,
  VLC, Spotify, etc.), una barra de progreso ancha (144 px, clic o arrastre para
  adelantar/atrasar) y una fila inferior con los botones de anterior/siguiente
  con triángulo y barra (`|◀`, `▶|`), reproducir/pausar a la izquierda y el
  volumen del sistema a la derecha.
- El ecualizador de píxeles es un glifo compacto de 5 barras integrado en la
  fila del título y ocupa toda la altura disponible.
- Sin reproductor, los controles y la barra quedan atenuados y desactivados, la
  carátula muestra un icono musical y el ecualizador queda quieto; el volumen
  sigue disponible porque pertenece al sistema.
- La posición se consulta periódicamente por D-Bus para no saturar el bus.

### 🔊 Volumen del sistema

- Icono de altavoz (clic para silenciar/activar) y barra arrastrable; los puntos
  de las barras de volumen y progreso crecen al pasar el cursor para mejorar la
  precisión.
- La rueda del ratón sobre el bloque sube o baja el volumen en pasos del 5 %.
- Usa Gvc, el mismo mezclador que GNOME Shell.

### 📊 Consumos del sistema

- CPU, RAM y SWAP en tres filas con icono, porcentaje y mini-barra de progreso.
  Se actualizan cada 2 segundos leyendo `/proc/stat` y `/proc/meminfo` de forma
  asíncrona.
- La CPU es el porcentaje de uso desde la lectura anterior; la RAM es la memoria
  usada (`MemTotal - MemAvailable`) y la SWAP es la swap usada
  (`SwapTotal - SwapFree`).
- Al pasar el cursor sobre un indicador aparece un tooltip con el detalle
  exacto (usado, total, porcentaje y libre o núcleos).
- Al hacer clic se abre el panel **Consumos del sistema** con tarjetas 2×2
  (CPU, Disco, RAM y SWAP) que muestran porcentaje, barra grande y valores
  usados/libres, sin reconstruirse en cada actualización.
- Debajo muestra la carga media (`/proc/loadavg`) y los 3 procesos con más CPU
  y más RAM, con botón para matar procesos propios (nunca los del sistema).

### 🔌 Puertos

- Muestra un icono de conector de 12 px junto a `Puertos` y el número de puertos
  de desarrollo en escucha (`ninguno`, `2 dev`); el total de puertos TCP queda en
  el panel.
- Al hacer clic se abre un panel con resumen, filtro **Todos/Dev** y lista de
  puertos con su servicio conocido (Vite, Next.js, PostgreSQL, Redis…),
  proceso/PID o contenedor Docker, y la dirección de escucha (`local`, `todas` o
  IP concreta).
- Cada fila permite **Abrir** en el navegador los servicios web, **Matar**
  procesos propios (`SIGTERM`; mientras tanto muestra `Matando…` y tras una
  breve espera el botón cambia a **Forzar** para `SIGKILL`) o **Detener** el
  contenedor que publica el puerto.
- Los procesos de otros usuarios o del sistema aparecen como `requiere root` o
  `protegido`, y los procesos críticos de GNOME/GNOME Shell nunca se pueden
  matar. Cada fila tiene también un botón para copiar su URL/dirección.
- Lee `ss -ltnpH` de forma asíncrona (intervalo configurable, 5 s por defecto),
  refresca al abrir el panel, muestra `Actualizando…` mientras consulta y
  conserva la posición del scroll si la lista no cambia.

### 🐳 Docker

- Muestra un icono de contenedor de 12 px, el texto `Docker`, un punto de estado
  y el número de contenedores encendidos (el logotipo completo queda en la
  cabecera del panel); la RAM y el espacio en disco siguen en el panel y en el
  texto accesible.
- Al hacer clic se abre un panel oscuro con el desglose de imágenes,
  contenedores, volúmenes y caché de build (con iconos) y el espacio total en
  disco.
- La lista abre filtrada en **Activos**, permite cambiar a **Todos** y tiene un
  interruptor aparte para agrupar por proyecto de Compose. Cada contenedor
  muestra un icono de estado, nombre, imagen, estado y tiempo en español (los
  detenidos en rojo) y botones **Detener**, **Iniciar**, **Reiniciar**,
  **Ver logs** y **Copiar ID**.
- Cada grupo Compose tiene acciones para iniciar, detener o reiniciar el
  proyecto y copiar su ruta. Los logs se ven dentro del mismo panel con un botón
  para volver.
- Habla con la API de Docker por el socket Unix `/var/run/docker.sock` de forma
  asíncrona, sin lanzar el comando `docker`; si Docker no está disponible
  muestra `—` sin errores.

### 🤖 OpenCode Go

- Muestra un icono de IA de 12 px, el texto `OpenCode` y el porcentaje mensual a
  la derecha, sin barra en la tira (`OpenCode Go` completo en el panel); el
  porcentaje pasa a ámbar entre 80 y 89 % y a rojo desde 90 % o con
  `rate-limited`.
- Al hacer clic se abre un panel con los tres límites que devuelve el servicio
  (`5 horas`, `Semanal` y `Mensual`), cada uno con su porcentaje, barra y hora
  de reinicio.
- Consulta `https://opencode.ai/inference/go/v1/usage` (intervalo configurable,
  5 min por defecto) y al abrir el panel. Muestra un pequeño historial mensual
  con los últimos valores (solo porcentajes y fechas, en
  `~/.cache/sidedock/opencode-usage-history.json`) y avisa con una notificación al
  cruzar 80 % y 90 %.
- La credencial se lee solo en memoria de `OPENCODE_API_KEY` (o
  `OPENCODE_GO_API_KEY`) y, si no existe, de `opencode auth export`; nunca se
  guarda en GSettings, en el repositorio ni se escribe en los logs. Si falta la
  credencial o falla la red, conserva el último dato y lo indica en el panel.

### 🍅 Pomodoro

- En reposo muestra solo el tomate rojo; al iniciar aparece la cuenta atrás al
  lado (`25:00`) y el color indica el estado (trabajo, pausa o descanso).
- Al hacer clic se abre un panel con modos `Trabajo · 25 min`,
  `Descanso · 5 min` y `Largo · 15 min` y presets rápidos según la fase activa
  (`15/25/45` min para trabajo, `3/5/10` para descanso, `10/15/30` para
  descanso largo), botones Iniciar/Pausar/Reanudar, Saltar y Reiniciar, barra
  de progreso y sesiones completadas hoy.
- Notifica al terminar cada fase y puede iniciar los descansos automáticamente;
  `Super+Alt+P` inicia o pausa el temporizador. `Super+Alt+R` también cicla
  hasta su panel.
- Preferencias: mostrar token, duraciones de trabajo/descanso, sesiones antes
  del descanso largo e inicio automático de descansos.

### 🌤️ Clima

- Dos columnas: una con el icono a color y la temperatura; otra con dos filas:
  condición arriba y municipio y departamento abajo (los textos se recortan con
  `…` si son más largos).
- Obtiene la ubicación aproximada por IP (cacheada 12 h en
  `~/.cache/sidedock/weather-location.json`) o usa la ubicación elegida a mano, y
  consulta Open-Meteo cada 10 minutos mediante Soup, sin API key ni
  dependencias externas.
- Al hacer clic se abre un panel con el clima actual (temperatura, condición,
  sensación térmica, humedad y viento) y un buscador de municipios
  (geocodificación de Open-Meteo) que guarda la selección (municipio y
  departamento) en GSettings y permite volver a la ubicación automática por IP
  indicando cuál está activa.
- Muestra máxima/mínima y probabilidad de lluvia, “Actualizado hace X”, botón de
  refrescar, botón para copiar el clima actual y estado
  `Actualizando…`/error. Si no hay red conserva la última lectura y, si aún no
  tiene datos, muestra `--°` y `Clima --`.

### 🖥️ Paneles e interfaz

- Los paneles de Puertos, Docker, Consumos y OpenCode Go se actualizan en vivo
  sin saltar al inicio de la lista ni parpadear; el texto secundario usa un
  tamaño mínimo de 10 px y mayor contraste.
- Los tokens de la tira muestran un tooltip detallado al pasar el cursor.
- Todos los popups comparten el campo de búsqueda estandarizado con icono de
  lupa y botón para limpiar cuando aplica.

## ⚙️ Preferencias, perfiles y atajo

La ventana de preferencias (`gnome-extensions prefs sidedock@felipe` o desde
Extensiones) permite:

- Activar/ocultar cada bloque de la barra.
- Activar el auto-ocultado de bloques en reposo (Puertos sin puertos dev, Docker
  sin daemon, OpenCode sin credencial y Clima sin datos).
- Elegir densidad (`Compacta`/`Cómoda`) y perfil de tira (`Todo`, `Trabajo`,
  `Personal`, `Presentación`).
- Elegir la unidad de clima (°C/°F) y los intervalos de refresco de Consumos,
  Puertos, Docker, OpenCode Go y Clima.
- Configurar Pomodoro: mostrar el tomate, duraciones de trabajo/descansos,
  sesiones antes del descanso largo e inicio automático de descansos.

`Super+Alt+R` cicla entre los paneles visibles y `Super+Alt+P` inicia o pausa
Pomodoro.

Para inspeccionar o reiniciar la posición guardada:

```bash
gsettings --schemadir ~/.local/share/gnome-shell/extensions/sidedock@felipe/schemas \
  get org.gnome.shell.extensions.sidedock has-position
gsettings --schemadir ~/.local/share/gnome-shell/extensions/sidedock@felipe/schemas \
  reset-recursively org.gnome.shell.extensions.sidedock
```

## 📋 Requisitos

- Ubuntu 26.04 con GNOME Shell 50 en Wayland.
- GJS con módulos ES (sin dependencias externas en runtime).
- Para desarrollo, lint y tests: Node.js 22+ y npm (ESLint y c8; no se copian
  a la extensión instalada).
- Opcional para OpenCode Go: el CLI `opencode` con la cuenta conectada
  (`opencode auth export` la lee) o la variable de entorno `OPENCODE_API_KEY`.
- Para la sesión de pruebas: `mutter-dev-bin` y
  `gnome-shell-extension-manager`.

```bash
sudo apt install gnome-shell-extension-manager mutter-dev-bin
gnome-shell --version
```

## 🚀 Instalación

Sidedock es una extensión de **GNOME Shell 50** (Ubuntu 26.04). Se instala por
usuario en `~/.local/share/gnome-shell/extensions/sidedock@felipe/`; no
requiere `sudo` ni herramientas de desarrollo.

### Desde GitHub Releases (sin clonar el repositorio)

Descarga `sidedock@felipe.shell-extension.zip` de la
[última release](https://github.com/afperdomo2/sidedock/releases/latest) y
instálalo de una de estas dos formas:

- Con **Extension Manager**: *Instalar desde archivo* y elige el zip.
- O por terminal:

```bash
gnome-extensions install --force sidedock@felipe.shell-extension.zip
```

Tras la primera instalación, GNOME Shell solo descubre la extensión nueva al
iniciar: cierra sesión y vuelve a entrar en Wayland. Después actívala desde la
app **Extensiones** o con:

```bash
gnome-extensions enable sidedock@felipe
```

Para actualizar, descarga el zip de la nueva release y repite la instalación (no
hay actualización automática). Para desinstalar, usa **Extension Manager** o
elimina la carpeta `~/.local/share/gnome-shell/extensions/sidedock@felipe/`.

### Desde el repositorio (desarrollo y pruebas locales)

```bash
make install
```

Equivale a `./install.sh`: compila el esquema GSettings y copia la extensión en
`~/.local/share/gnome-shell/extensions/sidedock@felipe/`. Después cierra sesión
y vuelve a entrar en Wayland, y actívala con `make enable` (o desde la app
**Extensiones**). En desarrollo puedes probarla antes en una sesión aislada con
`make dev`. Para quitarla: `make uninstall`.

Para generar el mismo zip que se adjunta a las releases:

```bash
make pack    # crea dist/sidedock@felipe.shell-extension.zip
```

## 🛠️ Comandos con Make

```bash
npm ci          # instala ESLint y c8 para lint/tests (solo desarrollo)
make            # muestra la ayuda
make hooks      # activa el hook local de Conventional Commits
make check      # valida sintaxis JS, metadata, esquema GSettings e instalador
make lint       # ESLint sobre todo el código JavaScript
make test       # tests unitarios con node:test
make coverage   # tests con cobertura de src/lib y umbrales
make install    # compila el esquema e instala la extensión
make pack       # genera dist/sidedock@felipe.shell-extension.zip
make dev        # instala y abre la sesión de desarrollo aislada con la extensión habilitada
make dev-stop   # cierra la sesión de desarrollo abierta
make logs       # sigue los logs de Sidedock en la sesión real de GNOME Shell
make enable     # fuerza la extensión activa en la sesión actual
make disable    # deshabilita la extensión en la sesión actual
make reload     # recarga estilos y estado (no recarga cambios de JS)
make uninstall  # deshabilita y elimina la extensión instalada
make schema     # compila solo el esquema GSettings en schemas/
make clean      # elimina artefactos de compilación del repositorio
```

## 🧪 Desarrollo y pruebas

### 🧹 Lint y tests unitarios

```bash
npm ci
npm run lint
npm test
npm run test:coverage
```

- **ESLint 10** valida todo el JavaScript con los globals de GJS (`global`,
  `console`, `TextDecoder`, `TextEncoder`, `logError`).
- Los **tests unitarios** usan `node:test` y cubren la lógica pura de `src/lib/`
  (formatos, parseo de `ss`, traducción de estados Docker, clima, OpenCode Go,
  Pomodoro y procesos protegidos). Se ejecutan tanto en Node como en GJS porque
  esos módulos no importan `gi://`.
- **Cobertura**: `npm run test:coverage` usa `c8`, mide solo `src/lib/**` y exige
  ≥90 % en líneas, funciones y sentencias, y ≥85 % en ramas.
- La interfaz `St`/`Clutter`, D-Bus y los paneles se siguen verificando a mano en
  la sesión de desarrollo; no se testean en CI porque requieren GNOME Shell real.

### 🧰 Sesión de desarrollo aislada

`make dev` cierra cualquier devkit anterior y ejecuta el equivalente a:

```bash
GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$(mktemp -d)" \
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland --mode=ubuntu & sleep 8; gnome-extensions enable sidedock@felipe; wait'
```

La sesión de desarrollo usa su propia configuración GSettings temporal, así que
no modifica la configuración ni las extensiones habilitadas de tu sesión real.
En esa configuración aislada se coloca el dock abajo (`dock-position 'BOTTOM'`) y
compacto (`extend-height false`) para que la ventana de desarrollo se parezca a
tu escritorio.

De forma manual sería:

```bash
./install.sh
DEV_CONFIG=$(mktemp -d)
GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$DEV_CONFIG" \
dbus-run-session -- bash -c \
  'gnome-shell --devkit --wayland --mode=ubuntu & sleep 8; gnome-extensions enable sidedock@felipe; wait'
```

La sesión `--devkit` abre una ventana anidada; los logs de la extensión aparecen
en esa misma terminal (busca `[sidedock]` o `JS ERROR`).

**Importante sobre recargar cambios:** GNOME Shell 50 carga las extensiones con
`import()` y GJS cachea los módulos ES durante toda la vida del proceso. Por eso
`disable` + `enable` no recarga cambios en `.js`: destruye la barra y vuelve a
crear la versión vieja desde la caché. Para ver cambios de código:

- En la sesión real: cierra sesión y vuelve a entrar en Wayland.
- En desarrollo: `make dev` (proceso nuevo); `make dev-stop` cierra el devkit
  actual.

`make reload` solo sirve para recargar estilos CSS o forzar el estado activo.

Para ver los logs del GNOME Shell de tu sesión real:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[sidedock\]|JS ERROR'
```

### 🧪 Probar cada fase

Hay etiquetas de Git para las fases 1–10 (`fase-1` … `fase-10`); las fases 11 y
siguientes viven en commits de `main`. Para probar una fase etiquetada:

```bash
git checkout fase-1   # o fase-2 … fase-10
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
  RAM y disco. Al hacer clic se abre la lista; prueba **Detener**, **Iniciar** y
  **Reiniciar** con un contenedor que puedas detener.
- **F6**: comprueba que la barra queda compacta y que el bloque del clima
  muestra icono, temperatura, condición y ciudad; con red debe actualizarse al
  activar la extensión.
- **F7**: el bloque `Docker` muestra luces de contenedores activos y un contador
  (`1 activo`, `2 activos`…); el panel abre en **Activos**, permite cambiar a
  **Todos**, muestra estados en español y resalta los detenidos en rojo. El
  bloque del clima usa iconos a color y, al hacer clic, permite buscar y elegir
  un municipio o volver a la ubicación automática por IP.
- **F8**: el icono de Docker es más compacto; el panel agrupa por proyecto de
  Compose (con interruptor `Agrupar`) y el bloque de estadísticas añade el uso
  del disco. En el reproductor aparecen barra de progreso con búsqueda, título
  más corto y ecualizador lateral; el clima muestra municipio y departamento en
  menos ancho y los puntos de las barras crecen al pasar el cursor.
- **F9**: el reproductor muestra solo el título, los botones anterior/siguiente
  usan iconos propios de un triángulo con barra y el ecualizador ocupa toda la
  altura. Las estadísticas se dividen en dos tarjetas (CPU+Disco y RAM+SWAP) con
  icono de disco duro, tooltip detallado al pasar el cursor y panel de consumos
  al hacer clic.
- **F10**: el bloque `Puertos` muestra cuántos puertos TCP están en escucha. Al
  hacer clic se abre un panel con filtro **Todos/Dev**, puerto, servicio conocido
  (Vite, PostgreSQL, Redis…), proceso y PID, dirección de escucha y acciones para
  abrir en el navegador, matar el proceso (primero `TERM` y luego `Forzar` con
  `KILL` si sigue vivo) o detener el contenedor Docker que publica el puerto.
  Además, el clima queda más angosto, las estadísticas vuelven a tres filas
  conservando el panel de consumos, el icono de Docker queda junto a su texto, el
  ecualizador y el volumen comparten una columna en el reproductor y la barra usa
  fondo negro OLED con arrastre optimizado.
- **F11**: el reproductor adopta una tira compacta sin columna lateral: el
  ecualizador de 5 barras queda inline en la fila del título, el bloque mide
  144 px (título útil de 126 px y progreso de 144 px) y el volumen comparte fila
  con los botones de transporte, alineado al borde derecho del progreso. El
  hueco entre `⏭` y el volumen baja a 7 px; sin reproductor, el volumen sigue
  activo y los controles de medios quedan atenuados.

Al terminar, vuelve a la rama principal: `git checkout main`.

## 🧭 Estado por fases

- **F1**: barra visible, arrastrable y con posición persistente.
- **F2**: controles del reproductor por MPRIS con estado en tiempo real.
- **F3**: CPU, RAM y SWAP leídas de `/proc` cada 2 segundos de forma asíncrona.
- **F4**: carátula, título/artista, ecualizador, volumen del sistema (Gvc),
  iconos y mini-barras de CPU/RAM/SWAP y layout de dos filas.
- **F5**: cliente Docker por socket Unix, métricas de contenedores activos, RAM,
  disco y panel de acciones para contenedores.
- **F6**: barra compacta en una fila, ecualizador de píxeles, panel de Docker con
  contraste oscuro y estado del clima.
- **F7**: logo nuevo de Docker, indicadores de contenedores activos, panel
  Docker con filtro Activos/Todos y estados en español, clima con ubicación
  seleccionable e iconos a color.
- **F8**: disco en las estadísticas, progreso/búsqueda en el reproductor,
  ecualizador lateral, puntos ampliados al pasar el cursor, Docker agrupado por
  proyecto Compose y clima más compacto.
- **F9**: reproductor solo con título e iconos propios de anterior/siguiente,
  ecualizador a toda altura, estadísticas en dos tarjetas 2×2 con icono de disco
  duro, tooltips detallados y panel de consumos al hacer clic.
- **F10**: bloque y panel de puertos TCP en escucha con etiquetas de servicios
  conocidos, integración con Docker, apertura en navegador y kill seguro.
- **F11**: reproductor en tira compacta con ecualizador inline de 5 barras,
  bloque de 144 px (progreso de 144 px) y volumen alineado con el transporte;
  sin columna lateral.
- **F12**: normaliza barra y paneles de consumos, puertos, Docker y clima.
- **F13**: añade el consumo de OpenCode Go en la barra y su panel de límites e
  historial.
- **F14**: iconos compactos, clima en dos líneas y tira dinámica.
- **F15**: clima en dos columnas con icono y temperatura destacados.
- **F16**: preferencias, perfiles, atajo global y mejoras de los paneles.
- **F17**: reorganiza módulos en `src/monitors/` y `src/popups/`.

## 🗂️ Estructura del proyecto

| Archivo / carpeta | Responsabilidad |
|---|---|
| `extension.js` | Ciclo de vida `enable()` / `disable()` (raíz, entrada de GNOME Shell). |
| `prefs.js` | Ventana de preferencias (raíz, bloques, perfiles, densidad, unidades, intervalos). |
| `src/bar.js` | Actor de la barra, filas, arrastre, límites, atajo y GSettings. |
| `src/paths.js` | Resolución de la carpeta raíz de la extensión para iconos. |
| `src/monitors/media.js` | Cliente MPRIS por D-Bus: reproductores, metadatos y controles. |
| `src/monitors/volume.js` | Volumen del sistema mediante Gvc. |
| `src/monitors/stats.js` | Lectura asíncrona de CPU, memoria, swap, disco, carga y procesos. |
| `src/monitors/docker.js` | Cliente y monitor asíncrono de Docker por socket Unix. |
| `src/monitors/ports.js` | Monitor asíncrono de puertos TCP en escucha con `ss` y kill seguro. |
| `src/monitors/opencodeGo.js` | Monitor del consumo de OpenCode Go y lectura segura de la credencial. |
| `src/monitors/weather.js` | Clima actual vía Open-Meteo y ubicación por IP o manual. |
| `src/monitors/pomodoro.js` | Temporizador Pomodoro (trabajo, descansos y notificaciones). |
| `src/popups/statsPopup.js` | Panel de consumos detallados y procesos principales. |
| `src/popups/dockerPopup.js` | Panel de contenedores con filtros, grupos, logs y acciones. |
| `src/popups/portsPopup.js` | Panel de puertos con filtros, apertura, copia, kill y parada de Docker. |
| `src/popups/opencodeGoPopup.js` | Panel con los límites de 5 horas, semanal, mensual e historial. |
| `src/popups/weatherPopup.js` | Panel del clima, pronóstico, copia y ubicación. |
| `src/popups/pomodoroPopup.js` | Panel de Pomodoro con modos, cuenta atrás y controles. |
| `src/searchEntry.js` | Campo de búsqueda estandarizado con icono de lupa y botón para limpiar. |
| `src/clipboard.js` | Utilidad para copiar textos al portapapeles. |
| `src/lib/` | Lógica pura sin `gi://` (formatos, parseo, traducciones, procesos, OpenCode, Pomodoro); compartida por GJS y los tests. |
| `tests/` | Tests unitarios con `node:test` para `src/lib/`. |
| `package.json` / `package-lock.json` / `eslint.config.js` | Tooling de desarrollo: scripts de lint/tests/cobertura y configuración de ESLint. |
| `icons/` | Iconos SVG propios (CPU, RAM, SWAP, disco, Docker, OpenCode Go y clima a color). |
| `icons/weather/` | Iconos SVG a color del clima (sol, luna, nubes, lluvia, etc.). |
| `schemas/` | Esquema GSettings de la extensión. |
| `stylesheet.css` | Estilos de la barra y de los paneles de Puertos, Docker, clima y consumos. |
| `install.sh` / `pack.sh` / `Makefile` | Instalación local, empaquetado `.shell-extension.zip` y comandos de desarrollo. |
| `ARCHITECTURE.md` | Arquitectura técnica, flujos de datos y guía para añadir bloques. |
| `CONTRIBUTING.md` | Cómo contribuir, pruebas locales y proceso de revisión. |
| `RUNBOOK.md` | Diagnóstico, recuperación y rollback ante fallos. |
| `docs/` | Diagrama de arquitectura (HTML/PNG), capturas de la barra y los paneles (`docs/screenshots/`) y contexto para agentes de IA. |
| `.github/workflows/ci.yml` | CI de GitHub Actions para la rama `main`: validación, ESLint, ShellCheck, tests y cobertura. |
| `.github/workflows/release.yml` / `.releaserc.json` | Release automática con semantic-release y zip adjunto al release al hacer `push` a `main`. |

## 📚 Documentación

| Documento | Para qué sirve |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Entender el diseño, los monitores, los paneles, GSettings y la caché. |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Preparar el entorno, enviar cambios y saber qué esperar del proceso. |
| [`RUNBOOK.md`](RUNBOOK.md) | Resolver fallos habituales, recuperar configuración y hacer rollback. |
| [`docs/AGENTS.md`](docs/AGENTS.md) | Contexto operativo para agentes de IA y mapa de archivos. |
| [`docs/README.md`](docs/README.md) | Índice de la carpeta `docs/`. |
| [`AGENTS.md`](AGENTS.md) | Reglas obligatorias de seguridad para un repositorio público. |
| [`docs/architecture/README.md`](docs/architecture/README.md) | Diagrama de arquitectura y créditos de iconos. |

## 🔐 Seguridad y credenciales

- No se commitean `.env`, tokens, claves privadas, rutas locales ni
  configuraciones personales; consulta las reglas completas en
  [`AGENTS.md`](AGENTS.md).
- La credencial de OpenCode Go se lee en memoria y nunca se persiste ni se
  imprime en logs.
- El panel de Puertos y el de Consumos aplican listas de procesos protegidos y
  solo permiten señales a procesos propios observados en el último escaneo.
- Si detectas un secreto ya commiteado, rótalo y limpia el historial antes de
  publicar; no basta con borrarlo en un commit nuevo.

## 🚑 Diagnóstico rápido

```bash
make logs   # logs [sidedock] y errores JS de la sesión real
make check  # validaciones locales
make dev    # sesión aislada para reproducir y depurar
```

Para problemas concretos (barra que no aparece, bloque vacío, Docker, OpenCode
Go, clima, rollback…) consulta [`RUNBOOK.md`](RUNBOOK.md).

## 🚀 Versiones y releases

El proyecto usa **Semantic Versioning** (`vX.Y.Z`) y releases automáticas con
**semantic-release** al hacer `push` a `main`.

| Commits | Versión |
|---|---|
| `fix` | PATCH (`1.0.1`) |
| `feat` | MINOR (`1.1.0`) |
| `feat!` o `BREAKING CHANGE:` | MAJOR (`2.0.0`) |
| `docs`, `test`, `ci`, `chore` | No genera release |

Los mensajes deben seguir Conventional Commits; activa el hook local con
`make hooks`. El workflow `.github/workflows/release.yml` crea el tag, la
GitHub Release con las notas y adjunta `sidedock@felipe.shell-extension.zip`
como asset. La versión instalada y la del paquete se derivan del último tag.

## 🤝 Contribuir

Las contribuciones se envían contra `main`. Antes de abrir un PR ejecuta
`make check`, `make lint`, `make test` (o `npm run test:coverage`), prueba el
cambio en `make dev` y revisa [`CONTRIBUTING.md`](CONTRIBUTING.md). La CI de
`.github/workflows/ci.yml` valida sintaxis JS, `metadata.json`, el esquema
GSettings, `install.sh`, ShellCheck, ESLint, tests con cobertura sobre
`src/lib/`, una instalación temporal y la ausencia de secretos evidentes.

## 📄 Licencia

Este proyecto se distribuye bajo la licencia [MIT](LICENSE). Puedes usarlo,
copiarlo, modificarlo, fusionarlo, publicarlo, distribuirlo, sublicenciarlo y
venderlo sin restricciones, siempre que conserves el aviso de copyright y la
licencia. El software se entrega "tal cual", sin garantías.
