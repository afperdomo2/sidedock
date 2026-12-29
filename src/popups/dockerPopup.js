import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {copyText} from '../clipboard.js';
import {formatBytes} from '../monitors/docker.js';
import {EXTENSION_DIR} from '../paths.js';

const ROW_HEIGHT = 56;
const GROUP_HEIGHT = 24;
const MAX_LIST_HEIGHT = 302;
const INFO_WIDTH = 196;

function ellipsize(label) {
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    label.clutter_text.line_wrap = false;
}

function localIcon(iconFile, size, styleClass) {
    const file = Gio.File.new_for_path(
        GLib.build_filenamev([EXTENSION_DIR, 'icons', iconFile]));
    return new St.Icon({
        gicon: new Gio.FileIcon({file}),
        icon_size: size,
        style_class: styleClass,
    });
}

const TONE_ICONS = {
    running: 'system-shutdown-symbolic',
    exited: 'system-shutdown-symbolic',
    paused: 'media-playback-pause-symbolic',
    restarting: 'view-refresh-symbolic',
    created: 'system-shutdown-symbolic',
    dead: 'process-stop-symbolic',
};

/**
 * Popup attached to the Docker chip with disk usage, a running/all filter
 * and per-container actions.
 */
export class DockerPopup {
    constructor(sourceActor, monitor, onOpen) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._onOpen = onOpen;
        this._destroyed = false;
        this._showAll = false;
        this._grouped = true;
        this._lastSignature = null;
        this._structureSignature = null;
        this._pendingScrollReset = false;
        this._loading = false;
        this._logView = null;
        this._logRenderSignature = null;
        this._scroll = null;
        this._state = null;
        this._containers = [];
        this._byId = new Map();
        this._valueUpdates = [];

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('sidedock-docker-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-docker-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open) {
                this._lastSignature = null;
                this._structureSignature = null;
                this._pendingScrollReset = true;
                this._loading = false;
                this._logView = null;
                this._render(this._monitor.state);
                this._refresh();
            } else {
                this._lastSignature = null;
                this._structureSignature = null;
                this._loading = false;
                this._logView = null;
                this._scroll = null;
                this._valueUpdates = [];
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
        this._valueUpdates = [];
    }

    _summaryText() {
        const state = this._state;
        const base = `${state.activeCount} activos de ${state.totalCount} · ` +
            `${formatBytes(state.memoryBytes)} RAM · ${formatBytes(state.diskBytes)} en disco`;
        return this._loading ? `${base} · Actualizando…` : base;
    }

    _statusText(container) {
        let text = container.statusEs || container.status || container.state || '';
        if (container.running && container.memoryBytes > 0)
            text += ` · ${formatBytes(container.memoryBytes)}`;
        return text;
    }

    _structureSignatureFor(state, containers) {
        return JSON.stringify({
            available: Boolean(state.available),
            showAll: this._showAll,
            grouped: this._grouped,
            containers: containers.map(container => [
                container.id,
                container.running,
                container.composeProject,
                container.composeWorkingDir,
                container.image,
                container.statusTone,
            ]),
        });
    }

    _applyValues() {
        for (const update of this._valueUpdates)
            update();
    }

    _makeIcon(iconName, size, styleClass) {
        return new St.Icon({
            icon_name: iconName,
            icon_size: size,
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    _signature(state, containers) {
        const disk = state.disk ?? {};
        return JSON.stringify({
            available: Boolean(state.available),
            loading: this._loading,
            showAll: this._showAll,
            grouped: this._grouped,
            activeCount: state.activeCount ?? 0,
            totalCount: state.totalCount ?? 0,
            memoryBytes: state.memoryBytes ?? 0,
            diskBytes: state.diskBytes ?? 0,
            disk: [disk.images, disk.containers, disk.volumes, disk.buildCache],
            containers: containers.map(container => [
                container.id,
                container.name,
                container.image,
                container.statusEs,
                container.statusTone,
                container.running,
                container.memoryBytes,
                container.composeProject,
                container.composeWorkingDir,
            ]),
        });
    }

    _render(state) {
        if (this._destroyed)
            return;
        if (this._logView) {
            this._renderLogView();
            return;
        }

        const allContainers = state.containers ?? [];
        const containers = this._showAll
            ? allContainers
            : allContainers.filter(container => container.running);

        const signature = this._signature(state, containers);
        if (signature === this._lastSignature && !this._pendingScrollReset)
            return;

        this._state = state;
        this._containers = containers;
        this._byId = new Map(containers.map(container => [container.id, container]));

        const structure = this._structureSignatureFor(state, containers);
        if (!this._pendingScrollReset && structure === this._structureSignature) {
            this._lastSignature = signature;
            this._applyValues();
            return;
        }
        this._lastSignature = signature;
        this._structureSignature = structure;

        const savedScroll = this._pendingScrollReset
            ? 0
            : (this._scroll?.vadjustment?.value ?? 0);
        this._pendingScrollReset = false;

        this._clear();

        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-docker-header',
        });

        const titleRow = new St.BoxLayout({
            style_class: 'sidedock-docker-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(localIcon('docker-symbolic.svg', 22, 'sidedock-docker-popup-logo'));
        titleRow.add_child(new St.Label({
            text: 'Docker',
            style_class: 'sidedock-docker-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        header.add_child(titleRow);

        if (!state.available) {
            header.add_child(new St.Label({
                text: 'Docker no está disponible',
                style_class: 'sidedock-docker-empty',
            }));
            this._content.add_child(header);
            return;
        }

        const summaryLabel = new St.Label({
            text: this._summaryText(),
            style_class: 'sidedock-docker-summary',
        });
        header.add_child(summaryLabel);
        this._valueUpdates.push(() => {
            summaryLabel.text = this._summaryText();
        });

        const diskGrid = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-docker-disk-grid',
        });
        const diskRow1 = new St.BoxLayout({style_class: 'sidedock-docker-disk-row'});
        const diskRow2 = new St.BoxLayout({style_class: 'sidedock-docker-disk-row'});
        diskRow1.add_child(this._makeDiskStat('folder-symbolic', 'Imágenes', 'images'));
        diskRow1.add_child(this._makeDiskStat('package-x-generic-symbolic', 'Contenedores', 'containers'));
        diskRow2.add_child(this._makeDiskStat('drive-harddisk-symbolic', 'Volúmenes', 'volumes'));
        diskRow2.add_child(this._makeDiskStat('emblem-system-symbolic', 'Caché de build', 'buildCache'));
        diskGrid.add_child(diskRow1);
        diskGrid.add_child(diskRow2);
        header.add_child(diskGrid);

        this._content.add_child(header);
        this._content.add_child(this._makeControls(state));

        const rowsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-docker-rows',
        });

        let rowCount = 0;
        let groupCount = 0;

        if (!containers.length) {
            rowsBox.add_child(new St.Label({
                text: this._showAll
                    ? 'No hay contenedores'
                    : 'No hay contenedores activos. Cambia a «Todos» para ver los detenidos.',
                style_class: 'sidedock-docker-empty',
                width: 356,
            }));
            rowCount = 1;
        } else if (this._grouped) {
            const groups = new Map();
            for (const container of containers) {
                const key = container.composeProject || '';
                if (!groups.has(key))
                    groups.set(key, []);
                groups.get(key).push(container);
            }
            const projectKeys = [...groups.keys()]
                .filter(key => key)
                .sort((a, b) => a.localeCompare(b));
            const loose = groups.get('') ?? [];

            const addGroup = (title, items) => {
                rowsBox.add_child(this._makeGroupHeader(title, items));
                groupCount++;
                for (const container of items) {
                    rowsBox.add_child(this._makeRow(container));
                    rowCount++;
                }
            };

            for (const key of projectKeys)
                addGroup(key, groups.get(key));
            if (loose.length) {
                if (projectKeys.length)
                    addGroup('Sin proyecto', loose);
                else {
                    for (const container of loose) {
                        rowsBox.add_child(this._makeRow(container));
                        rowCount++;
                    }
                }
            }
        } else {
            for (const container of containers) {
                rowsBox.add_child(this._makeRow(container));
                rowCount++;
            }
        }

        const contentHeight = rowCount * ROW_HEIGHT + groupCount * GROUP_HEIGHT + 6;
        const scrollHeight = Math.min(contentHeight, MAX_LIST_HEIGHT);
        const scroll = new St.ScrollView({
            style_class: 'sidedock-docker-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            height: scrollHeight,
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

    _makeDiskStat(iconName, labelText, valueKey) {
        const box = new St.BoxLayout({
            style_class: 'sidedock-docker-disk-item',
            width: 176,
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._makeIcon(iconName, 15, 'sidedock-docker-disk-icon'));
        const text = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-docker-disk-text',
            y_align: Clutter.ActorAlign.CENTER,
        });
        text.add_child(new St.Label({
            text: labelText,
            style_class: 'sidedock-docker-disk-label',
        }));
        const valueLabel = new St.Label({
            text: formatBytes((this._state?.disk ?? {})[valueKey] ?? 0),
            style_class: 'sidedock-docker-disk-value',
        });
        text.add_child(valueLabel);
        box.add_child(text);
        this._valueUpdates.push(() => {
            valueLabel.text = formatBytes((this._state?.disk ?? {})[valueKey] ?? 0);
        });
        return box;
    }

    _makeControls(state) {
        const controls = new St.BoxLayout({
            style_class: 'sidedock-docker-controls',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const filters = new St.BoxLayout({
            style_class: 'sidedock-docker-filters',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const activeFilter = this._makeFilterButton(
            `Activos (${state.activeCount})`, !this._showAll,
            () => this._setShowAll(false));
        const allFilter = this._makeFilterButton(
            `Todos (${state.totalCount})`, this._showAll,
            () => this._setShowAll(true));
        filters.add_child(activeFilter);
        filters.add_child(allFilter);
        controls.add_child(filters);
        this._valueUpdates.push(() => {
            activeFilter.label = `Activos (${this._state?.activeCount ?? 0})`;
            allFilter.label = `Todos (${this._state?.totalCount ?? 0})`;
        });

        const groupContent = new St.BoxLayout({
            style_class: 'sidedock-action-content',
            y_align: Clutter.ActorAlign.CENTER,
        });
        groupContent.add_child(this._makeIcon(
            'view-list-symbolic', 13,
            this._grouped
                ? 'sidedock-docker-toggle-icon sidedock-docker-toggle-icon-active'
                : 'sidedock-docker-toggle-icon'));
        groupContent.add_child(new St.Label({
            text: 'Agrupar',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const groupToggle = new St.Button({
            style_class: this._grouped
                ? 'sidedock-docker-toggle sidedock-docker-toggle-active'
                : 'sidedock-docker-toggle',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: this._grouped
                ? 'Dejar de agrupar por proyecto'
                : 'Agrupar por proyecto',
            child: groupContent,
        });
        groupToggle.connect('clicked', () => this._setGrouped(!this._grouped));
        controls.add_child(groupToggle);

        const refresh = new St.Button({
            style_class: 'sidedock-docker-refresh',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Actualizar contenedores',
            child: this._makeIcon('view-refresh-symbolic', 14, 'sidedock-docker-refresh-icon'),
        });
        refresh.connect('clicked', () => this._refresh());
        controls.add_child(refresh);
        return controls;
    }

    _makeFilterButton(text, active, callback) {
        const button = new St.Button({
            style_class: active
                ? 'sidedock-docker-filter sidedock-docker-filter-active'
                : 'sidedock-docker-filter',
            reactive: true,
            track_hover: true,
            can_focus: false,
            label: text,
        });
        button.connect('clicked', () => callback());
        return button;
    }

    _setShowAll(showAll) {
        if (this._showAll === showAll)
            return;
        this._showAll = showAll;
        this._pendingScrollReset = true;
        this._render(this._monitor.state);
    }

    _setGrouped(grouped) {
        if (this._grouped === grouped)
            return;
        this._grouped = grouped;
        this._pendingScrollReset = true;
        this._render(this._monitor.state);
    }

    _makeGroupHeader(title, items) {
        const header = new St.BoxLayout({
            style_class: 'sidedock-docker-group',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const name = new St.Label({
            text: title,
            style_class: 'sidedock-docker-group-name',
            x_expand: true,
        });
        ellipsize(name);
        header.add_child(name);
        header.add_child(new St.Label({
            text: String(items.length),
            style_class: 'sidedock-docker-group-count',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const workingDir = items.find(item => item.composeWorkingDir)?.composeWorkingDir;
        if (workingDir) {
            header.add_child(this._makeIconAction(
                'edit-copy-symbolic', 'Copiar ruta del proyecto',
                () => copyText(workingDir), 'sidedock-docker-group-action'));
        }
        const ids = items.map(item => item.id);
        const anyRunning = items.some(item => item.running);
        const anyStopped = items.some(item => !item.running);
        if (anyStopped) {
            header.add_child(this._makeIconAction(
                'media-playback-start-symbolic', `Iniciar ${title}`,
                () => this._monitor?.startContainers?.(ids),
                'sidedock-docker-group-action'));
        }
        if (anyRunning) {
            header.add_child(this._makeIconAction(
                'media-playback-stop-symbolic', `Detener ${title}`,
                () => this._monitor?.stopContainers?.(ids),
                'sidedock-docker-group-action sidedock-docker-group-danger'));
            header.add_child(this._makeIconAction(
                'view-refresh-symbolic', `Reiniciar ${title}`,
                () => this._monitor?.restartContainers?.(ids),
                'sidedock-docker-group-action'));
        }
        return header;
    }

    _makeRow(container) {
        const tone = container.statusTone || (container.running ? 'running' : 'exited');
        const row = new St.BoxLayout({
            style_class: 'sidedock-docker-row',
            y_align: Clutter.ActorAlign.CENTER,
        });

        row.add_child(this._makeIcon(
            TONE_ICONS[tone] ?? 'system-shutdown-symbolic', 16,
            `sidedock-docker-state-icon sidedock-docker-state-${tone}`));

        const info = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-docker-info',
            width: INFO_WIDTH,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const name = new St.Label({
            text: container.name || container.id.slice(0, 12),
            style_class: 'sidedock-docker-name',
            x_expand: true,
        });
        ellipsize(name);
        info.add_child(name);

        const status = new St.Label({
            text: this._statusText(container),
            style_class: `sidedock-docker-status sidedock-docker-status-${tone}`,
            x_expand: true,
        });
        ellipsize(status);
        info.add_child(status);
        const containerId = container.id;
        this._valueUpdates.push(() => {
            const current = this._byId.get(containerId);
            if (current)
                status.text = this._statusText(current);
        });

        if (container.image) {
            const image = new St.Label({
                text: container.image,
                style_class: 'sidedock-docker-image',
                x_expand: true,
            });
            ellipsize(image);
            info.add_child(image);
        }
        row.add_child(info);

        const actions = new St.BoxLayout({
            style_class: 'sidedock-docker-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });
        actions.add_child(this._makeIconAction(
            'view-list-symbolic', `Ver logs de ${container.name || container.id}`,
            () => this._openLogs(container)));
        actions.add_child(this._makeIconAction(
            'edit-copy-symbolic', `Copiar ID de ${container.name || container.id}`,
            () => copyText(container.id)));

        if (container.running) {
            actions.add_child(this._makeActionButton('Detener', 'sidedock-docker-danger',
                () => this._monitor.stopContainer(container.id),
                'media-playback-stop-symbolic'));
            actions.add_child(this._makeActionButton('Reiniciar', null,
                () => this._monitor.restartContainer(container.id),
                'view-refresh-symbolic'));
        } else {
            actions.add_child(this._makeActionButton('Iniciar', null,
                () => this._monitor.startContainer(container.id),
                'media-playback-start-symbolic'));
        }

        row.add_child(actions);
        return row;
    }

    _makeIconAction(iconName, accessibleName, callback, extraClass = null) {
        const button = new St.Button({
            style_class: extraClass
                ? `sidedock-docker-action sidedock-docker-icon-action ${extraClass}`
                : 'sidedock-docker-action sidedock-docker-icon-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: accessibleName,
            child: this._makeIcon(iconName, 12, 'sidedock-action-icon'),
        });
        button.connect('clicked', () => callback());
        return button;
    }

    async _openLogs(container) {
        if (this._destroyed)
            return;
        this._logView = {
            id: container.id,
            name: container.name || container.id.slice(0, 12),
            text: '',
            error: null,
            loading: true,
        };
        this._logRenderSignature = null;
        this._render(this._monitor.state);
        try {
            const text = await this._monitor.getLogs(container.id, 80);
            if (this._destroyed || this._logView?.id !== container.id)
                return;
            this._logView.text = text || '';
        } catch (e) {
            if (this._destroyed || this._logView?.id !== container.id)
                return;
            this._logView.error = e.message || 'No se pudieron leer los logs';
        } finally {
            if (!this._destroyed && this._logView?.id === container.id) {
                this._logView.loading = false;
                this._logRenderSignature = null;
                if (this._menu?.isOpen)
                    this._render(this._monitor.state);
            }
        }
    }

    _renderLogView() {
        const view = this._logView;
        const signature = JSON.stringify([
            view.id, view.text, view.error, view.loading,
        ]);
        if (signature === this._logRenderSignature)
            return;
        this._logRenderSignature = signature;
        this._clear();

        const header = new St.BoxLayout({
            style_class: 'sidedock-docker-header',
        });
        const titleRow = new St.BoxLayout({
            style_class: 'sidedock-docker-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const back = this._makeIconAction(
            'go-previous-symbolic', 'Volver a contenedores',
            () => {
                this._logView = null;
                this._lastSignature = null;
                this._pendingScrollReset = true;
                this._render(this._monitor.state);
            });
        back.add_style_class_name('sidedock-docker-log-back');
        titleRow.add_child(back);
        titleRow.add_child(new St.Label({
            text: `Logs · ${view.name}`,
            style_class: 'sidedock-docker-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        header.add_child(titleRow);
        this._content.add_child(header);

        let text = view.text;
        if (view.loading)
            text = 'Cargando logs…';
        else if (view.error)
            text = `No se pudieron leer los logs: ${view.error}`;
        else if (!text)
            text = 'Sin salida en los últimos 80 registros.';
        const logLabel = new St.Label({
            text,
            style_class: 'sidedock-docker-logs',
        });
        logLabel.clutter_text.line_wrap = true;
        const scroll = new St.ScrollView({
            style_class: 'sidedock-docker-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            height: MAX_LIST_HEIGHT,
            child: logLabel,
        });
        this._scroll = scroll;
        this._content.add_child(scroll);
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
                ? `sidedock-docker-action ${extraClass}`
                : 'sidedock-docker-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            child: content,
        });
        button.connect('clicked', () => callback());
        return button;
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._scroll = null;
        this._valueUpdates = [];
        this._byId = new Map();
        this._state = null;
        this._containers = [];

        if (this._menu) {
            this._manager?.removeMenu(this._menu);
            this._menu.destroy();
            this._menu = null;
        }
        this._manager = null;
        this._content = null;
        this._sourceActor = null;
        this._monitor = null;
        this._onOpen = null;
    }
}
