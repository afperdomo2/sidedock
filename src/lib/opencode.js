export const MAX_HISTORY_ENTRIES = 96;

function clampPercent(value) {
    return Math.min(100, Math.max(0, value));
}

export function emptyMeters() {
    return {rolling: null, weekly: null, monthly: null};
}

export function parseMeter(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const percent = Number(raw.percent);
    if (!Number.isFinite(percent))
        return null;
    return {
        status: typeof raw.status === 'string' ? raw.status : 'ok',
        percent: clampPercent(percent),
        resetsAt: typeof raw.resetsAt === 'string' ? raw.resetsAt : null,
    };
}

export function parseAuthExport(stdout) {
    try {
        const data = JSON.parse(stdout ?? '[]');
        const entries = Array.isArray(data) ? data : [];
        const entry = entries.find(item =>
            item && item.active !== false &&
            item.integrationID === 'opencode-go' &&
            item.value && item.value.type === 'key' &&
            typeof item.value.key === 'string' &&
            item.value.key.trim());
        return entry ? entry.value.key.trim() : null;
    } catch {
        return null;
    }
}

export function sanitizeHistory(parsed) {
    if (!Array.isArray(parsed))
        return [];
    return parsed
        .filter(item => item && typeof item.at === 'number' &&
            typeof item.percent === 'number' && Number.isFinite(item.percent))
        .slice(-MAX_HISTORY_ENTRIES)
        .map(item => ({
            at: item.at,
            percent: clampPercent(item.percent),
        }));
}

export function recordHistoryPoint(history, percent, at) {
    const last = history[history.length - 1];
    if (last && at - last.at < 60000 && last.percent === percent)
        return false;
    history.push({at, percent: clampPercent(percent)});
    if (history.length > MAX_HISTORY_ENTRIES)
        history.splice(0, history.length - MAX_HISTORY_ENTRIES);
    return true;
}

export function usageErrorCode(error) {
    const status = Number(error?.status) || 0;
    if (status === 401)
        return 'unauthorized';
    if (status === 403)
        return 'forbidden';
    if (status === 429)
        return 'http-429';
    if (status >= 500)
        return 'server';
    if (status >= 400)
        return 'http';
    if (error?.code === 'invalid-response')
        return 'invalid-response';
    return 'network';
}
