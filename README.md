# 🪟 Sidedock

[![CI](https://github.com/afperdomo2/sidedock/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/afperdomo2/sidedock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/afperdomo2/sidedock?display_name=tag&sort=semver)](https://github.com/afperdomo2/sidedock/releases)
[![Cobertura](https://img.shields.io/badge/cobertura-src%2Flib_%E2%89%A590%25-brightgreen)](CONTRIBUTING.md)
[![Licencia](https://img.shields.io/badge/licencia-MIT-green)](LICENSE)

Barra flotante para GNOME Shell 50 en Ubuntu Wayland. Se arrastra desde el asa
`⠿`, recuerda su posición y se oculta en pantalla completa. Incluye reproductor
con controles MPRIS, volumen del sistema, consumos (CPU, RAM, SWAP y disco),
Docker, puertos TCP en escucha, consumo de OpenCode Go, Pomodoro y clima local.

> UUID de la extensión: `sidedock@felipe`.

## 📸 Capturas

Vista principal de la barra flotante sobre el escritorio de Ubuntu y sus
paneles, con datos de ejemplo.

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

> Capturas tomadas en GNOME Shell 50 con datos de ejemplo. Viven en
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

- Una sola fila compacta con fondo negro para pantallas OLED: el reproductor a
  la izquierda y los consumos, OpenCode, Puertos, Docker y el clima a la
  derecha.
- Se arrastra solo desde el asa `⠿`, se mantiene dentro del monitor (puede
  quedar sobre el dock), se recoloca si cambian los monitores o el área de
  trabajo y se oculta cuando hay una ventana en pantalla completa.
- La posición se guarda en GSettings (`org.gnome.shell.extensions.sidedock`) y
  se restaura al iniciar la sesión.

### 🎵 Reproductor y volumen

- Muestra el reproductor activo por MPRIS (Chrome, VLC, Spotify…): carátula,
  título con ecualizador, barra de progreso con búsqueda y controles de
  anterior, siguiente y reproducir/pausar.
- Sin reproductor, los controles de medios quedan atenuados y desactivados y la
  carátula muestra un icono musical.
- El volumen del sistema tiene botón de silencio, barra arrastrable y rueda del
  ratón en pasos del 5 %; usa Gvc, el mismo mezclador que GNOME Shell, y sigue
  activo aunque no haya reproductor.

### 📊 Consumos del sistema

- CPU, RAM y SWAP en filas con icono, porcentaje y mini-barra, actualizadas
  cada 2 segundos desde `/proc` de forma asíncrona; al pasar el cursor se
  muestra el detalle exacto.
- Al hacer clic se abre el panel con tarjetas 2×2 (CPU, disco, RAM y SWAP),
  carga media y los 3 procesos con más CPU y más RAM.
- Permite matar procesos propios respetando la lista de procesos protegidos
  del sistema y de GNOME.

### 🔌 Puertos

- Muestra cuántos puertos de desarrollo están en escucha.
- El panel lista los puertos TCP con filtro **Todos/Dev**, servicio conocido
  (Vite, Next.js, PostgreSQL, Redis…), proceso/PID o contenedor Docker y
  dirección de escucha.
- Cada fila permite abrir en el navegador, copiar la URL, matar el proceso
  (`SIGTERM` y, si sigue vivo, forzar con `SIGKILL`) o detener el contenedor
  que publica el puerto.
- Los procesos de otros usuarios o protegidos aparecen como `requiere root` o
  `protegido` y no se pueden matar. Se actualiza de forma asíncrona con
  `ss -ltnpH` (5 segundos por defecto).

### 🐳 Docker

- Muestra el estado del daemon y el número de contenedores activos.
- El panel desglosa imágenes, contenedores, volúmenes, caché de build y
  espacio en disco, con filtro **Activos/Todos** y agrupación opcional por
  proyecto de Compose.
- Cada contenedor permite iniciar, detener, reiniciar, ver logs y copiar su ID;
  cada grupo Compose permite operar el proyecto completo.
- Habla con la API de Docker por `/var/run/docker.sock` de forma asíncrona, sin
  invocar el CLI; si el daemon no está disponible muestra `—`.

### 🤖 OpenCode Go

- Muestra el porcentaje mensual; el panel presenta los límites de 5 horas,
  semanal y mensual con su hora de reinicio. El porcentaje pasa a ámbar entre
  80 y 89 % y a rojo desde 90 % o con `rate-limited`.
- Consulta `https://opencode.ai/inference/go/v1/usage` (5 minutos por defecto),
  guarda un historial mensual de porcentajes y fechas en
  `~/.cache/sidedock/opencode-usage-history.json` y notifica al cruzar 80 % y
  90 %.
- La credencial se lee en memoria de `OPENCODE_API_KEY`,
  `OPENCODE_GO_API_KEY` o `opencode auth export`; nunca se guarda ni se
  imprime. Si falta la credencial o falla la red, conserva el último dato.

### 🍅 Pomodoro

- En reposo muestra el tomate; al iniciar aparece la cuenta atrás y el color
  indica la fase.
- El panel ofrece modos Trabajo (25 min), Descanso (5 min) y Largo (15 min),
  presets rápidos, iniciar/pausar/reanudar, saltar, reiniciar, barra de
  progreso y sesiones completadas hoy.
- Notifica al terminar cada fase y puede iniciar los descansos automáticamente.
  `Super+Alt+P` inicia o pausa el temporizador y `Super+Alt+R` cicla entre los
  paneles visibles.

### 🌤️ Clima

- Muestra icono, temperatura, condición y municipio/departamento.
- Obtiene la ubicación aproximada por IP (cacheada 12 h) o usa la elegida a
  mano y consulta Open-Meteo cada 10 minutos sin API key.
- El panel muestra temperatura, condición, sensación térmica, humedad, viento,
  máxima/mínima, probabilidad de lluvia, última actualización, refresco y copia,
  además de un buscador de municipios para elegir ubicación o volver a la
  automática por IP.
- Sin red conserva la última lectura; si aún no tiene datos muestra `--°` y
  `Clima --`.

Los paneles de Puertos, Docker, Consumos y OpenCode Go se actualizan en vivo sin
perder la posición del scroll, y los paneles con búsqueda comparten el mismo
campo con icono de lupa y botón para limpiar.

## ⚙️ Preferencias y atajos

La ventana de preferencias (`gnome-extensions prefs sidedock@felipe` o desde la
app **Extensiones**) permite:

- Mostrar u ocultar cada bloque y activar el autoocultado de bloques sin datos.
- Elegir densidad (`Compacta`/`Cómoda`), perfil de tira (`Todo`, `Trabajo`,
  `Personal`, `Presentación`) y unidad de clima (°C/°F).
- Ajustar los intervalos de refresco de Consumos, Puertos, Docker, OpenCode Go
  y Clima.
- Configurar Pomodoro: mostrar el tomate, duraciones, sesiones antes del
  descanso largo e inicio automático de descansos.

`Super+Alt+R` cicla entre los paneles visibles y `Super+Alt+P` inicia o pausa
Pomodoro. Para inspeccionar o restablecer la configuración y la posición de la
barra, consulta [`RUNBOOK.md`](RUNBOOK.md).

## 📋 Requisitos

- Ubuntu 26.04 con GNOME Shell 50 en Wayland.
- GJS con módulos ES; sin dependencias externas en runtime.
- Para desarrollo, lint y tests: Node.js 22+ y npm (ESLint y c8).
- Opcional para OpenCode Go: el CLI `opencode` conectado o la variable
  `OPENCODE_API_KEY`.
- Para la sesión de pruebas aislada: `mutter-dev-bin` y
  `gnome-shell-extension-manager`.

```bash
sudo apt install gnome-shell-extension-manager mutter-dev-bin
```

## 🚀 Instalación

Sidedock se instala por usuario en
`~/.local/share/gnome-shell/extensions/sidedock@felipe/`; no requiere `sudo`.

### Desde GitHub Releases (sin clonar el repositorio)

Descarga `sidedock@felipe.shell-extension.zip` de la
[última release](https://github.com/afperdomo2/sidedock/releases/latest) e
instálalo con **Extension Manager** (*Instalar desde archivo*) o por terminal:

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
elimina la carpeta
`~/.local/share/gnome-shell/extensions/sidedock@felipe/`.

### Desde el repositorio (desarrollo y pruebas locales)

```bash
make install
```

Compila el esquema GSettings y copia la extensión en el directorio de
extensiones del usuario. Después cierra sesión y vuelve a entrar en Wayland, y
actívala con `make enable` o desde la app **Extensiones**. En desarrollo puedes
probarla antes en una sesión aislada con `make dev`.

```bash
make pack        # genera dist/sidedock@felipe.shell-extension.zip
make uninstall   # deshabilita y elimina la extensión instalada
```

## 🛠️ Desarrollo

```bash
npm ci          # instala dependencias de desarrollo (ESLint y c8)
make hooks      # activa el hook local de Conventional Commits
make check      # valida sintaxis JS, metadata, esquema GSettings e instalador
make lint       # ESLint sobre todo el JavaScript
make test       # tests unitarios con node:test
make coverage   # tests con cobertura de src/lib
make dev        # abre una sesión GNOME Shell aislada con la extensión
make dev-stop   # cierra la sesión de desarrollo
make logs       # logs [sidedock] y errores JS de la sesión real
make reload     # recarga estilos y estado (no recarga cambios de JS)
```

`make` sin argumentos muestra la lista completa de comandos.

- Los tests unitarios usan `node:test` y cubren la lógica pura de `src/lib/`
  (sin imports `gi://`), por lo que se ejecutan igual en Node y en GJS.
- `make coverage` usa `c8` y exige ≥90 % en líneas, funciones y sentencias, y
  ≥85 % en ramas.
- La interfaz `St`/`Clutter`, D-Bus y los paneles se verifican a mano en
  `make dev`, que usa una configuración GSettings temporal y no toca la sesión
  real.
- GNOME Shell 50 cachea los módulos ES: `disable`/`enable` y `make reload` no
  recargan cambios de `.js`. Para ver cambios de código relanza `make dev` o
  cierra y vuelve a entrar en Wayland.

Para diagnóstico, recuperación y rollback consulta [`RUNBOOK.md`](RUNBOOK.md).

## 📚 Documentación

| Documento | Para qué sirve |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Diseño, ciclo de vida, módulos, flujos de datos, GSettings, caché y cómo añadir un bloque. |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Entorno de desarrollo, pruebas, CI, releases y proceso de revisión. |
| [`RUNBOOK.md`](RUNBOOK.md) | Resolver fallos, restablecer configuración y hacer rollback. |
| [`docs/AGENTS.md`](docs/AGENTS.md) | Contexto operativo para agentes de IA y mapa de archivos. |
| [`docs/README.md`](docs/README.md) | Índice de la carpeta `docs/`. |
| [`docs/architecture/README.md`](docs/architecture/README.md) | Diagrama de arquitectura (HTML/PNG claro y oscuro) y créditos de iconos. |
| [`AGENTS.md`](AGENTS.md) | Reglas obligatorias de seguridad para un repositorio público. |

## 🔐 Seguridad

- No se commitean `.env`, tokens, claves privadas, rutas locales ni
  configuraciones personales; consulta las reglas completas en
  [`AGENTS.md`](AGENTS.md).
- La credencial de OpenCode Go se lee solo en memoria y nunca se escribe en
  GSettings, caché ni logs.
- Puertos y Consumos solo permiten señalar procesos propios observados en el
  último escaneo y respetan listas de procesos protegidos.

## 🤝 Contribuir

Las contribuciones se envían contra `main`. Antes de abrir un PR ejecuta
`make check`, `make lint` y `make test` (o `make coverage`) y prueba el cambio
en `make dev`; el flujo completo, la CI y las releases están en
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## 📄 Licencia

Proyecto bajo licencia [MIT](LICENSE).
