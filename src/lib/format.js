const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return '0 MB';
    if (bytes >= GIB)
        return `${(bytes / GIB).toFixed(1)} GB`;
    return `${Math.max(1, Math.round(bytes / MIB))} MB`;
}

export function formatMemory(bytes) {
    const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    if (value >= GIB)
        return `${(value / GIB).toFixed(1)} GB`;
    return `${Math.round(value / MIB)} MB`;
}

export function formatTimer(totalSeconds) {
    const value = Number(totalSeconds);
    const seconds = Number.isFinite(value) ? Math.max(0, Math.ceil(value)) : 0;
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}
