# 🚑 Runbook de Sidedock

Procedimientos de diagnóstico y recuperación cuando la extensión **Sidedock** no
funciona como se espera. El "servicio" aquí es la extensión dentro de GNOME
Shell 50 (Wayland); no hay servidor ni proceso independiente.

> Antes de nada: **no pegues credenciales, tokens ni salidas completas de
> `opencode auth export`** en issues, logs compartidos o capturas. Limpia
> cualquier dato personal de la ubicación o de nombres de contenedores.

## 🚦 Diagnóstico rápido

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| La barra no aparece tras instalar | GNOME Shell aún no conoce la extensión nueva o está deshabilitada | Cierra sesión y vuelve a entrar en Wayland; después `gnome-extensions enable sidedock@felipe` o `make enable`. Prueba en aislado con `make dev`. |
| `gnome-extensions enable` falla o queda `INACTIVE` | Sesión vieja/estado inconsistente o error de carga del esquema | `make install`, `glib-compile-schemas` vía instalador, `make dev`; revisa `make logs`. |
| La extensión se habilita pero hay `JS ERROR` | Error de sintaxis o API incompatible | Ejecuta `make check`; revisa el error en `make logs`; prueba `make dev`. |
| Cambios de código no se ven | GNOME Shell 50 cachea módulos ES (`disable`/`enable` no recarga JS) | Relanza `make dev` o cierra/abre sesión Wayland. `make reload` solo recarga CSS/estado. |
| La barra está fuera de pantalla o no responde al arrastre | Posición guardada inválida o límites de monitor cambiados | Restablece `x`, `y`, `has-position` con GSettings (ver abajo) o mueve monitores y reinicia la extensión. |
| Barra vacía o bloque sin datos (`—`, `--°`) | Fuente no disponible: Docker apagado, sin red, sin credencial, sin reproductor… | Sigue la sección del bloque afectado; el bloque debe degradar sin tumbar la barra. |
| Un panel no abre o no refresca | Popup cerrado por cambio de visibilidad/perfil o monitor sin datos | Revisa perfil/`show-*`; cierra y abre el panel; `make reload` o reinicia sesión. |
| Acción de Docker/puertos no hace nada | Sin permiso al socket de Docker, proceso protegido o PID ya inexistente | Revisa logs `[sidedock]`; comprueba socket y permisos; verifica que el proceso no esté en la lista protegida. |
| La sesión de desarrollo no arranca o queda colgada | Otro `gnome-shell --devkit` abierto o fallo de arranque | `make dev-stop` y reintenta `make dev`; comprueba que `mutter-dev-bin` esté instalado. |
| OpenCode Go conserva dato viejo o muestra error | Sin credencial, red caída, rate limit o API caída | Comprueba credencial/red sin imprimir el token; el último estado se conserva a propósito. |

## 🔍 Logs y estado general

```bash
# Logs en tiempo real de la sesión real (filtra por [sidedock] y errores JS)
make logs

# Equivalente manual
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[sidedock\]|JS ERROR'

# Estado de la extensión
gnome-extensions info sidedock@felipe
gnome-extensions list --enabled | grep sidedock

# Sesión de desarrollo aislada con logs en la terminal
make dev
make dev-stop
```

En la sesión real, los cambios de JS requieren cerrar sesión y volver a entrar
en Wayland (o usar `make dev`). No uses `make reload` para esperar cambios de
`.js`.

## 🛠️ Procedimientos de recuperación

### 1. Reinstalar la extensión desde el repositorio

```bash
make uninstall
make install
# Cierra sesión y vuelve a entrar en Wayland, o usa make dev
```

Esto recompila el esquema GSettings y copia `src/`, iconos y archivos raíz en
`~/.local/share/gnome-shell/extensions/sidedock@felipe/`.

También puedes reinstalar desde el zip de la última release de GitHub:

```bash
gnome-extensions install --force sidedock@felipe.shell-extension.zip
# Cierra sesión y vuelve a entrar en Wayland
```

### 2. Restablecer la posición de la barra

Sustituye `SCHEMADIR` por
`~/.local/share/gnome-shell/extensions/sidedock@felipe/schemas`:

```bash
SCHEMADIR="$HOME/.local/share/gnome-shell/extensions/sidedock@felipe/schemas"

gsettings --schemadir "$SCHEMADIR" get org.gnome.shell.extensions.sidedock has-position
gsettings --schemadir "$SCHEMADIR" reset org.gnome.shell.extensions.sidedock x
gsettings --schemadir "$SCHEMADIR" reset org.gnome.shell.extensions.sidedock y
gsettings --schemadir "$SCHEMADIR" reset org.gnome.shell.extensions.sidedock has-position
```

Después reinicia la extensión o la sesión. La barra volverá a su posición por
defecto.

### 3. Restablecer toda la configuración de Sidedock

> Esto borra preferencias, perfiles, intervalos y ubicación de clima guardada.

```bash
SCHEMADIR="$HOME/.local/share/gnome-shell/extensions/sidedock@felipe/schemas"
gsettings --schemadir "$SCHEMADIR" reset-recursively org.gnome.shell.extensions.sidedock
```

### 4. Limpiar la caché local

```bash
rm -f "$HOME/.cache/sidedock/weather-location.json" \
      "$HOME/.cache/sidedock/opencode-usage-history.json"
```

La extensión recreará estos archivos bajo demanda. El historial de OpenCode Go
se pierde (solo guarda porcentajes y fechas, nunca credenciales).

### 5. Probar sin tocar la sesión real

```bash
make dev
```

Abre un GNOME Shell anidado (`--devkit --wayland --mode=ubuntu`) con
`GSETTINGS_BACKEND=keyfile` y `XDG_CONFIG_HOME` temporal dentro de un bus D-Bus
efímero. No modifica tus extensiones ni tu configuración real. Al salir, limpia
el directorio temporal. Si quedó un proceso colgado:

```bash
make dev-stop
pgrep -af 'gnome-shell --devkit' || true
```

### 6. Recuperar estilos o estado sin reiniciar la sesión

```bash
make reload
```

Solo recarga `stylesheet.css` y fuerza el estado activo. **No recarga cambios
en `.js`**; para eso usa `make dev` o reinicia la sesión Wayland.

### 7. Rollback a una fase anterior

Las fases 1–10 están etiquetadas en Git y las posteriores tienen commits en
`main`:

```bash
git log --oneline --decorate -20   # localiza un commit o tag estable
git checkout fase-10               # ejemplo con una fase etiquetada
make install
# Cierra sesión y vuelve a entrar en Wayland
git checkout main
```

Si el rollback cambia el esquema GSettings, restablece la configuración
(procedimiento 3) para evitar claves huérfanas o valores incompatibles.

## 🧩 Diagnóstico por bloque

Comprueba primero que la extensión esté activa y que los logs no muestren
`JS ERROR`; después revisa la fuente concreta:

### Docker (`docker.js` / panel Docker)

```bash
# ¿Existe el socket y es accesible?
ls -l /var/run/docker.sock
# ¿Responde el daemon? (sin depender del binario docker)
curl --unix-socket /var/run/docker.sock http://localhost/version | head -c 300

# Si usas el CLI de Docker como referencia
docker info >/dev/null && echo "daemon OK"
systemctl status docker --no-pager || true
```

- Si el socket no existe o no tienes permisos, el bloque muestra `—` sin
  errores: inicia Docker o corrige permisos/grupo del usuario.
- Las acciones (iniciar/detener/reiniciar) se hacen por HTTP sobre el socket;
  revisa en `make logs` los mensajes `[sidedock] Docker action failed`.
- Un contenedor que no aparece puede estar filtrado por `Activos`; cambia a
  `Todos`.

### Puertos (`ports.js` / panel Puertos)

```bash
ss -ltnpH | head -30
command -v ss
```

- Si `ss` no está instalado o falla, el monitor queda en estado no disponible.
- Los procesos de otros usuarios o protegidos aparecen como `requiere root` o
  `protegido`; no se pueden matar desde Sidedock (por diseño).
- `Matar` envía primero `SIGTERM`; si el proceso sigue vivo, el botón cambia a
  `Forzar` (`SIGKILL`). Revisa `make logs` si la acción falla.

### Consumos (`stats.js` / panel Consumos)

```bash
head -5 /proc/stat /proc/meminfo /proc/loadavg
ps -eo pid,comm,pcpu,pmem --sort=-pcpu | head -10
```

- La CPU necesita dos lecturas para calcular el porcentaje; el primer valor
  puede aparecer vacío/`--`.
- El uso de disco se consulta a través de Gio; si falla, el panel lo muestra
  como no disponible.
- Los procesos protegidos (GNOME Shell, `gsd-*`, systemd, SSH…) nunca se matan.

### OpenCode Go (`opencodeGo.js` / panel OpenCode Go)

- Comprueba que existe credencial **sin imprimir su valor**:

  ```bash
  test -n "${OPENCODE_API_KEY:-}" && echo "OPENCODE_API_KEY definida"
  test -n "${OPENCODE_GO_API_KEY:-}" && echo "OPENCODE_GO_API_KEY definida"
  command -v opencode && opencode --version
  ```

  Si no hay variables, el monitor intenta `opencode auth export` con timeout de
  8 s y lee la clave en memoria. No ejecutes `opencode auth export` en una
  terminal compartida ni pegues su salida en un issue.

- Comprueba conectividad general con `curl -sS -o /dev/null -w '%{http_code}\n'
  https://opencode.ai/inference/go/v1/usage` (devolverá 401 sin cabecera; basta
  para saber que hay red). Si falla la red, se conserva el último dato y el
  panel lo indica.
- Umbrales: 80 % en ámbar, 90 % o `rate-limited` en rojo; notificaciones al
  cruzar 80 % y 90 %. El historial se reinicia cuando cambia el periodo mensual.
- Borra `~/.cache/sidedock/opencode-usage-history.json` si sospechas que el
  historial está corrupto.

### Clima (`weather.js` / panel Clima)

- Sin red o sin datos, la barra muestra `--°` y `Clima --`; el panel indica el
  error y permite reintentar.
- Si la ubicación por IP parece incorrecta, abre el panel y busca tu municipio
  (geocodificación de Open-Meteo) o pulsa para volver a la ubicación automática.
- Borra `~/.cache/sidedock/weather-location.json` para forzar una nueva consulta
  de ubicación por IP.
- El pronóstico se refresca cada `weather-interval` (600 s por defecto); los
  cambios de ubicación/unidad aplican un debounce de 150 ms y refrescan.

### Reproductor y volumen (`media.js`, `volume.js`)

```bash
# ¿Hay reproductores MPRIS en el bus de sesión?
busctl --user list | grep org.mpris.MediaPlayer2 || true
```

- Sin reproductor, los controles de medios quedan atenuados y desactivados; la
  carátula muestra el icono musical. El volumen sigue activo porque es del
  sistema (Gvc).
- Si un reproductor no responde, los logs muestran avisos `[sidedock] MPRIS ...`;
  cierra el reproductor o reinicia la extensión.
- Si no hay sonido, revisa primero el mezclador de GNOME; el volumen de Sidedock
  usa el sink por defecto de Gvc.

## ⚠️ Fallos de arranque de la sesión de desarrollo

- `make dev` espera 8 segundos antes de `gnome-extensions enable`; si la
  máquina es lenta, puede intentar habilitar antes de que el Shell esté listo.
  Reintenta `make dev-stop && make dev`.
- Si `glib-compile-schemas` falta, instala `libglib2.0-bin`.
- Si `gnome-shell --devkit` no existe, instala `mutter-dev-bin`.
- Para ver el error completo, ejecuta `make dev` en una terminal y observa la
  salida (busca `[sidedock]` o `JS ERROR`).

## 📮 Escalar y reportar

Si nada de lo anterior resuelve el problema:

1. Ejecuta `make check` y guarda la salida.
2. Recoge logs acotados:

   ```bash
   journalctl --user -o cat /usr/bin/gnome-shell \
     | grep -E '\[sidedock\]|JS ERROR' | tail -100
   ```

3. Anota versión de GNOME Shell (`gnome-shell --version`), si estás en Wayland
   y qué bloque falla.
4. **Revisa y recorta** cualquier ruta local, nombre de usuario, host, token o
   dato de ubicación antes de compartir.
5. Abre un issue en el repositorio de GitHub con esos datos y los pasos para
   reproducir. No incluyas credenciales ni salidas de `opencode auth export`.

## 🔐 Si sospechas que se filtró una credencial

1. Rota/revoca la clave en OpenCode Go de inmediato.
2. Elimínala de la configuración local (variables de entorno, `opencode auth`).
3. No basta con borrarla en un commit nuevo: si llegó a Git, hay que limpiar el
   historial (`git filter-repo`) antes de publicar y rotar la credencial.
4. Sigue las reglas de [`AGENTS.md`](AGENTS.md).
