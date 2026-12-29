import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const REFRESH_INTERVAL_SECONDS = 5;
const KILL_RECHECK_MS = 700;

/**
 * Common development ports. `web` marks listeners that make sense to open in
 * a browser; databases and brokers are not web services.
 */
const KNOWN_PORTS = {
    3000: {label: 'Next.js / Node', web: true},
    3001: {label: 'Next.js / Node', web: true},
    3333: {label: 'Dev server', web: true},
    4000: {label: 'Dev server', web: true},
    4200: {label: 'Angular', web: true},
    4321: {label: 'Astro', web: true},
    5000: {label: 'Flask / Dev server', web: true},
    5001: {label: 'Dev server', web: true},
    5173: {label: 'Vite', web: true},
    5174: {label: 'Vite', web: true},
    6006: {label: 'TensorBoard', web: true},
    7860: {label: 'Gradio', web: true},
    8000: {label: 'Django / FastAPI', web: true},
    8080: {label: 'HTTP alternativo', web: true},
    8081: {label: 'HTTP alternativo', web: true},
    8443: {label: 'HTTPS alternativo', web: true},
    8888: {label: 'Jupyter', web: true},
    9000: {label: 'PHP-FPM / Dev server', web: true},
    9090: {label: 'Prometheus', web: true},
    9229: {label: 'Node inspector', web: false},
    11434: {label: 'Ollama', web: true},
    15672: {label: 'RabbitMQ', web: true},
    2375: {label: 'Docker API', web: false},
    2376: {label: 'Docker API TLS', web: false},
    5432: {label: 'PostgreSQL', web: false},
    5433: {label: 'PostgreSQL', web: false},
    3306: {label: 'MySQL / MariaDB', web: false},
    33060: {label: 'MySQL X', web: false},
    6379: {label: 'Redis', web: false},
    6380: {label: 'Redis', web: false},
    11211: {label: 'Memcached', web: false},
    27017: {label: 'MongoDB', web: false},
    27018: {label: 'MongoDB', web: false},
    5672: {label: 'RabbitMQ', web: false},
    15692: {label: 'RabbitMQ metrics', web: true},
    9092: {label: 'Kafka', web: false},
    2181: {label: 'ZooKeeper', web: false},
    9200: {label: 'Elasticsearch', web: true},
    9300: {label: 'Elasticsearch', web: false},
    1433: {label: 'SQL Server', web: false},
    1521: {label: 'Oracle', web: false},
    5984: {label: 'CouchDB', web: true},
    7474: {label: 'Neo4j', web: true},
    7687: {label: 'Neo4j Bolt', web: false},
};

const DEV_PROCESS_RE = new RegExp(
    '^(node|npm|npx|pnpm|yarn|bun|deno|vite|next|python|uvicorn|gunicorn|' +
    'flask|django|java|javaw|go|php|ruby|puma|rails|cargo|dotnet|ollama|' +
    'postgres|postmaster|mysqld|mariadbd|redis-server|mongod|docker-proxy|' +
    'rootlesskit|containerd|kubectl|k3s|minikube|grafana|prometheus|' +
    'jupyter|streamlit|gradio|ngrok|cloudflared)',
    'i');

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

function addressInfo(raw) {
    let address = String(raw ?? '').trim();
    if (address.startsWith('[') && address.endsWith(']'))
        address = address.slice(1, -1);
    const zone = address.indexOf('%');
    if (zone !== -1)
        address = address.slice(0, zone);

    if (address === '*' || address === '0.0.0.0' || address === '::') {
        return {kind: 'any', host: 'localhost', label: 'todas'};
    }
    if (address === '::1' || address.startsWith('127.'))
        return {kind: 'local', host: 'localhost', label: 'local'};

    const isIpv6 = address.includes(':');
    return {
        kind: 'custom',
        host: isIpv6 ? `[${address}]` : address,
        label: address,
    };
}

function pickBind(addresses) {
    if (addresses.some(item => item.kind === 'any'))
        return {bind: 'todas', host: 'localhost'};
    const custom = addresses.find(item => item.kind === 'custom');
    if (custom)
        return {bind: custom.label, host: custom.host};
    return {bind: 'local', host: 'localhost'};
}

/**
 * Parses the output of `ss -ltnpH` into one entry per listening port.
 * IPv4/IPv6 duplicates of the same port are merged.
 */
export function parseSsOutput(output) {
    const byPort = new Map();
    const pidPattern = /"([^"]*)",pid=(\d+)/g;

    for (const rawLine of String(output ?? '').split('\n')) {
        const line = rawLine.trim();
        if (!line)
            continue;
        const parts = line.split(/\s+/);
        if (parts.length < 5)
            continue;

        const local = parts[3];
        const colon = local.lastIndexOf(':');
        if (colon <= 0)
            continue;
        const port = Number(local.slice(colon + 1));
        if (!Number.isInteger(port) || port <= 0 || port > 65535)
            continue;

        let entry = byPort.get(port);
        if (!entry) {
            entry = {port, addresses: new Map(), pids: new Map()};
            byPort.set(port, entry);
        }

        const info = addressInfo(local.slice(0, colon));
        entry.addresses.set(info.label, info);

        const processField = parts.slice(5).join(' ');
        let match;
        pidPattern.lastIndex = 0;
        while ((match = pidPattern.exec(processField)) !== null) {
            const pid = Number(match[2]);
            if (Number.isInteger(pid) && pid > 0)
                entry.pids.set(pid, match[1] || '?');
        }
    }

    const ports = [];
    for (const entry of byPort.values()) {
        const addresses = [...entry.addresses.values()];
        const {bind, host} = pickBind(addresses);
        const pids = [...entry.pids.entries()]
            .map(([pid, name]) => ({pid, name}))
            .sort((a, b) => a.pid - b.pid);
        const processName = pids[0]?.name ?? '';
        const known = KNOWN_PORTS[entry.port] ?? null;
        ports.push({
            port: entry.port,
            bind,
            url: `http://${host}:${entry.port}`,
            pids,
            process: processName,
            service: known?.label ?? '',
            web: known ? known.web : true,
            docker: null,
            dev: Boolean(known) || DEV_PROCESS_RE.test(processName),
            killablePids: [],
            locked: pids.length === 0,
            protectedOnly: false,
        });
    }

    return ports.sort((a, b) => (a.port - b.port));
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
        const name = (pidInfo.name ?? '').toLowerCase();
        if (PROTECTED_PROCESSES.has(name))
            return true;
        return name.startsWith('gnome-shell') || name.startsWith('gsd-');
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
