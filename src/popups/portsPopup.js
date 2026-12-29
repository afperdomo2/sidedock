import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {copyText} from '../clipboard.js';

const ROW_HEIGHT = 52;
const MAX_LIST_HEIGHT = 302;
const FORCE_DELAY_MS = 500;
const FORCE_RETRY_MS = 1500;
const XDG_OPEN = GLib.find_program_in_path('xdg-open') ?? '/usr/bin/xdg-open';

function ellipsize(label) {
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    label.clutter_text.line_wrap = false;
}

/**
 * Popup attached to the ports chip: lists listening TCP ports with their
 * process, bind address and actions to open, kill or stop the Docker container.
 * Rows are rebuilt only when the visible data changes, keeping the scroll
 * position during the periodic monitor refreshes.
 */
export class PortPopup {
    constructor(sourceActor, monitor, actions = {}) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._actions = actions;
        this._destroyed = false;
        this._showDevOnly = false;
        this._terminating = new Map();
        this._pendingTimers = new Map();
        this._stoppingPorts = new Set();
        this._lastSignature = null;
        this._pendingScrollReset = false;
        this._scroll = null;
        this._loading = false;

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('sidedock-ports-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-ports-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open) {
                this._clearTerminating();
                this._stoppingPorts.clear();
                this._loading = false;
                this._lastSignature = null;
                this._pendingScrollReset = true;
                this._render(this._monitor.state);
                this._refresh();
            } else {
                this._clearTerminating();
                this._loading = false;
                this._lastSignature = null;
                this._scroll = null;
            }
        });
    }

    get isOpen() {
        return this._menu?.isOpen ?? false;
    }

    toggle() {
        if (this._destroyed)
            return;
        this._menu.toggle();
    }

    setState(state) {
        if (this._destroyed || !this._menu.isOpen)
            return;
        this._loading = false;
        this._render(state);
    }

    async _refresh() {
        if (this._destroyed)
            return;
        this._loading = true;
        this._lastSignature = null;
        this._render(this._monitor.state);
        try {
            await this._monitor?.refresh();
        } catch {
            // The monitor reports unavailable states through its state.
        }
        if (this._destroyed)
            return;
        this._loading = false;
        this._lastSignature = null;
        if (this._menu?.isOpen)
            this._render(this._monitor.state);
    }

    _clear() {
        this._content.destroy_all_children();
        this._scroll = null;
    }

    _makeIcon(iconName, size, styleClass) {
        return new St.Icon({
            icon_name: iconName,
            icon_size: size,
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    _pendingPhase(port) {
        const pending = this._terminating.get(port);
        if (!pending)
            return '';
        if (pending.forcing)
            return 'forcing';
        return Date.now() - pending.at >= FORCE_DELAY_MS ? 'forceable' : 'pending';
    }

    _clearPendingTimer(port) {
        const id = this._pendingTimers.get(port);
        if (id) {
            GLib.source_remove(id);
            this._pendingTimers.delete(port);
        }
    }

    _clearTerminating() {
        for (const port of [...this._pendingTimers.keys()])
            this._clearPendingTimer(port);
        this._terminating.clear();
    }

    _pruneTerminating(ports) {
        const byPort = new Map(ports.map(entry => [entry.port, entry]));
        for (const [port, pending] of [...this._terminating.entries()]) {
            const entry = byPort.get(port);
            if (!entry) {
                this._clearPendingTimer(port);
                this._terminating.delete(port);
                continue;
            }
            const currentPids = new Set(entry.pids.map(info => info.pid));
            if (!pending.pids.some(pid => currentPids.has(pid))) {
                this._clearPendingTimer(port);
                this._terminating.delete(port);
            }
        }
    }

    _signature(state, visible) {
        return JSON.stringify({
            available: Boolean(state.available),
            loading: this._loading,
            count: state.count ?? 0,
            devCount: state.devCount ?? 0,
            showDevOnly: this._showDevOnly,
            rows: visible.map(entry => [
                entry.port,
                entry.service,
                entry.web,
                entry.bind,
                entry.docker
                    ? [entry.docker.id, entry.docker.name, entry.docker.project]
                    : null,
                entry.pids.map(info => [info.pid, info.name, info.protected]),
                entry.killablePids,
                entry.locked,
                entry.dev,
                this._stoppingPorts.has(entry.port),
                this._pendingPhase(entry.port),
            ]),
        });
    }

    _render(state) {
        if (this._destroyed)
            return;

        const ports = state.ports ?? [];
        this._pruneTerminating(ports);

        const visible = this._showDevOnly
            ? ports.filter(entry => entry.dev)
            : ports;

        const signature = this._signature(state, visible);
        if (signature === this._lastSignature && !this._pendingScrollReset)
            return;
        this._lastSignature = signature;

        const savedScroll = this._pendingScrollReset
            ? 0
            : (this._scroll?.vadjustment?.value ?? 0);
        this._pendingScrollReset = false;

        this._clear();

        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-ports-header',
        });

        const titleRow = new St.BoxLayout({
            style_class: 'sidedock-ports-popup-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(this._makeIcon(
            'network-server-symbolic', 18, 'sidedock-ports-popup-icon'));
        titleRow.add_child(new St.Label({
            text: 'Puertos en uso',
            style_class: 'sidedock-ports-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        header.add_child(titleRow);

        if (!state.available) {
            header.add_child(new St.Label({
                text: 'No se pudo leer la lista de puertos (ss no disponible)',
                style_class: 'sidedock-ports-empty',
            }));
            this._content.add_child(header);
            return;
        }

        const summary = state.count === 0
            ? 'Ningún puerto TCP en escucha'
            : `${state.count} en escucha · ${state.devCount} de desarrollo`;
        header.add_child(new St.Label({
            text: this._loading ? `${summary} · Actualizando…` : summary,
            style_class: 'sidedock-ports-summary',
        }));
        this._content.add_child(header);

        this._content.add_child(this._makeControls(state));

        const rowsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-ports-rows',
        });

        if (!visible.length) {
            rowsBox.add_child(new St.Label({
                text: this._showDevOnly
                    ? 'No hay puertos de desarrollo en escucha. Cambia a «Todos».'
                    : 'No hay puertos en escucha.',
                style_class: 'sidedock-ports-empty',
                width: 356,
            }));
        } else {
            for (const entry of visible)
                rowsBox.add_child(this._makeRow(entry));
        }

        const contentHeight = Math.max(1, visible.length) * ROW_HEIGHT + 6;
        const scroll = new St.ScrollView({
            style_class: 'sidedock-ports-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            height: Math.min(contentHeight, MAX_LIST_HEIGHT),
            child: rowsBox,
        });
        this._scroll = scroll;
        this._content.add_child(scroll);
        this._restoreScroll(scroll, savedScroll);
    }

    _restoreScroll(scroll, value) {
        if (value <= 0)
            return;
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (this._destroyed || this._scroll !== scroll || !this._menu?.isOpen)
                return GLib.SOURCE_REMOVE;
            const adjustment = scroll.vadjustment;
            if (adjustment) {
                const max = Math.max(0, adjustment.upper - adjustment.page_size);
                adjustment.value = Math.min(value, max);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _makeControls(state) {
        const controls = new St.BoxLayout({
            style_class: 'sidedock-ports-controls',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const filters = new St.BoxLayout({
            style_class: 'sidedock-ports-filters',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        filters.add_child(this._makeFilterButton(
            `Todos (${state.count})`, !this._showDevOnly,
            () => this._setShowDevOnly(false)));
        filters.add_child(this._makeFilterButton(
            `Dev (${state.devCount})`, this._showDevOnly,
            () => this._setShowDevOnly(true)));
        controls.add_child(filters);

        const refresh = new St.Button({
            style_class: 'sidedock-ports-refresh',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Actualizar puertos',
            child: this._makeIcon(
                'view-refresh-symbolic', 14, 'sidedock-ports-refresh-icon'),
        });
        refresh.connect('clicked', () => this._refresh());
        controls.add_child(refresh);
        return controls;
    }

    _makeFilterButton(text, active, callback) {
        const button = new St.Button({
            style_class: active
                ? 'sidedock-ports-filter sidedock-ports-filter-active'
                : 'sidedock-ports-filter',
            reactive: true,
            track_hover: true,
            can_focus: false,
            label: text,
        });
        button.connect('clicked', () => callback());
        return button;
    }

    _setShowDevOnly(showDevOnly) {
        if (this._showDevOnly === showDevOnly)
            return;
        this._showDevOnly = showDevOnly;
        this._pendingScrollReset = true;
        this._render(this._monitor.state);
    }

    _makeRow(entry) {
        const row = new St.BoxLayout({
            style_class: 'sidedock-ports-row',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const info = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-ports-info',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const line1 = new St.BoxLayout({
            style_class: 'sidedock-ports-line1',
            y_align: Clutter.ActorAlign.CENTER,
        });
        line1.add_child(new St.Label({
            text: String(entry.port),
            style_class: 'sidedock-ports-port',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        if (entry.service) {
            line1.add_child(new St.Label({
                text: entry.service,
                style_class: entry.web
                    ? 'sidedock-ports-service'
                    : 'sidedock-ports-service sidedock-ports-service-data',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        info.add_child(line1);

        let detailText;
        if (entry.docker) {
            const project = entry.docker.project ? ` · ${entry.docker.project}` : '';
            detailText = `Docker · ${entry.docker.name}${project} · ${entry.bind}`;
        } else if (entry.pids.length) {
            const first = entry.pids[0];
            const extra = entry.pids.length > 1 ? ` +${entry.pids.length - 1}` : '';
            detailText = `${first.name || '?'} (${first.pid})${extra} · ${entry.bind}`;
        } else {
            detailText = `otro usuario · ${entry.bind}`;
        }
        const detail = new St.Label({
            text: detailText,
            style_class: entry.docker
                ? 'sidedock-ports-detail sidedock-ports-detail-docker'
                : 'sidedock-ports-detail',
            x_expand: true,
        });
        ellipsize(detail);
        info.add_child(detail);
        row.add_child(info);

        const actions = new St.BoxLayout({
            style_class: 'sidedock-ports-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });

        actions.add_child(this._makeIconActionButton(
            'edit-copy-symbolic', `Copiar ${entry.url}`,
            () => copyText(entry.url)));
        if (entry.web) {
            actions.add_child(this._makeActionButton('Abrir', null,
                () => this._openUrl(entry.url), 'web-browser-symbolic'));
        }

        if (entry.docker && this._actions.onStopContainer) {
            if (this._stoppingPorts.has(entry.port)) {
                actions.add_child(new St.Label({
                    text: 'Deteniendo…',
                    style_class: 'sidedock-ports-busy',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            } else {
                actions.add_child(this._makeActionButton('Detener',
                    'sidedock-ports-danger',
                    () => this._stopContainer(entry),
                    'media-playback-stop-symbolic'));
            }
        } else if (entry.killablePids.length) {
            const phase = this._pendingPhase(entry.port);
            if (phase === 'forceable') {
                actions.add_child(this._makeActionButton(
                    'Forzar', 'sidedock-ports-danger',
                    () => this._kill(entry, 'KILL'),
                    'process-stop-symbolic'));
            } else if (phase === 'pending' || phase === 'forcing') {
                actions.add_child(new St.Label({
                    text: phase === 'forcing' ? 'Forzando…' : 'Matando…',
                    style_class: 'sidedock-ports-busy',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            } else {
                actions.add_child(this._makeActionButton(
                    'Matar', 'sidedock-ports-danger',
                    () => this._kill(entry, 'TERM'),
                    'process-stop-symbolic'));
            }
        } else {
            actions.add_child(new St.Label({
                text: entry.locked ? 'requiere root' : 'protegido',
                style_class: 'sidedock-ports-locked',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        row.add_child(actions);
        return row;
    }

    _makeIconActionButton(iconName, accessibleName, callback) {
        const button = new St.Button({
            style_class: 'sidedock-ports-action sidedock-ports-icon-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: accessibleName,
            child: this._makeIcon(iconName, 12, 'sidedock-action-icon'),
        });
        button.connect('clicked', () => callback());
        return button;
    }

    _makeActionButton(text, extraClass, callback, iconName = null) {
        const content = new St.BoxLayout({
            style_class: 'sidedock-action-content',
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (iconName)
            content.add_child(this._makeIcon(iconName, 12, 'sidedock-action-icon'));
        content.add_child(new St.Label({
            text,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const button = new St.Button({
            style_class: extraClass
                ? `sidedock-ports-action ${extraClass}`
                : 'sidedock-ports-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            child: content,
        });
        button.connect('clicked', () => callback());
        return button;
    }

    _openUrl(url) {
        try {
            Gio.Subprocess.new(
                [XDG_OPEN, url],
                Gio.SubprocessFlags.STDOUT_SILENCE |
                Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            console.warn(`[sidedock] No se pudo abrir ${url}: ${e.message}`);
        }
    }

    _kill(entry, signal) {
        const pids = entry.killablePids ?? [];
        if (!pids.length)
            return;
        const port = entry.port;
        const existing = this._terminating.get(port);
        const forcing = signal === 'KILL';
        if (existing) {
            if (existing.forcing || !forcing)
                return;
            if (Date.now() - existing.at < FORCE_DELAY_MS)
                return;
        }

        this._terminating.set(port, {pids, at: Date.now(), forcing});
        this._clearPendingTimer(port);

        if (!forcing) {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FORCE_DELAY_MS, () => {
                this._pendingTimers.delete(port);
                if (!this._destroyed && this._menu?.isOpen)
                    this._render(this._monitor.state);
                return GLib.SOURCE_REMOVE;
            });
            this._pendingTimers.set(port, id);
        } else {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FORCE_RETRY_MS, () => {
                this._pendingTimers.delete(port);
                if (!this._destroyed && this._terminating.get(port)?.forcing) {
                    this._terminating.delete(port);
                    if (this._menu?.isOpen)
                        this._render(this._monitor.state);
                }
                return GLib.SOURCE_REMOVE;
            });
            this._pendingTimers.set(port, id);
        }

        this._render(this._monitor.state);
        this._monitor?.killPids(pids, signal);
    }

    async _stopContainer(entry) {
        if (!entry.docker || this._stoppingPorts.has(entry.port))
            return;
        this._stoppingPorts.add(entry.port);
        this._render(this._monitor.state);
        try {
            await this._actions.onStopContainer(entry.docker.id);
        } catch (e) {
            if (!this._destroyed)
                console.warn(`[sidedock] No se pudo detener el contenedor: ${e.message}`);
        } finally {
            this._stoppingPorts.delete(entry.port);
            if (!this._destroyed)
                this._render(this._monitor.state);
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._clearTerminating();
        this._stoppingPorts.clear();
        this._scroll = null;

        if (this._menu) {
            this._manager?.removeMenu(this._menu);
            this._menu.destroy();
            this._menu = null;
        }
        this._manager = null;
        this._content = null;
        this._sourceActor = null;
        this._monitor = null;
        this._actions = null;
    }
}
