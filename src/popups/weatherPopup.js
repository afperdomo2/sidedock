import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {copyText} from '../clipboard.js';
import {EXTENSION_DIR} from '../paths.js';
import {createSearchEntry} from '../searchEntry.js';

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search' +
    '?name={query}&count=8&language=es&format=json';
const SEARCH_DEBOUNCE_MS = 350;
const HTTP_TIMEOUT_SECONDS = 10;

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
        y_align: Clutter.ActorAlign.CENTER,
    });
}

function formatUpdated(timestamp) {
    if (!timestamp)
        return '';
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    if (minutes < 1)
        return 'Actualizado ahora';
    if (minutes < 60)
        return `Actualizado hace ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return `Actualizado hace ${hours} h`;
}

/**
 * Popup for the weather block: shows current conditions and lets the user
 * search a municipality with Open-Meteo's geocoding API and store the selected
 * coordinates in GSettings, or switch back to automatic IP location.
 */
export class WeatherPopup {
    constructor(sourceActor, settings, monitor) {
        this._sourceActor = sourceActor;
        this._settings = settings;
        this._monitor = monitor;
        this._destroyed = false;
        this._loading = false;
        this._debounceId = 0;
        this._searchToken = 0;
        this._cancellable = null;
        this._session = new Soup.Session();
        this._session.set_timeout(HTTP_TIMEOUT_SECONDS);

        this._menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.BOTTOM);
        this._menu.box.add_style_class_name('sidedock-weather-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this._menu);

        this._content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-weather-popup',
            visible: true,
        });
        this._menu.box.add_child(this._content);

        const header = new St.BoxLayout({
            style_class: 'sidedock-weather-header',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._currentIcon = localIcon('weather/cloudy.svg', 34, 'sidedock-weather-popup-icon');
        header.add_child(this._currentIcon);
        const headerText = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-weather-header-text',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const currentRow = new St.BoxLayout({
            style_class: 'sidedock-weather-current-row',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._currentTemp = new St.Label({
            text: '--°',
            style_class: 'sidedock-weather-current-temp',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._currentDesc = new St.Label({
            text: 'Clima --',
            style_class: 'sidedock-weather-current-desc',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        ellipsize(this._currentDesc);
        currentRow.add_child(this._currentTemp);
        currentRow.add_child(this._currentDesc);
        headerText.add_child(currentRow);
        this._currentPlace = new St.Label({
            text: 'Automática (IP)',
            style_class: 'sidedock-weather-current-place',
            x_expand: true,
        });
        ellipsize(this._currentPlace);
        headerText.add_child(this._currentPlace);
        this._updatedLabel = new St.Label({
            text: '',
            style_class: 'sidedock-weather-updated',
        });
        headerText.add_child(this._updatedLabel);
        header.add_child(headerText);

        const actions = new St.BoxLayout({
            style_class: 'sidedock-weather-actions',
            y_align: Clutter.ActorAlign.START,
        });
        const copyButton = new St.Button({
            style_class: 'sidedock-weather-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Copiar clima actual',
            child: new St.Icon({
                icon_name: 'edit-copy-symbolic',
                icon_size: 14,
                style_class: 'sidedock-weather-action-icon',
            }),
        });
        copyButton.connect('clicked', () => this._copyCurrent());
        actions.add_child(copyButton);
        const refreshButton = new St.Button({
            style_class: 'sidedock-weather-action',
            reactive: true,
            track_hover: true,
            can_focus: false,
            accessible_name: 'Actualizar clima',
            child: new St.Icon({
                icon_name: 'view-refresh-symbolic',
                icon_size: 14,
                style_class: 'sidedock-weather-action-icon',
            }),
        });
        refreshButton.connect('clicked', () => this._requestRefresh());
        actions.add_child(refreshButton);
        header.add_child(actions);
        this._content.add_child(header);

        this._statusLabel = new St.Label({
            text: '',
            style_class: 'sidedock-weather-status',
            visible: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._statusLabel.clutter_text.line_wrap = true;
        this._content.add_child(this._statusLabel);

        this._metrics = {};
        const metricsBox = new St.BoxLayout({
            style_class: 'sidedock-weather-metrics',
        });
        this._addMetric(metricsBox, 'apparent', 'Sensación');
        this._addMetric(metricsBox, 'humidity', 'Humedad');
        this._addMetric(metricsBox, 'wind', 'Viento');
        this._content.add_child(metricsBox);
        this._forecastLabel = new St.Label({
            text: '',
            style_class: 'sidedock-weather-forecast',
            visible: false,
        });
        this._content.add_child(this._forecastLabel);

        this._content.add_child(new St.Label({
            text: 'Ubicación',
            style_class: 'sidedock-weather-section-title',
        }));

        this._entry = createSearchEntry({
            hint_text: 'Buscar ciudad o municipio…',
            onChanged: () => this._onTextChanged(),
            onActivate: () => this._searchNow(),
        });
        this._content.add_child(this._entry);

        this._hintLabel = new St.Label({
            text: 'Escribe al menos 2 letras para buscar.',
            style_class: 'sidedock-weather-hint',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._hintLabel.clutter_text.line_wrap = true;
        this._content.add_child(this._hintLabel);

        this._resultsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-weather-results',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._content.add_child(this._resultsBox);

        this._autoButton = new St.Button({
            style_class: 'sidedock-weather-auto',
            reactive: true,
            track_hover: true,
            can_focus: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        const autoContent = new St.BoxLayout({
            style_class: 'sidedock-weather-auto-content',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._autoIcon = new St.Icon({
            icon_name: 'object-select-symbolic',
            icon_size: 14,
            style_class: 'sidedock-weather-auto-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._autoLabel = new St.Label({
            text: 'Usar ubicación automática (IP)',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._autoLabel.clutter_text.x_align = Clutter.ActorAlign.START;
        autoContent.add_child(this._autoIcon);
        autoContent.add_child(this._autoLabel);
        this._autoButton.child = autoContent;
        this._autoButton.connect('clicked', () => this._selectAuto());
        this._content.add_child(this._autoButton);

        this._updateCurrent(this._monitor?.state);

        this._menu.connect('open-state-changed', (menu, open) => {
            if (this._destroyed)
                return;
            if (open) {
                this._loading = true;
                this._updateCurrent(this._monitor?.state);
                this._resetSearch();
                this._monitor?.refresh();
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    if (!this._destroyed && this._menu?.isOpen)
                        this._entry?.grab_key_focus();
                    return GLib.SOURCE_REMOVE;
                });
            } else {
                this._loading = false;
                this._cancelSearch();
            }
        });
    }

    _addMetric(container, key, label) {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sidedock-weather-metric',
            x_expand: true,
        });
        box.add_child(new St.Label({
            text: label,
            style_class: 'sidedock-weather-metric-label',
        }));
        const value = new St.Label({
            text: '--',
            style_class: 'sidedock-weather-metric-value',
        });
        box.add_child(value);
        container.add_child(box);
        this._metrics[key] = value;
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
        this._updateCurrent(state);
    }

    _requestRefresh() {
        if (this._destroyed)
            return;
        this._loading = true;
        this._updateCurrent(this._monitor?.state);
        this._monitor?.refresh();
    }

    _currentCopyText() {
        const state = this._monitor?.state;
        if (!state?.available)
            return '';
        const unit = state.unit === 'fahrenheit' ? 'F' : 'C';
        const parts = [
            `${Math.round(state.temperature)}°${unit} ${state.description}`,
        ];
        if (state.isCustom !== undefined)
            parts.push(state.city);
        if (typeof state.tempMax === 'number' && typeof state.tempMin === 'number')
            parts.push(`Máx ${Math.round(state.tempMax)}° · Mín ${Math.round(state.tempMin)}°`);
        if (typeof state.precipProb === 'number')
            parts.push(`Lluvia ${Math.round(state.precipProb)} %`);
        return parts.join(' · ');
    }

    _copyCurrent() {
        copyText(this._currentCopyText());
    }

    _setCurrentIcon(iconFile) {
        this._currentIcon.gicon = new Gio.FileIcon({
            file: Gio.File.new_for_path(GLib.build_filenamev(
                [EXTENSION_DIR, 'icons', 'weather', iconFile])),
        });
    }

    _updateCurrent(state) {
        if (this._destroyed)
            return;

        const available = Boolean(state?.available);
        if (available) {
            this._currentTemp.text = `${Math.round(state.temperature)}°`;
            this._currentDesc.text = state.description || 'Clima';
            const place = state.city || 'Ubicación actual';
            this._currentPlace.text = state.isCustom
                ? `${place} · Personalizada`
                : `${place} · Automática (IP)`;
            this._setCurrentIcon(state.iconFile || 'cloudy.svg');
            this._metrics.apparent.text = typeof state.apparentTemperature === 'number'
                ? `${Math.round(state.apparentTemperature)}°`
                : '--';
            this._metrics.humidity.text = typeof state.humidity === 'number'
                ? `${Math.round(state.humidity)} %`
                : '--';
            const windUnit = state.unit === 'fahrenheit' ? 'mph' : 'km/h';
            this._metrics.wind.text = typeof state.windSpeed === 'number'
                ? `${Math.round(state.windSpeed)} ${windUnit}`
                : '--';
            const forecast = [];
            if (typeof state.tempMax === 'number' && typeof state.tempMin === 'number') {
                forecast.push(`Máx ${Math.round(state.tempMax)}°`);
                forecast.push(`Mín ${Math.round(state.tempMin)}°`);
            }
            if (typeof state.precipProb === 'number')
                forecast.push(`Lluvia ${Math.round(state.precipProb)} %`);
            this._forecastLabel.text = forecast.join(' · ');
            this._forecastLabel.visible = forecast.length > 0;
        } else {
            this._currentTemp.text = '--°';
            this._currentDesc.text = 'Clima --';
            this._currentPlace.text = 'Automática (IP)';
            this._setCurrentIcon('cloudy.svg');
            this._metrics.apparent.text = '--';
            this._metrics.humidity.text = '--';
            this._metrics.wind.text = '--';
            this._forecastLabel.text = '';
            this._forecastLabel.visible = false;
        }

        if (this._loading)
            this._updatedLabel.text = 'Actualizando…';
        else if (state?.updatedAt)
            this._updatedLabel.text = formatUpdated(state.updatedAt);
        else
            this._updatedLabel.text = '';

        if (state?.error) {
            this._statusLabel.text = available
                ? 'No se pudo actualizar. Mostrando últimos datos.'
                : 'No se pudo consultar el clima.';
            this._statusLabel.visible = true;
        } else {
            this._statusLabel.text = '';
            this._statusLabel.visible = false;
        }

        const isCustom = Boolean(state?.isCustom);
        this._autoLabel.text = isCustom
            ? 'Usar ubicación automática (IP)'
            : 'Ubicación automática (IP) activa';
        this._autoIcon.visible = !isCustom;
        this._autoButton.style_class = isCustom
            ? 'sidedock-weather-auto'
            : 'sidedock-weather-auto sidedock-weather-auto-active';
        this._autoButton.reactive = isCustom;
        this._autoButton.accessible_name = isCustom
            ? 'Usar ubicación automática (IP)'
            : 'Ubicación automática (IP) activa';
    }

    _resetSearch() {
        this._cancelSearch();
        if (this._entry)
            this._entry.text = '';
        this._clearResults();
        if (this._hintLabel) {
            this._hintLabel.text = 'Escribe al menos 2 letras para buscar.';
            this._hintLabel.show();
        }
    }

    _messageLabel(text) {
        const label = new St.Label({
            text,
            style_class: 'sidedock-weather-message',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        label.clutter_text.line_wrap = true;
        return label;
    }

    _cancelSearch() {
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        this._searchToken++;
    }

    _clearResults() {
        this._resultsBox?.destroy_all_children();
    }

    _onTextChanged() {
        if (this._destroyed)
            return;
        const text = this._entry?.text ?? '';
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        const query = text.trim();
        if (query.length < 2) {
            this._clearResults();
            this._hintLabel.text = 'Escribe al menos 2 letras para buscar.';
            this._hintLabel.show();
            return;
        }
        this._debounceId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, SEARCH_DEBOUNCE_MS,
            () => {
                this._debounceId = 0;
                if (!this._destroyed)
                    this._search(query);
                return GLib.SOURCE_REMOVE;
            });
    }

    _searchNow() {
        if (this._destroyed)
            return;
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        const query = (this._entry?.text ?? '').trim();
        if (query.length >= 2)
            this._search(query);
    }

    _search(query) {
        this._cancelSearch();
        const token = this._searchToken;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        this._clearResults();
        this._hintLabel.hide();
        this._resultsBox.add_child(this._messageLabel('Buscando…'));

        const message = Soup.Message.new(
            'GET', GEOCODING_URL.replace('{query}', encodeURIComponent(query)));
        if (!message) {
            this._showMessage('No se pudo iniciar la búsqueda.');
            return;
        }

        this._session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (session, res) => {
                if (this._destroyed || token !== this._searchToken)
                    return;
                try {
                    const status = message.get_status();
                    if (status < 200 || status >= 300)
                        throw new Error(`HTTP ${status}`);
                    const bytes = session.send_and_read_finish(res);
                    const data = bytes
                        ? JSON.parse(new TextDecoder().decode(bytes.get_data()))
                        : {};
                    const results = Array.isArray(data.results) ? data.results : [];
                    this._renderResults(results);
                } catch (e) {
                    if (!cancellable.is_cancelled())
                        this._showMessage('No se pudo buscar. Revisa la conexión.');
                }
            });
    }

    _showMessage(text) {
        if (this._destroyed)
            return;
        this._clearResults();
        this._resultsBox.add_child(this._messageLabel(text));
    }

    _renderResults(results) {
        if (this._destroyed)
            return;
        this._clearResults();
        if (!results.length) {
            this._showMessage('Sin resultados para esa búsqueda.');
            return;
        }
        for (const result of results) {
            if (!result || typeof result.latitude !== 'number' ||
                typeof result.longitude !== 'number')
                continue;
            const button = new St.Button({
                style_class: 'sidedock-weather-result',
                reactive: true,
                track_hover: true,
                can_focus: false,
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            const box = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                style_class: 'sidedock-weather-result-text',
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            const name = new St.Label({
                text: result.name || 'Sin nombre',
                style_class: 'sidedock-weather-result-name',
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            ellipsize(name);
            box.add_child(name);
            const detailParts = [];
            if (result.admin1 && result.admin1 !== result.name)
                detailParts.push(result.admin1);
            if (result.admin2 && result.admin2 !== result.admin1 &&
                result.admin2 !== result.name)
                detailParts.push(result.admin2);
            if (result.country)
                detailParts.push(result.country);
            const detail = new St.Label({
                text: detailParts.join(', '),
                style_class: 'sidedock-weather-result-detail',
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            ellipsize(detail);
            box.add_child(detail);
            button.child = box;
            button.connect('clicked', () => this._selectResult(result));
            this._resultsBox.add_child(button);
        }
    }

    _selectResult(result) {
        const parts = [result.name];
        if (result.admin1 && result.admin1 !== result.name)
            parts.push(result.admin1);
        const label = parts.filter(Boolean).join(', ');

        this._settings.set_string('weather-place', label);
        this._settings.set_double('weather-latitude', result.latitude);
        this._settings.set_double('weather-longitude', result.longitude);
        this._settings.set_boolean('weather-custom-location', true);
        this._menu.close();
    }

    _selectAuto() {
        if (!this._settings.get_boolean('weather-custom-location') &&
            this._menu?.isOpen) {
            this._menu.close();
            return;
        }
        this._settings.set_boolean('weather-custom-location', false);
        this._menu.close();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
        this._session?.abort();
        this._session = null;

        if (this._menu) {
            this._manager?.removeMenu(this._menu);
            this._menu.destroy();
            this._menu = null;
        }
        this._manager = null;
        this._content = null;
        this._entry = null;
        this._hintLabel = null;
        this._resultsBox = null;
        this._autoButton = null;
        this._autoIcon = null;
        this._autoLabel = null;
        this._currentIcon = null;
        this._currentTemp = null;
        this._currentDesc = null;
        this._currentPlace = null;
        this._updatedLabel = null;
        this._statusLabel = null;
        this._forecastLabel = null;
        this._metrics = null;
        this._sourceActor = null;
        this._settings = null;
        this._monitor = null;
    }
}
