import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SidedockBar} from './src/bar.js';

export default class SidedockExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._bar = new SidedockBar(this._settings);
        console.log('[sidedock] enabled');
    }

    disable() {
        this._bar?.destroy();
        this._bar = null;
        this._settings = null;
        console.log('[sidedock] disabled');
    }
}
