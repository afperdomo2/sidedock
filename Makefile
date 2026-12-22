UUID := rincon@felipe
SCHEMA := org.gnome.shell.extensions.rincon
DEST ?= $(if $(XDG_DATA_HOME),$(XDG_DATA_HOME),$(HOME)/.local/share)/gnome-shell/extensions/$(UUID)

.PHONY: help install uninstall enable disable dev logs schema clean

help:
	@echo "Rincón — comandos disponibles:"
	@echo "  make install     Compila el esquema e instala la extensión"
	@echo "  make dev         Instala y abre la sesión de desarrollo (--devkit --wayland)"
	@echo "  make logs        Sigue los logs de Rincón en la sesión real de GNOME Shell"
	@echo "  make enable      Habilita la extensión en la sesión actual"
	@echo "  make disable     Deshabilita la extensión en la sesión actual"
	@echo "  make uninstall   Deshabilita y elimina la extensión instalada"
	@echo "  make schema      Compila únicamente el esquema GSettings en schemas/"
	@echo "  make clean       Elimina artefactos de compilación del repositorio"

install:
	@./install.sh

dev: install
	@echo "Lanzando sesión de desarrollo; los logs aparecen en esta terminal..."
	@dbus-run-session -- bash -c 'gnome-shell --devkit --wayland & sleep 8; gnome-extensions disable $(UUID) 2>/dev/null || true; gnome-extensions enable $(UUID); wait'

logs:
	@journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[rincon\]|JS ERROR'

enable:
	@gnome-extensions enable $(UUID)

disable:
	@gnome-extensions disable $(UUID)

uninstall:
	@gnome-extensions disable $(UUID) 2>/dev/null || true
	@rm -rf "$(DEST)"
	@echo "Extensión eliminada de $(DEST)"

schema:
	@glib-compile-schemas schemas

clean:
	@rm -f schemas/gschemas.compiled
	@echo "Artefactos de compilación eliminados"
