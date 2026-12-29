# Reglas para agentes y contribuyentes

Este repositorio está previsto para ser **público**. Todo lo que se confirme en Git
(commits, historial, ramas, tags) se considera público e irreversible sin reescribir
historia. Por eso aplican estas restricciones sin excepción.

## Prohibido agregar al repositorio

- Archivos de entorno: `.env`, `.env.*`, `*.env`, `*.local`, `.envrc`, etc.
- Secretos, tokens, API keys, contraseñas, credenciales, cookies o sesiones.
- Claves privadas o certificados (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, etc.).
- Configuraciones personales de máquinas, rutas locales del usuario (`/home/<usuario>`),
  correos personales, hosts internos o datos privados.
- Volcados, logs o artefactos que puedan contener lo anterior.

## Cómo manejar configuración y secretos

- Usar variables de entorno o `GSettings`/configuración local en tiempo de ejecución;
  nunca hardcodear valores sensibles en el código.
- Si se necesita documentar variables de entorno, crear únicamente un `.env.example`
  con valores de ejemplo/placeholders, nunca valores reales.
- Los archivos con valores reales deben quedar ignorados por `.gitignore` y fuera del
  índice de Git. Verificar con `git check-ignore -v <archivo>`.
- Antes de cada commit o push, revisar el diff completo (`git diff --cached` y
  `git status`) y ejecutar una búsqueda rápida de patrones sensibles:
  `git diff --cached | grep -inE '(api[_-]?key|secret|token|password|passwd|bearer|authorization|private[_-]?key|AKIA[0-9A-Z]{16}|sk-|ghp_|xox[baprs]-)'`.
- Si se detecta un secreto ya commiteado, no basta con borrarlo en un commit nuevo:
  hay que rotarlo y limpiar el historial (p. ej. `git filter-repo`) antes de publicar.
- No usar `git add -f` para forzar archivos ignorados.
- No crear ramas, tags ni remotos con contenido sensible.

## Versionado y commits

- Los mensajes de commit deben seguir **Conventional Commits**
  (`feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `test:`, `ci:`, `build:`,
  `chore:`, con scope opcional y `!` para cambios incompatibles). Activar el hook
  local una vez por clon con `make hooks`.
- El versionado es automático con `semantic-release` al hacer `push` a `main`:
  crea el tag `vX.Y.Z` y la GitHub Release con notas. No se edita la versión a mano.
- La rama de trabajo es únicamente `main`; no se crean ramas de release.

## Alcance

Estas reglas aplican a todo el repositorio, a todas las ramas y a cualquier cambio
generado por un agente o por una persona. Ante la duda, no commitear.

## Documentación relacionada

- [`README.md`](README.md) — guía de uso, instalación y comandos.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — arquitectura, módulos y flujos de datos.
- [`docs/AGENTS.md`](docs/AGENTS.md) — contexto operativo para agentes de IA y mapa
  rápido del código.
- [`docs/README.md`](docs/README.md) — índice de la carpeta `docs/`.
- [`docs/architecture/README.md`](docs/architecture/README.md) — diagrama de
  arquitectura (HTML/PNG) y créditos de iconos.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — cómo contribuir, pruebas, CI y releases.
- [`RUNBOOK.md`](RUNBOOK.md) — diagnóstico, recuperación y rollback.
