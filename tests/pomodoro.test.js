import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {
    POMODORO_PHASES,
    clampPresetMinutes,
    isPomodoroPhase,
    phaseAfterWork,
} from '../src/lib/pomodoro.js';

describe('isPomodoroPhase', () => {
    test('acepta solo las fases conocidas', () => {
        assert.deepEqual(POMODORO_PHASES, ['work', 'short', 'long']);
        assert.equal(isPomodoroPhase('work'), true);
        assert.equal(isPomodoroPhase('short'), true);
        assert.equal(isPomodoroPhase('long'), true);
        assert.equal(isPomodoroPhase('idle'), false);
        assert.equal(isPomodoroPhase('other'), false);
        assert.equal(isPomodoroPhase(null), false);
    });
});

describe('phaseAfterWork', () => {
    test('elige descanso largo cada N sesiones completadas', () => {
        assert.equal(phaseAfterWork(1, 4), 'short');
        assert.equal(phaseAfterWork(3, 4), 'short');
        assert.equal(phaseAfterWork(4, 4), 'long');
        assert.equal(phaseAfterWork(8, 4), 'long');
        assert.equal(phaseAfterWork(0, 4), 'short');
    });

    test('normaliza cadencias inválidas o decimales', () => {
        assert.equal(phaseAfterWork(4, undefined), 'long');
        assert.equal(phaseAfterWork(4, 0), 'long');
        assert.equal(phaseAfterWork(3, 2.4), 'short');
        assert.equal(phaseAfterWork(2, 2.4), 'long');
        assert.equal(phaseAfterWork(3, -1), 'short');
    });
});

describe('clampPresetMinutes', () => {
    test('respeta los límites de cada fase', () => {
        assert.equal(clampPresetMinutes('work', 25), 25);
        assert.equal(clampPresetMinutes('work', 200), 120);
        assert.equal(clampPresetMinutes('work', -5), 1);
        assert.equal(clampPresetMinutes('short', 50), 50);
        assert.equal(clampPresetMinutes('short', 61), 60);
        assert.equal(clampPresetMinutes('long', 10), 10);
        assert.equal(clampPresetMinutes('long', 200), 120);
    });

    test('usa el valor por defecto y redondea', () => {
        assert.equal(clampPresetMinutes('work', 0), 25);
        assert.equal(clampPresetMinutes('work', undefined), 25);
        assert.equal(clampPresetMinutes('short', Number.NaN), 5);
        assert.equal(clampPresetMinutes('long', null), 15);
        assert.equal(clampPresetMinutes('work', '12.6'), 13);
        assert.equal(clampPresetMinutes('desconocida', 100), 100);
    });
});
