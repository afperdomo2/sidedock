export const PROTECTED_PROCESSES = new Set([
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

export function isProtectedProcess(pid, name) {
    if (!Number.isInteger(pid) || pid <= 1)
        return true;
    const lower = String(name ?? '').toLowerCase();
    if (PROTECTED_PROCESSES.has(lower))
        return true;
    return lower.startsWith('gnome-shell') || lower.startsWith('gsd-');
}
