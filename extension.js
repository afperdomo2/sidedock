import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {RinconBar} from './src/bar.js';

export default class RinconExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._bar = new RinconBar(this._settings);
        console.log('[rincon] enabled');
    }

    disable() {
        this._bar?.destroy();
        this._bar = null;
        this._settings = null;
        console.log('[rincon] disabled');
    }
}
