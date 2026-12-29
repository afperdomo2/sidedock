import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SOCKET_PATH = '/var/run/docker.sock';
const REFRESH_INTERVAL_SECONDS = 10;
const DF_INTERVAL_MS = 60 * 1000;
const GIB = 1024 ** 3;

function sumBy(items, getter) {
    if (!Array.isArray(items))
        return 0;
    return items.reduce((sum, item) => sum + (Number(getter(item)) || 0), 0);
}

function usageTotal(usage) {
    if (usage && typeof usage.TotalSize === 'number')
        return usage.TotalSize;
    return null;
}

function computeDiskBreakdown(df) {
    const images = usageTotal(df.ImageUsage)
        ?? (typeof df.LayersSize === 'number' ? df.LayersSize : sumBy(df.Images, item => item.Size));
    const containers = usageTotal(df.ContainerUsage)
        ?? sumBy(df.Containers, item => item.SizeRw);
    const volumes = usageTotal(df.VolumeUsage)
        ?? sumBy(df.Volumes, item => item.UsageData?.Size);
    const buildCache = usageTotal(df.BuildCacheUsage)
        ?? sumBy(df.BuildCache, item => item.Size);
    return {
        images,
        containers,
        volumes,
        buildCache,
        total: images + containers + volumes + buildCache,
    };
}

const DURATION_UNITS = {
    second: ['segundo', 'segundos'],
    minute: ['minuto', 'minutos'],
    hour: ['hora', 'horas'],
    day: ['día', 'días'],
    week: ['semana', 'semanas'],
    month: ['mes', 'meses'],
    year: ['año', 'años'],
};

function translateDuration(raw) {
    const text = raw.trim().replace(/\s+ago$/i, '');
    if (!text)
        return '';
    if (/^less than a second$/i.test(text))
        return 'hace menos de un segundo';
    if (/^less than a minute$/i.test(text))
        return 'hace menos de un minuto';
    if (/^about a minute$/i.test(text) || /^a minute$/i.test(text))
        return 'hace aprox. 1 minuto';
    if (/^about an hour$/i.test(text) || /^an hour$/i.test(text))
        return 'hace aprox. 1 hora';

    const match = text.match(/^(\d+|a|an|about a|about an)\s+(second|minute|hour|day|week|month|year)s?$/i);
    if (!match)
        return `hace ${text}`;
    const amountRaw = match[1].toLowerCase();
    const amount = /^\d+$/.test(amountRaw) ? Number(amountRaw) : 1;
    const forms = DURATION_UNITS[match[2].toLowerCase()] ?? [match[2], `${match[2]}s`];
    const unit = amount === 1 ? forms[0] : forms[1];
    return `hace ${amount} ${unit}`;
}

function translateHealth(raw) {
    if (!raw)
        return '';
    if (/healthy/i.test(raw) && !/unhealthy/i.test(raw))
        return 'saludable';
    if (/unhealthy/i.test(raw))
        return 'no saludable';
    if (/health: starting/i.test(raw))
        return 'verificando salud';
    return raw.trim();
}

/**
 * Translates Docker's English `Status` string to Spanish and returns a tone
 * used by the popup for colors/icons.
 */
export function translateContainerStatus(status, state = '') {
    const raw = typeof status === 'string' ? status.trim() : '';
    const normalizedState = typeof state === 'string' ? state.toLowerCase() : '';

    if (/^up\s+/i.test(raw)) {
        const healthMatch = raw.match(/\((healthy|unhealthy|health: starting)\)\s*$/i);
        const health = healthMatch ? translateHealth(healthMatch[1]) : '';
        let rest = raw.replace(/^up\s+/i, '').replace(/\s*\((?:healthy|unhealthy|health: starting)\)\s*$/i, '');
        let paused = false;
        if (/\(paused\)\s*$/i.test(rest)) {
            paused = true;
            rest = rest.replace(/\s*\(paused\)\s*$/i, '');
        }
        const duration = translateDuration(rest);
        if (paused) {
            return {
                text: `${duration ? `En pausa ${duration}` : 'En pausa'}${health ? ` · ${health}` : ''}`,
                tone: 'paused',
            };
        }
        return {
            text: `${duration ? `En marcha ${duration}` : 'En marcha'}${health ? ` · ${health}` : ''}`,
            tone: 'running',
        };
    }

    const exited = raw.match(/^exited\s*(?:\((\d+)\))?\s*(.*)$/i);
    if (exited) {
        const code = exited[1] ? ` (código ${exited[1]})` : '';
        const duration = translateDuration(exited[2] ?? '');
        return {
            text: `Detenido${duration ? ` ${duration}` : ''}${code}`,
            tone: 'exited',
        };
    }

    if (/^created$/i.test(raw) || normalizedState === 'created')
        return {text: 'Creado', tone: 'created'};
    if (/^paused$/i.test(raw) || normalizedState === 'paused')
        return {text: 'En pausa', tone: 'paused'};
    if (/^restarting/i.test(raw) || normalizedState === 'restarting')
        return {text: 'Reiniciando…', tone: 'restarting'};
    if (/^dead$/i.test(raw) || normalizedState === 'dead')
        return {text: 'Terminado', tone: 'dead'};
    if (/^removal in progress/i.test(raw))
        return {text: 'Eliminando…', tone: 'restarting'};

    return {text: raw || normalizedState || 'Desconocido', tone: normalizedState || 'exited'};
}

function decodeDockerLogStream(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0)
        return '';
    let bodyStart = -1;
    for (let i = 0; i + 3 < bytes.length; i++) {
        if (bytes[i] === 13 && bytes[i + 1] === 10 &&
            bytes[i + 2] === 13 && bytes[i + 3] === 10) {
            bodyStart = i + 4;
            break;
        }
    }
    const body = bodyStart >= 0 ? bytes.subarray(bodyStart) : bytes;
    const chunks = [];
    let offset = 0;
    let framed = true;
    while (offset < body.length) {
        if (offset + 8 > body.length) {
            framed = false;
            break;
        }
        const type = body[offset];
        if ((type !== 0 && type !== 1 && type !== 2) ||
            body[offset + 1] !== 0 || body[offset + 2] !== 0 ||
            body[offset + 3] !== 0) {
            framed = false;
            break;
        }
        const size = ((body[offset + 4] << 24) |
            (body[offset + 5] << 16) |
            (body[offset + 6] << 8) |
            body[offset + 7]) >>> 0;
        if (offset + 8 + size > body.length) {
            framed = false;
            break;
        }
        chunks.push(body.subarray(offset + 8, offset + 8 + size));
        offset += 8 + size;
    }
    let output = body;
    if (framed && chunks.length) {
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        output = new Uint8Array(total);
        let pos = 0;
        for (const chunk of chunks) {
            output.set(chunk, pos);
            pos += chunk.length;
        }
    }
    return new TextDecoder('utf-8').decode(output).replace(/\r/g, '').trimEnd();
}

function containerMemory(stats) {
    if (!stats?.memory_stats)
        return 0;
    const usage = Number(stats.memory_stats.usage) || 0;
    const details = stats.memory_stats.stats ?? {};
    const inactive = Number(
        details.total_inactive_file ?? details.inactive_file ?? details.cache ?? 0) || 0;
    return Math.max(0, usage - inactive);
}

/**
 * Minimal asynchronous Docker Engine API client over the Unix socket.
 * Uses HTTP/1.0 with Connection: close so bodies do not need chunked decoding.
 */
export class DockerClient {
    constructor() {
        this._destroyed = false;
        this._cancellable = new Gio.Cancellable();
        this._client = new Gio.SocketClient({timeout: 5});
        this._address = new Gio.UnixSocketAddress({path: SOCKET_PATH});
    }

    _request(method, path, body = '') {
        return new Promise((resolve, reject) => {
            if (this._destroyed) {
                reject(new Error('Docker client destroyed'));
                return;
            }

            this._client.connect_async(this._address, this._cancellable, (client, res) => {
                let connection;
                try {
                    connection = client.connect_finish(res);
                } catch (e) {
                    reject(e);
                    return;
                }

                if (this._destroyed) {
                    try {
                        connection.close(null);
                    } catch {
                        // Ignore close errors.
                    }
                    reject(new Error('Docker client destroyed'));
                    return;
                }

                const payload = body || '';
                const payloadBytes = new TextEncoder().encode(payload);
                const request = `${method} ${path} HTTP/1.0\r\n` +
                    'Host: localhost\r\n' +
                    'Connection: close\r\n' +
                    'Content-Type: application/json\r\n' +
                    `Content-Length: ${payloadBytes.length}\r\n\r\n` +
                    payload;
                const encoded = new TextEncoder().encode(request);
                const output = connection.get_output_stream();

                output.write_all_async(
                    encoded,
                    GLib.PRIORITY_DEFAULT,
                    this._cancellable,
                    (stream, writeRes) => {
                        try {
                            stream.write_all_finish(writeRes);
                        } catch (e) {
                            try {
                                connection.close(null);
                            } catch {
                                // Ignore close errors.
                            }
                            reject(e);
                            return;
                        }

                        const input = connection.get_input_stream();
                        const chunks = [];
                        const readMore = () => {
                            input.read_bytes_async(
                                65536,
                                GLib.PRIORITY_DEFAULT,
                                this._cancellable,
                                (source, readRes) => {
                                    let bytes;
                                    try {
                                        bytes = source.read_bytes_finish(readRes);
                                    } catch (e) {
                                        try {
                                            connection.close(null);
                                        } catch {
                                            // Ignore close errors.
                                        }
                                        reject(e);
                                        return;
                                    }

                                    if (bytes.get_size() > 0) {
                                        chunks.push(new Uint8Array(bytes.get_data()));
                                        readMore();
                                        return;
                                    }

                                    try {
                                        connection.close(null);
                                    } catch {
                                        // Ignore close errors.
                                    }

                                    try {
                                        const total = chunks.reduce((n, chunk) => n + chunk.length, 0);
                                        const buffer = new Uint8Array(total);
                                        let offset = 0;
                                        for (const chunk of chunks) {
                                            buffer.set(chunk, offset);
                                            offset += chunk.length;
                                        }
                                        const text = new TextDecoder('utf-8').decode(buffer);
                                        const headerEnd = text.indexOf('\r\n\r\n');
                                        if (headerEnd === -1) {
                                            resolve({status: 0, body: text, bytes: buffer});
                                            return;
                                        }
                                        const headerLines = text.slice(0, headerEnd).split('\r\n');
                                        const status = Number(headerLines[0]?.split(' ')[1] ?? 0);
                                        const responseBody = text.slice(headerEnd + 4);
                                        resolve({status, body: responseBody, bytes: buffer});
                                    } catch (e) {
                                        reject(e);
                                    }
                                });
                        };
                        readMore();
                    });
            });
        });
    }

    async json(method, path, body = '') {
        const response = await this._request(method, path, body);
        if (response.status < 200 || response.status >= 300)
            throw new Error(`Docker HTTP ${response.status}`);
        if (!response.body)
            return null;
        return JSON.parse(response.body);
    }

    stopContainer(id) {
        return this.json('POST', `/containers/${id}/stop?t=5`);
    }

    startContainer(id) {
        return this.json('POST', `/containers/${id}/start`);
    }

    restartContainer(id) {
        return this.json('POST', `/containers/${id}/restart?t=5`);
    }

    async logs(id, tail = 80) {
        const response = await this._request(
            'GET', `/containers/${id}/logs?stdout=1&stderr=1&tail=${tail}`);
        if (response.status < 200 || response.status >= 300)
            throw new Error(`Docker HTTP ${response.status}`);
        return decodeDockerLogStream(response.bytes);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._cancellable.cancel();
        this._client = null;
        this._address = null;
    }
}

/**
 * Polls Docker for container state, memory usage and disk usage.
 */
export class DockerMonitor {
    constructor(onUpdate, intervalSeconds = REFRESH_INTERVAL_SECONDS) {
        this._onUpdate = onUpdate;
        this._destroyed = false;
        this._client = new DockerClient();
        this._refreshing = false;
        this._refreshPending = false;
        this._interval = Math.max(3, Number(intervalSeconds) || REFRESH_INTERVAL_SECONDS);
        this._lastDfAt = 0;
        this._publishedPorts = new Map();
        this._disk = {images: 0, containers: 0, volumes: 0, buildCache: 0, total: 0};
        this._state = {
            available: false,
            activeCount: 0,
            totalCount: 0,
            memoryBytes: 0,
            diskBytes: 0,
            disk: this._disk,
            containers: [],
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
        const value = Math.max(3, Number(seconds) || REFRESH_INTERVAL_SECONDS);
        if (value === this._interval)
            return;
        this._interval = value;
        if (!this._destroyed)
            this._startTimer();
    }

    get state() {
        return this._state;
    }

    /**
     * Running containers' published TCP ports: public port -> container info.
     */
    get publishedPorts() {
        return this._publishedPorts;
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
            const containers = await this._client.json('GET', '/containers/json?all=1');
            if (this._destroyed)
                return;

            const running = containers.filter(item => item.State === 'running');
            const needsDf = Date.now() - this._lastDfAt > DF_INTERVAL_MS;

            const statsResults = await Promise.all(running.map(item =>
                this._client.json('GET', `/containers/${item.Id}/stats?stream=false`)
                    .catch(() => null)));
            if (this._destroyed)
                return;

            if (needsDf) {
                try {
                    const df = await this._client.json('GET', '/system/df');
                    if (!this._destroyed && df) {
                        this._disk = computeDiskBreakdown(df);
                        this._lastDfAt = Date.now();
                    }
                } catch {
                    // Keep the previous disk figures if /system/df fails.
                }
            }

            const memoryById = new Map();
            running.forEach((item, index) => {
                memoryById.set(item.Id, containerMemory(statsResults[index]));
            });

            const formatted = containers.map(item => {
                const isRunning = item.State === 'running';
                const rawName = item.Names?.[0] ?? '';
                const status = item.Status ?? '';
                const state = item.State ?? 'unknown';
                const translated = translateContainerStatus(status, state);
                const labels = item.Labels ?? {};
                return {
                    id: item.Id,
                    name: rawName.replace(/^\//, ''),
                    composeProject: labels['com.docker.compose.project'] ?? '',
                    composeService: labels['com.docker.compose.service'] ?? '',
                    composeWorkingDir: labels['com.docker.compose.project.working_dir'] ?? '',
                    image: item.Image ?? '',
                    state,
                    status,
                    statusEs: translated.text,
                    statusTone: translated.tone,
                    running: isRunning,
                    memoryBytes: memoryById.get(item.Id) ?? 0,
                };
            }).sort((a, b) => {
                if (a.running !== b.running)
                    return a.running ? -1 : 1;
                return a.name.localeCompare(b.name);
            });

            const publishedPorts = new Map();
            for (const item of containers) {
                if (item.State !== 'running')
                    continue;
                const name = (item.Names?.[0] ?? '').replace(/^\//, '');
                const labels = item.Labels ?? {};
                for (const mapping of item.Ports ?? []) {
                    const publicPort = Number(mapping.PublicPort);
                    if (!mapping.PublicPort || !Number.isInteger(publicPort))
                        continue;
                    if (mapping.Type && mapping.Type !== 'tcp')
                        continue;
                    publishedPorts.set(publicPort, {
                        id: item.Id,
                        name,
                        project: labels['com.docker.compose.project'] ?? '',
                        image: item.Image ?? '',
                    });
                }
            }
            this._publishedPorts = publishedPorts;

            const activeCount = formatted.filter(item => item.running).length;
            const memoryBytes = formatted.reduce((sum, item) => sum + item.memoryBytes, 0);

            this._state = {
                available: true,
                activeCount,
                totalCount: formatted.length,
                memoryBytes,
                diskBytes: this._disk.total,
                disk: this._disk,
                containers: formatted,
            };
        } catch {
            if (this._destroyed)
                return;
            this._publishedPorts = new Map();
            this._state = {
                available: false,
                activeCount: 0,
                totalCount: 0,
                memoryBytes: 0,
                diskBytes: this._disk.total,
                disk: this._disk,
                containers: [],
            };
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

    async _runAction(action, id) {
        try {
            await action.call(this._client, id);
        } catch (e) {
            if (!this._destroyed)
                console.warn(`[sidedock] Docker action failed: ${e.message}`);
        } finally {
            if (!this._destroyed)
                await this.refresh();
        }
    }

    stopContainer(id) {
        return this._runAction(this._client.stopContainer, id);
    }

    startContainer(id) {
        return this._runAction(this._client.startContainer, id);
    }

    restartContainer(id) {
        return this._runAction(this._client.restartContainer, id);
    }

    async _runGroup(action, ids) {
        if (this._destroyed || !Array.isArray(ids))
            return;
        try {
            await Promise.allSettled(ids.map(id => action.call(this._client, id)));
        } finally {
            if (!this._destroyed)
                await this.refresh();
        }
    }

    stopContainers(ids) {
        return this._runGroup(this._client.stopContainer, ids);
    }

    startContainers(ids) {
        return this._runGroup(this._client.startContainer, ids);
    }

    restartContainers(ids) {
        return this._runGroup(this._client.restartContainer, ids);
    }

    async getLogs(id, tail = 80) {
        if (this._destroyed)
            return '';
        return this._client.logs(id, tail);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        this._client?.destroy();
        this._client = null;
        this._onUpdate = null;
    }
}

export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return '0 MB';
    if (bytes >= GIB)
        return `${(bytes / GIB).toFixed(1)} GB`;
    return `${Math.max(1, Math.round(bytes / (1024 ** 2)))} MB`;
}
