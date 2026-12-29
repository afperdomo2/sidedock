import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {PROTECTED_PROCESSES, isProtectedProcess} from '../src/lib/processes.js';

describe('isProtectedProcess', () => {
    test('protege PIDs inválidos, init y procesos del sistema', () => {
        assert.equal(isProtectedProcess(0, 'node'), true);
        assert.equal(isProtectedProcess(1, 'node'), true);
        assert.equal(isProtectedProcess(-5, 'node'), true);
        assert.equal(isProtectedProcess(2.5, 'node'), true);
        assert.equal(isProtectedProcess(undefined, 'node'), true);
        assert.equal(isProtectedProcess(200, 'systemd'), true);
        assert.equal(isProtectedProcess(200, 'sshd'), true);
        assert.equal(isProtectedProcess(200, 'dbus-daemon'), true);
        assert.equal(isProtectedProcess(200, 'pipewire-pulse'), true);
    });

    test('protege cualquier proceso de GNOME Shell y gsd-*', () => {
        assert.equal(isProtectedProcess(1000, 'gnome-shell'), true);
        assert.equal(isProtectedProcess(1000, 'gnome-shell-extension'), true);
        assert.equal(isProtectedProcess(1000, 'gsd-media-keys'), true);
        assert.equal(isProtectedProcess(1000, 'GSD-Color'), true);
    });

    test('permite procesos normales de usuario', () => {
        assert.equal(isProtectedProcess(2000, 'node'), false);
        assert.equal(isProtectedProcess(2000, 'docker-proxy'), false);
        assert.equal(isProtectedProcess(2000, ''), false);
        assert.equal(isProtectedProcess(2000, null), false);
    });

    test('expone la lista de procesos protegidos', () => {
        for (const name of ['systemd', 'gnome-shell', 'gdm', 'sshd'])
            assert.equal(PROTECTED_PROCESSES.has(name), true);
    });
});
