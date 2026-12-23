import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';

const LOCATION_URL = 'https://ipwho.is/';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast' +
    '?latitude={lat}&longitude={lon}' +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,' +
    'weather_code,wind_speed_10m,is_day&timezone=auto';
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
    description: '',
    iconName: 'weather-cloudy-symbolic',
};

function describeWeather(code, isDay) {
    const night = isDay === 0;
    if (code === 0)
        return {
            description: 'Despejado',
            iconName: night ? 'weather-clear-night-symbolic' : 'weather-clear-symbolic',
        };
    if (code === 1)
        return {
            description: 'Mayormente despejado',
            iconName: night ? 'weather-few-clouds-night-symbolic' : 'weather-few-clouds-symbolic',
        };
    if (code === 2)
        return {
            description: 'Parcialmente nublado',
            iconName: night ? 'weather-few-clouds-night-symbolic' : 'weather-few-clouds-symbolic',
        };
    if (code === 3)
        return {description: 'Nublado', iconName: 'weather-overcast-symbolic'};
    if (code === 45 || code === 48)
        return {description: 'Niebla', iconName: 'weather-fog-symbolic'};
    if (code >= 51 && code <= 57)
        return {description: 'Llovizna', iconName: 'weather-showers-scattered-symbolic'};
    if (code >= 61 && code <= 67)
        return {description: 'Lluvia', iconName: 'weather-showers-symbolic'};
    if (code >= 71 && code <= 77)
        return {description: 'Nieve', iconName: 'weather-snow-symbolic'};
    if (code >= 80 && code <= 82)
        return {description: 'Chubascos', iconName: 'weather-showers-symbolic'};
    if (code === 85 || code === 86)
        return {description: 'Chubascos de nieve', iconName: 'weather-snow-symbolic'};
    if (code === 95 || code === 96 || code === 99)
        return {description: 'Tormenta', iconName: 'weather-storm-symbolic'};
    return {description: 'Clima', iconName: 'weather-cloudy-symbolic'};
}

function locationCachePath() {
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'rincon', 'weather-location.json']);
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
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'rincon']);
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
    constructor(onUpdate) {
        this._onUpdate = onUpdate;
        this._destroyed = false;
        this._refreshing = false;
        this._refreshPending = false;
        this._cancellable = new Gio.Cancellable();
        this._session = new Soup.Session();
        this._session.set_timeout(HTTP_TIMEOUT_SECONDS);
        this._location = readCachedLocation();
        this._state = {...INITIAL_STATE};

        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            REFRESH_INTERVAL_SECONDS,
            () => {
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
        this.refresh();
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
        if (this._location)
            return this._location;

        const data = await this._fetchJson(LOCATION_URL);
        if (!data || data.success === false ||
            typeof data.latitude !== 'number' || typeof data.longitude !== 'number')
            throw new Error('No se pudo obtener la ubicación');

        const location = {
            latitude: data.latitude,
            longitude: data.longitude,
            city: typeof data.city === 'string' ? data.city : '',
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
            const url = FORECAST_URL
                .replace('{lat}', String(location.latitude))
                .replace('{lon}', String(location.longitude));
            const data = await this._fetchJson(url);
            if (this._destroyed)
                return;
            const current = data?.current;
            if (!current || typeof current.temperature_2m !== 'number')
                throw new Error('Respuesta de clima inválida');

            const code = Number(current.weather_code);
            const isDay = Number(current.is_day);
            const {description, iconName} = describeWeather(code, isDay);
            this._state = {
                available: true,
                city: location.city || '',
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
                description,
                iconName,
            };
        } catch {
            if (this._destroyed)
                return;
            if (this._state.available) {
                // Keep the last known reading so the bar does not flicker when
                // the network blips; the next timer tick will retry.
                this._state = {...this._state};
            } else {
                this._state = {...INITIAL_STATE};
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
        this._cancellable.cancel();
        this._session?.abort();
        this._session = null;
        this._onUpdate = null;
        this._location = null;
    }
}
