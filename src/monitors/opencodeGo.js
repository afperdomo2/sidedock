import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup';

const USAGE_URL = 'https://opencode.ai/inference/go/v1/usage';
const REFRESH_INTERVAL_SECONDS = 5 * 60;
const HTTP_TIMEOUT_SECONDS = 10;
const CLI_TIMEOUT_SECONDS = 8;
const CLI_FLAGS = Gio.SubprocessFlags.STDOUT_PIPE |
    Gio.SubprocessFlags.STDERR_SILENCE;

function emptyMeters() {
    return {rolling: null, weekly: null, monthly: null};
}

function parseMeter(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const percent = Number(raw.percent);
    if (!Number.isFinite(percent))
        return null;
    return {
        status: typeof raw.status === 'string' ? raw.status : 'ok',
        percent: Math.min(100, Math.max(0, percent)),
        resetsAt: typeof raw.resetsAt === 'string' ? raw.resetsAt : null,
    };
}

function historyPath() {
    return GLib.build_filenamev([
        GLib.get_user_cache_dir(), 'sidedock', 'opencode-usage-history.json',
    ]);
}

function readHistory() {
    try {
        const [ok, bytes] = GLib.file_get_contents(historyPath());
        if (!ok)
            return [];
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        if (!Array.isArray(parsed))
            return [];
        return parsed
            .filter(item => item && typeof item.at === 'number' &&
                typeof item.percent === 'number' && Number.isFinite(item.percent))
            .slice(-96)
            .map(item => ({
                at: item.at,
                percent: Math.min(100, Math.max(0, item.percent)),
            }));
    } catch {
        return [];
    }
}

function writeHistory(history) {
    try {
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'sidedock']);
        GLib.mkdir_with_parents(dir, 0o755);
        GLib.file_set_contents(historyPath(), new TextEncoder().encode(
            JSON.stringify(history)));
    } catch {
        // History is best effort; failures must not affect usage updates.
    }
}

function findOpencodeCli() {
    const inPath = GLib.find_program_in_path('opencode');
    if (inPath)
        return inPath;
    const home = GLib.get_home_dir();
    const candidates = [
        GLib.build_filenamev([home, '.opencode', 'bin', 'opencode']),
        GLib.build_filenamev([home, '.local', 'bin', 'opencode']),
        '/usr/local/bin/opencode',
        '/usr/bin/opencode',
    ];
    for (const candidate of candidates) {
        if (GLib.file_test(candidate, GLib.FileTest.IS_EXECUTABLE))
            return candidate;
    }
    return null;
}

/**
 * Polls OpenCode Go usage meters. The credential is resolved from the
 * environment or from the local OpenCode CLI (in memory only) and is never
 * stored in GSettings, written to disk or logged.
 */
export class OpenCodeGoMonitor {
    constructor(onUpdate, intervalSeconds = REFRESH_INTERVAL_SECONDS) {
        this._onUpdate = onUpdate;
        this._destroyed = false;
        this._refreshing = false;
        this._refreshPending = false;
        this._interval = Math.max(30, Number(intervalSeconds) || REFRESH_INTERVAL_SECONDS);
        this._cancellable = new Gio.Cancellable();
        this._session = new Soup.Session();
        this._session.set_timeout(HTTP_TIMEOUT_SECONDS);
        this._apiKey = null;
        this._history = readHistory();
        this._state = {
            available: false,
            error: null,
            meters: emptyMeters(),
            updatedAt: 0,
            history: [...this._history],
        };

        this._startTimer();
        this.refresh();
    }

    _startTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, this._interval,
            () => {
                if (this._destroyed) {
                    this._timerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
    }

    setInterval(seconds) {
        const value = Math.max(30, Number(seconds) || REFRESH_INTERVAL_SECONDS);
        if (value === this._interval)
            return;
        this._interval = value;
        if (!this._destroyed)
            this._startTimer();
    }

    get state() {
        return this._state;
    }

    _emit() {
        if (!this._destroyed)
            this._onUpdate?.(this._state);
    }

    _resolveKeyFromEnv() {
        for (const name of ['OPENCODE_API_KEY', 'OPENCODE_GO_API_KEY']) {
            const value = GLib.getenv(name);
            if (typeof value === 'string' && value.trim())
                return value.trim();
        }
        return null;
    }

    _loadCliKey() {
        return new Promise(resolve => {
            if (this._destroyed) {
                resolve(null);
                return;
            }
            const cli = findOpencodeCli();
            if (!cli) {
                resolve(null);
                return;
            }
            let proc;
            try {
                proc = Gio.Subprocess.new([cli, 'auth', 'export'], CLI_FLAGS);
            } catch {
                resolve(null);
                return;
            }

            let timerId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT, CLI_TIMEOUT_SECONDS,
                () => {
                    timerId = 0;
                    try {
                        proc.force_exit();
                    } catch {
                        // The process may have just exited.
                    }
                    return GLib.SOURCE_REMOVE;
                });

            proc.communicate_utf8_async(null, this._cancellable, (source, res) => {
                if (timerId) {
                    GLib.source_remove(timerId);
                    timerId = 0;
                }
                try {
                    const [, stdout] = source.communicate_utf8_finish(res);
                    if (!source.get_successful()) {
                        resolve(null);
                        return;
                    }
                    const data = JSON.parse(stdout ?? '[]');
                    const entries = Array.isArray(data) ? data : [];
                    const entry = entries.find(item =>
                        item && item.active !== false &&
                        item.integrationID === 'opencode-go' &&
                        item.value && item.value.type === 'key' &&
                        typeof item.value.key === 'string' &&
                        item.value.key.trim());
                    resolve(entry ? entry.value.key.trim() : null);
                } catch {
                    resolve(null);
                }
            });
        });
    }

    async _resolveKey() {
        const fromEnv = this._resolveKeyFromEnv();
        if (fromEnv)
            return fromEnv;
        return this._loadCliKey();
    }

    _fetchUsage(key) {
        return new Promise((resolve, reject) => {
            if (this._destroyed) {
                reject({status: 0});
                return;
            }
            let message;
            try {
                message = Soup.Message.new('GET', USAGE_URL);
            } catch {
                message = null;
            }
            if (!message) {
                reject({status: 0});
                return;
            }
            const headers = message.get_request_headers();
            headers.append('Authorization', `Bearer ${key}`);
            headers.append('Accept', 'application/json');
            headers.append('User-Agent', 'Sidedock-GNOME-Extension/1.0');

            this._session.send_and_read_async(
                message, GLib.PRIORITY_DEFAULT, this._cancellable,
                (session, res) => {
                    const status = message.get_status();
                    if (status < 200 || status >= 300) {
                        reject({status});
                        return;
                    }
                    let data;
                    try {
                        const bytes = session.send_and_read_finish(res);
                        if (!bytes) {
                            reject({status: 0, code: 'invalid-response'});
                            return;
                        }
                        data = JSON.parse(new TextDecoder().decode(bytes.get_data()));
                    } catch {
                        reject({status: 0, code: 'invalid-response'});
                        return;
                    }
                    const usage = data?.usage;
                    if (!usage || typeof usage !== 'object') {
                        reject({status: 0, code: 'invalid-response'});
                        return;
                    }
                    const meters = {
                        rolling: parseMeter(usage.rolling),
                        weekly: parseMeter(usage.weekly),
                        monthly: parseMeter(usage.monthly),
                    };
                    if (!meters.rolling && !meters.weekly && !meters.monthly) {
                        reject({status: 0, code: 'invalid-response'});
                        return;
                    }
                    resolve(meters);
                });
        });
    }

    _setError(error) {
        this._state = {...this._state, error};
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
            let key = this._apiKey;
            if (!key) {
                key = await this._resolveKey();
                if (this._destroyed)
                    return;
                if (!key) {
                    this._setError('no-credentials');
                    return;
                }
                this._apiKey = key;
            }

            try {
                const meters = await this._fetchUsage(key);
                if (this._destroyed)
                    return;
                const now = Date.now();
                const monthlyPercent = meters.monthly ? meters.monthly.percent : null;
                if (monthlyPercent !== null) {
                    const last = this._history[this._history.length - 1];
                    if (!last || now - last.at >= 60000 ||
                        last.percent !== monthlyPercent) {
                        this._history.push({at: now, percent: monthlyPercent});
                        if (this._history.length > 96)
                            this._history.splice(0, this._history.length - 96);
                        writeHistory(this._history);
                    }
                }
                this._state = {
                    available: true,
                    error: null,
                    meters,
                    updatedAt: now,
                    history: [...this._history],
                };
            } catch (err) {
                if (this._destroyed)
                    return;
                const status = Number(err?.status) || 0;
                let error = 'network';
                if (status === 401)
                    error = 'unauthorized';
                else if (status === 403)
                    error = 'forbidden';
                else if (status === 429)
                    error = 'http-429';
                else if (status >= 500)
                    error = 'server';
                else if (status >= 400)
                    error = 'http';
                else if (err?.code === 'invalid-response')
                    error = 'invalid-response';
                if (status === 401 || status === 403)
                    this._apiKey = null;
                this._setError(error);
            }
        } finally {
            this._refreshing = false;
            if (!this._destroyed) {
                this._emit();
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
        this._apiKey = null;
        this._state = null;
        this._onUpdate = null;
    }
}
