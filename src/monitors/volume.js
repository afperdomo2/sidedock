import Gvc from 'gi://Gvc';

const STEP = 0.05;
const UNMUTE_VOLUME = 0.25;

/**
 * Controls the system default output volume through Gvc (the same mixer used
 * by GNOME Shell's own quick settings).
 */
export class VolumeController {
    constructor(onChanged) {
        this._onChanged = onChanged;
        this._destroyed = false;
        this._control = new Gvc.MixerControl({name: 'Sidedock Volume Control'});
        this._stream = null;
        this._streamSignals = [];
        this._controlSignals = [];
        this._available = false;
        this._volume = 0;
        this._muted = false;

        this._connectControl('state-changed', () => this._onControlStateChanged());
        this._connectControl('default-sink-changed', () => this._syncStream());

        this._control.open();
        this._syncStream();
    }

    get state() {
        return {
            available: this._available,
            volume: this._volume,
            muted: this._muted,
            iconName: this._iconName(),
        };
    }

    setVolume(fraction) {
        if (!this._stream || this._destroyed)
            return;

        const clamped = Math.min(1, Math.max(0, fraction));
        const maxNorm = this._control.get_vol_max_norm();
        const volume = Math.round(clamped * maxNorm);
        const wasMuted = this._stream.is_muted;

        this._stream.volume = volume;
        if (volume === 0 && !wasMuted)
            this._stream.change_is_muted(true);
        else if (volume > 0 && wasMuted)
            this._stream.change_is_muted(false);
        this._stream.push_volume();
        this._readStream();
    }

    step(delta) {
        if (!this._stream || this._destroyed)
            return;
        const base = this._muted ? 0 : this._volume;
        this.setVolume(base + delta);
    }

    toggleMute() {
        if (!this._stream || this._destroyed)
            return;

        if (this._stream.is_muted) {
            if (this._stream.volume === 0) {
                this._stream.volume = Math.round(
                    UNMUTE_VOLUME * this._control.get_vol_max_norm());
            }
            this._stream.change_is_muted(false);
        } else {
            this._stream.change_is_muted(true);
        }
        this._stream.push_volume();
        this._readStream();
    }

    _connectControl(signal, callback) {
        this._controlSignals.push([this._control, this._control.connect(signal, callback)]);
    }

    _connectStream(stream) {
        this._streamSignals.push([
            stream,
            stream.connect('notify::volume', () => this._readStream()),
        ]);
        this._streamSignals.push([
            stream,
            stream.connect('notify::is-muted', () => this._readStream()),
        ]);
    }

    _disconnectStream() {
        for (const [stream, id] of this._streamSignals) {
            try {
                stream.disconnect(id);
            } catch {
                // The stream may already be gone.
            }
        }
        this._streamSignals = [];
        this._stream = null;
    }

    _onControlStateChanged() {
        if (this._destroyed)
            return;
        this._syncStream();
    }

    _syncStream() {
        if (this._destroyed)
            return;

        const ready = this._control.get_state() === Gvc.MixerControlState.READY;
        const sink = ready ? this._control.get_default_sink() : null;

        if (sink !== this._stream) {
            this._disconnectStream();
            if (sink) {
                this._stream = sink;
                this._connectStream(sink);
            }
        }

        this._available = Boolean(sink);
        this._readStream();
    }

    _readStream() {
        if (this._destroyed)
            return;

        if (!this._stream) {
            this._available = false;
            this._volume = 0;
            this._muted = false;
        } else {
            const maxNorm = this._control.get_vol_max_norm() || 1;
            this._available = true;
            this._volume = Math.min(1, Math.max(0, this._stream.volume / maxNorm));
            this._muted = Boolean(this._stream.is_muted);
        }
        this._notify();
    }

    _iconName() {
        if (!this._available || this._muted || this._volume <= 0)
            return 'audio-volume-muted-symbolic';
        if (this._volume <= 0.33)
            return 'audio-volume-low-symbolic';
        if (this._volume <= 0.66)
            return 'audio-volume-medium-symbolic';
        return 'audio-volume-high-symbolic';
    }

    _notify() {
        if (!this._destroyed)
            this._onChanged?.(this.state);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._disconnectStream();

        for (const [control, id] of this._controlSignals) {
            try {
                control.disconnect(id);
            } catch {
                // Ignore already-disposed signals.
            }
        }
        this._controlSignals = [];

        if (this._control) {
            try {
                this._control.close();
            } catch {
                // The mixer may already be closed.
            }
            this._control = null;
        }
        this._onChanged = null;
    }
}

export {STEP as VOLUME_STEP};
