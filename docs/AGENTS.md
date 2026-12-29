# 🧠 Contexto para agentes de IA

Este directorio reúne la documentación de apoyo del repositorio. Si eres un
agente de IA trabajando en Sidedock, lee primero esto y después el archivo
correspondiente a tu tarea.

## 📚 Mapa de documentación

| Archivo | Qué contiene |
|---|---|
| [`../AGENTS.md`](../AGENTS.md) | **Reglas obligatorias de seguridad** para un repositorio público: secretos, `.env`, claves, rutas locales. Léelo antes de commitear. |
| [`../README.md`](../README.md) | Guía de usuario: características, instalación, uso, comandos, fases y estructura. |
| [`../ARCHITECTURE.md`](../ARCHITECTURE.md) | Arquitectura técnica: ciclo de vida, módulos, flujos de datos, GSettings, caché, seguridad y cómo añadir bloques. |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | Cómo contribuir, pruebas locales, CI y qué esperar del proceso. |
| [`../RUNBOOK.md`](../RUNBOOK.md) | Qué hacer cuando la extensión falla: diagnóstico, recuperación y rollback. |
| [`architecture/README.md`](architecture/README.md) | Diagrama de arquitectura (HTML y PNG claro/oscuro) y créditos de iconos. |
| [`screenshots/`](screenshots) | Capturas de la barra flotante y sus paneles para el README, con datos de ejemplo. |
| [`../.github/workflows/ci.yml`](../.github/workflows/ci.yml) | CI de GitHub Actions para la rama `main`. |
| [`../.github/workflows/release.yml`](../.github/workflows/release.yml) | Release automática con semantic-release y zip adjunto al release en `push` a `main`. |
| [`../.releaserc.json`](../.releaserc.json) | Configuración de semantic-release (tags `vX.Y.Z` y notas). |

## 🗺️ Mapa rápido del código

- `extension.js`: entrada de GNOME Shell (`enable()`/`disable()`).
- `prefs.js`: ventana de preferencias GTK4/libadwaita.
- `src/bar.js`: orquestador de la barra (`SidedockBar`); construye la interfaz,
  instancia monitores/popups, escucha GSettings y gestiona arrastre, visibilidad
  y atajo global.
- `src/monitors/*.js`: fuentes de estado y acciones (MPRIS, Gvc, `/proc`,
  Docker, puertos, OpenCode Go, clima). Todos limpian recursos en `destroy()`.
- `src/popups/*.js`: paneles `St`/`PopupMenu`; exponen `toggle()`,
  `setState()` y `destroy()`.
- `src/lib/*.js`: lógica pura sin imports `gi://` (formatos, parseo `ss`,
  Docker, clima, OpenCode, Pomodoro y procesos protegidos); la usan los
  monitores y los tests.
- `tests/*.test.js`: tests unitarios con `node:test` sobre `src/lib/`.
- `schemas/org.gnome.shell.extensions.sidedock.gschema.xml`: claves GSettings.
- `stylesheet.css` e `icons/`: estilos e iconos SVG propios.
- `Makefile` / `install.sh` / `pack.sh`: instalación local, empaquetado
  `.shell-extension.zip` y sesión de desarrollo aislada.
- `package.json` / `eslint.config.js`: tooling de desarrollo (ESLint, c8); no se
  copia a la extensión instalada.

## ⚙️ Comandos útiles

```bash
npm ci          # instala dependencias de desarrollo (ESLint y c8)
make hooks      # activa el hook local de Conventional Commits
make check      # valida sintaxis JS, metadata.json, esquema GSettings, scripts, instalación y empaquetado
make lint       # ESLint sobre todo el JS
make test       # tests unitarios con node:test
make coverage   # tests + cobertura de src/lib con umbrales
make schema     # compila solo el esquema GSettings
make install    # compila e instala en ~/.local/share/gnome-shell/extensions/sidedock@felipe
make pack       # genera dist/sidedock@felipe.shell-extension.zip
make dev        # instala y abre GNOME Shell de desarrollo aislado con la extensión
make dev-stop   # cierra la sesión de desarrollo
make logs       # sigue logs [sidedock] y errores JS de la sesión real
make reload     # recarga estilos/estado (NO recarga cambios de JS)
```

## ✅ Reglas técnicas al cambiar código

1. **No bloquear el hilo de GNOME Shell**: usar `Gio`/`Soup`/`Gio.Subprocess`
   asíncronos, `Gio.Cancellable` y temporizadores `GLib`; nada de lecturas ni
   peticiones síncronas en la interfaz.
2. **Limpiar recursos**: todo temporizador, señal, subproceso, proxy D-Bus y
   actor debe liberarse en `destroy()`; comprobar `_destroyed` antes de notificar.
3. **GJS con módulos ES** (`import ... from 'gi://...'`), sin dependencias
   externas en runtime ni `npm`/`pip` instalados con la extensión. La lógica
   pura reutilizable va en `src/lib/` **sin imports `gi://`** para poder
   testearla con Node.
4. **Configuración en GSettings**: no hardcodear preferencias; añadir claves al
   esquema y, si aplica, a `prefs.js` y `src/bar.js`.
5. **Credenciales solo en memoria**: nunca escribir tokens en GSettings, caché,
   logs, código ni documentación. No commitear `.env`, claves ni rutas locales.
6. **Textos de interfaz en español** y estilos en `stylesheet.css`, respetando
   los tokens existentes.
7. **Cambios de arquitectura**: actualizar `ARCHITECTURE.md`, `README.md` si
   afecta al usuario y el diagrama de `docs/architecture/`.
8. **GNOME Shell 50 cachea módulos ES**: `disable`/`enable` no recarga cambios
   de JS; para probar usar `make dev` o reiniciar la sesión Wayland.
9. **Commits con Conventional Commits**: de ellos depende la versión automática
   de semantic-release; `make hooks` activa la validación local.

## 🔍 Antes de commitear

- Ejecutar `make check`, `make lint` y `make test` (o `make coverage`).
- Revisar `git status` y `git diff --cached`; buscar patrones sensibles:

  ```bash
  git diff --cached | grep -inE '(api[_-]?key|secret|token|password|passwd|bearer|authorization|private[_-]?key|AKIA[0-9A-Z]{16}|sk-|ghp_|xox[baprs]-)'
  ```

- Verificar que ningún archivo de entorno o clave quede trackeado:

  ```bash
  git ls-files | grep -E '(^|/)\.env($|\.)|\.(pem|key|p12|pfx|secret)$|(^|/)id_(rsa|ed25519)$'
  ```

- Si el cambio afecta a la arquitectura o a un flujo de datos, actualizar la
  documentación y regenerar los PNG del diagrama.

## 🚦 CI y contribución

El workflow de CI (`.github/workflows/ci.yml`) se ejecuta para la rama `main`
(push, pull request y ejecución manual). El job `validate` ejecuta
`make check`, `npm run lint`, `shellcheck install.sh pack.sh`, `npm ci` y la
ausencia de archivos/patrones de secretos. El job `test` ejecuta
`npm run test:coverage` (c8 sobre `src/lib/**` con umbrales ≥90 % líneas/
funciones/sentencias y ≥85 % ramas), publica el resumen en el job y sube el
reporte lcov como artifact. La interfaz GNOME Shell se sigue verificando
manualmente en `make dev`.

Para detalles completos del proceso, consulta
[`../CONTRIBUTING.md`](../CONTRIBUTING.md).
