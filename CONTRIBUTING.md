# 🤝 Cómo contribuir

Gracias por querer mejorar **Sidedock**. Este documento explica cómo preparar el
entorno, qué comprobar antes de enviar cambios, cómo funciona la CI y qué
esperar del proceso de revisión.

> **Repositorio público:** todo lo que llegue a Git (commits, ramas, tags,
> historial) se considera público. Antes de escribir código, lee
> [`AGENTS.md`](AGENTS.md): prohíbe commitear `.env`, secretos, tokens, claves
> privadas, rutas locales del usuario y configuraciones personales.

## 🧭 Flujo de trabajo

- La rama principal es **`main`** y es la única que dispara la CI.
- Los cambios se proponen como **pull request hacia `main`** (o parche/issue si
  aún no tienes permisos). Mantén cada PR enfocado en un solo tema.
- Los commits deben seguir **Conventional Commits** (`feat:`, `fix:`, `docs:`,
  `refactor:`, `perf:`, `test:`, `ci:`, `build:`, `chore:`, con scope opcional
  y `!` para cambios incompatibles). Activa el hook local una vez por clon con
  `make hooks`; de ello depende el cálculo automático de la versión.
- Antes de abrir el PR, actualiza la documentación afectada:
  - Cambios de uso o comportamiento → `README.md`.
  - Cambios de arquitectura, módulos, flujos o configuración → `ARCHITECTURE.md`
    y, si cambia el diagrama, `docs/architecture/`.
  - Cambios de operación o recuperación → `RUNBOOK.md`.
- No subas artefactos generados (`schemas/gschemas.compiled` está ignorado),
  capturas temporales ni logs.

## 🧰 Entorno de desarrollo

Requisitos:

- Ubuntu 26.04 con GNOME Shell 50 en Wayland (o la versión de GNOME Shell que
  declare `metadata.json`).
- GJS con módulos ES; la extensión en runtime no tiene dependencias de npm/pip.
- `glib-compile-schemas` (`libglib2.0-bin`), `zip`, `unzip`, `make`, `python3` y
  Node.js 22+ con npm para validar sintaxis, empaquetar, ejecutar ESLint y los
  tests unitarios.
- Opcional en local: `shellcheck` para validar `install.sh` y `pack.sh` (se
  ejecuta en CI).
- Para la sesión de pruebas: `mutter-dev-bin` y
  `gnome-shell-extension-manager`.

```bash
sudo apt install gnome-shell-extension-manager mutter-dev-bin libglib2.0-bin zip unzip shellcheck
gnome-shell --version
```

La extensión instalada usa exclusivamente las bibliotecas de GNOME (`St`,
`Clutter`, `Shell`, `Meta`, `Gio`, `GLib`, `Soup`, `Gvc`, `Gtk`, `Adw`).
`package.json` y `node_modules` son solo tooling de desarrollo/CI y no se copian
al directorio de la extensión instalada.

## 🧪 Probar en local

```bash
npm ci          # instala dependencias de desarrollo (ESLint y c8)
make hooks      # activa el hook local de Conventional Commits
make check      # validaciones rápidas (ver abajo)
make lint       # ESLint sobre todo el JS
make test       # tests unitarios con node:test
make coverage   # tests + cobertura de src/lib con umbrales
make schema     # compila el esquema GSettings
make install    # instala en ~/.local/share/gnome-shell/extensions/sidedock@felipe
make pack       # genera dist/sidedock@felipe.shell-extension.zip
make dev        # sesión de desarrollo aislada con la extensión habilitada
make logs       # logs [sidedock] y errores JS de la sesión real
```

- Usa `make dev` para probar cambios de JS: arranca un GNOME Shell anidado con
  configuración GSettings temporal, sin tocar tu sesión real.
- **GNOME Shell 50 cachea módulos ES**: `disable`/`enable` y `make reload` no
  recargan cambios de `.js`. Para ver cambios de código, relanza `make dev`
  (o cierra sesión y vuelve a entrar en Wayland). `make reload` solo sirve para
  CSS/estado.
- Cierra la sesión de desarrollo con `make dev-stop`.
- Prueba al menos el bloque que tocaste y una interacción básica de la barra
  (arrastre, apertura/cierre de panel, cambio de perfil o preferencias si
  aplica). Si añades o cambias UI, adjunta una captura o descripción visual en
  el PR.

`make check` ejecuta:

1. Validación JSON de `metadata.json`.
2. Compilación estricta en seco del esquema GSettings con
   `glib-compile-schemas --strict --dry-run`.
3. Comprobación de sintaxis de todos los `.js` como módulos ES con Node.js.
4. `bash -n install.sh` y `bash -n pack.sh`.
5. Instalación de prueba en un directorio temporal con `XDG_DATA_HOME`.
6. Empaquetado de prueba en un directorio temporal y comprobación de que el zip
   incluye el esquema compilado y no archivos de desarrollo.

Además, en CI y en local:

- `make lint` ejecuta ESLint con la configuración plana de `eslint.config.js`
  (globals de GJS incluidos como `global`, `console`, `TextDecoder`, etc.).
- `make test` ejecuta los tests de `tests/*.test.js` con `node:test`.
- `make coverage` ejecuta lo mismo con `c8`, mide únicamente `src/lib/**` y
  aplica umbrales.

## ✅ Estilo y buenas prácticas

- **Sin dependencias externas en runtime**: GJS con módulos ES (`import ... from 'gi://...'`).
  Las dependencias de `devDependencies` (ESLint/c8) solo se usan en desarrollo y CI.
- **No bloquear el hilo de GNOME Shell**: usa APIs asíncronas (`Gio`, `Soup`,
  `Gio.Subprocess`) con `Gio.Cancellable` y temporizadores `GLib`. Nada de
  lecturas, red o subprocesos síncronos en la interfaz.
- **Limpieza**: todo recurso (temporizador, señal, proxy D-Bus, subproceso,
  actor) debe liberarse en `destroy()`; comprueba `_destroyed` antes de notificar
  o actualizar la UI.
- **Configuración**: añade las claves nuevas al esquema
  `schemas/org.gnome.shell.extensions.sidedock.gschema.xml` y, si son visibles,
  a `prefs.js`; escucha cambios en `SidedockBar`. No hardcodees preferencias.
- **Seguridad**: las credenciales se leen solo en memoria; no las escribas en
  GSettings, caché, logs ni código. Las acciones sobre procesos deben respetar
  las listas de protección existentes.
- **Interfaz en español** y estilos en `stylesheet.css` usando las clases y
  tokens existentes.
- **Módulos**: coloca monitores en `src/monitors/`, paneles en `src/popups/` y
  lógica pura reutilizable (sin imports `gi://`) en `src/lib/`. Sigue el patrón
  `constructor(...)`, `state`, callbacks de cambio, `toggle()`, `setState()` y
  `destroy()`. Consulta [ARCHITECTURE.md](ARCHITECTURE.md) para el checklist de
  un bloque nuevo.
- Los comentarios del código pueden estar en inglés o español; mantén el estilo
  del archivo que edites.

## 🧪 Pruebas y cobertura

- Los tests unitarios usan el runner nativo de Node (`node:test` +
  `node:assert/strict`) y viven en `tests/*.test.js`.
- Cubren la lógica pura extraída a `src/lib/` (`format`, `processes`, `ports`,
  `docker`, `weather`, `opencode` y `pomodoro`), que no importa `gi://` y por
  tanto se ejecuta igual en GJS y en Node. Los monitores y paneles consumen esos
  helpers.
- `npm run test:coverage` usa `c8`, mide solo `src/lib/**` y exige umbrales
  mínimos: 90 % en líneas, funciones y sentencias, y 85 % en ramas. El badge de
  cobertura indica `src/lib ≥90 %`.
- La interfaz `St`/`Clutter`, los monitores con GLib/D-Bus y los paneles no se
  testean en CI porque requieren una sesión GNOME Shell/Wayland real; esa
  verificación sigue siendo manual en `make dev` (o en la sesión real).
- No marques como cubierto algo que solo se ha probado a mano: indica en el PR
  qué probaste y cómo. Si añades lógica pura nueva, colócala en `src/lib/` y
  añade sus tests en el mismo cambio.

## 🔄 Integración continua

El workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) se ejecuta
en `push` a `main`, en pull requests hacia `main` y de forma manual
(`workflow_dispatch`). Tiene dos jobs en paralelo:

- **`validate`**: `npm ci`, `make check` (validaciones de esquema, JSON,
  sintaxis JS, scripts, instalación y empaquetado temporales), `npm run lint`,
  `shellcheck install.sh pack.sh` y comprobación de archivos/patrones de
  secretos.
- **`test`**: `npm ci` y `npm run test:coverage`; publica el resumen de
  cobertura en el resumen del job y sube `coverage/lcov.info` y
  `coverage/lcov-report` como artifact.

La CI debe estar en verde antes de integrar. La CI no publica la extensión en
extensions.gnome.org; eso sigue siendo un paso manual.

## 🚀 Releases

Las releases son automáticas con [semantic-release](https://semantic-release.gitbook.io/).
**No se edita la versión a mano**: se deriva de los Conventional Commits.

Al hacer `push` a `main`, `.github/workflows/release.yml` analiza los commits
desde el último tag, crea el tag `vX.Y.Z`, la GitHub Release con las notas y
adjunta el paquete `sidedock@felipe.shell-extension.zip` como asset.

| Commits incluidos | Versión |
|---|---|
| `fix` | PATCH (`1.0.1`) |
| `feat` | MINOR (`1.1.0`) |
| `feat!` o `BREAKING CHANGE:` | MAJOR (`2.0.0`) |
| `docs`, `test`, `ci`, `chore` | No genera release |

La versión de la aplicación se lee del último tag (`git describe --tags --abbrev=0`):
`install.sh` y `pack.sh` la escriben como `version-name` en la copia instalada o
empaquetada de `metadata.json`, sin modificar el archivo versionado en el
repositorio. La base
inicial es `v1.0.0`, creada manualmente antes de activar semantic-release; a
partir de ahí el proceso es automático.

## 👀 Qué esperar del proceso

- Revisión de uno o más mantenedores; puede haber preguntas o cambios
  solicitados, especialmente si el PR toca la UI, la seguridad o la arquitectura.
- No hay un SLA de respuesta: es un proyecto personal. Los PRs pequeños y bien
  descritos se revisan antes.
- Un PR puede cerrarse si no respeta las reglas de seguridad, si rompe la
  compatibilidad con GNOME Shell 50 o si no incluye la documentación mínima.
- Si el cambio es grande (nuevo bloque, nueva fuente de datos, refactor de la
  barra), abre primero un issue o propuesta para acordar el enfoque.
- Los cambios en `main` son públicos e irreversibles sin reescribir historia;
  cuida especialmente commits y archivos.

## 🐛 Reportar problemas

- Incluye pasos para reproducir, versión de GNOME Shell, si usas Wayland y
  salida relevante de `make logs` o
  `journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[sidedock\]|JS ERROR'`.
- **Nunca pegues tokens, credenciales, salidas de `opencode auth export` ni
  datos personales** (ubicación exacta, nombres de contenedores privados, etc.).
  Revisa y recorta los logs antes de compartirlos.
- Para fallos de operación, consulta primero [`RUNBOOK.md`](RUNBOOK.md).

## 📄 Licencia

El proyecto se distribuye bajo la licencia [MIT](LICENSE). Al contribuir
aceptas que tus cambios se publiquen bajo esa misma licencia.
