import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {MediaController} from './media.js';
import {StatsMonitor} from './stats.js';

const DEFAULT_MARGIN = 24;
const INACTIVE_OPACITY = 96;
const HANDLE_DOTS = '\u283f';

/**
 * Floating bar: builds the actor, handles dragging from the grip and
 * persists its position through GSettings.
 */
export class RinconBar {
    constructor(settings) {
        this._settings = settings;
        this._destroyed = false;
        this._signals = [];
        this._dragging = false;
        this._handleHovered = false;
        this._dragOrigin = null;
        this._dragPointerOrigin = null;
        this._dragSize = null;
        this._dragAreas = null;

        this.actor = new St.BoxLayout({
            name: 'rinconBar',
            style_class: 'rincon-bar',
            reactive: true,
            track_hover: true,
            x_expand: false,
            y_expand: false,
        });

        this._handle = new St.Bin({
            name: 'rinconHandle',
            style_class: 'rincon-handle',
            reactive: true,
            track_hover: true,
            can_focus: false,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._handleLabel = new St.Label({
            text: HANDLE_DOTS,
            style_class: 'rincon-handle-icon',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._handle.set_child(this._handleLabel);
        this._connect(this._handle, 'notify::hover', () => {
            this._handleHovered = this._handle.hover;
            this._updateCursor();
        });
        this.actor.add_child(this._handle);

        this._mediaBox = new St.BoxLayout({
            style_class: 'rincon-media',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._prevButton = this._makeMediaButton(
            'media-skip-backward-symbolic', 'Anterior', () => this._media?.previous());
        this._playPauseButton = this._makeMediaButton(
            'media-playback-start-symbolic', 'Reproducir o pausar',
            () => this._media?.playPause());
        this._nextButton = this._makeMediaButton(
            'media-skip-forward-symbolic', 'Siguiente', () => this._media?.next());
        this._mediaBox.add_child(this._prevButton);
        this._mediaBox.add_child(this._playPauseButton);
        this._mediaBox.add_child(this._nextButton);
        this.actor.add_child(this._mediaBox);

        this._media = new MediaController(state => this._updateMediaState(state));
        this._updateMediaState(this._media.state);

        this._statsBox = new St.BoxLayout({
            style_class: 'rincon-stats',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._cpuLabel = new St.Label({
            text: 'CPU --%',
            style_class: 'rincon-stat',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._ramLabel = new St.Label({
            text: 'RAM --',
            style_class: 'rincon-stat',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._swapLabel = new St.Label({
            text: 'SWAP --',
            style_class: 'rincon-stat',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._statsSeparator = new St.Label({
            text: '\u2502',
            style_class: 'rincon-separator',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._statsSeparator2 = new St.Label({
            text: '\u2502',
            style_class: 'rincon-separator',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._statsBox.add_child(this._cpuLabel);
        this._statsBox.add_child(this._statsSeparator);
        this._statsBox.add_child(this._ramLabel);
        this._statsBox.add_child(this._statsSeparator2);
        this._statsBox.add_child(this._swapLabel);
        this.actor.add_child(this._statsBox);

        this._stats = new StatsMonitor(state => this._updateStats(state));
        this._updateStats(this._stats.state);

        this._panGesture = new Clutter.PanGesture({
            begin_threshold: 2,
        });
        this._connect(this._panGesture, 'recognize', () => this._onDragBegin());
        this._connect(this._panGesture, 'pan-update', () => this._onDragUpdate());
        this._connect(this._panGesture, 'end', () => this._onDragEnd());
        this._connect(this._panGesture, 'cancel', () => this._onDragCancel());
        this._handle.add_action(this._panGesture);

        // Top chrome keeps the bar above normal windows, on the same layer as
        // the dock and shell popups. With trackFullscreen the actor is hidden
        // automatically while a fullscreen window is visible on the monitor.
        Main.layoutManager.addTopChrome(this.actor, {trackFullscreen: true});

        this._connect(global.display, 'workareas-changed',
            () => this._onMonitorsOrWorkareasChanged());
        this._connect(Main.layoutManager, 'monitors-changed',
            () => this._onMonitorsOrWorkareasChanged());
        this._connect(this.actor, 'notify::width', () => this._onSizeChanged());
        this._connect(this.actor, 'notify::height', () => this._onSizeChanged());

        this._restorePosition();
        this._updateCursor();
    }

    _connect(object, signal, callback) {
        this._signals.push([object, object.connect(signal, callback)]);
    }

    _makeMediaButton(iconName, accessibleName, callback) {
        const button = new St.Button({
            style_class: 'rincon-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: accessibleName,
            child: new St.Icon({
                icon_name: iconName,
                style_class: 'rincon-media-icon',
                icon_size: 16,
            }),
        });
        button.connect('clicked', () => callback());
        return button;
    }

    _updateMediaState(state) {
        if (this._destroyed || !this._mediaBox)
            return;

        const hasPlayer = state.hasPlayer;
        for (const button of [
            this._prevButton,
            this._playPauseButton,
            this._nextButton,
        ]) {
            button.reactive = hasPlayer;
            button.opacity = hasPlayer ? 255 : INACTIVE_OPACITY;
        }

        this._playPauseButton.child.icon_name = hasPlayer && state.isPlaying
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
    }

    _updateStats(state) {
        if (this._destroyed || !this._statsBox)
            return;

        this._cpuLabel.text = state.cpuPercent === null
            ? 'CPU --%'
            : `CPU ${Math.round(state.cpuPercent)}%`;
        this._ramLabel.text = `RAM ${state.memoryText}`;
        this._swapLabel.text = `SWAP ${state.swapText}`;
    }

    _updateCursor() {
        if (this._destroyed || !this._handle)
            return;

        let handleCursor = Clutter.CursorType.DEFAULT;
        let actorCursor = Clutter.CursorType.DEFAULT;
        if (this._dragging) {
            handleCursor = Clutter.CursorType.GRABBING;
            actorCursor = Clutter.CursorType.GRABBING;
        } else if (this._handleHovered) {
            handleCursor = Clutter.CursorType.GRAB;
        }

        this._handle.set_cursor_type(handleCursor);
        if (this.actor)
            this.actor.set_cursor_type(actorCursor);
    }

    _getSize() {
        let width = this.actor.width;
        let height = this.actor.height;
        if (!width || !height) {
            const [, natWidth] = this.actor.get_preferred_width(-1);
            const [, natHeight] = this.actor.get_preferred_height(natWidth);
            width = width || natWidth;
            height = height || natHeight;
        }
        return [width, height];
    }

    _getWorkAreas() {
        // Use full monitor bounds instead of the work area so the bar can be
        // dragged over the dock (the work area excludes the dock strut).
        return Main.layoutManager.monitors.map(monitor => ({
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
        }));
    }

    _clampToAreas(x, y, width, height, areas) {
        if (!areas.length)
            return [x, y];

        const cx = x + width / 2;
        const cy = y + height / 2;
        let area = areas.find(candidate =>
            cx >= candidate.x && cx < candidate.x + candidate.width &&
            cy >= candidate.y && cy < candidate.y + candidate.height);

        if (!area) {
            let bestDistance = Infinity;
            for (const candidate of areas) {
                const mx = candidate.x + candidate.width / 2;
                const my = candidate.y + candidate.height / 2;
                const distance = (cx - mx) ** 2 + (cy - my) ** 2;
                if (distance < bestDistance) {
                    bestDistance = distance;
                    area = candidate;
                }
            }
        }

        const maxX = Math.max(area.x, area.x + area.width - width);
        const maxY = Math.max(area.y, area.y + area.height - height);
        return [
            Math.round(Math.min(Math.max(x, area.x), maxX)),
            Math.round(Math.min(Math.max(y, area.y), maxY)),
        ];
    }

    _clampPosition(x, y) {
        const [width, height] = this._getSize();
        return this._clampToAreas(x, y, width, height, this._getWorkAreas());
    }

    _defaultPosition() {
        const [width, height] = this._getSize();
        const monitor = Main.layoutManager.primaryMonitor ??
            Main.layoutManager.monitors[0];
        if (!monitor)
            return [0, 0];

        const area = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        const x = area.x + Math.round((area.width - width) / 2);
        const y = area.y + area.height - height - DEFAULT_MARGIN;
        return this._clampPosition(x, y);
    }

    _restorePosition() {
        if (this._settings.get_boolean('has-position')) {
            const [x, y] = this._clampPosition(
                this._settings.get_int('x'),
                this._settings.get_int('y'));
            this.actor.set_position(x, y);
        } else {
            const [x, y] = this._defaultPosition();
            this.actor.set_position(x, y);
        }
    }

    _savePosition() {
        const x = Math.round(this.actor.x);
        const y = Math.round(this.actor.y);
        this._settings.set_int('x', x);
        this._settings.set_int('y', y);
        this._settings.set_boolean('has-position', true);
    }

    _onSizeChanged() {
        if (this._dragging)
            return;

        const [x, y] = this._clampPosition(this.actor.x, this.actor.y);
        if (x !== this.actor.x || y !== this.actor.y)
            this.actor.set_position(x, y);
    }

    _onMonitorsOrWorkareasChanged() {
        if (this._dragging)
            return;

        if (this._settings.get_boolean('has-position')) {
            const [x, y] = this._clampPosition(
                this._settings.get_int('x'),
                this._settings.get_int('y'));
            this.actor.set_position(x, y);
            if (x !== this._settings.get_int('x') ||
                y !== this._settings.get_int('y'))
                this._savePosition();
        } else {
            const [x, y] = this._defaultPosition();
            this.actor.set_position(x, y);
        }
    }

    _onDragBegin() {
        const origin = this._panGesture.get_begin_centroid_abs();
        this._dragging = true;
        this._dragOrigin = [this.actor.x, this.actor.y];
        this._dragPointerOrigin = [origin.x, origin.y];
        // Cache size and work areas for the whole drag: avoids querying
        // layout manager objects on every motion event.
        this._dragSize = this._getSize();
        this._dragAreas = this._getWorkAreas();
        this.actor.add_style_class_name('dragging');
        this._updateCursor();
    }

    _onDragUpdate() {
        if (!this._dragging || !this._dragOrigin)
            return;

        const pointer = this._panGesture.get_centroid_abs();
        const x = this._dragOrigin[0] + (pointer.x - this._dragPointerOrigin[0]);
        const y = this._dragOrigin[1] + (pointer.y - this._dragPointerOrigin[1]);
        const [clampedX, clampedY] = this._clampToAreas(
            x, y, this._dragSize[0], this._dragSize[1], this._dragAreas);
        this.actor.set_position(clampedX, clampedY);
    }

    _onDragEnd() {
        this._finishDrag();
    }

    _onDragCancel() {
        this._finishDrag();
    }

    _finishDrag() {
        if (!this._dragging)
            return;

        this._dragging = false;
        this._dragOrigin = null;
        this._dragPointerOrigin = null;
        this._dragSize = null;
        this._dragAreas = null;
        this.actor.remove_style_class_name('dragging');
        this._updateCursor();

        const [x, y] = this._clampPosition(this.actor.x, this.actor.y);
        this.actor.set_position(x, y);
        this._savePosition();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._media) {
            this._media.destroy();
            this._media = null;
        }
        this._mediaBox = null;
        this._prevButton = null;
        this._playPauseButton = null;
        this._nextButton = null;

        if (this._stats) {
            this._stats.destroy();
            this._stats = null;
        }
        this._statsBox = null;
        this._cpuLabel = null;
        this._ramLabel = null;
        this._swapLabel = null;
        this._statsSeparator = null;
        this._statsSeparator2 = null;

        for (const [object, id] of this._signals)
            object.disconnect(id);
        this._signals = [];

        if (this._handle && this._panGesture) {
            try {
                this._handle.remove_action(this._panGesture);
            } catch {
                // The actor may already be destroyed.
            }
        }
        this._panGesture = null;
        this._handle = null;
        this._handleLabel = null;

        if (this.actor) {
            Main.layoutManager.removeChrome(this.actor);
            this.actor.destroy();
            this.actor = null;
        }
        this._settings = null;
    }
}
