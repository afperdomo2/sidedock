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
                                            resolve({status: 0, body: text});
                                            return;
                                        }
                                        const headerLines = text.slice(0, headerEnd).split('\r\n');
                                        const status = Number(headerLines[0]?.split(' ')[1] ?? 0);
                                        const responseBody = text.slice(headerEnd + 4);
                                        resolve({status, body: responseBody});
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
    constructor(onUpdate) {
        this._onUpdate = onUpdate;
        this._destroyed = false;
        this._client = new DockerClient();
        this._refreshing = false;
        this._refreshPending = false;
        this._lastDfAt = 0;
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
                return {
                    id: item.Id,
                    name: rawName.replace(/^\//, ''),
                    image: item.Image ?? '',
                    state: item.State ?? 'unknown',
                    status: item.Status ?? '',
                    running: isRunning,
                    memoryBytes: memoryById.get(item.Id) ?? 0,
                };
            }).sort((a, b) => {
                if (a.running !== b.running)
                    return a.running ? -1 : 1;
                return a.name.localeCompare(b.name);
            });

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
                console.warn(`[rincon] Docker action failed: ${e.message}`);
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
