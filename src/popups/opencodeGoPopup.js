import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {EXTENSION_DIR} from '../paths.js';

const BAR_WIDTH = 344;
const BAR_HEIGHT = 8;

const METERS = [
    {key: 'rolling', title: '5 horas', hint: 'Ventana móvil'},
    {key: 'weekly', title: 'Semanal', hint: 'Límite semanal'},
    {key: 'monthly', title: 'Mensual', hint: 'Límite mensual'},
];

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

function formatClock(ms) {
    const date = new Date(ms);
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
}

function formatReset(iso) {
    if (!iso)
        return '';
    const time = new Date(iso).getTime();
    if (!Number.isFinite(time))
        return '';
    const diff = time - Date.now();
    if (diff <= 0)
        return 'Reinicia pronto';
    const minutes = Math.max(1, Math.round(diff / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0)
        return hours > 0 ? `Reinicia en ${days} d ${hours} h` : `Reinicia en ${days} d`;
    if (hours > 0)
        return mins > 0 ? `Reinicia en ${hours} h ${mins} min` : `Reinicia en ${hours} h`;
    return `Reinicia en ${mins} min`;
}

function meterLevel(meter) {
    if (!meter)
        return 'normal';
    if (meter.status === 'rate-limited' || meter.percent >= 90)
        return 'danger';
    if (meter.percent >= 80)
        return 'warning';
    return 'normal';
}

function errorText(error, stale) {
    const messages = {
        'no-credentials': 'Sin credencial de OpenCode Go. Conéctala en OpenCode (/connect) o define OPENCODE_API_KEY.',
        'unauthorized': 'La credencial de OpenCode Go no es válida. Vuelve a conectar la cuenta en OpenCode.',
        'forbidden': 'La credencial no tiene acceso a OpenCode Go.',
        'http-429': 'Demasiadas consultas. Se reintentará automáticamente.',
        'server': 'El servicio de OpenCode Go no respondió bien. Se reintentará automáticamente.',
        'invalid-response': 'Respuesta inesperada del servicio de OpenCode Go.',
        'network': 'No se pudo consultar el consumo. Se reintentará automáticamente.',
    };
    const message = messages[error] ?? 'No se pudo consultar el consumo de OpenCode Go.';
    return stale ? `Mostrando últimos datos. ${message}` : message;
}

/**
 * Popup with the three OpenCode Go usage meters: 5-hour rolling window,
 * weekly limit and monthly limit.
 */
export class OpenCodeGoPopup {
    constructor(sourceActor, monitor) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._destroyed = false;
        this._loading = false;
        this._history = [];
        this._meters = {};

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('sidedock-opencode-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-opencode-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._build();

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open)
                this._refresh();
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
        if (this._destroyed || !this._menu?.isOpen)
            return;
        this._loading = false;
        this._render(state);
    }

    async _refresh() {
        if (this._destroyed)
            return;
        this._loading = true;
        this._render(this._monitor?.state);
        try {
            await this._monitor?.refresh();
        } catch {
            // The monitor reports errors through its state.
        }
        if (this._destroyed)
            return;
        this._loading = false;
        if (this._menu?.isOpen)
            this._render(this._monitor?.state);
    }

    _build() {
        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-opencode-header',
        });
        const titleRow = new St.BoxLayout({
            style_class: 'sidedock-opencode-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(localIcon('opencode-go-symbolic.svg', 18, 'sidedock-opencode-popup-icon'));
        titleRow.add_child(new St.Label({
            text: 'OpenCode Go',
            style_class: 'sidedock-opencode-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const refresh = new St.Button({
            style_class: 'sidedock-opencode-refresh',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Actualizar consumo de OpenCode Go',
            child: new St.Icon({
                icon_name: 'view-refresh-symbolic',
                icon_size: 14,
                style_class: 'sidedock-opencode-refresh-icon',
                y_align: Clutter.ActorAlign.CENTER,
            }),
        });
        refresh.connect('clicked', () => this._refresh());
        titleRow.add_child(refresh);
        header.add_child(titleRow);

        this._summaryLabel = new St.Label({
            text: 'Sin datos',
            style_class: 'sidedock-opencode-summary',
        });
        header.add_child(this._summaryLabel);
        this._content.add_child(header);

        this._messageLabel = new St.Label({
            text: '',
            style_class: 'sidedock-opencode-message',
            visible: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._messageLabel.clutter_text.line_wrap = true;
        this._content.add_child(this._messageLabel);

        this._cardsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-opencode-cards',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });

        for (const def of METERS) {
            const card = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                style_class: 'sidedock-opencode-card',
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            const cardHeader = new St.BoxLayout({
                style_class: 'sidedock-opencode-card-header',
                y_align: Clutter.ActorAlign.CENTER,
            });
            cardHeader.add_child(new St.Label({
                text: def.title,
                style_class: 'sidedock-opencode-card-title',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            const statusLabel = new St.Label({
                text: 'Límite alcanzado',
                style_class: 'sidedock-opencode-card-status',
                visible: false,
                y_align: Clutter.ActorAlign.CENTER,
            });
            cardHeader.add_child(statusLabel);
            const percentLabel = new St.Label({
                text: '--%',
                style_class: 'sidedock-opencode-card-percent',
                y_align: Clutter.ActorAlign.CENTER,
            });
            cardHeader.add_child(percentLabel);
            card.add_child(cardHeader);

            const meterState = {percent: 0, status: 'ok'};
            const bar = new St.DrawingArea({
                style_class: 'sidedock-opencode-card-bar',
                width: BAR_WIDTH,
                height: BAR_HEIGHT,
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.CENTER,
            });
            bar.connect('repaint', area => this._drawBar(area, meterState));
            card.add_child(bar);

            const footer = new St.BoxLayout({
                style_class: 'sidedock-opencode-card-footer',
                y_align: Clutter.ActorAlign.CENTER,
            });
            footer.add_child(new St.Label({
                text: def.hint,
                style_class: 'sidedock-opencode-card-hint',
                x_expand: true,
            }));
            const resetLabel = new St.Label({
                text: '',
                style_class: 'sidedock-opencode-card-reset',
            });
            footer.add_child(resetLabel);
            card.add_child(footer);

            this._meters[def.key] = {
                percentLabel,
                statusLabel,
                resetLabel,
                bar,
                meterState,
            };
            this._cardsBox.add_child(card);
        }
        this._content.add_child(this._cardsBox);

        this._historyTitle = new St.Label({
            text: 'Historial mensual',
            style_class: 'sidedock-opencode-history-title',
        });
        this._content.add_child(this._historyTitle);
        this._historyEmpty = new St.Label({
            text: 'Sin historial todavía',
            style_class: 'sidedock-opencode-history-empty',
        });
        this._content.add_child(this._historyEmpty);
        this._historyBar = new St.DrawingArea({
            style_class: 'sidedock-opencode-history',
            width: BAR_WIDTH,
            height: 34,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._historyBar.connect('repaint', area => this._drawHistory(area));
        this._content.add_child(this._historyBar);
    }

    _drawHistory(area) {
        if (this._destroyed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            cr.setSourceRGBA(1, 1, 1, 0.06);
            roundedRect(cr, 0, 0, width, height, 6);
            cr.fill();
            const history = this._history ?? [];
            if (history.length < 2)
                return;
            const pad = 3;
            const step = (width - pad * 2) / (history.length - 1);
            cr.setSourceRGBA(0.49, 0.76, 1.0, 0.95);
            cr.setLineWidth(1.4);
            history.forEach((point, index) => {
                const fraction = Math.min(1, Math.max(0, point.percent / 100));
                const x = pad + index * step;
                const y = height - pad - fraction * (height - pad * 2);
                if (index === 0)
                    cr.moveTo(x, y);
                else
                    cr.lineTo(x, y);
            });
            cr.stroke();
            const last = history[history.length - 1];
            const lastFraction = Math.min(1, Math.max(0, last.percent / 100));
            const lastX = width - pad;
            const lastY = height - pad - lastFraction * (height - pad * 2);
            cr.arc(lastX, lastY, 2, 0, Math.PI * 2);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }

    _drawBar(area, meterState) {
        if (this._destroyed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            const fraction = Math.min(1, Math.max(0, (meterState.percent ?? 0) / 100));
            cr.setSourceRGBA(1, 1, 1, 0.18);
            roundedRect(cr, 0, 0, width, height, height / 2);
            cr.fill();
            if (fraction > 0) {
                const fillWidth = Math.max(height, width * fraction);
                let color = [0.49, 0.76, 1.0];
                if (meterState.status === 'rate-limited' || meterState.percent >= 90)
                    color = [1.0, 0.42, 0.42];
                else if (meterState.percent >= 80)
                    color = [1.0, 0.82, 0.4];
                cr.setSourceRGBA(color[0], color[1], color[2], 0.95);
                roundedRect(cr, 0, 0, fillWidth, height, height / 2);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    _render(state) {
        if (this._destroyed)
            return;

        const loaded = Boolean(state?.available);
        const error = state?.error ?? null;
        const updated = state?.updatedAt ? formatClock(state.updatedAt) : null;

        if (loaded && updated) {
            const base = error
                ? `Últimos datos de ${updated}`
                : `Actualizado a las ${updated}`;
            this._summaryLabel.text = this._loading ? `${base} · Actualizando…` : base;
        } else if (!loaded && !error) {
            this._summaryLabel.text = 'Consultando…';
        } else {
            this._summaryLabel.text = 'Sin datos';
        }

        let message = '';
        if (loaded && error)
            message = errorText(error, true);
        else if (!loaded && error)
            message = errorText(error, false);
        else if (!loaded)
            message = 'Consultando consumo de OpenCode Go…';
        this._messageLabel.text = message;
        this._messageLabel.visible = Boolean(message);
        this._cardsBox.visible = loaded;

        this._history = Array.isArray(state?.history) ? state.history : [];
        const hasHistory = this._history.length >= 2;
        this._historyTitle.visible = loaded;
        this._historyEmpty.visible = loaded && !hasHistory;
        this._historyBar.visible = loaded && hasHistory;
        this._historyBar.queue_repaint();

        for (const def of METERS) {
            const refs = this._meters[def.key];
            if (!refs)
                continue;
            const meter = loaded ? state.meters?.[def.key] ?? null : null;
            if (!meter) {
                refs.meterState.percent = 0;
                refs.meterState.status = 'ok';
                refs.percentLabel.text = '--%';
                refs.percentLabel.style_class = 'sidedock-opencode-card-percent';
                refs.statusLabel.visible = false;
                refs.resetLabel.text = '';
                refs.bar.queue_repaint();
                continue;
            }
            const percent = meter.percent ?? 0;
            const level = meterLevel(meter);
            refs.meterState.percent = percent;
            refs.meterState.status = meter.status;
            refs.percentLabel.text = `${Math.round(percent)}%`;
            let percentClass = 'sidedock-opencode-card-percent';
            if (level === 'danger')
                percentClass += ' sidedock-opencode-card-percent-danger';
            else if (level === 'warning')
                percentClass += ' sidedock-opencode-card-percent-warning';
            refs.percentLabel.style_class = percentClass;
            refs.statusLabel.visible = meter.status === 'rate-limited' || percent >= 100;
            refs.resetLabel.text = formatReset(meter.resetsAt);
            refs.bar.queue_repaint();
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._meters = {};

        if (this._menu) {
            this._manager?.removeMenu(this._menu);
            this._menu.destroy();
            this._menu = null;
        }
        this._manager = null;
        this._content = null;
        this._summaryLabel = null;
        this._messageLabel = null;
        this._cardsBox = null;
        this._historyTitle = null;
        this._historyEmpty = null;
        this._historyBar = null;
        this._history = [];
        this._sourceActor = null;
        this._monitor = null;
    }
}
