UUID := rincon@felipe
SCHEMA := org.gnome.shell.extensions.rincon
DEST ?= $(if $(XDG_DATA_HOME),$(XDG_DATA_HOME),$(HOME)/.local/share)/gnome-shell/extensions/$(UUID)
DEVKIT_FLAGS ?= --wayland --mode=ubuntu

.PHONY: help install uninstall enable disable reload dev dev-stop logs schema clean

help:
	@echo "Rincón — comandos disponibles:"
	@echo "  make install     Compila el esquema e instala la extensión"
	@echo "  make dev         Instala y abre una sesión de desarrollo aislada (--devkit --wayland)"
	@echo "  make dev-stop    Cierra la sesión de desarrollo abierta"
	@echo "  make logs        Sigue los logs de Rincón en la sesión real de GNOME Shell"
	@echo "  make enable      Fuerza la extensión activa en la sesión actual"
	@echo "  make disable     Deshabilita la extensión en la sesión actual"
	@echo "  make reload      Recarga estilos/estado (no recarga cambios de JS; usa make dev)"
	@echo "  make uninstall   Deshabilita y elimina la extensión instalada"
	@echo "  make schema      Compila únicamente el esquema GSettings en schemas/"
	@echo "  make clean       Elimina artefactos de compilación del repositorio"

install:
	@./install.sh

dev-stop:
	@-pkill -TERM -f '^gnome-shell --devkit' 2>/dev/null || true
	@sleep 1

dev: install dev-stop
	@echo "Lanzando sesión de desarrollo aislada; los logs aparecen en esta terminal..."
	@DEV_CONFIG=$$(mktemp -d /tmp/rincon-dev-config.XXXXXX); \
	trap 'rm -rf "$$DEV_CONFIG"' EXIT; \
	export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$$DEV_CONFIG"; \
	gsettings set org.gnome.shell.extensions.dash-to-dock dock-position 'BOTTOM'; \
	gsettings set org.gnome.shell.extensions.dash-to-dock extend-height false; \
	dbus-run-session -- bash -c 'gnome-shell --devkit $(DEVKIT_FLAGS) & sleep 8; gnome-extensions enable $(UUID); wait'

logs:
	@journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[rincon\]|JS ERROR'

enable:
	@gnome-extensions disable $(UUID) >/dev/null 2>&1 || true
	@sleep 1
	@gnome-extensions enable $(UUID) || { \
		echo "No se pudo habilitar Rincón. Si GNOME Shell aún no la conoce, cierra sesión y vuelve a entrar (o pruébala con 'make dev')."; \
		exit 1; \
	}

disable:
	@gnome-extensions disable $(UUID)

reload: enable
	@echo "Estilos y estado recargados. GNOME Shell 50 cachea los módulos JS:"
	@echo "para ver cambios en el código reinicia la sesión o usa 'make dev'."

uninstall:
	@gnome-extensions disable $(UUID) 2>/dev/null || true
	@rm -rf "$(DEST)"
	@echo "Extensión eliminada de $(DEST)"

schema:
	@glib-compile-schemas schemas

clean:
	@rm -f schemas/gschemas.compiled
	@echo "Artefactos de compilación eliminados"
