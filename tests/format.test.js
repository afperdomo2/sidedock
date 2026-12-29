import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {formatBytes, formatMemory, formatTimer} from '../src/lib/format.js';

describe('formatBytes', () => {
    test('devuelve 0 MB para valores vacíos o no válidos', () => {
        assert.equal(formatBytes(0), '0 MB');
        assert.equal(formatBytes(-10), '0 MB');
        assert.equal(formatBytes(Number.NaN), '0 MB');
        assert.equal(formatBytes(Number.POSITIVE_INFINITY), '0 MB');
        assert.equal(formatBytes(undefined), '0 MB');
    });

    test('formatea megabytes con mínimo de 1 MB', () => {
        assert.equal(formatBytes(1), '1 MB');
        assert.equal(formatBytes(1024 ** 2), '1 MB');
        assert.equal(formatBytes(10 * 1024 ** 2), '10 MB');
        assert.equal(formatBytes(1.6 * 1024 ** 2), '2 MB');
    });

    test('formatea gigabytes con un decimal', () => {
        assert.equal(formatBytes(1024 ** 3), '1.0 GB');
        assert.equal(formatBytes(1.5 * 1024 ** 3), '1.5 GB');
        assert.equal(formatBytes(12.25 * 1024 ** 3), '12.3 GB');
    });
});

describe('formatMemory', () => {
    test('normaliza valores no válidos a 0 MB', () => {
        assert.equal(formatMemory(0), '0 MB');
        assert.equal(formatMemory(-1), '0 MB');
        assert.equal(formatMemory(Number.NaN), '0 MB');
        assert.equal(formatMemory(undefined), '0 MB');
    });

    test('usa MB o GB según el tamaño', () => {
        assert.equal(formatMemory(10 * 1024 ** 2), '10 MB');
        assert.equal(formatMemory(1024 ** 3), '1.0 GB');
        assert.equal(formatMemory(1.5 * 1024 ** 3), '1.5 GB');
    });
});

describe('formatTimer', () => {
    test('formatea segundos como mm:ss', () => {
        assert.equal(formatTimer(0), '00:00');
        assert.equal(formatTimer(59), '00:59');
        assert.equal(formatTimer(60), '01:00');
        assert.equal(formatTimer(1500), '25:00');
        assert.equal(formatTimer(3600), '60:00');
    });

    test('redondea hacia arriba fracciones y limpia valores inválidos', () => {
        assert.equal(formatTimer(0.1), '00:01');
        assert.equal(formatTimer(59.2), '01:00');
        assert.equal(formatTimer(-5), '00:00');
        assert.equal(formatTimer(Number.NaN), '00:00');
        assert.equal(formatTimer(undefined), '00:00');
    });
});
