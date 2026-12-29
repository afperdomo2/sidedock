import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {
    MAX_HISTORY_ENTRIES,
    emptyMeters,
    parseAuthExport,
    parseMeter,
    recordHistoryPoint,
    sanitizeHistory,
    usageErrorCode,
} from '../src/lib/opencode.js';

describe('emptyMeters', () => {
    test('crea un objeto nuevo con los tres medidores vacíos', () => {
        const first = emptyMeters();
        assert.deepEqual(first, {rolling: null, weekly: null, monthly: null});
        first.rolling = {percent: 1};
        assert.deepEqual(emptyMeters(), {rolling: null, weekly: null, monthly: null});
    });
});

describe('parseMeter', () => {
    test('devuelve null para entradas inválidas', () => {
        assert.equal(parseMeter(null), null);
        assert.equal(parseMeter('texto'), null);
        assert.equal(parseMeter({}), null);
        assert.equal(parseMeter({percent: 'NaN'}), null);
        assert.equal(parseMeter({percent: Number.POSITIVE_INFINITY}), null);
    });

    test('normaliza porcentaje, estado y fecha de reinicio', () => {
        assert.deepEqual(parseMeter({percent: '42.5'}), {
            status: 'ok',
            percent: 42.5,
            resetsAt: null,
        });
        assert.deepEqual(parseMeter({
            percent: 150,
            status: 'rate-limited',
            resetsAt: '2026-01-01T00:00:00Z',
        }), {
            status: 'rate-limited',
            percent: 100,
            resetsAt: '2026-01-01T00:00:00Z',
        });
        assert.deepEqual(parseMeter({percent: -10, status: 123, resetsAt: 456}), {
            status: 'ok',
            percent: 0,
            resetsAt: null,
        });
    });
});

describe('parseAuthExport', () => {
    test('extrae la clave activa de opencode-go', () => {
        const stdout = JSON.stringify([
            {
                active: false,
                integrationID: 'opencode-go',
                value: {type: 'key', key: 'inactive-key'},
            },
            {
                integrationID: 'other',
                value: {type: 'key', key: 'other-key'},
            },
            {
                active: true,
                integrationID: 'opencode-go',
                value: {type: 'key', key: '  secret-key  '},
            },
        ]);
        assert.equal(parseAuthExport(stdout), 'secret-key');
    });

    test('devuelve null si no hay una clave utilizable', () => {
        assert.equal(parseAuthExport(null), null);
        assert.equal(parseAuthExport(''), null);
        assert.equal(parseAuthExport('no-json'), null);
        assert.equal(parseAuthExport('{}'), null);
        assert.equal(parseAuthExport('[]'), null);
        assert.equal(parseAuthExport(JSON.stringify([
            {active: false, integrationID: 'opencode-go', value: {type: 'key', key: 'k'}},
            {active: true, integrationID: 'opencode-go', value: {type: 'token', key: 'k'}},
            {active: true, integrationID: 'opencode-go', value: {type: 'key', key: '   '}},
            {active: true, integrationID: 'opencode-go', value: {type: 'key', key: 42}},
            null,
        ])), null);
    });
});

describe('sanitizeHistory', () => {
    test('devuelve lista vacía para entradas no válidas', () => {
        assert.deepEqual(sanitizeHistory(null), []);
        assert.deepEqual(sanitizeHistory({}), []);
        assert.deepEqual(sanitizeHistory('texto'), []);
    });

    test('filtra, normaliza y recorta las últimas 96 entradas', () => {
        const entries = [
            null,
            {at: 0, percent: 10},
            {at: '1', percent: 20},
            {at: 2, percent: '30'},
            {at: 3, percent: Number.NaN},
            {at: 4, percent: -5},
            {at: 5, percent: 150},
        ];
        for (let i = 0; i < 120; i++)
            entries.push({at: i + 10, percent: i % 100});

        const result = sanitizeHistory(entries);
        assert.equal(result.length, MAX_HISTORY_ENTRIES);
        assert.deepEqual(result[0], {at: 34, percent: 24});
        assert.deepEqual(result[result.length - 1], {at: 129, percent: 19});
        assert.deepEqual(sanitizeHistory([
            {at: 4, percent: -5},
            {at: 5, percent: 150},
        ]), [
            {at: 4, percent: 0},
            {at: 5, percent: 100},
        ]);
    });
});

describe('recordHistoryPoint', () => {
    test('añade puntos nuevos y evita duplicados cercanos iguales', () => {
        const history = [];
        assert.equal(recordHistoryPoint(history, 42, 1000), true);
        assert.deepEqual(history, [{at: 1000, percent: 42}]);

        assert.equal(recordHistoryPoint(history, 42, 31000), false);
        assert.deepEqual(history, [{at: 1000, percent: 42}]);

        assert.equal(recordHistoryPoint(history, 43, 32000), true);
        assert.equal(recordHistoryPoint(history, 42, 61000), true);
        assert.deepEqual(history, [
            {at: 1000, percent: 42},
            {at: 32000, percent: 43},
            {at: 61000, percent: 42},
        ]);
    });

    test('limita el historial a 96 entradas y normaliza porcentajes', () => {
        const history = Array.from({length: MAX_HISTORY_ENTRIES}, (_, index) => ({
            at: index * 60000,
            percent: index,
        }));
        assert.equal(recordHistoryPoint(history, 150, 9999999), true);
        assert.equal(history.length, MAX_HISTORY_ENTRIES);
        assert.deepEqual(history[0], {at: 60000, percent: 1});
        assert.deepEqual(history[history.length - 1], {at: 9999999, percent: 100});

        assert.equal(recordHistoryPoint(history, -10, 10000000), true);
        assert.equal(history[history.length - 1].percent, 0);
    });
});

describe('usageErrorCode', () => {
    test('clasifica códigos HTTP y errores de respuesta', () => {
        assert.equal(usageErrorCode({status: 401}), 'unauthorized');
        assert.equal(usageErrorCode({status: 403}), 'forbidden');
        assert.equal(usageErrorCode({status: 429}), 'http-429');
        assert.equal(usageErrorCode({status: 500}), 'server');
        assert.equal(usageErrorCode({status: 503}), 'server');
        assert.equal(usageErrorCode({status: 404}), 'http');
        assert.equal(usageErrorCode({status: 400}), 'http');
        assert.equal(usageErrorCode({code: 'invalid-response'}), 'invalid-response');
        assert.equal(usageErrorCode({status: 0, code: 'invalid-response'}), 'invalid-response');
        assert.equal(usageErrorCode({}), 'network');
        assert.equal(usageErrorCode(null), 'network');
    });
});
