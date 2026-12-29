# 🏗️ Arquitectura de Sidedock

Sidedock es una extensión de GNOME Shell 50 escrita en GJS (módulos ES) para
Ubuntu en Wayland. En runtime no tiene dependencias externas de npm, pip ni binarios
propios: todo el código vive en el repositorio y usa las bibliotecas que ya
ofrece GNOME (`Clutter`, `St`, `Shell`, `Meta`, `Gio`, `GLib`, `Soup`, `Gvc`,
`Gtk`, `Adw`).

> Diagrama de arquitectura: [`docs/architecture/sidedock-arquitectura.png`](docs/architecture/sidedock-arquitectura.png)
> · [versión oscura](docs/architecture/sidedock-arquitectura-dark.png)
> · [HTML interactivo y offline](docs/architecture/sidedock-arquitectura.html)

![Arquitectura de Sidedock](docs/architecture/sidedock-arquitectura.png)

## 🎯 Principios de diseño

- **Un solo proceso de interfaz dentro de GNOME Shell**: `extension.js` crea
  `SidedockBar`, un actor `St`/`Clutter` que se añade al *top chrome* de GNOME
  Shell. Los paneles son popups `St`/`PopupMenu` anclados a los botones de la
  barra.
- **Sin bloqueo del hilo principal**: las lecturas de disco, red y procesos se
  hacen con APIs asíncronas de `Gio`, `Soup` y `Gio.Subprocess`, con
  `Gio.Cancellable` y temporizadores de `GLib`. El hilo de GNOME Shell nunca
  espera una operación de E/S.
- **Monitores como fuentes de estado**: cada bloque tiene un monitor que
  mantiene su último estado, notifica cambios mediante un callback y expone
  acciones concretas. La barra solo pinta el estado y conecta los clics con los
  paneles.
- **Limpieza explícita**: cada monitor y panel implementa `destroy()` y libera
  temporizadores, señales D-Bus/GSettings, subprocesos, `Cancellable`s y
  actores. `SidedockExtension.disable()` destruye la barra completa.
- **Configuración centralizada**: `GSettings` es la fuente de verdad para
  posición, visibilidad, densidad, perfiles, unidades e intervalos. La ventana
  de preferencias (`prefs.js`, proceso GTK4/libadwaita separado) y la barra
  comparten el mismo esquema `org.gnome.shell.extensions.sidedock`.
- **Degradación elegante**: si Docker no está disponible, no hay red, falta la
  credencial de OpenCode Go o no hay reproductor, el bloque conserva el último
  dato válido o muestra un estado vacío (`—`, `--°`, controles atenuados) sin
  lanzar errores al usuario.
- **Secretos solo en memoria**: las credenciales de OpenCode Go se leen de
  variables de entorno o de `opencode auth export`, se usan para una petición
  HTTP y nunca se escriben en GSettings, logs, caché ni repositorio.

## 🔄 Ciclo de vida

```text
extension.js · enable()
  ├─ getSettings()
  └─ new SidedockBar(settings)
       ├─ construye el actor St/BoxLayout y lo añade a Main.layoutManager
       ├─ drag desde el asa ⠿, límites de monitor y persistencia de posición
       ├─ VolumeController (Gvc) + MediaController (MPRIS/D-Bus)
       ├─ StatsMonitor + StatsPopup
       ├─ DockerMonitor + DockerPopup
       ├─ PortMonitor + PortPopup (con callback a DockerMonitor)
       ├─ WeatherMonitor + WeatherPopup
       ├─ OpenCodeGoMonitor + OpenCodeGoPopup
       ├─ listeners de GSettings (visibilidad, densidad, intervalos…)
       └─ atajo global Super+Alt+R (ciclo de paneles)

extension.js · disable()
  └─ SidedockBar.destroy()
       ├─ destruye popups y monitores
       ├─ desconecta señales, quita keybinding y retira el actor del chrome
       └─ libera temporizadores y actores auxiliares
```

`SidedockBar` también escucha cambios de monitores/áreas de trabajo
(`monitors-changed`, `workareas-changed`) para recolocar la barra dentro de los
límites del monitor, y usa `trackFullscreen` de `Main.layoutManager` para
ocultarse cuando hay una ventana en pantalla completa.

## 🧩 Módulos

| Archivo | Responsabilidad |
|---|---|
| `extension.js` | Entrada de GNOME Shell. `enable()` crea la barra con `getSettings()`; `disable()` la destruye. |
| `prefs.js` | Ventana de preferencias `Adw`/`Gtk4`: bloques visibles, autoocultado, densidad, perfil, unidad de clima e intervalos. Escribe directamente en GSettings. |
| `src/bar.js` | Orquestador de la interfaz. Construye la barra, el reproductor, el volumen, los chips de consumos, los tokens de servicios y el clima. Gestiona arrastre, límites, tooltips, atajo, visibilidad y notificaciones. |
| `src/paths.js` | Calcula `EXTENSION_DIR` a partir de `import.meta.url` para resolver iconos locales. |
| `src/clipboard.js` | Utilidad mínima para copiar texto con `St.Clipboard`. |
| `src/searchEntry.js` | Campo de búsqueda reutilizable con lupa, botón de limpiar y callbacks. |
| `src/lib/format.js` | Formateo puro de bytes, memoria y temporizadores (`mm:ss`). |
| `src/lib/ports.js` | Parseo puro de `ss -ltnpH`, direcciones de escucha y puertos conocidos. |
| `src/lib/docker.js` | Traducción de estados/duraciones Docker, desglose de disco, logs y memoria pura. |
| `src/lib/weather.js` | Mapeo puro de códigos WMO a descripción e icono. |
| `src/lib/opencode.js` | Parseo de medidores, credencial CLI, historial saneado y errores de uso. |
| `src/lib/pomodoro.js` | Fases, cadencia de descanso largo y límites de presets Pomodoro. |
| `src/lib/processes.js` | Reglas compartidas de procesos protegidos para Consumos y Puertos. |
| `tests/*.test.js` | Tests unitarios con `node:test` sobre `src/lib/` (se ejecutan con Node, sin GNOME Shell). |
| `src/monitors/media.js` | Cliente MPRIS por D-Bus de sesión: detecta reproductores, sigue metadatos/estado y envía play/pausa, anterior/siguiente, búsqueda y posición. |
| `src/monitors/volume.js` | Volumen del sistema con `Gvc.MixerControl` (mismo mezclador que GNOME Shell): sink por defecto, mute, pasos del 5 %. |
| `src/monitors/stats.js` | Lecturas asíncronas de `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, uso de disco y procesos vía `ps`; kill protegido. |
| `src/monitors/docker.js` | Cliente HTTP/1.0 sobre el socket Unix `/var/run/docker.sock` y monitor periódico de contenedores, métricas, disco y logs; acciones start/stop/restart. |
| `src/monitors/ports.js` | Ejecuta `ss -ltnpH` de forma asíncrona, parsea puertos TCP en escucha, cruza puertos publicados por Docker y permite `TERM`/`KILL` seguros. |
| `src/monitors/opencodeGo.js` | Consulta el uso de OpenCode Go por HTTPS, resuelve la credencial en memoria, guarda historial mensual en caché y notifica umbrales. |
| `src/monitors/weather.js` | Ubicación por IP (con caché) o manual, pronóstico actual/diario de Open-Meteo y estado tolerante a fallos. |
| `src/popups/statsPopup.js` | Tarjetas 2×2 (CPU, disco, RAM, SWAP), carga media y procesos con más CPU/RAM. |
| `src/popups/dockerPopup.js` | Resumen de imágenes/contenedores/volúmenes/caché, filtros Activos/Todos, agrupación Compose, logs y acciones por contenedor o grupo. |
| `src/popups/portsPopup.js` | Lista filtrable Todos/Dev, apertura de URLs, copia, kill en dos pasos y parada del contenedor que publica el puerto. |
| `src/popups/opencodeGoPopup.js` | Límites de 5 horas, semanal y mensual con porcentaje, barra y hora de reinicio; historial reciente. |
| `src/popups/weatherPopup.js` | Clima actual, sensación térmica, humedad, viento, máxima/mínima, lluvia, refresco, copia y buscador de municipios con geocodificación de Open-Meteo. |
| `schemas/org.gnome.shell.extensions.sidedock.gschema.xml` | Esquema GSettings con todas las claves y rangos. |
| `stylesheet.css` | Tokens visuales y estilos de la barra, tooltips y paneles. |
| `icons/` | Iconos SVG propios y juego de iconos de clima. |
| `install.sh` / `pack.sh` / `Makefile` | Instalación local, empaquetado `.shell-extension.zip`, sesión de desarrollo aislada, logs, recarga y limpieza. |

## 📊 Flujos de datos por bloque

| Bloque | Fuente y monitor | Panel y acciones | Claves GSettings | Caché / persistencia |
|---|---|---|---|---|
| **Reproductor** | MPRIS en el bus de sesión (`org.mpris.MediaPlayer2.*`) vía `MediaController`; posición consultada cada 1 s. | Sin panel: controles en la barra (play/pausa, anterior/siguiente, búsqueda y carátula). | — | Carátula en memoria (`Map` con URLs ya cargadas). |
| **Volumen** | `Gvc.MixerControl` vía `VolumeController`. | Sin panel: botón de mute y barra arrastrable; rueda del ratón en pasos del 5 %. | — | Estado en memoria. |
| **Consumos** | `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, uso de disco y `ps` vía `StatsMonitor`. Procesos cada 5 s. | `StatsPopup`: tarjetas 2×2, carga media, top CPU/RAM y kill de procesos propios. | `stats-interval` (2 s) | Estado en memoria. |
| **Puertos** | `ss -ltnpH` vía `Gio.Subprocess` (`PortMonitor`); cruza puertos publicados por Docker. | `PortPopup`: filtro Todos/Dev, abrir URL, copiar, matar (`TERM` → `Forzar`/`KILL`) o detener contenedor. | `ports-interval` (5 s) | Estado en memoria. |
| **Docker** | API HTTP/1.0 sobre `/var/run/docker.sock` (`DockerClient` + `DockerMonitor`); `df` cada 60 s. | `DockerPopup`: filtro Activos/Todos, agrupar por Compose, logs, copiar ID, iniciar/detener/reiniciar contenedor o grupo. | `docker-interval` (10 s) | Estado en memoria; sin daemon → `available: false`. |
| **OpenCode Go** | `OpenCodeGoMonitor`: `GET https://opencode.ai/inference/go/v1/usage` con `Authorization: Bearer`; credencial desde `OPENCODE_API_KEY`, `OPENCODE_GO_API_KEY` o `opencode auth export`. | `OpenCodeGoPopup`: límites de 5 h, semanal y mensual, reinicios e historial; notificaciones del 80 % y 90 %. | `opencode-interval` (300 s) | `~/.cache/sidedock/opencode-usage-history.json` (máx. 96 puntos, solo porcentaje y fecha). |
| **Clima** | `WeatherMonitor`: ubicación por `https://ipwho.is/` o GSettings; pronóstico `https://api.open-meteo.com/v1/forecast`. | `WeatherPopup`: clima actual, máxima/mínima, lluvia, copia, refrescar y búsqueda de municipio (`geocoding-api.open-meteo.com`); guarda ubicación manual o vuelve a automática. | `weather-custom-location`, `weather-place`, `weather-latitude`, `weather-longitude`, `weather-unit`, `weather-interval` (600 s) | `~/.cache/sidedock/weather-location.json` (ubicación IP válida 12 h). |

### Detalles de integración

- **Docker**: `DockerClient` abre un socket Unix con `Gio.SocketClient` y
  escribe peticiones HTTP/1.0 manuales (`/containers/json`, `/containers/{id}/stats`,
  `/containers/{id}/start|stop|restart`, `/containers/{id}/logs`, `/system/df`).
  No invoca el binario `docker`. `PortMonitor` recibe `publishedPorts` de
  `DockerMonitor` para etiquetar los puertos con su contenedor.
- **Puertos**: solo se pueden matar PIDs presentes en el último escaneo y que
  no estén en la lista de procesos protegidos (GNOME Shell, `gsd-*`, systemd,
  display manager, etc.). Primero se envía `SIGTERM`; si el proceso sigue vivo,
  el panel ofrece `Forzar` (`SIGKILL`).
- **Consumos**: el kill de procesos también aplica una lista de procesos
  protegidos y nunca mata procesos del sistema ni de otros usuarios.
- **OpenCode Go**: el historial guarda únicamente `{at, percent}`; nunca el
  token. Si la credencial falta o la petición falla, se conserva el último
  estado y el panel indica el problema. La notificación se reinicia cuando
  cambia el periodo/estado.
- **Clima**: los cambios en claves de clima disparan un debounce de 150 ms que
  reinicia el temporizador y refresca. Sin red se conserva la última lectura;
  sin datos se muestra `--°` y `Clima --`.
- **Reproductor**: `MediaController` se suscribe a `NameOwnerChanged` del bus
  de sesión, crea proxies MPRIS y escucha `g-properties-changed`; la posición se
  consulta periódicamente para no saturar D-Bus.
- **Volumen**: usa `Gvc.MixerControl` abierto al arrancar; escucha cambios del
  sink por defecto y del estado del control para reflejar mute/volumen
  externos.

## 💾 Estado y persistencia

### GSettings (`org.gnome.shell.extensions.sidedock`)

| Grupo | Claves | Uso |
|---|---|---|
| Posición | `x`, `y`, `has-position` | Coordenadas de la barra en el escenario; `has-position` evita colocar en `(0,0)` antes del primer arrastre. |
| Visibilidad | `show-stats`, `show-ports`, `show-docker`, `show-opencode`, `show-weather` | Activa cada bloque desde preferencias o perfil. |
| Comportamiento | `auto-hide-idle`, `density`, `bar-profile` | Oculta bloques en reposo, elige densidad `compact`/`comfortable` y perfil `all`/`work`/`personal`/`presentation`. |
| Clima | `weather-custom-location`, `weather-place`, `weather-latitude`, `weather-longitude`, `weather-unit` | Ubicación manual y unidad `celsius`/`fahrenheit`. |
| Intervalos | `stats-interval`, `ports-interval`, `docker-interval`, `opencode-interval`, `weather-interval` | Periodos de refresco en segundos, con rangos definidos en el esquema. |
| Atajos | `cycle-panels` | Combinación global para ciclar paneles (por defecto `<Super><Alt>r`). |

El esquema se compila con `glib-compile-schemas schemas` (o `make schema`). En
la instalación se copia a
`~/.local/share/gnome-shell/extensions/sidedock@felipe/schemas/gschemas.compiled`.

### Caché en disco

| Archivo | Escritor | Contenido | Caducidad / límite |
|---|---|---|---|
| `~/.cache/sidedock/weather-location.json` | `WeatherMonitor` | Coordenadas y etiqueta de ubicación por IP + `savedAt`. | 12 h (`LOCATION_MAX_AGE_MS`). |
| `~/.cache/sidedock/opencode-usage-history.json` | `OpenCodeGoMonitor` | Lista de `{at, percent}`. | Últimos 96 registros. |

No hay base de datos ni archivos de estado adicionales. La posición y las
preferencias viven en `dconf`/GSettings; el estado efímero (últimos valores de
CPU, contenedores, puertos, etc.) vive en memoria mientras la extensión está
activa.

## 🖥️ Interfaz de la barra

- **Actor principal**: `St.BoxLayout` horizontal con clase `sidedock-bar`,
  añadido con `Main.layoutManager.addTopChrome(actor, {trackFullscreen: true})`.
- **Zona izquierda**: reproductor (carátula, título con ecualizador de 5
  barras dibujado en `St.DrawingArea`, barra de progreso arrastrable, controles
  de transporte y volumen del sistema).
- **Zona derecha**: chips apilados de CPU/RAM/SWAP con mini-barras dibujadas,
  tira de tokens OpenCode/Puertos/Docker con puntos separadores y bloque de
  clima en dos columnas.
- **Tooltips**: los tooltips de consumos y tokens son actores propios añadidos
  a `Main.uiGroup` para no recortarse dentro de la barra; incluyen halo/estilo
  oscuro y texto accesible.
- **Paneles**: todos los popups se construyen con `PopupMenu.PopupMenu` y se
  anclan a su botón; `toggle()` abre/cierra y `setState()` actualiza en vivo sin
  reconstruir el panel ni saltar el scroll.
- **Perfil y autoocultado**: `_profileAllows()` combina perfil y claves
  `show-*`; `_updateVisibility()` oculta tokens sin datos cuando
  `auto-hide-idle` está activo (Puertos sin puertos dev, Docker sin daemon,
  OpenCode sin credencial, Clima sin datos) y cierra popups de bloques ocultos.
- **Atajo**: `Main.wm.addKeybinding('cycle-panels', settings, ...)` recorre los
  paneles visibles con `_cyclePanels()`.
- **Arrastre**: solo el asa `⠿` inicia el movimiento; los límites se calculan
  una vez al empezar y se pausan animaciones durante el arrastre. La posición se
  guarda en GSettings al soltar y se reajusta si cambian monitores o áreas de
  trabajo.

## 🛡️ Manejo de errores y seguridad

- Los fallos de red, D-Bus, socket, subprocesos y parseo se capturan y se
  traducen a estados `available: false` / mensajes en el panel; los errores
  relevantes se registran con prefijo `[sidedock]` en el log de GNOME Shell.
- Los monitores usan `Gio.Cancellable` y comprueban `_destroyed` antes de
  notificar, evitando actualizar actores ya destruidos.
- **Credenciales**: `OpenCodeGoMonitor` busca `OPENCODE_API_KEY` y
  `OPENCODE_GO_API_KEY` en el entorno; si no existen ejecuta
  `opencode auth export` con timeout y parsea el JSON en memoria. El token solo
  se usa en la cabecera `Authorization: Bearer` y nunca se persiste ni se
  imprime.
- **Procesos**: las listas de protección impiden matar procesos críticos de
  GNOME, systemd, SSH, display manager, etc.; los puertos solo permiten señales
  a PIDs observados en el último escaneo.
- **Superficie de red**: solo `opencode.ai` (uso de OpenCode Go), `ipwho.is`
  (ubicación aproximada) y `open-meteo.com` / `geocoding-api.open-meteo.com`
  (clima y geocodificación). No hay telemetría propia.
- **Repositorio público**: no se commiten `.env`, claves, tokens, rutas locales
  ni configuraciones personales. Ver [`AGENTS.md`](AGENTS.md) para las reglas
  obligatorias y [`docs/AGENTS.md`](docs/AGENTS.md) para el contexto de agentes.

## ➕ Añadir un bloque nuevo

1. Añadir las claves necesarias al esquema GSettings y a `prefs.js` si son
   configurables.
2. Crear `src/monitors/<bloque>.js` con estado inmutable expuesto en `state`,
   callback de cambio, temporizador con `GLib.timeout_add_seconds`, `setInterval()`
   y `destroy()`; usar APIs asíncronas y `Gio.Cancellable`.
3. Crear `src/popups/<bloque>Popup.js` con `toggle()`, `setState()` y
   `destroy()` si necesita panel.
4. Instanciar monitor y popup en `SidedockBar`, conectar el botón/token,
   actualizar el estado inicial y añadir la clave `show-*` a `_visibleTokens`,
   `_profileAllows()` y tooltips.
5. Añadir iconos SVG a `icons/`, estilos a `stylesheet.css` y la documentación
   en `README.md`, `ARCHITECTURE.md` y el diagrama de `docs/architecture/`.

## 🧪 Pruebas y calidad

- **Lógica pura en `src/lib/`**: los monitores y paneles importan helpers sin
  dependencias de `gi://`, de modo que el mismo código se ejecuta dentro de GJS
  y en Node durante los tests.
- **Tests unitarios**: `tests/*.test.js` usan `node:test` y `node:assert/strict`.
  Cubren formatos, parseo de `ss`, estados Docker, códigos de clima, OpenCode
  Go, Pomodoro y procesos protegidos.
- **Cobertura**: `npm run test:coverage` usa `c8` sobre `src/lib/**` con
  umbrales de 90 % en líneas/funciones/sentencias y 85 % en ramas; genera
  `coverage/lcov.info` y `coverage/lcov-report`.
- **Lint**: `npm run lint` ejecuta ESLint 10 con flat config y globals de GJS.
- **CI**: `.github/workflows/ci.yml` ejecuta `validate` (`make check`, ESLint,
  ShellCheck y escaneo de secretos) y `test` (tests + cobertura + artifact) en
  `push`/`pull_request` a `main`. La UI y las integraciones reales con GNOME
  Shell, D-Bus, Docker o red se validan manualmente con `make dev`.

## 📚 Documentación relacionada

- [`README.md`](README.md) — guía de uso, instalación y comandos.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — cómo contribuir y qué esperar del proceso.
- [`RUNBOOK.md`](RUNBOOK.md) — diagnóstico y recuperación ante fallos.
- [`docs/AGENTS.md`](docs/AGENTS.md) — contexto operativo para agentes de IA.
- [`docs/README.md`](docs/README.md) — índice de documentación.
- [`docs/architecture/README.md`](docs/architecture/README.md) — diagrama y créditos de iconos.
