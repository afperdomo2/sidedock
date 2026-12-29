import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

const DBUS_NAME = 'org.freedesktop.DBus';
const DBUS_PATH = '/org/freedesktop/DBus';
const DBUS_IFACE = 'org.freedesktop.DBus';

const PLAYING = 'Playing';
const POSITION_POLL_SECONDS = 1;

/**
 * Tracks MPRIS players on the session bus asynchronously and exposes the
 * active player's playback state and transport controls.
 */
export class MediaController {
    constructor(onStateChanged) {
        this._onStateChanged = onStateChanged;
        this._cancellable = new Gio.Cancellable();
        this._destroyed = false;
        this._players = new Map();
        this._activeName = null;
        this._sequence = 0;
        this._positionCall = false;

        this._nameOwnerId = Gio.DBus.session.signal_subscribe(
            DBUS_NAME,
            DBUS_IFACE,
            'NameOwnerChanged',
            DBUS_PATH,
            null,
            Gio.DBusSignalFlags.NONE,
            (connection, sender, path, iface, signal, params) =>
                this._onNameOwnerChanged(params));

        this._listNames();
        this._positionTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            POSITION_POLL_SECONDS,
            () => {
                this._pollPosition();
                return GLib.SOURCE_CONTINUE;
            });
    }

    get state() {
        const player = this._activeName ? this._players.get(this._activeName) : null;
        return {
            hasPlayer: Boolean(player?.proxy),
            isPlaying: player?.playbackStatus === PLAYING,
            playerName: player?.busName ?? null,
            title: player?.title ?? '',
            artist: player?.artist ?? '',
            artUrl: player?.artUrl ?? '',
            positionSeconds: (player?.positionUs ?? 0) / 1e6,
            durationSeconds: (player?.lengthUs ?? 0) / 1e6,
        };
    }

    playPause() {
        this._callActive('PlayPause');
    }

    next() {
        this._callActive('Next');
    }

    previous() {
        this._callActive('Previous');
    }

    seekToFraction(fraction) {
        const entry = this._activeEntry();
        if (!entry?.proxy || this._destroyed || !(entry.lengthUs > 0))
            return;
        const clamped = Math.min(1, Math.max(0, fraction));
        const targetUs = Math.round(entry.lengthUs * clamped);
        const delta = Math.round(targetUs - (entry.positionUs ?? 0));
        entry.positionUs = targetUs;
        this._notify();

        const trackId = typeof entry.trackId === 'string' ? entry.trackId : '';
        if (trackId.startsWith('/')) {
            this._callActive('SetPosition',
                new GLib.Variant('(ox)', [trackId, targetUs]));
        } else {
            this._callActive('Seek', new GLib.Variant('(x)', [delta]));
        }
    }

    _listNames() {
        Gio.DBus.session.call(
            DBUS_NAME,
            DBUS_PATH,
            DBUS_IFACE,
            'ListNames',
            null,
            new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (connection, res) => {
                if (this._destroyed)
                    return;

                try {
                    const reply = connection.call_finish(res);
                    const [names] = reply.deepUnpack();
                    for (const name of names) {
                        if (name.startsWith(MPRIS_PREFIX))
                            this._addPlayer(name);
                    }
                } catch (e) {
                    if (!this._destroyed)
                        logError(e, '[sidedock] Failed to list MPRIS players');
                }
            });
    }

    _onNameOwnerChanged(params) {
        if (this._destroyed)
            return;

        const [name, _oldOwner, newOwner] = params.deepUnpack();
        if (!name.startsWith(MPRIS_PREFIX))
            return;

        if (newOwner)
            this._addPlayer(name);
        else
            this._removePlayer(name);
    }

    _addPlayer(busName) {
        if (this._players.has(busName))
            return;

        const entry = {
            busName,
            proxy: null,
            propsId: 0,
            playbackStatus: 'Stopped',
            lastStatus: null,
            lastActiveAt: 0,
            title: '',
            artist: '',
            artUrl: '',
            trackId: '',
            lengthUs: 0,
            positionUs: 0,
        };
        this._players.set(busName, entry);

        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START,
            null,
            busName,
            MPRIS_PATH,
            MPRIS_PLAYER_IFACE,
            this._cancellable,
            (source, res) => {
                if (this._destroyed)
                    return;

                let proxy;
                try {
                    proxy = Gio.DBusProxy.new_for_bus_finish(res);
                } catch (e) {
                    if (this._players.get(busName) === entry) {
                        this._players.delete(busName);
                        this._updateActive();
                    }
                    if (!this._destroyed)
                        console.warn(`[sidedock] MPRIS proxy failed for ${busName}: ${e.message}`);
                    return;
                }

                // The player may have disappeared while the proxy was being built.
                const current = this._players.get(busName);
                if (!current || current !== entry) {
                    proxy.run_dispose();
                    return;
                }

                entry.proxy = proxy;
                entry.playbackStatus = this._readPlaybackStatus(proxy);
                this._readMetadata(entry, proxy);
                entry.propsId = proxy.connect('g-properties-changed', () => {
                    if (this._destroyed)
                        return;
                    entry.playbackStatus = this._readPlaybackStatus(proxy);
                    this._readMetadata(entry, proxy);
                    this._onPlayerChanged(entry);
                });

                this._onPlayerChanged(entry);
            });
    }

    _removePlayer(busName) {
        const entry = this._players.get(busName);
        if (!entry)
            return;

        this._players.delete(busName);
        this._disposeEntry(entry);

        if (this._activeName === busName)
            this._activeName = null;

        this._updateActive();
    }

    _disposeEntry(entry) {
        if (entry.proxy) {
            if (entry.propsId) {
                entry.proxy.disconnect(entry.propsId);
                entry.propsId = 0;
            }
            entry.proxy.run_dispose();
            entry.proxy = null;
        }
    }

    _readPlaybackStatus(proxy) {
        const variant = proxy.get_cached_property('PlaybackStatus');
        const status = variant ? variant.unpack() : 'Stopped';
        return typeof status === 'string' ? status : 'Stopped';
    }

    _readMetadata(entry, proxy) {
        const variant = proxy.get_cached_property('Metadata');
        if (!variant) {
            entry.title = '';
            entry.artist = '';
            entry.artUrl = '';
            return;
        }

        let metadata;
        try {
            metadata = variant.deepUnpack();
        } catch {
            metadata = {};
        }

        const unwrap = value => {
            if (value && typeof value.unpack === 'function') {
                try {
                    return value.unpack();
                } catch {
                    return null;
                }
            }
            return value;
        };

        const rawTitle = unwrap(metadata['xesam:title']);
        const rawArtist = unwrap(metadata['xesam:artist']);
        const rawArtUrl = unwrap(metadata['mpris:artUrl']);
        const rawTrackId = unwrap(metadata['mpris:trackid']);
        const rawLength = unwrap(metadata['mpris:length']);

        const nextTitle = typeof rawTitle === 'string' ? rawTitle : '';
        const artists = Array.isArray(rawArtist) ? rawArtist : [rawArtist];
        const nextArtist = artists
            .map(value => unwrap(value))
            .filter(value => typeof value === 'string' && value.length > 0)
            .join(', ');
        const nextArtUrl = typeof rawArtUrl === 'string' ? rawArtUrl : '';
        const nextTrackId = typeof rawTrackId === 'string' ? rawTrackId : '';
        const nextLengthUs = Number.isFinite(Number(rawLength)) && Number(rawLength) > 0
            ? Number(rawLength)
            : 0;

        // Browsers can publish transient artwork changes (for example, while
        // hovering video previews) while the actual track stays the same.
        // Keep the artwork already shown for this track instead of flickering.
        const sameTrack = entry.title === nextTitle &&
            entry.artist === nextArtist &&
            entry.trackId === nextTrackId &&
            entry.lengthUs === nextLengthUs;
        const nextArtwork = sameTrack && entry.artUrl &&
            nextArtUrl !== entry.artUrl
            ? entry.artUrl
            : nextArtUrl;

        entry.title = nextTitle;
        entry.artist = nextArtist;
        entry.artUrl = nextArtwork;
        if (entry.trackId && nextTrackId && entry.trackId !== nextTrackId)
            entry.positionUs = 0;
        entry.trackId = nextTrackId;
        entry.lengthUs = nextLengthUs;
    }

    _onPlayerChanged(entry) {
        if (entry.playbackStatus === PLAYING && entry.lastStatus !== PLAYING)
            entry.lastActiveAt = ++this._sequence;
        entry.lastStatus = entry.playbackStatus;
        this._updateActive();
    }

    _updateActive() {
        const ready = [...this._players.values()].filter(entry => entry.proxy);

        // Prefer the player that started playing most recently.
        const playing = ready
            .filter(entry => entry.playbackStatus === PLAYING)
            .sort((a, b) => b.lastActiveAt - a.lastActiveAt);

        let active = playing[0] ?? null;
        if (!active && this._activeName)
            active = ready.find(entry => entry.busName === this._activeName) ?? null;
        if (!active && ready.length)
            active = ready.sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];

        this._activeName = active ? active.busName : null;
        this._notify();
    }

    _notify() {
        if (!this._destroyed)
            this._onStateChanged?.(this.state);
    }

    _activeEntry() {
        return this._activeName ? this._players.get(this._activeName) : null;
    }

    _callActive(method, parameters = null) {
        const entry = this._activeEntry();
        if (!entry?.proxy || this._destroyed)
            return;

        entry.proxy.call(
            method,
            parameters,
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (proxy, res) => {
                if (this._destroyed)
                    return;
                try {
                    proxy.call_finish(res);
                } catch (e) {
                    console.warn(`[sidedock] MPRIS ${method} failed: ${e.message}`);
                }
            });
    }

    _pollPosition() {
        if (this._destroyed || this._positionCall)
            return;
        const entry = this._activeEntry();
        if (!entry?.proxy)
            return;

        this._positionCall = true;
        Gio.DBus.session.call(
            entry.busName,
            MPRIS_PATH,
            'org.freedesktop.DBus.Properties',
            'Get',
            new GLib.Variant('(ss)', [MPRIS_PLAYER_IFACE, 'Position']),
            new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (connection, res) => {
                this._positionCall = false;
                if (this._destroyed || this._activeEntry() !== entry)
                    return;
                try {
                    const reply = connection.call_finish(res);
                    const [variant] = reply.deepUnpack();
                    let value = variant;
                    if (value && typeof value.recursiveUnpack === 'function')
                        value = value.recursiveUnpack();
                    else if (value && typeof value.unpack === 'function')
                        value = value.unpack();
                    const position = Number(value);
                    if (Number.isFinite(position) && position >= 0) {
                        entry.positionUs = position;
                        this._notify();
                    }
                } catch (e) {
                    if (!this._destroyed && !this._cancellable.is_cancelled())
                        console.warn(`[sidedock] MPRIS Position failed: ${e.message}`);
                }
            });
    }

    destroy() {
        if (this._destroyed)
            return;

        this._destroyed = true;
        this._cancellable.cancel();
        if (this._positionTimerId) {
            GLib.source_remove(this._positionTimerId);
            this._positionTimerId = 0;
        }

        if (this._nameOwnerId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerId);
            this._nameOwnerId = 0;
        }

        for (const entry of this._players.values())
            this._disposeEntry(entry);
        this._players.clear();
        this._activeName = null;
        this._onStateChanged = null;
    }
}
