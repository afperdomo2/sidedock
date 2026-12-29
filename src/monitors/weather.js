import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';

const LOCATION_URL = 'https://ipwho.is/';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast' +
    '?latitude={lat}&longitude={lon}' +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,' +
    'weather_code,wind_speed_10m,is_day' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&forecast_days=1&timezone=auto&temperature_unit={unit}&wind_speed_unit={wind}';
const REFRESH_INTERVAL_SECONDS = 10 * 60;
const LOCATION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const HTTP_TIMEOUT_SECONDS = 10;

const INITIAL_STATE = {
    available: false,
    city: '',
    temperature: null,
    apparentTemperature: null,
    humidity: null,
    windSpeed: null,
    tempMax: null,
    tempMin: null,
    precipProb: null,
    description: '',
    iconFile: 'cloudy.svg',
    isCustom: false,
    unit: 'celsius',
    updatedAt: 0,
    error: false,
};

function describeWeather(code, isDay) {
    const night = isDay === 0;
    if (code === 0)
        return {
            description: 'Despejado',
            iconFile: night ? 'clear-night.svg' : 'clear-day.svg',
        };
    if (code === 1)
        return {
            description: 'Despejado',
            iconFile: night ? 'clear-night.svg' : 'clear-day.svg',
        };
    if (code === 2)
        return {
            description: 'Parc. nublado',
            iconFile: night ? 'partly-cloudy-night.svg' : 'partly-cloudy-day.svg',
        };
    if (code === 3)
        return {description: 'Nublado', iconFile: 'overcast.svg'};
    if (code === 45 || code === 48)
        return {description: 'Niebla', iconFile: 'fog.svg'};
    if (code >= 51 && code <= 57)
        return {description: 'Llovizna', iconFile: 'drizzle.svg'};
    if (code >= 61 && code <= 67)
        return {description: 'Lluvia', iconFile: 'rain.svg'};
    if (code >= 71 && code <= 77)
        return {description: 'Nieve', iconFile: 'snow.svg'};
    if (code >= 80 && code <= 82)
        return {description: 'Chubascos', iconFile: 'rain.svg'};
    if (code === 85 || code === 86)
        return {description: 'Nieve', iconFile: 'snow.svg'};
    if (code === 95 || code === 96 || code === 99)
        return {description: 'Tormenta', iconFile: 'storm.svg'};
    return {description: 'Clima', iconFile: 'cloudy.svg'};
}

function locationCachePath() {
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'sidedock', 'weather-location.json']);
}

function readCachedLocation() {
    try {
        const path = locationCachePath();
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return null;
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        if (!parsed || typeof parsed.latitude !== 'number' ||
            typeof parsed.longitude !== 'number' || !parsed.savedAt)
            return null;
        if (Date.now() - parsed.savedAt > LOCATION_MAX_AGE_MS)
            return null;
        return parsed;
    } catch {
        return null;
    }
}

function writeCachedLocation(location) {
    try {
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'sidedock']);
        GLib.mkdir_with_parents(dir, 0o755);
        const payload = JSON.stringify({...location, savedAt: Date.now()});
        GLib.file_set_contents(locationCachePath(), new TextEncoder().encode(payload));
    } catch {
        // Caching is best-effort; the next refresh will simply look it up again.
    }
}

/**
 * Fetches the local weather from Open-Meteo (no API key). The approximate
 * location comes from an IP lookup cached on disk for a few hours.
 */
export class WeatherMonitor {
    constructor(settings, onUpdate) {
        this._settings = settings;
        this._onUpdate = onUpdate;
        this._destroyed = false;
        this._settingsSignalIds = [];
        this._settingsDebounceId = 0;
        this._refreshing = false;
        this._refreshPending = false;
        this._cancellable = new Gio.Cancellable();
        this._session = new Soup.Session();
        this._session.set_timeout(HTTP_TIMEOUT_SECONDS);
        this._location = readCachedLocation();
        this._state = {
            ...INITIAL_STATE,
            isCustom: settings.get_boolean('weather-custom-location'),
            unit: settings.get_string('weather-unit'),
        };

        for (const key of [
            'weather-custom-location',
            'weather-place',
            'weather-latitude',
            'weather-longitude',
            'weather-unit',
            'weather-interval',
        ]) {
            this._settingsSignalIds.push([this._settings, this._settings.connect(
                `changed::${key}`, () => this._onSettingsChanged())]);
        }

        this._startTimer();
        this.refresh();
    }

    _intervalSeconds() {
        const value = Number(this._settings?.get_int('weather-interval'));
        return Number.isFinite(value) && value >= 60 ? value : REFRESH_INTERVAL_SECONDS;
    }

    _startTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            this._intervalSeconds(),
            () => {
                if (this._destroyed) {
                    this._timerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _onSettingsChanged() {
        if (this._destroyed || this._settingsDebounceId)
            return;
        this._settingsDebounceId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, 150,
            () => {
                this._settingsDebounceId = 0;
                if (!this._destroyed) {
                    this._startTimer();
                    this.refresh();
                }
                return GLib.SOURCE_REMOVE;
            });
    }

    get state() {
        return this._state;
    }

    _fetchJson(url) {
        return new Promise((resolve, reject) => {
            if (this._destroyed) {
                reject(new Error('Weather monitor destroyed'));
                return;
            }
            const message = Soup.Message.new('GET', url);
            if (!message) {
                reject(new Error(`Invalid URL: ${url}`));
                return;
            }
            this._session.send_and_read_async(
                message,
                GLib.PRIORITY_DEFAULT,
                this._cancellable,
                (session, res) => {
                    if (this._destroyed) {
                        reject(new Error('Weather monitor destroyed'));
                        return;
                    }
                    try {
                        const status = message.get_status();
                        if (status < 200 || status >= 300) {
                            reject(new Error(`HTTP ${status}`));
                            return;
                        }
                        const bytes = session.send_and_read_finish(res);
                        if (!bytes) {
                            reject(new Error('Empty response'));
                            return;
                        }
                        resolve(JSON.parse(new TextDecoder().decode(bytes.get_data())));
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    async _resolveLocation() {
        if (this._settings.get_boolean('weather-custom-location')) {
            const latitude = this._settings.get_double('weather-latitude');
            const longitude = this._settings.get_double('weather-longitude');
            const place = this._settings.get_string('weather-place').trim();
            if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
                return {
                    latitude,
                    longitude,
                    city: place || 'Ubicación personalizada',
                };
            }
        }

        if (this._location)
            return this._location;

        const data = await this._fetchJson(LOCATION_URL);
        if (!data || data.success === false ||
            typeof data.latitude !== 'number' || typeof data.longitude !== 'number')
            throw new Error('No se pudo obtener la ubicación');

        const city = typeof data.city === 'string' ? data.city : '';
        const region = typeof data.region === 'string' ? data.region : '';
        const label = region && region !== city ? `${city}, ${region}` : city;
        const location = {
            latitude: data.latitude,
            longitude: data.longitude,
            city: label,
        };
        this._location = location;
        writeCachedLocation(location);
        return location;
    }

    async refresh() {
        if (this._destroyed)
            return;
        if (this._refreshing) {
            this._refreshPending = true;
            return;
        }

        this._refreshing = true;
        try {
            const location = await this._resolveLocation();
            if (this._destroyed)
                return;
            const unit = this._settings.get_string('weather-unit') === 'fahrenheit'
                ? 'fahrenheit'
                : 'celsius';
            const url = FORECAST_URL
                .replace('{lat}', String(location.latitude))
                .replace('{lon}', String(location.longitude))
                .replace('{unit}', unit)
                .replace('{wind}', unit === 'fahrenheit' ? 'mph' : 'kmh');
            const data = await this._fetchJson(url);
            if (this._destroyed)
                return;
            const current = data?.current;
            if (!current || typeof current.temperature_2m !== 'number')
                throw new Error('Respuesta de clima inválida');

            const code = Number(current.weather_code);
            const isDay = Number(current.is_day);
            const {description, iconFile} = describeWeather(code, isDay);
            const daily = data?.daily ?? {};
            const numberOrNull = value => typeof value === 'number' && Number.isFinite(value)
                ? value
                : null;
            const firstValue = key => {
                const values = daily[key];
                return Array.isArray(values) ? numberOrNull(values[0]) : null;
            };
            this._state = {
                available: true,
                city: location.city || '',
                isCustom: this._settings.get_boolean('weather-custom-location'),
                temperature: current.temperature_2m,
                apparentTemperature: typeof current.apparent_temperature === 'number'
                    ? current.apparent_temperature
                    : null,
                humidity: typeof current.relative_humidity_2m === 'number'
                    ? current.relative_humidity_2m
                    : null,
                windSpeed: typeof current.wind_speed_10m === 'number'
                    ? current.wind_speed_10m
                    : null,
                tempMax: firstValue('temperature_2m_max'),
                tempMin: firstValue('temperature_2m_min'),
                precipProb: firstValue('precipitation_probability_max'),
                description,
                iconFile,
                unit,
                updatedAt: Date.now(),
                error: false,
            };
        } catch {
            if (this._destroyed)
                return;
            if (this._state.available) {
                // Keep the last known reading so the bar does not flicker when
                // the network blips; the next timer tick will retry.
                this._state = {...this._state, error: true};
            } else {
                this._state = {
                    ...INITIAL_STATE,
                    isCustom: this._settings?.get_boolean('weather-custom-location') ?? false,
                    unit: this._settings?.get_string('weather-unit') ?? 'celsius',
                    error: true,
                };
            }
        } finally {
            this._refreshing = false;
            if (!this._destroyed) {
                this._onUpdate?.(this._state);
                if (this._refreshPending) {
                    this._refreshPending = false;
                    this.refresh();
                }
            }
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._settingsDebounceId) {
            GLib.source_remove(this._settingsDebounceId);
            this._settingsDebounceId = 0;
        }
        for (const [object, id] of this._settingsSignalIds) {
            try {
                object.disconnect(id);
            } catch {
                // The settings object may already be gone.
            }
        }
        this._settingsSignalIds = [];
        this._cancellable.cancel();
        this._session?.abort();
        this._session = null;
        this._onUpdate = null;
        this._location = null;
        this._settings = null;
    }
}
