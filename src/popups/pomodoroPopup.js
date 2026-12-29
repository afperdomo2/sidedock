import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {EXTENSION_DIR} from '../paths.js';

const PROGRESS_WIDTH = 340;
const PROGRESS_HEIGHT = 6;
const MODES = [
    {key: 'work', text: 'Trabajo', presets: [15, 25, 45], presetLabel: 'Duración trabajo'},
    {key: 'short', text: 'Descanso', presets: [3, 5, 10], presetLabel: 'Duración descanso'},
    {key: 'long', text: 'Largo', presets: [10, 15, 30], presetLabel: 'Duración descanso largo'},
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

function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.ceil(totalSeconds ?? 0));
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/**
 * Pomodoro panel: mode selection, countdown, progress and session controls.
 */
export class PomodoroPopup {
    constructor(sourceActor, monitor) {
        this._sourceActor = sourceActor;
        this._monitor = monitor;
        this._destroyed = false;
        this._modes = {};
        this._presets = [];
        this._activePhase = 'work';
        this._progressState = {phase: 'idle', remainingSeconds: 0, totalSeconds: 1};

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('sidedock-pomodoro-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-pomodoro-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        this._build();

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open)
                this._render(this._monitor?.state);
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
        this._render(state);
    }

    _build() {
        const header = new St.BoxLayout({
            style_class: 'sidedock-pomodoro-header',
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(localIcon('tomato.svg', 20, 'sidedock-pomodoro-popup-icon'));
        header.add_child(new St.Label({
            text: 'Pomodoro',
            style_class: 'sidedock-pomodoro-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._content.add_child(header);

        const modes = new St.BoxLayout({
            style_class: 'sidedock-pomodoro-modes',
        });
        for (const mode of MODES) {
            const label = new St.Label({
                text: mode.text,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const button = new St.Button({
                style_class: 'sidedock-pomodoro-mode',
                reactive: true,
                track_hover: true,
                can_focus: false,
                x_expand: true,
                child: label,
            });
            button.connect('clicked', () => this._monitor?.selectPhase(mode.key));
            modes.add_child(button);
            this._modes[mode.key] = {button, label};
        }
        this._content.add_child(modes);

        const presetsRow = new St.BoxLayout({
            style_class: 'sidedock-pomodoro-presets',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._presetsLabel = new St.Label({
            text: 'Duración trabajo',
            style_class: 'sidedock-pomodoro-presets-label',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        presetsRow.add_child(this._presetsLabel);
        for (let i = 0; i < 3; i++) {
            const label = new St.Label({
                text: '',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const button = new St.Button({
                style_class: 'sidedock-pomodoro-preset',
                reactive: true,
                track_hover: true,
                can_focus: false,
                child: label,
            });
            const ref = {button, label, minutes: 0};
            button.connect('clicked', () => {
                if (ref.minutes > 0)
                    this._monitor?.setPhasePreset(this._activePhase, ref.minutes);
            });
            presetsRow.add_child(button);
            this._presets.push(ref);
        }
        this._content.add_child(presetsRow);

        this._timeLabel = new St.Label({
            text: '25:00',
            style_class: 'sidedock-pomodoro-time',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._content.add_child(this._timeLabel);
        this._subtitleLabel = new St.Label({
            text: 'Listo para empezar',
            style_class: 'sidedock-pomodoro-subtitle',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._content.add_child(this._subtitleLabel);

        this._progressBar = new St.DrawingArea({
            style_class: 'sidedock-pomodoro-progress',
            width: PROGRESS_WIDTH,
            height: PROGRESS_HEIGHT,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._progressBar.connect('repaint', area => this._drawProgress(area));
        this._content.add_child(this._progressBar);

        const actions = new St.BoxLayout({
            style_class: 'sidedock-pomodoro-actions',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._toggle = this._makeActionButton(
            'media-playback-start-symbolic', 'Iniciar',
            () => this._monitor?.toggle(), 'sidedock-pomodoro-primary');
        actions.add_child(this._toggle.button);
        this._skip = this._makeActionButton(
            'media-skip-forward-symbolic', 'Saltar',
            () => this._monitor?.skip());
        actions.add_child(this._skip.button);
        this._reset = this._makeActionButton(
            'view-refresh-symbolic', 'Reiniciar',
            () => this._monitor?.reset());
        actions.add_child(this._reset.button);
        this._content.add_child(actions);

        this._footerLabel = new St.Label({
            text: 'Sesiones completadas hoy: 0',
            style_class: 'sidedock-pomodoro-footer',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._content.add_child(this._footerLabel);
    }

    _makeActionButton(iconName, text, callback, extraClass = '') {
        const content = new St.BoxLayout({
            style_class: 'sidedock-action-content',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: iconName,
            icon_size: 13,
            style_class: 'sidedock-action-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const label = new St.Label({
            text,
            y_align: Clutter.ActorAlign.CENTER,
        });
        content.add_child(icon);
        content.add_child(label);
        const button = new St.Button({
            style_class: extraClass
                ? `sidedock-pomodoro-action ${extraClass}`
                : 'sidedock-pomodoro-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            child: content,
        });
        button.connect('clicked', () => callback());
        return {button, icon, label};
    }

    _drawProgress(area) {
        if (this._destroyed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            cr.setSourceRGBA(1, 1, 1, 0.16);
            roundedRect(cr, 0, 0, width, height, height / 2);
            cr.fill();
            const state = this._progressState;
            if (state.phase === 'idle' || !state.totalSeconds)
                return;
            const elapsed = state.totalSeconds - state.remainingSeconds;
            const fraction = Math.min(1, Math.max(0, elapsed / state.totalSeconds));
            if (fraction <= 0)
                return;
            const fillWidth = Math.max(height, width * fraction);
            const isBreak = state.phase === 'short' || state.phase === 'long';
            const color = isBreak ? [0.49, 0.87, 0.58] : [1.0, 0.36, 0.36];
            cr.setSourceRGBA(color[0], color[1], color[2], 0.95);
            roundedRect(cr, 0, 0, fillWidth, height, height / 2);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }

    _setActionEnabled(ref, enabled) {
        ref.button.reactive = enabled;
        if (enabled)
            ref.button.remove_style_class_name('sidedock-pomodoro-action-disabled');
        else
            ref.button.add_style_class_name('sidedock-pomodoro-action-disabled');
    }

    _render(state) {
        if (this._destroyed || !state)
            return;
        this._state = state;

        const durations = state.durations ?? {work: 1500, short: 300, long: 900};
        const activeKey = state.phase === 'idle' ? 'work' : state.phase;
        for (const mode of MODES) {
            const refs = this._modes[mode.key];
            if (!refs)
                continue;
            const minutes = Math.round((durations[mode.key] ?? 0) / 60);
            refs.label.text = `${mode.text} ${minutes} min`;
            refs.button.style_class = mode.key === activeKey
                ? 'sidedock-pomodoro-mode sidedock-pomodoro-mode-active'
                : 'sidedock-pomodoro-mode';
        }
        const activeMode = MODES.find(mode => mode.key === activeKey) ?? MODES[0];
        this._activePhase = activeMode.key;
        const currentMinutes = Math.round((durations[activeMode.key] ?? 0) / 60);
        this._presetsLabel.text = activeMode.presetLabel;
        this._presets.forEach((ref, index) => {
            const minutes = activeMode.presets[index];
            ref.minutes = minutes;
            ref.label.text = `${minutes} min`;
            ref.button.style_class = currentMinutes === minutes
                ? 'sidedock-pomodoro-preset sidedock-pomodoro-preset-active'
                : 'sidedock-pomodoro-preset';
        });

        this._timeLabel.text = formatTime(state.remainingSeconds);
        this._progressState = {
            phase: state.phase,
            remainingSeconds: state.remainingSeconds,
            totalSeconds: state.totalSeconds,
        };
        this._progressBar.queue_repaint();

        const session = (state.completed % state.longEvery) + 1;
        if (state.phase === 'idle') {
            this._subtitleLabel.text =
                `Listo para empezar · sesión ${session} de ${state.longEvery}`;
        } else if (state.phase === 'work') {
            this._subtitleLabel.text =
                `${state.running ? 'Trabajo' : 'En pausa'} · sesión ${session} de ${state.longEvery}`;
        } else {
            const name = state.phase === 'long' ? 'Descanso largo' : 'Descanso corto';
            this._subtitleLabel.text = state.running ? name : `${name} · en pausa`;
        }

        if (state.running) {
            this._toggle.icon.icon_name = 'media-playback-pause-symbolic';
            this._toggle.label.text = 'Pausar';
        } else if (state.phase === 'idle') {
            this._toggle.icon.icon_name = 'media-playback-start-symbolic';
            this._toggle.label.text = 'Iniciar';
        } else {
            this._toggle.icon.icon_name = 'media-playback-start-symbolic';
            this._toggle.label.text = 'Reanudar';
        }

        const active = state.phase !== 'idle';
        this._setActionEnabled(this._skip, active);
        this._setActionEnabled(this._reset, active);
        this._footerLabel.text = `Sesiones completadas hoy: ${state.completed}`;
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._modes = {};
        this._presets = [];
        this._presetsLabel = null;

        if (this._menu) {
            this._manager?.removeMenu(this._menu);
            this._menu.destroy();
            this._menu = null;
        }
        this._manager = null;
        this._content = null;
        this._timeLabel = null;
        this._subtitleLabel = null;
        this._progressBar = null;
        this._toggle = null;
        this._skip = null;
        this._reset = null;
        this._footerLabel = null;
        this._sourceActor = null;
        this._monitor = null;
    }
}
