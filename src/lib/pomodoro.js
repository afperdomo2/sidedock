export const POMODORO_PHASES = ['work', 'short', 'long'];

const PRESET_LIMITS = {
    work: {min: 1, max: 120, fallback: 25},
    short: {min: 1, max: 60, fallback: 5},
    long: {min: 1, max: 120, fallback: 15},
};

export function isPomodoroPhase(phase) {
    return POMODORO_PHASES.includes(phase);
}

export function phaseAfterWork(completed, longEvery) {
    const cadence = Number.isFinite(longEvery) && longEvery >= 1
        ? Math.round(longEvery)
        : 4;
    return completed > 0 && completed % cadence === 0 ? 'long' : 'short';
}

export function clampPresetMinutes(phase, minutes) {
    const limits = PRESET_LIMITS[phase] ?? PRESET_LIMITS.work;
    const raw = Number(minutes);
    const rounded = Math.round(raw || limits.fallback);
    return Math.min(limits.max, Math.max(limits.min, rounded));
}
