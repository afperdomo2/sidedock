import GLib from 'gi://GLib';

const TICK_MS = 250;

function durationMinutes(settings, key, fallback) {
    const value = Number(settings?.get_int(key));
    return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

/**
 * In-memory Pomodoro timer with work, short break and long break phases.
 */
export class PomodoroMonitor {
    constructor(settings, onUpdate, onNotify = null) {
        this._settings = settings;
        this._onUpdate = onUpdate;
        this._onNotify = onNotify;
        this._destroyed = false;
        this._phase = 'idle';
        this._running = false;
        this._completed = 0;
        this._dayKey = new Date().toDateString();
        this._total = this._duration('work');
        this._remaining = this._total;
        this._endAt = 0;
        this._settingsSignals = [];

        for (const key of [
            'pomodoro-work-min',
            'pomodoro-short-min',
            'pomodoro-long-min',
        ]) {
            this._settingsSignals.push([
                this._settings,
                this._settings.connect(`changed::${key}`, () => {
                    if (this._destroyed)
                        return;
                    if (this._phase === 'idle') {
                        this._total = this._duration('work');
                        this._remaining = this._total;
                    } else if (!this._running) {
                        this._total = this._duration(this._phase);
                        this._remaining = this._total;
                    }
                    this._emit();
                }),
            ]);
        }

        this._tickId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, TICK_MS,
            () => {
                if (this._destroyed) {
                    this._tickId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                if (this._running)
                    this._tick();
                return GLib.SOURCE_CONTINUE;
            });
        this._emit();
    }

    _duration(phase) {
        if (phase === 'short') {
            return durationMinutes(this._settings, 'pomodoro-short-min', 5) * 60;
        }
        if (phase === 'long')
            return durationMinutes(this._settings, 'pomodoro-long-min', 15) * 60;
        return durationMinutes(this._settings, 'pomodoro-work-min', 25) * 60;
    }

    _longEvery() {
        const value = Number(this._settings?.get_int('pomodoro-long-every'));
        return Number.isFinite(value) && value >= 1 ? Math.round(value) : 4;
    }

    _ensureDay() {
        const key = new Date().toDateString();
        if (key !== this._dayKey) {
            this._dayKey = key;
            this._completed = 0;
        }
    }

    get state() {
        this._ensureDay();
        return {
            phase: this._phase,
            running: this._running,
            remainingSeconds: this._remaining,
            totalSeconds: this._total,
            completed: this._completed,
            longEvery: this._longEvery(),
            durations: {
                work: durationMinutes(this._settings, 'pomodoro-work-min', 25) * 60,
                short: durationMinutes(this._settings, 'pomodoro-short-min', 5) * 60,
                long: durationMinutes(this._settings, 'pomodoro-long-min', 15) * 60,
            },
        };
    }

    _emit() {
        if (!this._destroyed)
            this._onUpdate?.(this.state);
    }

    _notify(title, body) {
        try {
            this._onNotify?.(title, body);
        } catch {
            // Notifications are best effort.
        }
    }

    _tick() {
        if (this._destroyed || !this._running)
            return;
        const remainingMs = this._endAt - Date.now();
        if (remainingMs <= 0) {
            this._remaining = 0;
            this._completePhase();
            return;
        }
        const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
        if (seconds !== this._remaining) {
            this._remaining = seconds;
            this._emit();
        }
    }

    _completePhase() {
        this._ensureDay();
        if (this._phase === 'work') {
            this._completed += 1;
            const long = this._completed % this._longEvery() === 0;
            this._phase = long ? 'long' : 'short';
            this._total = this._duration(this._phase);
            this._remaining = this._total;
            this._notify('Pomodoro',
                long ? 'Sesión completada · descanso largo' : 'Sesión completada · descanso corto');
            if (this._settings.get_boolean('pomodoro-auto-break')) {
                this._running = true;
                this._endAt = Date.now() + this._remaining * 1000;
            } else {
                this._running = false;
            }
        } else {
            this._phase = 'work';
            this._total = this._duration('work');
            this._remaining = this._total;
            this._running = false;
            this._notify('Pomodoro', 'Descanso terminado · listo para trabajar');
        }
        this._emit();
    }

    start() {
        if (this._destroyed)
            return;
        this._ensureDay();
        if (this._phase === 'idle') {
            this._phase = 'work';
            this._total = this._duration('work');
            this._remaining = this._total;
        }
        if (this._running)
            return;
        if (this._remaining <= 0)
            this._remaining = this._total;
        this._running = true;
        this._endAt = Date.now() + this._remaining * 1000;
        this._emit();
    }

    pause() {
        if (this._destroyed || !this._running)
            return;
        this._remaining = Math.max(1, Math.ceil((this._endAt - Date.now()) / 1000));
        this._running = false;
        this._emit();
    }

    toggle() {
        if (this._running)
            this.pause();
        else
            this.start();
    }

    selectPhase(phase) {
        if (this._destroyed || !['work', 'short', 'long'].includes(phase))
            return;
        this._phase = phase;
        this._total = this._duration(phase);
        this._remaining = this._total;
        this._running = false;
        this._emit();
    }

    skip() {
        if (this._destroyed)
            return;
        this._ensureDay();
        if (this._phase === 'idle') {
            this.start();
            return;
        }
        const wasRunning = this._running;
        if (this._phase === 'work') {
            this._phase = 'short';
        } else {
            this._phase = 'work';
        }
        this._total = this._duration(this._phase);
        this._remaining = this._total;
        this._running = wasRunning;
        if (wasRunning)
            this._endAt = Date.now() + this._remaining * 1000;
        this._emit();
    }

    reset() {
        if (this._destroyed)
            return;
        this._phase = 'idle';
        this._running = false;
        this._total = this._duration('work');
        this._remaining = this._total;
        this._emit();
    }

    setPhasePreset(phase, minutes) {
        if (this._destroyed || !['work', 'short', 'long'].includes(phase))
            return;
        const keys = {
            work: 'pomodoro-work-min',
            short: 'pomodoro-short-min',
            long: 'pomodoro-long-min',
        };
        const maxValues = {work: 120, short: 60, long: 120};
        const fallback = {work: 25, short: 5, long: 15};
        const value = Math.min(maxValues[phase],
            Math.max(1, Math.round(Number(minutes) || fallback[phase])));
        this._settings.set_int(keys[phase], value);
        this.selectPhase(phase);
    }

    setWorkPreset(minutes) {
        this.setPhasePreset('work', minutes);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        for (const [object, id] of this._settingsSignals) {
            try {
                object.disconnect(id);
            } catch {
                // Settings object may already be gone.
            }
        }
        this._settingsSignals = [];
        this._onUpdate = null;
        this._onNotify = null;
        this._settings = null;
    }
}
