import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const UPDATE_INTERVAL_SECONDS = 2;
const PROCESS_INTERVAL_SECONDS = 5;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const PS_BIN = GLib.find_program_in_path('ps') ?? '/usr/bin/ps';
const KILL_BIN = GLib.find_program_in_path('kill') ?? '/bin/kill';

const PROTECTED_PROCESSES = new Set([
    'systemd',
    'systemd-resolve',
    'systemd-timesyn',
    'dbus-daemon',
    'dbus-broker',
    'pipewire',
    'pipewire-pulse',
    'wireplumber',
    'xwayland',
    'gnome-session-b',
    'gnome-session-binary',
    'gnome-shell',
    'gdm',
    'sshd',
]);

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

function isProtectedProcess(pid, name) {
    if (!Number.isInteger(pid) || pid <= 1)
        return true;
    const lower = String(name ?? '').toLowerCase();
    if (PROTECTED_PROCESSES.has(lower))
        return true;
    return lower.startsWith('gnome-shell') || lower.startsWith('gsd-');
}

/**
 * Periodically reads CPU usage and memory usage from /proc using
 * asynchronous GIO reads. Never performs blocking file I/O on the
 * Shell thread.
 */
export class StatsMonitor {
    constructor(onStats, intervalSeconds = UPDATE_INTERVAL_SECONDS) {
        this._onStats = onStats;
        this._destroyed = false;
        this._cancellable = new Gio.Cancellable();
        this._timerId = 0;
        this._processTimerId = 0;
        this._interval = Math.max(1, Number(intervalSeconds) || UPDATE_INTERVAL_SECONDS);
        this._statFile = Gio.File.new_for_path('/proc/stat');
        this._meminfoFile = Gio.File.new_for_path('/proc/meminfo');
        this._loadFile = Gio.File.new_for_path('/proc/loadavg');
        this._diskFile = Gio.File.new_for_path('/');
        this._diskQuery = false;
        this._processQuery = false;
        this._selfPid = readSelfPid();
        this._prevCpu = null;
        this._cpuPercent = null;
        this._cpuCores = typeof GLib.get_num_processors === 'function'
            ? GLib.get_num_processors()
            : 0;
        this._memoryText = '--';
        this._memoryPercent = 0;
        this._memoryUsed = 0;
        this._memoryTotal = 0;
        this._memoryFree = 0;
        this._swapText = '--';
        this._swapPercent = 0;
        this._swapUsed = 0;
        this._swapTotal = 0;
        this._swapFree = 0;
        this._diskText = '--';
        this._diskPercent = 0;
        this._diskDetail = '';
        this._diskUsed = 0;
        this._diskTotal = 0;
        this._diskFree = 0;
        this._loadAverage = [0, 0, 0];
        this._topCpu = [];
        this._topMem = [];

        this._tick();
        this._startTimer();
        this._refreshProcesses();
        this._processTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, PROCESS_INTERVAL_SECONDS,
            () => {
                if (this._destroyed) {
                    this._processTimerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._refreshProcesses();
                return GLib.SOURCE_CONTINUE;
            });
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
                this._tick();
                return GLib.SOURCE_CONTINUE;
            });
    }

    setInterval(seconds) {
        const value = Math.max(1, Number(seconds) || UPDATE_INTERVAL_SECONDS);
        if (value === this._interval)
            return;
        this._interval = value;
        if (!this._destroyed)
            this._startTimer();
    }

    get state() {
        return {
            cpuPercent: this._cpuPercent,
            cpuCores: this._cpuCores,
            memoryText: this._memoryText,
            memoryPercent: this._memoryPercent,
            memoryUsed: this._memoryUsed,
            memoryTotal: this._memoryTotal,
            memoryFree: this._memoryFree,
            swapText: this._swapText,
            swapPercent: this._swapPercent,
            swapUsed: this._swapUsed,
            swapTotal: this._swapTotal,
            swapFree: this._swapFree,
            diskText: this._diskText,
            diskPercent: this._diskPercent,
            diskDetail: this._diskDetail,
            diskUsed: this._diskUsed,
            diskTotal: this._diskTotal,
            diskFree: this._diskFree,
            loadAverage: [...this._loadAverage],
            topCpu: this._topCpu.map(entry => ({...entry})),
            topMem: this._topMem.map(entry => ({...entry})),
        };
    }

    _tick() {
        if (this._destroyed)
            return;

        this._readText(this._statFile, text => this._onStat(text));
        this._readText(this._meminfoFile, text => this._onMeminfo(text));
        this._readText(this._loadFile, text => this._onLoadavg(text));
        this._readDiskInfo();
    }

    _onLoadavg(text) {
        const values = String(text ?? '').trim().split(/\s+/).slice(0, 3).map(Number);
        if (values.length === 3 && values.every(Number.isFinite)) {
            this._loadAverage = values;
            this._notify();
        }
    }

    _refreshProcesses() {
        if (this._destroyed || this._processQuery)
            return;
        this._processQuery = true;

        let proc;
        try {
            proc = Gio.Subprocess.new(
                [PS_BIN, '-eo', 'pid=,comm=,pcpu=,rss=,user='],
                Gio.SubprocessFlags.STDOUT_PIPE |
                Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            this._processQuery = false;
            return;
        }

        proc.communicate_utf8_async(null, this._cancellable, (source, res) => {
            this._processQuery = false;
            try {
                const [ok, stdout] = source.communicate_utf8_finish(res);
                if (this._destroyed || !ok)
                    return;
                const currentUser = GLib.get_user_name();
                const entries = [];
                for (const rawLine of String(stdout ?? '').split('\n')) {
                    const line = rawLine.trim();
                    if (!line)
                        continue;
                    const match = line.match(
                        /^(\d+)\s+(.+?)\s+([0-9.,]+)\s+(\d+)\s+(\S+)$/);
                    if (!match)
                        continue;
                    const pid = Number(match[1]);
                    if (!Number.isInteger(pid) || pid <= 1 ||
                        pid === this._selfPid)
                        continue;
                    const name = match[2];
                    if (name === 'ps' || name === 'kill')
                        continue;
                    const cpu = Number(match[3].replace(',', '.'));
                    const rss = Number(match[4]);
                    const user = match[5];
                    const killable = user === currentUser &&
                        !isProtectedProcess(pid, name);
                    entries.push({
                        pid,
                        name,
                        cpu: Number.isFinite(cpu) ? cpu : 0,
                        memBytes: (Number.isFinite(rss) ? rss : 0) * 1024,
                        user,
                        killable,
                    });
                }
                entries.sort((a, b) => b.cpu - a.cpu || b.memBytes - a.memBytes);
                this._topCpu = entries.slice(0, 3);
                entries.sort((a, b) => b.memBytes - a.memBytes || b.cpu - a.cpu);
                this._topMem = entries.slice(0, 3);
                this._notify();
            } catch {
                // Keep previous process lists on read errors.
            }
        });
    }

    refreshProcesses() {
        this._refreshProcesses();
    }

    killProcess(pid) {
        if (this._destroyed || !Number.isInteger(pid))
            return false;
        const entry = [...this._topCpu, ...this._topMem]
            .find(item => item.pid === pid);
        if (!entry || !entry.killable)
            return false;
        try {
            Gio.Subprocess.new(
                [KILL_BIN, '-TERM', String(pid)],
                Gio.SubprocessFlags.STDOUT_SILENCE |
                Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            return false;
        }
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            if (!this._destroyed) {
                this._refreshProcesses();
                this._notify();
            }
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    _readDiskInfo() {
        if (this._destroyed || this._diskQuery)
            return;
        this._diskQuery = true;
        this._diskFile.query_filesystem_info_async(
            'filesystem::size,filesystem::free,filesystem::used',
            GLib.PRIORITY_DEFAULT,
            this._cancellable,
            (source, res) => {
                this._diskQuery = false;
                if (this._destroyed)
                    return;
                try {
                    const info = source.query_filesystem_info_finish(res);
                    const total = info.get_attribute_uint64('filesystem::size');
                    const free = info.get_attribute_uint64('filesystem::free');
                    const usedAttr = info.get_attribute_uint64('filesystem::used');
                    if (total <= 0)
                        return;
                    const used = usedAttr > 0 ? Math.min(total, usedAttr) : Math.max(0, total - free);
                    this._diskUsed = used;
                    this._diskTotal = total;
                    this._diskFree = Math.max(0, total - used);
                    this._diskPercent = (used / total) * 100;
                    this._diskText = `${Math.round(this._diskPercent)}%`;
                    this._diskDetail = `${formatMemory(used)} de ${formatMemory(total)}`;
                    this._notify();
                } catch (e) {
                    if (!this._destroyed && !this._cancellable.is_cancelled())
                        console.warn(`[sidedock] Failed to read disk usage: ${e.message}`);
                }
            });
    }

    _readText(file, callback) {
        file.load_contents_async(this._cancellable, (source, res) => {
            if (this._destroyed)
                return;

            try {
                const [ok, contents] = source.load_contents_finish(res);
                if (!ok)
                    return;
                const text = new TextDecoder('utf-8').decode(contents);
                if (!this._destroyed)
                    callback(text);
            } catch (e) {
                if (!this._destroyed)
                    console.warn(`[sidedock] Failed to read ${file.get_path()}: ${e.message}`);
            }
        });
    }

    _onStat(text) {
        const firstLine = text.slice(0, text.indexOf('\n'));
        const fields = firstLine.trim().split(/\s+/).slice(1).map(Number);
        if (fields.length < 4 || fields.some(Number.isNaN))
            return;

        // user nice system idle iowait irq softirq steal. guest/guest_nice are
        // already included in user/nice, so they are intentionally left out.
        const idle = fields[3] + (fields[4] ?? 0);
        const total = fields.slice(0, 8).reduce((sum, value) => sum + value, 0);

        if (this._prevCpu) {
            const totalDelta = total - this._prevCpu.total;
            const idleDelta = idle - this._prevCpu.idle;
            if (totalDelta > 0) {
                const usage = (1 - idleDelta / totalDelta) * 100;
                this._cpuPercent = Math.min(100, Math.max(0, usage));
            }
        }
        this._prevCpu = {idle, total};
        this._notify();
    }

    _onMeminfo(text) {
        let total = 0;
        let available = 0;
        let fallbackAvailable = 0;
        let swapTotal = 0;
        let swapFree = 0;

        for (const line of text.split('\n')) {
            const match = /^(\w+):\s+(\d+)/.exec(line);
            if (!match)
                continue;
            const value = Number(match[2]) * 1024;
            switch (match[1]) {
            case 'MemTotal':
                total = value;
                break;
            case 'MemAvailable':
                available = value;
                break;
            case 'MemFree':
            case 'Buffers':
            case 'Cached':
                fallbackAvailable += value;
                break;
            case 'SwapTotal':
                swapTotal = value;
                break;
            case 'SwapFree':
                swapFree = value;
                break;
            }
        }

        if (available === 0)
            available = fallbackAvailable;
        if (total <= 0)
            return;

        const used = Math.max(0, total - available);
        const swapUsed = Math.max(0, swapTotal - swapFree);
        this._memoryUsed = used;
        this._memoryTotal = total;
        this._memoryFree = Math.max(0, available);
        this._memoryText = formatMemory(used);
        this._memoryPercent = (used / total) * 100;
        this._swapUsed = swapUsed;
        this._swapTotal = swapTotal;
        this._swapFree = Math.max(0, swapTotal - swapUsed);
        this._swapText = formatMemory(swapUsed);
        this._swapPercent = swapTotal > 0 ? (swapUsed / swapTotal) * 100 : 0;
        this._notify();
    }

    _notify() {
        if (!this._destroyed)
            this._onStats?.(this.state);
    }

    destroy() {
        if (this._destroyed)
            return;

        this._destroyed = true;
        this._cancellable.cancel();

        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._processTimerId) {
            GLib.source_remove(this._processTimerId);
            this._processTimerId = 0;
        }

        this._onStats = null;
        this._prevCpu = null;
        this._statFile = null;
        this._meminfoFile = null;
        this._loadFile = null;
        this._diskFile = null;
    }
}

export function formatMemory(bytes) {
    if (bytes >= GIB)
        return `${(bytes / GIB).toFixed(1)} GB`;
    return `${Math.round(bytes / MIB)} MB`;
}
