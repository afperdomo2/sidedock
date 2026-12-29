import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {formatMemory} from '../monitors/stats.js';
import {EXTENSION_DIR} from '../paths.js';

const CARD_WIDTH = 186;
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
 * The widgets are built once and updated in place so the popup does not
 * flicker or rebuild its cards every time the stats tick.
 */
export class StatsPopup {
    constructor(sourceActor, monitor) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._destroyed = false;
        this._cards = {};
        this._processRows = {cpu: [], mem: []};

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('sidedock-stats-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-stats-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._build();

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open) {
                this._render(this._monitor.state);
                this._monitor?.refreshProcesses?.();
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

    _build() {
        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-stats-header',
        });
        const titleRow = new St.BoxLayout({
            style_class: 'sidedock-stats-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(localIcon('cpu-symbolic.svg', 18, 'sidedock-stats-popup-icon'));
        titleRow.add_child(new St.Label({
            text: 'Consumos del sistema',
            style_class: 'sidedock-stats-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        header.add_child(titleRow);
        this._content.add_child(header);

        const grid = new St.BoxLayout({
            style_class: 'sidedock-stats-popup-grid',
            y_align: Clutter.ActorAlign.START,
        });
        const left = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-stats-popup-column',
        });
        const right = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-stats-popup-column',
        });

        this._cards.cpu = this._makeDetailCard({
            iconFile: 'cpu-symbolic.svg',
            title: 'CPU',
            color: [0.49, 0.76, 1.0],
            lineCount: 1,
        });
        this._cards.disk = this._makeDetailCard({
            iconFile: 'disk-symbolic.svg',
            title: 'Disco',
            color: [0.78, 0.65, 1.0],
            lineCount: 2,
        });
        this._cards.ram = this._makeDetailCard({
            iconFile: 'memory-symbolic.svg',
            title: 'RAM',
            color: [0.56, 0.87, 0.62],
            lineCount: 2,
        });
        this._cards.swap = this._makeDetailCard({
            iconFile: 'swap-symbolic.svg',
            title: 'SWAP',
            color: [0.98, 0.75, 0.45],
            lineCount: 2,
        });

        left.add_child(this._cards.cpu.card);
        left.add_child(this._cards.disk.card);
        right.add_child(this._cards.ram.card);
        right.add_child(this._cards.swap.card);
        grid.add_child(left);
        grid.add_child(right);
        this._content.add_child(grid);

        this._loadLabel = new St.Label({
            text: 'Carga: --',
            style_class: 'sidedock-stats-loadavg',
        });
        this._content.add_child(this._loadLabel);
        const processBox = new St.BoxLayout({
            style_class: 'sidedock-stats-process-columns',
        });
        this._processRows.cpu = this._makeProcessColumn('Más CPU', 'cpu', processBox);
        this._processRows.mem = this._makeProcessColumn('Más RAM', 'mem', processBox);
        this._content.add_child(processBox);

        this._render(this._monitor.state);
    }

    _makeProcessColumn(title, type, container) {
        const column = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-stats-process-column',
            width: 182,
        });
        column.add_child(new St.Label({
            text: title,
            style_class: 'sidedock-stats-process-title',
        }));
        const rows = [];
        for (let i = 0; i < 3; i++) {
            const row = new St.BoxLayout({
                style_class: 'sidedock-stats-process-row',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const name = new St.Label({
                text: '',
                style_class: 'sidedock-stats-process-name',
                x_expand: true,
            });
            name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            name.clutter_text.line_wrap = false;
            const value = new St.Label({
                text: '',
                style_class: 'sidedock-stats-process-value',
            });
            const kill = new St.Button({
                style_class: 'sidedock-stats-process-kill',
                reactive: true,
                track_hover: true,
                can_focus: false,
                accessible_name: 'Matar proceso',
                child: new St.Icon({
                    icon_name: 'process-stop-symbolic',
                    icon_size: 11,
                    style_class: 'sidedock-stats-process-kill-icon',
                }),
            });
            const ref = {row, name, value, kill, pid: null};
            kill.connect('clicked', () => {
                if (ref.pid && !this._destroyed)
                    this._monitor?.killProcess?.(ref.pid);
            });
            row.add_child(name);
            row.add_child(value);
            row.add_child(kill);
            column.add_child(row);
            rows.push(ref);
        }
        container.add_child(column);
        return rows;
    }

    _updateProcessRows(type, entries) {
        const rows = this._processRows[type] ?? [];
        rows.forEach((ref, index) => {
            const entry = entries[index];
            ref.row.visible = Boolean(entry);
            if (!entry) {
                ref.pid = null;
                return;
            }
            ref.pid = entry.pid;
            ref.name.text = entry.name || '?';
            ref.value.text = type === 'cpu'
                ? `${Math.round(entry.cpu ?? 0)}%`
                : formatMemory(entry.memBytes ?? 0);
            ref.kill.visible = Boolean(entry.killable);
            ref.kill.accessible_name = `Matar ${entry.name} (${entry.pid})`;
        });
    }

    _render(state) {
        if (this._destroyed || !state)
            return;

        const cpuCores = state.cpuCores ?? 0;
        this._updateCard('cpu', {
            value: state.cpuPercent === null ? '--%' : `${Math.round(state.cpuPercent)}%`,
            percent: state.cpuPercent ?? 0,
            lines: [
                cpuCores > 0
                    ? `${cpuCores} ${cpuCores === 1 ? 'núcleo' : 'núcleos'}`
                    : 'Núcleos no disponibles',
            ],
        });

        if (state.diskTotal > 0) {
            this._updateCard('disk', {
                value: `${Math.round(state.diskPercent)}%`,
                percent: state.diskPercent,
                lines: [
                    `${formatMemory(state.diskUsed)} usados de ${formatMemory(state.diskTotal)}`,
                    `${formatMemory(state.diskFree)} libres`,
                ],
            });
        } else {
            this._updateCard('disk', {
                value: '--%',
                percent: 0,
                lines: ['Sin datos', ''],
            });
        }

        if (state.memoryTotal > 0) {
            this._updateCard('ram', {
                value: `${Math.round(state.memoryPercent)}%`,
                percent: state.memoryPercent,
                lines: [
                    `${formatMemory(state.memoryUsed)} usados de ${formatMemory(state.memoryTotal)}`,
                    `${formatMemory(state.memoryFree)} libres`,
                ],
            });
        } else {
            this._updateCard('ram', {
                value: '--',
                percent: 0,
                lines: ['Sin datos', ''],
            });
        }

        if (state.swapTotal > 0) {
            this._updateCard('swap', {
                value: `${Math.round(state.swapPercent)}%`,
                percent: state.swapPercent,
                lines: [
                    `${formatMemory(state.swapUsed)} usados de ${formatMemory(state.swapTotal)}`,
                    `${formatMemory(state.swapFree)} libres`,
                ],
            });
        } else {
            this._updateCard('swap', {
                value: '--',
                percent: 0,
                lines: ['No configurada', ''],
            });
        }

        const load = Array.isArray(state.loadAverage) ? state.loadAverage : [0, 0, 0];
        this._loadLabel.text =
            `Carga: ${load.map(value => Number(value).toFixed(2)).join(' · ')}`;
        this._updateProcessRows('cpu', state.topCpu ?? []);
        this._updateProcessRows('mem', state.topMem ?? []);
    }

    _makeDetailCard({iconFile, title, color, lineCount}) {
        const card = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-stats-detail-card',
            width: CARD_WIDTH,
        });
        const header = new St.BoxLayout({
            style_class: 'sidedock-stats-detail-header',
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(localIcon(iconFile, 14, 'sidedock-stats-detail-icon'));
        const titleLabel = new St.Label({
            text: title,
            style_class: 'sidedock-stats-detail-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(titleLabel);
        const valueLabel = new St.Label({
            text: '--',
            style_class: 'sidedock-stats-detail-value',
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(valueLabel);
        card.add_child(header);

        const detail = {
            card,
            valueLabel,
            lines: [],
            percent: 0,
            color,
        };

        const bar = new St.DrawingArea({
            style_class: 'sidedock-stats-detail-bar',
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
                const fraction = Math.min(1, Math.max(0, (detail.percent ?? 0) / 100));
                cr.setSourceRGBA(1, 1, 1, 0.18);
                roundedRect(cr, 0, 0, width, height, height / 2);
                cr.fill();
                if (fraction > 0) {
                    const fillWidth = Math.max(height, width * fraction);
                    const [r, g, b] = detail.color;
                    cr.setSourceRGBA(r, g, b, 0.95);
                    roundedRect(cr, 0, 0, fillWidth, height, height / 2);
                    cr.fill();
                }
            } finally {
                cr.$dispose();
            }
        });
        detail.bar = bar;
        card.add_child(bar);

        for (let i = 0; i < lineCount; i++) {
            const label = new St.Label({
                text: '',
                style_class: 'sidedock-stats-detail-line',
                x_expand: true,
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            label.clutter_text.line_wrap = false;
            detail.lines.push(label);
            card.add_child(label);
        }
        return detail;
    }

    _updateCard(key, {value, percent, lines}) {
        const detail = this._cards[key];
        if (!detail)
            return;
        detail.valueLabel.text = value;
        detail.percent = percent ?? 0;
        detail.bar.queue_repaint();
        detail.lines.forEach((label, index) => {
            label.text = lines[index] ?? '';
        });
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._cards = {};
        this._processRows = {cpu: [], mem: []};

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
