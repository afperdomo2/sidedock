import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {formatBytes} from './docker.js';

const ROW_HEIGHT = 42;
const MAX_LIST_HEIGHT = 260;
const INFO_WIDTH = 190;

function ellipsize(label) {
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    label.clutter_text.line_wrap = false;
}

/**
 * Popup attached to the Docker chip with the container list and
 * start/stop/restart actions.
 */
export class DockerPopup {
    constructor(sourceActor, monitor, onOpen) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._onOpen = onOpen;
        this._destroyed = false;

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.TOP);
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

    _render(state) {
        if (this._destroyed)
            return;
        this._clear();

        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-header',
        });
        const title = new St.Label({
            text: 'Docker',
            style_class: 'rincon-docker-title',
        });
        header.add_child(title);

        if (!state.available) {
            const message = new St.Label({
                text: 'Docker no está disponible',
                style_class: 'rincon-docker-empty',
            });
            header.add_child(message);
            this._content.add_child(header);
            return;
        }

        const summaryText = `${state.activeCount} activos · ` +
            `${formatBytes(state.memoryBytes)} RAM · ${formatBytes(state.diskBytes)} en disco`;
        const summary = new St.Label({
            text: summaryText,
            style_class: 'rincon-docker-summary',
        });
        header.add_child(summary);

        const disk = state.disk ?? {};
        const breakdown = new St.Label({
            text: `Imágenes ${formatBytes(disk.images)} · ` +
                `Contenedores ${formatBytes(disk.containers)} · ` +
                `Volúmenes ${formatBytes(disk.volumes)} · ` +
                `Caché ${formatBytes(disk.buildCache)}`,
            style_class: 'rincon-docker-breakdown',
        });
        ellipsize(breakdown);
        breakdown.width = 340;
        header.add_child(breakdown);
        this._content.add_child(header);

        const rowsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-rows',
        });

        if (!state.containers.length) {
            rowsBox.add_child(new St.Label({
                text: 'No hay contenedores',
                style_class: 'rincon-docker-empty',
            }));
        } else {
            for (const container of state.containers)
                rowsBox.add_child(this._makeRow(container));
        }

        const scrollHeight = Math.min(
            Math.max(1, state.containers.length) * ROW_HEIGHT + 6,
            MAX_LIST_HEIGHT);
        const scroll = new St.ScrollView({
            style_class: 'rincon-docker-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            height: state.containers.length > 1 ? scrollHeight : ROW_HEIGHT,
            child: rowsBox,
        });
        this._content.add_child(scroll);
    }

    _makeRow(container) {
        const row = new St.BoxLayout({
            style_class: 'rincon-docker-row',
            y_align: Clutter.ActorAlign.CENTER,
        });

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

        let statusText;
        if (container.running)
            statusText = `Activo · ${formatBytes(container.memoryBytes)} · ${container.status}`;
        else
            statusText = container.status || container.state;

        const status = new St.Label({
            text: statusText,
            style_class: 'rincon-docker-status',
            x_expand: true,
        });
        ellipsize(status);
        info.add_child(status);
        row.add_child(info);

        const actions = new St.BoxLayout({
            style_class: 'rincon-docker-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });

        if (container.running) {
            actions.add_child(this._makeActionButton('Parar', 'rincon-docker-danger',
                () => this._monitor.stopContainer(container.id)));
            actions.add_child(this._makeActionButton('Reiniciar', null,
                () => this._monitor.restartContainer(container.id)));
        } else {
            actions.add_child(this._makeActionButton('Iniciar', null,
                () => this._monitor.startContainer(container.id)));
        }

        row.add_child(actions);
        return row;
    }

    _makeActionButton(text, extraClass, callback) {
        const button = new St.Button({
            style_class: extraClass
                ? `rincon-docker-action ${extraClass}`
                : 'rincon-docker-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            label: text,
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
