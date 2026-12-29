UUID := sidedock@felipe
SCHEMA := org.gnome.shell.extensions.sidedock
DEST ?= $(if $(XDG_DATA_HOME),$(XDG_DATA_HOME),$(HOME)/.local/share)/gnome-shell/extensions/$(UUID)
DEVKIT_FLAGS ?= --wayland --mode=ubuntu

.PHONY: help hooks lint test coverage install pack uninstall enable disable reload dev dev-stop logs schema check clean

help:
	@echo "Sidedock — comandos disponibles:"
	@echo "  make check       Valida sintaxis JS, metadata, esquema GSettings e instalador"
	@echo "  make lint        Ejecuta ESLint sobre el código JavaScript"
	@echo "  make test        Ejecuta los tests unitarios con node:test"
	@echo "  make coverage    Ejecuta tests con cobertura (c8) y umbrales"
	@echo "  make hooks       Activa el hook local de Conventional Commits"
	@echo "  make install     Compila el esquema e instala la extensión"
	@echo "  make pack        Genera dist/$(UUID).shell-extension.zip para distribuir"
	@echo "  make dev         Instala y abre una sesión de desarrollo aislada (--devkit --wayland)"
	@echo "  make dev-stop    Cierra la sesión de desarrollo abierta"
	@echo "  make logs        Sigue los logs de Sidedock en la sesión real de GNOME Shell"
	@echo "  make enable      Fuerza la extensión activa en la sesión actual"
	@echo "  make disable     Deshabilita la extensión en la sesión actual"
	@echo "  make reload      Recarga estilos/estado (no recarga cambios de JS; usa make dev)"
	@echo "  make uninstall   Deshabilita y elimina la extensión instalada"
	@echo "  make schema      Compila únicamente el esquema GSettings en schemas/"
	@echo "  make clean       Elimina artefactos de compilación del repositorio"

hooks:
	@git config core.hooksPath .githooks
	@echo "Hook commit-msg activado (Conventional Commits)."

lint:
	@npm run lint

test:
	@npm test

coverage:
	@npm run test:coverage

check:
	@echo "Validando metadata.json…"
	@python3 -m json.tool metadata.json >/dev/null
	@echo "Validando esquema GSettings…"
	@glib-compile-schemas --strict --dry-run schemas
	@echo "Validando sintaxis de módulos JS…"
	@set -e; find . -name '*.js' -not -path './.git/*' -not -path './node_modules/*' -not -path './coverage/*' -exec sh -c 'for file do node --check --input-type=module < "$$file" || exit 1; done' _ {} +
	@echo "Validando sintaxis de install.sh y pack.sh…"
	@bash -n install.sh
	@bash -n pack.sh
	@echo "Probando instalación en directorio temporal…"
	@set -e; tmp=$$(mktemp -d); trap 'rm -rf "$$tmp"' EXIT; \
		XDG_DATA_HOME="$$tmp" ./install.sh >/dev/null; \
		test -f "$$tmp/gnome-shell/extensions/$(UUID)/extension.js"; \
		test -f "$$tmp/gnome-shell/extensions/$(UUID)/schemas/gschemas.compiled"
	@echo "Probando empaquetado en directorio temporal…"
	@set -e; tmp=$$(mktemp -d); trap 'rm -rf "$$tmp"' EXIT; \
		./pack.sh "$$tmp" >/dev/null; \
		zipfile="$$tmp/$(UUID).shell-extension.zip"; \
		test -f "$$zipfile"; \
		unzip -Z1 "$$zipfile" | grep -qx 'metadata.json'; \
		unzip -Z1 "$$zipfile" | grep -qx 'schemas/gschemas.compiled'; \
		unzip -Z1 "$$zipfile" | grep -qx 'src/bar.js'; \
		unzip -Z1 "$$zipfile" | grep -qx 'icons/sidedock.svg'; \
		if unzip -Z1 "$$zipfile" | grep -qE '^(tests|docs|node_modules|coverage)/|^package(-lock)?\.json$$'; then \
			echo "El paquete contiene archivos de desarrollo" >&2; exit 1; \
		fi
	@echo "Checks OK"

install:
	@./install.sh

pack:
	@./pack.sh

dev-stop:
	@-pkill -TERM -f '^gnome-shell --devkit' 2>/dev/null || true
	@sleep 1

dev: install dev-stop
	@echo "Lanzando sesión de desarrollo aislada; los logs aparecen en esta terminal..."
	@DEV_CONFIG=$$(mktemp -d /tmp/sidedock-dev-config.XXXXXX); \
	trap 'rm -rf "$$DEV_CONFIG"' EXIT; \
	export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$$DEV_CONFIG"; \
	gsettings set org.gnome.shell.extensions.dash-to-dock dock-position 'BOTTOM'; \
	gsettings set org.gnome.shell.extensions.dash-to-dock extend-height false; \
	dbus-run-session -- bash -c 'gnome-shell --devkit $(DEVKIT_FLAGS) & sleep 8; gnome-extensions enable $(UUID); wait'

logs:
	@journalctl --user -f -o cat /usr/bin/gnome-shell | grep -E '\[sidedock\]|JS ERROR'

enable:
	@gnome-extensions disable $(UUID) >/dev/null 2>&1 || true
	@sleep 1
	@gnome-extensions enable $(UUID) || { \
		echo "No se pudo habilitar Sidedock. Si GNOME Shell aún no la conoce, cierra sesión y vuelve a entrar (o pruébala con 'make dev')."; \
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
	@rm -rf dist
	@echo "Artefactos de compilación eliminados"
