import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {formatBytes} from './docker.js';

const ROW_HEIGHT = 56;
const GROUP_HEIGHT = 24;
const MAX_LIST_HEIGHT = 302;
const INFO_WIDTH = 230;
const EXTENSION_DIR = GLib.path_get_dirname(Gio.File.new_for_uri(import.meta.url).get_path());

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

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('rincon-docker-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open) {
                this._render(this._monitor.state);
                this._onOpen?.();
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
        this._render(state);
    }

    _clear() {
        this._content.destroy_all_children();
    }

    _makeIcon(iconName, size, styleClass) {
        return new St.Icon({
            icon_name: iconName,
            icon_size: size,
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    _render(state) {
        if (this._destroyed)
            return;
        this._clear();

        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-header',
        });

        const titleRow = new St.BoxLayout({
            style_class: 'rincon-docker-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(localIcon('docker-symbolic.svg', 19, 'rincon-docker-popup-logo'));
        titleRow.add_child(new St.Label({
            text: 'Docker',
            style_class: 'rincon-docker-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        header.add_child(titleRow);

        if (!state.available) {
            header.add_child(new St.Label({
                text: 'Docker no está disponible',
                style_class: 'rincon-docker-empty',
            }));
            this._content.add_child(header);
            return;
        }

        const summaryText = `${state.activeCount} activos de ${state.totalCount} · ` +
            `${formatBytes(state.memoryBytes)} RAM · ${formatBytes(state.diskBytes)} en disco`;
        header.add_child(new St.Label({
            text: summaryText,
            style_class: 'rincon-docker-summary',
        }));

        const disk = state.disk ?? {};
        const diskGrid = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-disk-grid',
        });
        const diskRow1 = new St.BoxLayout({style_class: 'rincon-docker-disk-row'});
        const diskRow2 = new St.BoxLayout({style_class: 'rincon-docker-disk-row'});
        diskRow1.add_child(this._makeDiskStat('folder-symbolic', 'Imágenes', formatBytes(disk.images)));
        diskRow1.add_child(this._makeDiskStat('package-x-generic-symbolic', 'Contenedores', formatBytes(disk.containers)));
        diskRow2.add_child(this._makeDiskStat('drive-harddisk-symbolic', 'Volúmenes', formatBytes(disk.volumes)));
        diskRow2.add_child(this._makeDiskStat('emblem-system-symbolic', 'Caché de build', formatBytes(disk.buildCache)));
        diskGrid.add_child(diskRow1);
        diskGrid.add_child(diskRow2);
        header.add_child(diskGrid);

        this._content.add_child(header);
        this._content.add_child(this._makeControls(state));

        const containers = this._showAll
            ? state.containers
            : state.containers.filter(container => container.running);

        const rowsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-rows',
        });

        let rowCount = 0;
        let groupCount = 0;

        if (!containers.length) {
            rowsBox.add_child(new St.Label({
                text: this._showAll
                    ? 'No hay contenedores'
                    : 'No hay contenedores activos. Cambia a «Todos» para ver los detenidos.',
                style_class: 'rincon-docker-empty',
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
                rowsBox.add_child(this._makeGroupHeader(title, items.length));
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
            style_class: 'rincon-docker-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            height: scrollHeight,
            child: rowsBox,
        });
        this._content.add_child(scroll);
    }

    _makeDiskStat(iconName, labelText, valueText) {
        const box = new St.BoxLayout({
            style_class: 'rincon-docker-disk-item',
            width: 176,
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._makeIcon(iconName, 15, 'rincon-docker-disk-icon'));
        const text = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-disk-text',
            y_align: Clutter.ActorAlign.CENTER,
        });
        text.add_child(new St.Label({
            text: labelText,
            style_class: 'rincon-docker-disk-label',
        }));
        text.add_child(new St.Label({
            text: valueText,
            style_class: 'rincon-docker-disk-value',
        }));
        box.add_child(text);
        return box;
    }

    _makeControls(state) {
        const controls = new St.BoxLayout({
            style_class: 'rincon-docker-controls',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const filters = new St.BoxLayout({
            style_class: 'rincon-docker-filters',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        filters.add_child(this._makeFilterButton(
            `Activos (${state.activeCount})`, !this._showAll,
            () => this._setShowAll(false)));
        const total = state.totalCount;
        filters.add_child(this._makeFilterButton(
            `Todos (${total})`, this._showAll,
            () => this._setShowAll(true)));
        filters.add_child(this._makeFilterButton(
            'Agrupar', this._grouped,
            () => this._setGrouped(!this._grouped)));
        controls.add_child(filters);

        const refresh = new St.Button({
            style_class: 'rincon-docker-refresh',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Actualizar contenedores',
            child: this._makeIcon('view-refresh-symbolic', 14, 'rincon-docker-refresh-icon'),
        });
        refresh.connect('clicked', () => this._monitor?.refresh());
        controls.add_child(refresh);
        return controls;
    }

    _makeFilterButton(text, active, callback) {
        const button = new St.Button({
            style_class: active
                ? 'rincon-docker-filter rincon-docker-filter-active'
                : 'rincon-docker-filter',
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
        this._render(this._monitor.state);
    }

    _setGrouped(grouped) {
        if (this._grouped === grouped)
            return;
        this._grouped = grouped;
        this._render(this._monitor.state);
    }

    _makeGroupHeader(title, count) {
        const header = new St.BoxLayout({
            style_class: 'rincon-docker-group',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const name = new St.Label({
            text: title,
            style_class: 'rincon-docker-group-name',
            x_expand: true,
        });
        ellipsize(name);
        header.add_child(name);
        header.add_child(new St.Label({
            text: String(count),
            style_class: 'rincon-docker-group-count',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        return header;
    }

    _makeRow(container) {
        const tone = container.statusTone || (container.running ? 'running' : 'exited');
        const row = new St.BoxLayout({
            style_class: 'rincon-docker-row',
            y_align: Clutter.ActorAlign.CENTER,
        });

        row.add_child(this._makeIcon(
            TONE_ICONS[tone] ?? 'system-shutdown-symbolic', 16,
            `rincon-docker-state-icon rincon-docker-state-${tone}`));

        const info = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-info',
            width: INFO_WIDTH,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const name = new St.Label({
            text: container.name || container.id.slice(0, 12),
            style_class: 'rincon-docker-name',
            x_expand: true,
        });
        ellipsize(name);
        info.add_child(name);

        let statusText = container.statusEs || container.status || container.state;
        if (container.running && container.memoryBytes > 0)
            statusText += ` · ${formatBytes(container.memoryBytes)}`;
        const status = new St.Label({
            text: statusText,
            style_class: `rincon-docker-status rincon-docker-status-${tone}`,
            x_expand: true,
        });
        ellipsize(status);
        info.add_child(status);

        if (container.image) {
            const image = new St.Label({
                text: container.image,
                style_class: 'rincon-docker-image',
                x_expand: true,
            });
            ellipsize(image);
            info.add_child(image);
        }
        row.add_child(info);

        const actions = new St.BoxLayout({
            style_class: 'rincon-docker-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });

        if (container.running) {
            actions.add_child(this._makeActionButton('Detener', 'rincon-docker-danger',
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

    _makeActionButton(text, extraClass, callback, iconName = null) {
        const content = new St.BoxLayout({
            style_class: 'rincon-action-content',
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (iconName)
            content.add_child(this._makeIcon(iconName, 12, 'rincon-action-icon'));
        content.add_child(new St.Label({
            text,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const button = new St.Button({
            style_class: extraClass
                ? `rincon-docker-action ${extraClass}`
                : 'rincon-docker-action',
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
