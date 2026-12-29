import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {parseSsOutput} from '../lib/ports.js';
import {isProtectedProcess} from '../lib/processes.js';

const REFRESH_INTERVAL_SECONDS = 5;
const KILL_RECHECK_MS = 700;

function resolveProgram(name, fallback) {
    return GLib.find_program_in_path(name) ?? fallback;
}

function readSelfPid() {
    try {
        const [ok, bytes] = GLib.file_get_contents('/proc/self/stat');
        if (!ok)
            return null;
        const text = new TextDecoder().decode(bytes);
        const pid = Number(text.split(' ')[0]);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
        return null;
    }
}

/**
 * Asynchronous monitor of listening TCP ports. Uses `ss` through
 * Gio.Subprocess so nothing blocks the GNOME Shell main loop.
 */
export class PortMonitor {
    constructor(onUpdate, getDockerPorts = null, intervalSeconds = REFRESH_INTERVAL_SECONDS) {
        this._onUpdate = onUpdate;
        this._getDockerPorts = getDockerPorts;
        this._destroyed = false;
        this._refreshing = false;
        this._refreshPending = false;
        this._interval = Math.max(2, Number(intervalSeconds) || REFRESH_INTERVAL_SECONDS);
        this._cancellable = new Gio.Cancellable();
        this._timers = new Set();
        this._selfPid = readSelfPid();
        this._ssBin = resolveProgram('ss', '/usr/bin/ss');
        this._killBin = resolveProgram('kill', '/bin/kill');
        this._state = {available: false, ports: [], count: 0, devCount: 0};

        this._startTimer();
        this.refresh();
    }

    _startTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, this._interval, () => {
                if (this._destroyed) {
                    this._timerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
    }

    setInterval(seconds) {
        const value = Math.max(2, Number(seconds) || REFRESH_INTERVAL_SECONDS);
        if (value === this._interval)
            return;
        this._interval = value;
        if (!this._destroyed)
            this._startTimer();
    }

    get state() {
        return this._state;
    }

    _capture(argv) {
        return new Promise((resolve, reject) => {
            if (this._destroyed) {
                reject(new Error('Port monitor destroyed'));
                return;
            }
            let proc;
            try {
                proc = Gio.Subprocess.new(argv,
                    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            } catch (e) {
                reject(e);
                return;
            }
            proc.communicate_utf8_async(null, this._cancellable, (source, res) => {
                try {
                    const [, stdout, stderr] = source.communicate_utf8_finish(res);
                    if (!source.get_successful()) {
                        reject(new Error((stderr ?? '').trim() || 'command failed'));
                        return;
                    }
                    resolve(stdout ?? '');
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    _isProtectedPid(pidInfo) {
        if (!pidInfo || !Number.isInteger(pidInfo.pid) || pidInfo.pid <= 1)
            return true;
        if (this._selfPid && pidInfo.pid === this._selfPid)
            return true;
        return isProtectedProcess(pidInfo.pid, pidInfo.name);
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
            const output = await this._capture([this._ssBin, '-ltnpH']);
            if (this._destroyed)
                return;

            const ports = parseSsOutput(output);
            const dockerPorts = this._getDockerPorts?.();
            for (const entry of ports) {
                const docker = dockerPorts instanceof Map
                    ? dockerPorts.get(entry.port)
                    : null;
                if (docker) {
                    entry.docker = docker;
                    entry.dev = true;
                }
                entry.pids = entry.pids.map(info => ({
                    pid: info.pid,
                    name: info.name,
                    protected: this._isProtectedPid(info),
                }));
                entry.killablePids = entry.pids
                    .filter(info => !info.protected)
                    .map(info => info.pid);
                entry.locked = entry.pids.length === 0;
                entry.protectedOnly = entry.pids.length > 0 &&
                    entry.killablePids.length === 0;
            }
            ports.sort((a, b) => {
                if (a.dev !== b.dev)
                    return a.dev ? -1 : 1;
                return a.port - b.port;
            });

            this._state = {
                available: true,
                ports,
                count: ports.length,
                devCount: ports.filter(entry => entry.dev).length,
            };
        } catch {
            if (this._destroyed)
                return;
            this._state = {available: false, ports: [], count: 0, devCount: 0};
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

    _scheduleRefresh(delayMs) {
        if (this._destroyed)
            return;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._timers.delete(id);
            if (!this._destroyed)
                this.refresh();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
    }

    /**
     * Sends TERM or KILL to PIDs that are still known as killable listeners.
     * Anything not present in the current scan is ignored for safety.
     */
    async killPids(pids, signal = 'TERM') {
        if (this._destroyed)
            return;
        if (signal !== 'TERM' && signal !== 'KILL')
            return;

        const allowed = new Set();
        for (const entry of this._state.ports) {
            for (const pid of entry.killablePids)
                allowed.add(pid);
        }
        const targets = [...new Set(pids ?? [])].filter(pid => allowed.has(pid));

        for (const pid of targets) {
            try {
                await this._capture([this._killBin, `-${signal}`, String(pid)]);
            } catch {
                // The process may have exited in the meantime.
            }
        }
        this._scheduleRefresh(KILL_RECHECK_MS);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers.clear();
        this._cancellable.cancel();
        this._cancellable = null;
        this._onUpdate = null;
        this._getDockerPorts = null;
    }
}
