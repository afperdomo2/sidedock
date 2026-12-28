import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const UPDATE_INTERVAL_SECONDS = 2;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

/**
 * Periodically reads CPU usage and memory usage from /proc using
 * asynchronous GIO reads. Never performs blocking file I/O on the Shell thread.
 */
export class StatsMonitor {
    constructor(onStats) {
        this._onStats = onStats;
        this._destroyed = false;
        this._cancellable = new Gio.Cancellable();
        this._timerId = 0;
        this._statFile = Gio.File.new_for_path('/proc/stat');
        this._meminfoFile = Gio.File.new_for_path('/proc/meminfo');
        this._diskFile = Gio.File.new_for_path('/');
        this._diskQuery = false;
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

        this._tick();
        this._timerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            UPDATE_INTERVAL_SECONDS,
            () => {
                this._tick();
                return GLib.SOURCE_CONTINUE;
            });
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
        };
    }

    _tick() {
        if (this._destroyed)
            return;

        this._readText(this._statFile, text => this._onStat(text));
        this._readText(this._meminfoFile, text => this._onMeminfo(text));
        this._readDiskInfo();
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
                        console.warn(`[rincon] Failed to read disk usage: ${e.message}`);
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
                    console.warn(`[rincon] Failed to read ${file.get_path()}: ${e.message}`);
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

        this._onStats = null;
        this._prevCpu = null;
        this._statFile = null;
        this._meminfoFile = null;
        this._diskFile = null;
    }
}

export function formatMemory(bytes) {
    if (bytes >= GIB)
        return `${(bytes / GIB).toFixed(1)} GB`;
    return `${Math.round(bytes / MIB)} MB`;
}
