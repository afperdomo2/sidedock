import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {formatMemory} from './stats.js';

const EXTENSION_DIR = GLib.path_get_dirname(Gio.File.new_for_uri(import.meta.url).get_path());
const BAR_WIDTH = 168;
const BAR_HEIGHT = 6;

function roundedRect(cr, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    cr.newSubPath();
    cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, (3 * Math.PI) / 2);
    cr.closePath();
}

function localIcon(iconFile, size, styleClass) {
    const file = Gio.File.new_for_path(
        GLib.build_filenamev([EXTENSION_DIR, 'icons', iconFile]));
    return new St.Icon({
        gicon: new Gio.FileIcon({file}),
        icon_size: size,
        style_class: styleClass,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

/**
 * Detailed resource usage popup shown when clicking the stats block.
 */
export class StatsPopup {
    constructor(sourceActor, monitor) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._destroyed = false;

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('rincon-stats-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-stats-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open)
                this._render(this._monitor.state);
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

    _render(state) {
        if (this._destroyed)
            return;
        this._content.destroy_all_children();

        const title = new St.Label({
            text: 'Consumos del sistema',
            style_class: 'rincon-stats-title',
        });
        this._content.add_child(title);

        const grid = new St.BoxLayout({
            style_class: 'rincon-stats-popup-grid',
            y_align: Clutter.ActorAlign.START,
        });
        const left = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-stats-popup-column',
        });
        const right = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-stats-popup-column',
        });

        const cpuCores = state.cpuCores ?? 0;
        left.add_child(this._makeDetailCard({
            iconFile: 'cpu-symbolic.svg',
            title: 'CPU',
            value: state.cpuPercent === null ? '--%' : `${Math.round(state.cpuPercent)}%`,
            percent: state.cpuPercent ?? 0,
            color: [0.49, 0.76, 1.0],
            lines: [
                cpuCores > 0
                    ? `${cpuCores} ${cpuCores === 1 ? 'núcleo' : 'núcleos'}`
                    : 'Núcleos no disponibles',
            ],
        }));

        if (state.diskTotal > 0) {
            left.add_child(this._makeDetailCard({
                iconFile: 'disk-symbolic.svg',
                title: 'Disco',
                value: state.diskText,
                percent: state.diskPercent,
                color: [0.78, 0.65, 1.0],
                lines: [
                    `${formatMemory(state.diskUsed)} usados de ${formatMemory(state.diskTotal)}`,
                    `${formatMemory(state.diskFree)} libres`,
                ],
            }));
        } else {
            left.add_child(this._makeDetailCard({
                iconFile: 'disk-symbolic.svg',
                title: 'Disco',
                value: '--%',
                percent: 0,
                color: [0.78, 0.65, 1.0],
                lines: ['Sin datos'],
            }));
        }

        if (state.memoryTotal > 0) {
            right.add_child(this._makeDetailCard({
                iconFile: 'memory-symbolic.svg',
                title: 'RAM',
                value: formatMemory(state.memoryUsed),
                percent: state.memoryPercent,
                color: [0.56, 0.87, 0.62],
                lines: [
                    `de ${formatMemory(state.memoryTotal)} · ${formatMemory(state.memoryFree)} libres`,
                ],
            }));
        } else {
            right.add_child(this._makeDetailCard({
                iconFile: 'memory-symbolic.svg',
                title: 'RAM',
                value: '--',
                percent: 0,
                color: [0.56, 0.87, 0.62],
                lines: ['Sin datos'],
            }));
        }

        if (state.swapTotal > 0) {
            right.add_child(this._makeDetailCard({
                iconFile: 'swap-symbolic.svg',
                title: 'SWAP',
                value: formatMemory(state.swapUsed),
                percent: state.swapPercent,
                color: [0.98, 0.75, 0.45],
                lines: [
                    `de ${formatMemory(state.swapTotal)} · ${formatMemory(state.swapFree)} libres`,
                ],
            }));
        } else {
            right.add_child(this._makeDetailCard({
                iconFile: 'swap-symbolic.svg',
                title: 'SWAP',
                value: '--',
                percent: 0,
                color: [0.98, 0.75, 0.45],
                lines: ['No configurada'],
            }));
        }

        grid.add_child(left);
        grid.add_child(right);
        this._content.add_child(grid);
        this._content.add_child(new St.Label({
            text: 'Clic en la barra para cerrar',
            style_class: 'rincon-stats-hint',
        }));
    }

    _makeDetailCard({iconFile, title, value, percent, color, lines}) {
        const card = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-stats-detail-card',
            width: 186,
        });
        const header = new St.BoxLayout({
            style_class: 'rincon-stats-detail-header',
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(localIcon(iconFile, 14, 'rincon-stats-detail-icon'));
        const titleLabel = new St.Label({
            text: title,
            style_class: 'rincon-stats-detail-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(titleLabel);
        header.add_child(new St.Label({
            text: value,
            style_class: 'rincon-stats-detail-value',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        card.add_child(header);

        const bar = new St.DrawingArea({
            style_class: 'rincon-stats-detail-bar',
            width: BAR_WIDTH,
            height: BAR_HEIGHT,
            y_align: Clutter.ActorAlign.CENTER,
        });
        bar.connect('repaint', area => {
            if (this._destroyed)
                return;
            const [width, height] = area.get_surface_size();
            const cr = area.get_context();
            try {
                const fraction = Math.min(1, Math.max(0, (percent ?? 0) / 100));
                cr.setSourceRGBA(1, 1, 1, 0.18);
                roundedRect(cr, 0, 0, width, height, height / 2);
                cr.fill();
                if (fraction > 0) {
                    const fillWidth = Math.max(height, width * fraction);
                    const [r, g, b] = color;
                    cr.setSourceRGBA(r, g, b, 0.95);
                    roundedRect(cr, 0, 0, fillWidth, height, height / 2);
                    cr.fill();
                }
            } finally {
                cr.$dispose();
            }
        });
        card.add_child(bar);

        for (const line of lines) {
            const label = new St.Label({
                text: line,
                style_class: 'rincon-stats-detail-line',
                x_expand: true,
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            label.clutter_text.line_wrap = false;
            card.add_child(label);
        }
        return card;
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
    }
}
