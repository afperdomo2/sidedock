import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DockerMonitor, formatBytes} from './docker.js';
import {DockerPopup} from './dockerPopup.js';
import {MediaController} from './media.js';
import {OpenCodeGoMonitor} from './opencodeGo.js';
import {OpenCodeGoPopup} from './opencodeGoPopup.js';
import {PortMonitor} from './ports.js';
import {PortPopup} from './portsPopup.js';
import {StatsMonitor, formatMemory} from './stats.js';
import {StatsPopup} from './statsPopup.js';
import {VolumeController, VOLUME_STEP} from './volume.js';
import {WeatherMonitor} from './weather.js';
import {WeatherPopup} from './weatherPopup.js';

const DEFAULT_MARGIN = 24;
const INACTIVE_OPACITY = 96;
const HANDLE_DOTS = '\u283f';
const EXTENSION_DIR = GLib.path_get_dirname(Gio.File.new_for_uri(import.meta.url).get_path());

const EQUALIZER_COLS = 5;
const EQUALIZER_PIXEL = 2;
const EQUALIZER_GAP = 1;
const EQUALIZER_HEIGHT = 12;
const EQUALIZER_INTERVAL_MS = 110;
const EQUALIZER_WIDTH = EQUALIZER_COLS * EQUALIZER_PIXEL +
    (EQUALIZER_COLS - 1) * EQUALIZER_GAP;
const TITLE_ROW_GAP = 4;
const MEDIA_WIDTH = 144;
const TITLE_WIDTH = MEDIA_WIDTH - EQUALIZER_WIDTH - TITLE_ROW_GAP;
const PROGRESS_TRACK_HEIGHT = 14;
const VOLUME_TRACK_WIDTH = 36;
const VOLUME_TRACK_HEIGHT = 16;
const SEEK_THROTTLE_MS = 100;
const WEATHER_DESC_WIDTH = 68;
const WEATHER_CITY_WIDTH = 96;
const OPENCODE_BAR_WIDTH = 32;
const OPENCODE_BAR_HEIGHT = 4;

function localIconFile(iconFile) {
    return Gio.File.new_for_path(
        GLib.build_filenamev([EXTENSION_DIR, 'icons', iconFile]));
}

function localIcon(iconFile, size, styleClass) {
    return new St.Icon({
        gicon: new Gio.FileIcon({file: localIconFile(iconFile)}),
        icon_size: size,
        style_class: styleClass,
    });
}

function roundedRect(cr, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    cr.newSubPath();
    cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, (3 * Math.PI) / 2);
    cr.closePath();
}

/**
 * Floating bar: builds the actor, handles dragging from the grip and
 * persists its position through GSettings.
 */
export class RinconBar {
    constructor(settings) {
        this._settings = settings;
        this._destroyed = false;
        this._actorDisposed = false;
        this._signals = [];
        this._dragging = false;
        this._handleHovered = false;
        this._dragOrigin = null;
        this._dragPointerOrigin = null;
        this._dragSize = null;
        this._dragAreas = null;
        this._dragBounds = null;

        this._artCache = new Map();
        this._artCancellable = null;
        this._artToken = 0;
        this._currentArtUrl = null;

        this._equalizerPhase = 0;
        this._equalizerTimerId = 0;
        this._equalizerPlaying = false;

        this._mediaPosition = 0;
        this._mediaDuration = 0;
        this._seekTarget = null;
        this._seekTimerId = 0;
        this._volumeTrackHovered = false;
        this._progressTrackHovered = false;
        this._statsState = null;
        this._statHoverKey = null;
        this._statHoverActor = null;

        this._volume = 0;
        this._volumeMuted = false;
        this._volumeAvailable = false;
        this._opencodePercent = 0;
        this._opencodeStatus = null;

        this.actor = new St.BoxLayout({
            name: 'rinconBar',
            style_class: 'rincon-bar',
            orientation: Clutter.Orientation.HORIZONTAL,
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

        this._mediaSection = new St.BoxLayout({
            style_class: 'rincon-media-section',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor.add_child(this._mediaSection);

        this._coverIcon = new St.Icon({
            icon_name: 'folder-music-symbolic',
            icon_size: 40,
            style_class: 'rincon-cover',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaSection.add_child(this._coverIcon);

        this._mediaMain = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-media-main',
            width: MEDIA_WIDTH,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._titleRow = new St.BoxLayout({
            style_class: 'rincon-title-row',
            width: MEDIA_WIDTH,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._titleLabel = new St.Label({
            text: 'Sin reproducción',
            style_class: 'rincon-track-title',
            width: TITLE_WIDTH,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._titleLabel.clutter_text.line_wrap = false;
        this._titleRow.add_child(this._titleLabel);

        this._equalizer = new St.DrawingArea({
            style_class: 'rincon-equalizer',
            width: EQUALIZER_WIDTH,
            height: EQUALIZER_HEIGHT,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            opacity: INACTIVE_OPACITY,
        });
        this._equalizer.connect('repaint', area => this._drawEqualizer(area));
        this._titleRow.add_child(this._equalizer);
        this._mediaMain.add_child(this._titleRow);

        this._progressTrack = new St.DrawingArea({
            style_class: 'rincon-progress-track',
            width: MEDIA_WIDTH,
            height: PROGRESS_TRACK_HEIGHT,
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
            opacity: INACTIVE_OPACITY,
        });
        this._progressTrack.connect('repaint', area => this._drawProgressTrack(area));
        this._connect(this._progressTrack, 'notify::hover', () => {
            this._progressTrackHovered = Boolean(this._progressTrack?.hover);
            this._progressTrack?.queue_repaint();
        });
        this._connect(this._progressTrack, 'button-press-event', (actor, event) => {
            if (event.get_button() !== 1 || !this._media)
                return Clutter.EVENT_PROPAGATE;
            this._setProgressFromEvent(event);
            return Clutter.EVENT_STOP;
        });
        this._connect(this._progressTrack, 'motion-event', (actor, event) => {
            if (!(event.get_state() & Clutter.ModifierType.BUTTON1_MASK) ||
                !this._media)
                return Clutter.EVENT_PROPAGATE;
            this._setProgressFromEvent(event);
            return Clutter.EVENT_STOP;
        });
        this._mediaMain.add_child(this._progressTrack);

        this._controlsRow = new St.BoxLayout({
            style_class: 'rincon-controls-row',
            width: MEDIA_WIDTH,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaMain.add_child(this._controlsRow);
        this._mediaSection.add_child(this._mediaMain);

        this._mediaBox = new St.BoxLayout({
            style_class: 'rincon-media',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._prevButton = this._makeMediaButton(
            'previous-symbolic.svg', 'Anterior', () => this._media?.previous(), true);
        this._playPauseButton = this._makeMediaButton(
            'media-playback-start-symbolic', 'Reproducir o pausar',
            () => this._media?.playPause());
        this._nextButton = this._makeMediaButton(
            'next-symbolic.svg', 'Siguiente', () => this._media?.next(), true);
        this._mediaBox.add_child(this._prevButton);
        this._mediaBox.add_child(this._playPauseButton);
        this._mediaBox.add_child(this._nextButton);
        this._controlsRow.add_child(this._mediaBox);

        this._volumeBox = new St.BoxLayout({
            style_class: 'rincon-volume',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._volumeButton = new St.Button({
            style_class: 'rincon-button rincon-volume-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Silenciar o activar sonido',
            child: new St.Icon({
                icon_name: 'audio-volume-muted-symbolic',
                style_class: 'rincon-media-icon',
                icon_size: 14,
            }),
        });
        this._volumeButton.connect('clicked', () => this._volumeController?.toggleMute());
        this._connect(this._volumeBox, 'scroll-event', (actor, event) => {
            if (!this._volumeController)
                return Clutter.EVENT_PROPAGATE;
            const direction = event.get_scroll_direction();
            if (direction === Clutter.ScrollDirection.UP) {
                this._volumeController.step(VOLUME_STEP);
                return Clutter.EVENT_STOP;
            }
            if (direction === Clutter.ScrollDirection.DOWN) {
                this._volumeController.step(-VOLUME_STEP);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._volumeTrack = new St.DrawingArea({
            style_class: 'rincon-volume-track',
            width: VOLUME_TRACK_WIDTH,
            height: VOLUME_TRACK_HEIGHT,
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._volumeTrack.connect('repaint', area => this._drawVolumeTrack(area));
        this._connect(this._volumeTrack, 'notify::hover', () => {
            this._volumeTrackHovered = Boolean(this._volumeTrack?.hover);
            this._volumeTrack?.queue_repaint();
        });
        this._connect(this._volumeTrack, 'button-press-event', (actor, event) => {
            if (event.get_button() !== 1 || !this._volumeController)
                return Clutter.EVENT_PROPAGATE;
            this._setVolumeFromEvent(event);
            return Clutter.EVENT_STOP;
        });
        this._connect(this._volumeTrack, 'motion-event', (actor, event) => {
            if (!(event.get_state() & Clutter.ModifierType.BUTTON1_MASK) ||
                !this._volumeController)
                return Clutter.EVENT_PROPAGATE;
            this._setVolumeFromEvent(event);
            return Clutter.EVENT_STOP;
        });
        this._volumeBox.add_child(this._volumeButton);
        this._volumeBox.add_child(this._volumeTrack);
        this._controlsRow.add_child(new St.Widget({x_expand: true}));
        this._controlsRow.add_child(this._volumeBox);

        this.actor.add_child(new St.Label({
            text: '\u2502',
            style_class: 'rincon-separator',
            y_align: Clutter.ActorAlign.CENTER,
        }));

        this._statsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-stats-card',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._cpuChip = this._makeStatChip(
            'cpu-symbolic.svg', '--%', [0.49, 0.76, 1.0], 'cpu');
        this._ramChip = this._makeStatChip(
            'memory-symbolic.svg', '--', [0.56, 0.87, 0.62], 'ram');
        this._swapChip = this._makeStatChip(
            'swap-symbolic.svg', '--', [0.98, 0.75, 0.45], 'swap');
        this._statsBox.add_child(this._cpuChip.box);
        this._statsBox.add_child(this._ramChip.box);
        this._statsBox.add_child(this._swapChip.box);
        this._statsButton = new St.Button({
            style_class: 'rincon-stats-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Consumos del sistema',
            child: this._statsBox,
        });
        this.actor.add_child(this._statsButton);

        this._statsTooltip = new St.Label({
            style_class: 'rincon-stats-tooltip',
            reactive: false,
            visible: false,
        });
        Main.uiGroup.add_child(this._statsTooltip);

        const portsChip = new St.BoxLayout({
            style_class: 'rincon-ports-bar-chip',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const portsBarText = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-ports-bar-text',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const portsBarTitleRow = new St.BoxLayout({
            style_class: 'rincon-ports-bar-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        portsBarTitleRow.add_child(new St.Icon({
            icon_name: 'network-server-symbolic',
            icon_size: 15,
            style_class: 'rincon-ports-bar-logo',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        portsBarTitleRow.add_child(new St.Label({
            text: 'Puertos',
            style_class: 'rincon-ports-bar-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._portsCountLabel = new St.Label({
            text: 'ninguno',
            style_class: 'rincon-ports-bar-count',
        });
        portsBarText.add_child(portsBarTitleRow);
        portsBarText.add_child(this._portsCountLabel);
        portsChip.add_child(portsBarText);
        this._portsButton = new St.Button({
            style_class: 'rincon-button rincon-ports-bar-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Puertos en uso',
            child: portsChip,
        });
        this.actor.add_child(this._portsButton);

        const dockerChip = new St.BoxLayout({
            style_class: 'rincon-docker-chip',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const dockerTextBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-docker-text',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const dockerTitleRow = new St.BoxLayout({
            style_class: 'rincon-docker-title-line',
            y_align: Clutter.ActorAlign.CENTER,
        });
        dockerTitleRow.add_child(localIcon('docker-symbolic.svg', 17, 'rincon-docker-logo'));
        this._dockerTitleLabel = new St.Label({
            text: 'Docker',
            style_class: 'rincon-docker-title-small',
            y_align: Clutter.ActorAlign.CENTER,
        });
        dockerTitleRow.add_child(this._dockerTitleLabel);
        this._dockerStatusRow = new St.BoxLayout({
            style_class: 'rincon-docker-status-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dockerDot = new St.Bin({
            style_class: 'rincon-docker-dot rincon-docker-dot-off',
            width: 6,
            height: 6,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dockerCountLabel = new St.Label({
            text: 'Sin conexión',
            style_class: 'rincon-docker-count',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dockerSubLabel = new St.Label({
            text: '',
            style_class: 'rincon-docker-sub',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dockerStatusRow.add_child(this._dockerDot);
        this._dockerStatusRow.add_child(this._dockerCountLabel);
        this._dockerStatusRow.add_child(this._dockerSubLabel);
        dockerTextBox.add_child(dockerTitleRow);
        dockerTextBox.add_child(this._dockerStatusRow);
        dockerChip.add_child(dockerTextBox);
        this._dockerButton = new St.Button({
            style_class: 'rincon-button rincon-docker-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Docker',
            child: dockerChip,
        });
        this.actor.add_child(this._dockerButton);

        const opencodeChip = new St.BoxLayout({
            style_class: 'rincon-opencode-bar-chip',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const opencodeText = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-opencode-bar-text',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const opencodeTitleRow = new St.BoxLayout({
            style_class: 'rincon-opencode-bar-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        opencodeTitleRow.add_child(localIcon(
            'opencode-go-symbolic.svg', 15, 'rincon-opencode-bar-logo'));
        opencodeTitleRow.add_child(new St.Label({
            text: 'OpenCode Go',
            style_class: 'rincon-opencode-bar-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const opencodeUsageRow = new St.BoxLayout({
            style_class: 'rincon-opencode-bar-usage-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._opencodeBar = new St.DrawingArea({
            style_class: 'rincon-opencode-bar-track',
            width: OPENCODE_BAR_WIDTH,
            height: OPENCODE_BAR_HEIGHT,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._opencodeBar.connect('repaint', area => this._drawOpenCodeBar(area));
        this._opencodePercentLabel = new St.Label({
            text: '--%',
            style_class: 'rincon-opencode-bar-percent',
            width: 30,
            y_align: Clutter.ActorAlign.CENTER,
        });
        opencodeUsageRow.add_child(this._opencodeBar);
        opencodeUsageRow.add_child(this._opencodePercentLabel);
        opencodeText.add_child(opencodeTitleRow);
        opencodeText.add_child(opencodeUsageRow);
        opencodeChip.add_child(opencodeText);
        this._opencodeButton = new St.Button({
            style_class: 'rincon-button rincon-opencode-bar-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'OpenCode Go',
            child: opencodeChip,
        });
        this.actor.add_child(this._opencodeButton);

        this._weatherBox = new St.BoxLayout({
            style_class: 'rincon-weather',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._weatherIcon = localIcon('weather/cloudy.svg', 18, 'rincon-weather-icon');
        this._weatherBox.add_child(this._weatherIcon);

        const weatherText = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'rincon-weather-text',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const weatherCurrentRow = new St.BoxLayout({
            style_class: 'rincon-weather-temp-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._weatherTemp = new St.Label({
            text: '--°',
            style_class: 'rincon-weather-temp',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._weatherDesc = new St.Label({
            text: 'Clima --',
            style_class: 'rincon-weather-desc',
            width: WEATHER_DESC_WIDTH,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._weatherCity = new St.Label({
            text: '',
            style_class: 'rincon-weather-city',
            width: WEATHER_CITY_WIDTH,
        });
        for (const label of [this._weatherDesc, this._weatherCity]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            label.clutter_text.line_wrap = false;
        }
        weatherCurrentRow.add_child(this._weatherTemp);
        weatherCurrentRow.add_child(this._weatherDesc);
        weatherText.add_child(weatherCurrentRow);
        weatherText.add_child(this._weatherCity);
        this._weatherBox.add_child(weatherText);
        this._weatherButton = new St.Button({
            style_class: 'rincon-button rincon-weather-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Cambiar ubicación del clima',
            child: this._weatherBox,
        });
        this.actor.add_child(this._weatherButton);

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
        this.actor.connect('destroy', () => {
            this._actorDisposed = true;
            if (this._equalizerTimerId) {
                GLib.source_remove(this._equalizerTimerId);
                this._equalizerTimerId = 0;
            }
            if (this._seekTimerId) {
                GLib.source_remove(this._seekTimerId);
                this._seekTimerId = 0;
            }
        });

        this._volumeController = new VolumeController(state => this._updateVolumeState(state));
        this._updateVolumeState(this._volumeController.state);

        this._media = new MediaController(state => this._updateMediaState(state));
        this._updateMediaState(this._media.state);

        this._stats = new StatsMonitor(state => this._updateStats(state));
        this._statsPopup = new StatsPopup(this._statsButton, this._stats);
        this._statsButton.connect('clicked', () => {
            this._hideStatTooltip();
            this._statsPopup?.toggle();
        });
        this._updateStats(this._stats.state);

        this._dockerMonitor = new DockerMonitor(state => this._updateDockerState(state));
        this._dockerPopup = new DockerPopup(
            this._dockerButton, this._dockerMonitor,
            () => this._dockerMonitor?.refresh());
        this._dockerButton.connect('clicked', () => this._dockerPopup?.toggle());
        this._updateDockerState(this._dockerMonitor.state);

        this._portsMonitor = new PortMonitor(
            state => this._updatePortsState(state),
            () => this._dockerMonitor?.publishedPorts ?? null);
        this._portsPopup = new PortPopup(this._portsButton, this._portsMonitor, {
            onStopContainer: async id => {
                await this._dockerMonitor?.stopContainer(id);
                await this._portsMonitor?.refresh();
            },
        });
        this._portsButton.connect('clicked', () => this._portsPopup?.toggle());
        this._updatePortsState(this._portsMonitor.state);

        this._weather = new WeatherMonitor(this._settings, state => this._updateWeatherState(state));
        this._weatherPopup = new WeatherPopup(
            this._weatherButton, this._settings, this._weather);
        this._weatherButton.connect('clicked', () => this._weatherPopup?.toggle());
        this._updateWeatherState(this._weather.state);

        this._opencodeMonitor = new OpenCodeGoMonitor(
            state => this._updateOpenCodeState(state));
        this._opencodePopup = new OpenCodeGoPopup(
            this._opencodeButton, this._opencodeMonitor);
        this._opencodeButton.connect('clicked', () => this._opencodePopup?.toggle());
        this._updateOpenCodeState(this._opencodeMonitor.state);

        this._restorePosition();
        this._updateCursor();
    }

    _connect(object, signal, callback) {
        this._signals.push([object, object.connect(signal, callback)]);
    }

    _makeMediaButton(iconName, accessibleName, callback, local = false) {
        const icon = local
            ? new St.Icon({
                gicon: new Gio.FileIcon({file: localIconFile(iconName)}),
                style_class: 'rincon-media-icon',
                icon_size: 15,
            })
            : new St.Icon({
                icon_name: iconName,
                style_class: 'rincon-media-icon',
                icon_size: 15,
            });
        const button = new St.Button({
            style_class: 'rincon-button',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: accessibleName,
            child: icon,
        });
        button.connect('clicked', () => callback());
        return button;
    }

    _makeStatChip(iconFile, initialText, color, key) {
        const box = new St.BoxLayout({
            style_class: 'rincon-stat-chip',
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = localIcon(iconFile, 12, 'rincon-stat-icon');
        const value = new St.Label({
            text: initialText,
            style_class: 'rincon-stat',
            width: 44,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const bar = new St.DrawingArea({
            style_class: 'rincon-stat-bar',
            width: 32,
            height: 4,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const chip = {
            box,
            value,
            bar,
            percent: 0,
            color,
            key,
        };
        bar.connect('repaint', area => this._drawProgressBar(area, chip));
        this._connect(box, 'notify::hover', () => {
            if (box.hover)
                this._showStatTooltip(key, box);
            else if (this._statHoverKey === key)
                this._hideStatTooltip();
        });
        box.add_child(icon);
        box.add_child(value);
        box.add_child(bar);
        return chip;
    }

    _statTooltipText(key) {
        const state = this._statsState;
        if (!state)
            return '';
        const percent = value => `${Math.round(value ?? 0)}%`;
        switch (key) {
        case 'cpu': {
            const cores = state.cpuCores ?? 0;
            const coreText = cores > 0
                ? ` · ${cores} ${cores === 1 ? 'núcleo' : 'núcleos'}`
                : '';
            return state.cpuPercent === null
                ? 'CPU: --'
                : `CPU ${percent(state.cpuPercent)}${coreText}`;
        }
        case 'ram':
            if (!(state.memoryTotal > 0))
                return 'RAM: --';
            return `RAM ${formatMemory(state.memoryUsed)} de ` +
                `${formatMemory(state.memoryTotal)} (${percent(state.memoryPercent)})` +
                ` · ${formatMemory(state.memoryFree)} libres`;
        case 'swap':
            if (!(state.swapTotal > 0))
                return 'SWAP no configurada';
            return `SWAP ${formatMemory(state.swapUsed)} de ` +
                `${formatMemory(state.swapTotal)} (${percent(state.swapPercent)})` +
                ` · ${formatMemory(state.swapFree)} libres`;
        case 'disk':
            if (!(state.diskTotal > 0))
                return 'Disco: --';
            return `Disco ${formatMemory(state.diskUsed)} de ` +
                `${formatMemory(state.diskTotal)} (${percent(state.diskPercent)})` +
                ` · ${formatMemory(state.diskFree)} libres`;
        default:
            return '';
        }
    }

    _showStatTooltip(key, actor) {
        if (this._destroyed || this._actorDisposed || !this._statsTooltip)
            return;
        this._statHoverKey = key;
        this._statHoverActor = actor;
        const text = this._statTooltipText(key);
        if (!text) {
            this._hideStatTooltip();
            return;
        }
        this._statsTooltip.text = text;
        this._statsTooltip.visible = true;
        const [, natWidth] = this._statsTooltip.get_preferred_width(-1);
        const [, natHeight] = this._statsTooltip.get_preferred_height(natWidth);
        this._statsTooltip.set_size(natWidth, natHeight);

        const [actorX, actorY] = actor.get_transformed_position();
        const actorWidth = actor.width || natWidth;
        const actorHeight = actor.height || 0;
        const monitor = Main.layoutManager.findMonitorForActor?.(actor) ??
            Main.layoutManager.primaryMonitor;
        let x = actorX + (actorWidth - natWidth) / 2;
        let y = actorY - natHeight - 8;
        if (monitor) {
            x = Math.max(monitor.x + 8,
                Math.min(x, monitor.x + monitor.width - natWidth - 8));
            if (y < monitor.y + 8)
                y = actorY + actorHeight + 8;
        }
        this._statsTooltip.set_position(Math.round(x), Math.round(y));
    }

    _hideStatTooltip(key = null) {
        if (key && this._statHoverKey !== key)
            return;
        this._statHoverKey = null;
        this._statHoverActor = null;
        if (this._statsTooltip)
            this._statsTooltip.visible = false;
    }

    _drawProgressBar(area, chip) {
        if (this._destroyed || this._actorDisposed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            const fraction = Math.min(1, Math.max(0, (chip.percent ?? 0) / 100));
            cr.setSourceRGBA(1, 1, 1, 0.18);
            roundedRect(cr, 0, 0, width, height, height / 2);
            cr.fill();
            if (fraction > 0) {
                const fillWidth = Math.max(height, width * fraction);
                const [r, g, b] = chip.color;
                cr.setSourceRGBA(r, g, b, 0.95);
                roundedRect(cr, 0, 0, fillWidth, height, height / 2);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    _drawOpenCodeBar(area) {
        if (this._destroyed || this._actorDisposed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            const fraction = Math.min(1, Math.max(0, (this._opencodePercent ?? 0) / 100));
            cr.setSourceRGBA(1, 1, 1, 0.18);
            roundedRect(cr, 0, 0, width, height, height / 2);
            cr.fill();
            if (fraction > 0) {
                const fillWidth = Math.max(height, width * fraction);
                let color = [0.49, 0.76, 1.0];
                if (this._opencodeStatus === 'rate-limited' ||
                    (this._opencodePercent ?? 0) >= 100) {
                    color = [1.0, 0.42, 0.42];
                } else if ((this._opencodePercent ?? 0) >= 80) {
                    color = [1.0, 0.82, 0.4];
                }
                cr.setSourceRGBA(color[0], color[1], color[2], 0.95);
                roundedRect(cr, 0, 0, fillWidth, height, height / 2);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    _drawEqualizer(area) {
        if (this._destroyed || this._actorDisposed)
            return;
        const [surfaceWidth, surfaceHeight] = area.get_surface_size();
        const cr = area.get_context();
        try {
            const pixel = EQUALIZER_PIXEL;
            const gap = EQUALIZER_GAP;
            const rows = Math.max(1,
                Math.floor((surfaceHeight + gap) / (pixel + gap)));
            const totalWidth = EQUALIZER_COLS * pixel + (EQUALIZER_COLS - 1) * gap;
            const totalHeight = rows * pixel + (rows - 1) * gap;
            const originX = Math.floor((surfaceWidth - totalWidth) / 2);
            const originY = Math.floor((surfaceHeight - totalHeight) / 2);
            const playing = this._equalizerPlaying;

            for (let col = 0; col < EQUALIZER_COLS; col++) {
                let level;
                if (playing) {
                    const wave = Math.sin(this._equalizerPhase + col * 1.15);
                    const flutter = Math.sin(this._equalizerPhase * 0.43 + col * 1.7) * 0.35;
                    level = Math.round(
                        rows * (0.25 + 0.75 * Math.abs(wave + flutter * 0.5)));
                } else {
                    level = 1;
                }
                level = Math.max(1, Math.min(rows, level));

                for (let row = 0; row < level; row++) {
                    const t = rows > 1 ? row / (rows - 1) : 0;
                    const r = 0.25 + (1.0 - 0.25) * t;
                    const g = 0.85 + (0.42 - 0.85) * t;
                    const b = 1.0 + (0.86 - 1.0) * t;
                    cr.setSourceRGBA(r, g, b, playing ? 0.95 : 0.5);
                    cr.rectangle(
                        originX + col * (pixel + gap),
                        originY + (rows - 1 - row) * (pixel + gap),
                        pixel, pixel);
                    cr.fill();
                }
            }
        } finally {
            cr.$dispose();
        }
    }

    _drawVolumeTrack(area) {
        if (this._destroyed || this._actorDisposed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            const trackHeight = 4;
            const y = (height - trackHeight) / 2;
            cr.setSourceRGBA(1, 1, 1, 0.18);
            roundedRect(cr, 0, y, width, trackHeight, trackHeight / 2);
            cr.fill();

            const fraction = this._volumeMuted ? 0 : this._volume;
            if (fraction > 0) {
                const fillWidth = Math.max(trackHeight, width * fraction);
                cr.setSourceRGBA(0.55, 0.82, 1.0, 0.95);
                roundedRect(cr, 0, y, fillWidth, trackHeight, trackHeight / 2);
                cr.fill();
            }

            const radius = this._volumeTrackHovered ? 5.2 : 3.5;
            const knobX = Math.min(width - radius, Math.max(radius, width * fraction));
            cr.setSourceRGBA(0.95, 0.97, 1.0, 1);
            cr.arc(knobX, height / 2, radius, 0, Math.PI * 2);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }

    _drawProgressTrack(area) {
        if (this._destroyed || this._actorDisposed)
            return;
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        try {
            const trackHeight = 4;
            const y = (height - trackHeight) / 2;
            cr.setSourceRGBA(1, 1, 1, 0.18);
            roundedRect(cr, 0, y, width, trackHeight, trackHeight / 2);
            cr.fill();

            let fraction = 0;
            if (this._seekTarget !== null) {
                fraction = this._seekTarget;
            } else if (this._mediaDuration > 0) {
                fraction = this._mediaPosition / this._mediaDuration;
            }
            fraction = Math.min(1, Math.max(0, fraction));

            if (fraction > 0) {
                const fillWidth = Math.max(trackHeight, width * fraction);
                cr.setSourceRGBA(0.62, 0.76, 1.0, 0.95);
                roundedRect(cr, 0, y, fillWidth, trackHeight, trackHeight / 2);
                cr.fill();
            }

            if (this._mediaDuration > 0) {
                const radius = this._progressTrackHovered ? 5.2 : 3.5;
                const knobX = Math.min(width - radius, Math.max(radius, width * fraction));
                cr.setSourceRGBA(0.95, 0.97, 1.0, 1);
                cr.arc(knobX, height / 2, radius, 0, Math.PI * 2);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    _setProgressFromEvent(event) {
        if (!this._media || !(this._mediaDuration > 0))
            return;
        const [stageX] = event.get_coords();
        const [actorX] = this._progressTrack.get_transformed_position();
        const width = this._progressTrack.width || MEDIA_WIDTH;
        const fraction = Math.min(1, Math.max(0, (stageX - actorX) / width));
        this._seekTarget = fraction;
        this._progressTrack.queue_repaint();
        if (!this._seekTimerId) {
            this._seekTimerId = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT, SEEK_THROTTLE_MS,
                () => {
                    this._seekTimerId = 0;
                    if (this._destroyed || this._actorDisposed)
                        return GLib.SOURCE_REMOVE;
                    const target = this._seekTarget;
                    this._seekTarget = null;
                    if (target !== null)
                        this._media?.seekToFraction(target);
                    return GLib.SOURCE_REMOVE;
                });
        }
    }

    _setVolumeFromEvent(event) {
        const [stageX] = event.get_coords();
        const [actorX] = this._volumeTrack.get_transformed_position();
        const width = this._volumeTrack.width || VOLUME_TRACK_WIDTH;
        const fraction = (stageX - actorX) / width;
        this._volumeController?.setVolume(fraction);
    }

    _updateVolumeState(state) {
        if (this._destroyed || this._actorDisposed || !this._volumeButton?.child ||
            !this._volumeTrack)
            return;

        this._volume = state.volume;
        this._volumeMuted = state.muted;
        this._volumeAvailable = state.available;

        const opacity = state.available ? 255 : INACTIVE_OPACITY;
        this._volumeButton.reactive = state.available;
        this._volumeButton.opacity = opacity;
        this._volumeButton.child.icon_name = state.iconName;
        this._volumeTrack.opacity = opacity;
        this._volumeTrack.queue_repaint();
    }

    _updateArtwork(url) {
        if (this._destroyed || this._actorDisposed || !this._coverIcon)
            return;

        if (url === this._currentArtUrl)
            return;
        this._currentArtUrl = url;
        const token = ++this._artToken;

        if (this._artCancellable) {
            this._artCancellable.cancel();
            this._artCancellable = null;
        }

        if (!url) {
            this._setCoverPlaceholder();
            return;
        }

        if (url.startsWith('file://')) {
            try {
                this._setCoverFile(Gio.File.new_for_uri(url));
            } catch {
                this._setCoverPlaceholder();
            }
            return;
        }

        if (!/^https?:\/\//i.test(url)) {
            this._setCoverPlaceholder();
            return;
        }

        const cached = this._artCache.get(url);
        if (cached && cached.query_exists(null)) {
            this._setCoverFile(cached);
            return;
        }

        this._setCoverPlaceholder();
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'rincon', 'art']);
        try {
            GLib.mkdir_with_parents(dir, 0o755);
        } catch {
            return;
        }

        const hash = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, url, -1);
        const destination = Gio.File.new_for_path(GLib.build_filenamev([dir, `art-${hash}`]));
        const cancellable = new Gio.Cancellable();
        this._artCancellable = cancellable;

        Gio.File.new_for_uri(url).copy_async(
            destination,
            Gio.FileCopyFlags.OVERWRITE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, res) => {
                if (this._destroyed || this._actorDisposed || token !== this._artToken)
                    return;
                try {
                    source.copy_finish(res);
                } catch (e) {
                    if (!cancellable.is_cancelled())
                        console.warn(`[rincon] No se pudo descargar la carátula: ${e.message}`);
                    return;
                }
                this._artCache.set(url, destination);
                this._setCoverFile(destination);
            });
    }

    _setCoverFile(file) {
        if (!this._coverIcon)
            return;
        this._coverIcon.gicon = new Gio.FileIcon({file});
    }

    _setCoverPlaceholder() {
        if (!this._coverIcon)
            return;
        this._coverIcon.gicon = null;
        this._coverIcon.icon_name = 'folder-music-symbolic';
    }

    _setEqualizerPlaying(playing) {
        if (this._destroyed || this._actorDisposed || !this._equalizer)
            return;
        this._equalizerPlaying = playing;
        this._equalizer.opacity = playing ? 255 : INACTIVE_OPACITY;

        if (playing && !this._equalizerTimerId) {
            this._equalizerTimerId = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT,
                EQUALIZER_INTERVAL_MS,
                () => {
                    if (this._destroyed || this._actorDisposed) {
                        this._equalizerTimerId = 0;
                        return GLib.SOURCE_REMOVE;
                    }
                    if (this._dragging)
                        return GLib.SOURCE_CONTINUE;
                    this._equalizerPhase += 0.55;
                    this._equalizer?.queue_repaint();
                    return GLib.SOURCE_CONTINUE;
                });
        } else if (!playing && this._equalizerTimerId) {
            GLib.source_remove(this._equalizerTimerId);
            this._equalizerTimerId = 0;
        }
        this._equalizer.queue_repaint();
    }

    _updateMediaState(state) {
        if (this._destroyed || this._actorDisposed || !this._mediaBox ||
            !this._playPauseButton?.child || !this._titleLabel)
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

        this._titleLabel.text = hasPlayer
            ? (state.title || 'Sin título')
            : 'Sin reproducción';

        this._mediaPosition = hasPlayer ? state.positionSeconds : 0;
        this._mediaDuration = hasPlayer ? state.durationSeconds : 0;
        if (this._progressTrack) {
            this._progressTrack.reactive = hasPlayer && this._mediaDuration > 0;
            this._progressTrack.opacity = hasPlayer ? 255 : INACTIVE_OPACITY;
            this._progressTrack.queue_repaint();
        }

        this._updateArtwork(hasPlayer ? state.artUrl : '');
        this._setEqualizerPlaying(hasPlayer && state.isPlaying);
    }

    _updateStats(state) {
        if (this._destroyed || this._actorDisposed || !this._statsBox ||
            !this._cpuChip?.value || !this._ramChip?.value ||
            !this._swapChip?.value)
            return;

        this._statsState = state;

        this._cpuChip.value.text = state.cpuPercent === null
            ? '--%'
            : `${Math.round(state.cpuPercent)}%`;
        this._cpuChip.percent = state.cpuPercent ?? 0;
        this._cpuChip.bar.queue_repaint();

        this._ramChip.value.text = state.memoryTotal > 0
            ? `${Math.round(state.memoryPercent ?? 0)}%`
            : '--';
        this._ramChip.percent = state.memoryPercent ?? 0;
        this._ramChip.bar.queue_repaint();

        this._swapChip.value.text = state.swapTotal > 0
            ? `${Math.round(state.swapPercent ?? 0)}%`
            : '--';
        this._swapChip.percent = state.swapPercent ?? 0;
        this._swapChip.bar.queue_repaint();

        if (this._statsTooltip?.visible && this._statHoverKey &&
            this._statHoverActor)
            this._showStatTooltip(this._statHoverKey, this._statHoverActor);
        if (this._statsButton) {
            this._statsButton.accessible_name =
                `${this._statTooltipText('cpu')}. ${this._statTooltipText('ram')}. ` +
                `${this._statTooltipText('swap')}. ${this._statTooltipText('disk')}`;
        }
        this._statsPopup?.setState(state);
    }

    _updateDockerState(state) {
        if (this._destroyed || this._actorDisposed || !this._dockerTitleLabel ||
            !this._dockerSubLabel || !this._dockerButton ||
            !this._dockerDot || !this._dockerCountLabel)
            return;

        this._dockerTitleLabel.text = 'Docker';
        if (state.available) {
            const count = state.activeCount;
            this._dockerCountLabel.text = count === 1 ? '1 activo' : `${count} activos`;
            if (count > 0)
                this._dockerCountLabel.add_style_class_name('rincon-docker-count-active');
            else
                this._dockerCountLabel.remove_style_class_name('rincon-docker-count-active');
            this._dockerDot.style_class = count > 0
                ? 'rincon-docker-dot'
                : 'rincon-docker-dot rincon-docker-dot-off';
            this._dockerSubLabel.text = count > 0
                ? `· ${formatBytes(state.memoryBytes)}`
                : '';
            this._dockerButton.accessible_name = `Docker: ${count} contenedores activos, ` +
                `${formatBytes(state.memoryBytes)} de RAM, ${formatBytes(state.diskBytes)} en disco`;
        } else {
            this._dockerCountLabel.text = 'Sin conexión';
            this._dockerCountLabel.remove_style_class_name('rincon-docker-count-active');
            this._dockerDot.style_class = 'rincon-docker-dot rincon-docker-dot-off';
            this._dockerSubLabel.text = '';
            this._dockerButton.accessible_name = 'Docker no disponible';
        }
        this._dockerPopup?.setState(state);
    }

    _updatePortsState(state) {
        if (this._destroyed || this._actorDisposed || !this._portsButton ||
            !this._portsCountLabel)
            return;

        if (!state.available) {
            this._portsCountLabel.text = 'sin datos';
            this._portsCountLabel.remove_style_class_name('rincon-ports-bar-count-active');
            this._portsButton.accessible_name = 'Puertos en uso no disponible';
        } else {
            const count = state.count ?? 0;
            const devCount = state.devCount ?? 0;
            this._portsCountLabel.text = count === 0
                ? 'ninguno'
                : devCount === 0
                    ? 'sin dev'
                    : devCount === 1 ? '1 dev' : `${devCount} dev`;
            if (devCount > 0)
                this._portsCountLabel.add_style_class_name('rincon-ports-bar-count-active');
            else
                this._portsCountLabel.remove_style_class_name('rincon-ports-bar-count-active');
            const summary = state.ports.slice(0, 4)
                .map(entry => entry.service
                    ? `${entry.port} ${entry.service}`
                    : `${entry.port}`)
                .join(', ');
            this._portsButton.accessible_name = count === 0
                ? 'Puertos en uso: ninguno'
                : `Puertos en uso: ${count} en escucha, ${devCount} de desarrollo` +
                    `${summary ? `. ${summary}` : ''}. Clic para ver`;
        }
        this._portsPopup?.setState(state);
    }

    _updateOpenCodeState(state) {
        if (this._destroyed || this._actorDisposed || !this._opencodeButton ||
            !this._opencodePercentLabel || !this._opencodeBar)
            return;

        const monthly = state?.available ? state.meters?.monthly : null;
        if (monthly) {
            const percent = monthly.percent ?? 0;
            this._opencodePercent = percent;
            this._opencodeStatus = monthly.status ?? 'ok';
            const pct = Math.round(percent);
            this._opencodePercentLabel.text = `${pct}%`;
            let percentClass = 'rincon-opencode-bar-percent';
            if (this._opencodeStatus === 'rate-limited' || percent >= 100)
                percentClass += ' rincon-opencode-bar-percent-danger';
            else if (percent >= 80)
                percentClass += ' rincon-opencode-bar-percent-warning';
            this._opencodePercentLabel.style_class = percentClass;

            const parts = [`OpenCode Go: consumo mensual ${pct}%`];
            const weekly = state.meters?.weekly;
            const rolling = state.meters?.rolling;
            if (weekly)
                parts.push(`semanal ${Math.round(weekly.percent)}%`);
            if (rolling)
                parts.push(`5 horas ${Math.round(rolling.percent)}%`);
            this._opencodeButton.accessible_name =
                `${parts.join(', ')}. Clic para ver detalle`;
        } else {
            this._opencodePercent = 0;
            this._opencodeStatus = null;
            this._opencodePercentLabel.text = '--%';
            this._opencodePercentLabel.style_class = 'rincon-opencode-bar-percent';
            this._opencodeButton.accessible_name =
                'OpenCode Go no disponible. Clic para ver detalle';
        }
        this._opencodeBar.queue_repaint();
        this._opencodePopup?.setState(state);
    }

    _updateWeatherState(state) {
        if (this._destroyed || this._actorDisposed || !this._weatherTemp ||
            !this._weatherDesc || !this._weatherCity || !this._weatherIcon)
            return;

        if (!state.available) {
            this._weatherTemp.text = '--°';
            this._weatherDesc.text = 'Clima --';
            this._weatherCity.text = '';
            this._weatherIcon.gicon = new Gio.FileIcon({
                file: localIconFile('weather/cloudy.svg'),
            });
            this._weatherButton.accessible_name = 'Clima no disponible. Clic para elegir ubicación';
            this._weatherPopup?.setState(state);
            return;
        }

        this._weatherTemp.text = `${Math.round(state.temperature)}°`;
        this._weatherDesc.text = state.description;
        this._weatherCity.text = state.city;
        this._weatherIcon.gicon = new Gio.FileIcon({
            file: localIconFile(`weather/${state.iconFile || 'cloudy.svg'}`),
        });
        this._weatherButton.accessible_name = `Clima: ${Math.round(state.temperature)} grados, ` +
            `${state.description} en ${state.city}. Clic para ver detalles y cambiar ubicación`;
        this._weatherPopup?.setState(state);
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

    _boundsForRect(x, y, width, height, areas) {
        if (!areas.length)
            return [x, x, y, y];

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

        return [
            area.x,
            Math.max(area.x, area.x + area.width - width),
            area.y,
            Math.max(area.y, area.y + area.height - height),
        ];
    }

    _clampToAreas(x, y, width, height, areas) {
        const [minX, maxX, minY, maxY] =
            this._boundsForRect(x, y, width, height, areas);
        return [
            Math.round(Math.min(Math.max(x, minX), maxX)),
            Math.round(Math.min(Math.max(y, minY), maxY)),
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
        // Cache size, areas and clamp bounds for the whole drag: avoids
        // querying layout manager objects on every motion event.
        this._dragSize = this._getSize();
        this._dragAreas = this._getWorkAreas();
        this._dragBounds = this._boundsForRect(
            this.actor.x, this.actor.y,
            this._dragSize[0], this._dragSize[1], this._dragAreas);
        this.actor.add_style_class_name('dragging');
        this._updateCursor();
    }

    _onDragUpdate() {
        if (!this._dragging || !this._dragOrigin)
            return;

        const pointer = this._panGesture.get_centroid_abs();
        const x = this._dragOrigin[0] + (pointer.x - this._dragPointerOrigin[0]);
        const y = this._dragOrigin[1] + (pointer.y - this._dragPointerOrigin[1]);
        let clampedX = x;
        let clampedY = y;
        if (this._dragBounds) {
            const [minX, maxX, minY, maxY] = this._dragBounds;
            clampedX = Math.min(Math.max(x, minX), maxX);
            clampedY = Math.min(Math.max(y, minY), maxY);
        }
        clampedX = Math.round(clampedX);
        clampedY = Math.round(clampedY);
        if (clampedX === this.actor.x && clampedY === this.actor.y)
            return;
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
        this._dragBounds = null;
        this.actor.remove_style_class_name('dragging');
        this._updateCursor();
        this._equalizer?.queue_repaint();

        const [x, y] = this._clampPosition(this.actor.x, this.actor.y);
        this.actor.set_position(x, y);
        this._savePosition();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._volumeController) {
            this._volumeController.destroy();
            this._volumeController = null;
        }
        this._volumeBox = null;
        this._volumeButton = null;
        this._volumeTrack = null;

        if (this._media) {
            this._media.destroy();
            this._media = null;
        }
        this._mediaBox = null;
        this._prevButton = null;
        this._playPauseButton = null;
        this._nextButton = null;
        this._titleRow = null;
        this._titleLabel = null;
        this._coverIcon = null;
        this._mediaSection = null;
        this._mediaMain = null;
        this._controlsRow = null;

        if (this._artCancellable) {
            this._artCancellable.cancel();
            this._artCancellable = null;
        }
        this._artCache.clear();

        if (this._equalizerTimerId) {
            GLib.source_remove(this._equalizerTimerId);
            this._equalizerTimerId = 0;
        }
        if (this._seekTimerId) {
            GLib.source_remove(this._seekTimerId);
            this._seekTimerId = 0;
        }
        this._equalizer = null;
        this._progressTrack = null;

        if (this._statsPopup) {
            this._statsPopup.destroy();
            this._statsPopup = null;
        }
        if (this._stats) {
            this._stats.destroy();
            this._stats = null;
        }
        if (this._statsTooltip) {
            this._statsTooltip.destroy();
            this._statsTooltip = null;
        }
        this._statsBox = null;
        this._statsButton = null;
        this._statsState = null;
        this._statHoverKey = null;
        this._statHoverActor = null;
        this._cpuChip = null;
        this._ramChip = null;
        this._swapChip = null;

        if (this._portsPopup) {
            this._portsPopup.destroy();
            this._portsPopup = null;
        }
        if (this._portsMonitor) {
            this._portsMonitor.destroy();
            this._portsMonitor = null;
        }
        this._portsButton = null;
        this._portsCountLabel = null;

        if (this._dockerMonitor) {
            this._dockerMonitor.destroy();
            this._dockerMonitor = null;
        }
        if (this._dockerPopup) {
            this._dockerPopup.destroy();
            this._dockerPopup = null;
        }
        this._dockerButton = null;
        this._dockerTitleLabel = null;
        this._dockerSubLabel = null;
        this._dockerStatusRow = null;
        this._dockerDot = null;
        this._dockerCountLabel = null;

        if (this._weatherPopup) {
            this._weatherPopup.destroy();
            this._weatherPopup = null;
        }
        if (this._weather) {
            this._weather.destroy();
            this._weather = null;
        }
        this._weatherButton = null;
        this._weatherBox = null;
        this._weatherIcon = null;
        this._weatherTemp = null;
        this._weatherDesc = null;
        this._weatherCity = null;

        if (this._opencodePopup) {
            this._opencodePopup.destroy();
            this._opencodePopup = null;
        }
        if (this._opencodeMonitor) {
            this._opencodeMonitor.destroy();
            this._opencodeMonitor = null;
        }
        this._opencodeButton = null;
        this._opencodeBar = null;
        this._opencodePercentLabel = null;
        this._opencodePercent = 0;
        this._opencodeStatus = null;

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
