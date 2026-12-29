import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {
    computeDiskBreakdown,
    containerMemory,
    decodeDockerLogStream,
    translateContainerStatus,
    translateDuration,
    translateHealth,
} from '../src/lib/docker.js';

describe('translateDuration', () => {
    test('traduce duraciones especiales y plurales', () => {
        assert.equal(translateDuration(''), '');
        assert.equal(translateDuration('   '), '');
        assert.equal(translateDuration('less than a second'), 'hace menos de un segundo');
        assert.equal(translateDuration('less than a minute'), 'hace menos de un minuto');
        assert.equal(translateDuration('about a minute ago'), 'hace aprox. 1 minuto');
        assert.equal(translateDuration('a minute'), 'hace aprox. 1 minuto');
        assert.equal(translateDuration('about an hour'), 'hace aprox. 1 hora');
        assert.equal(translateDuration('an hour'), 'hace aprox. 1 hora');
        assert.equal(translateDuration('1 second'), 'hace 1 segundo');
        assert.equal(translateDuration('2 minutes'), 'hace 2 minutos');
        assert.equal(translateDuration('3 hours ago'), 'hace 3 horas');
        assert.equal(translateDuration('1 day'), 'hace 1 día');
        assert.equal(translateDuration('5 days'), 'hace 5 días');
        assert.equal(translateDuration('2 weeks'), 'hace 2 semanas');
        assert.equal(translateDuration('3 months'), 'hace 3 meses');
        assert.equal(translateDuration('4 years'), 'hace 4 años');
        assert.equal(translateDuration('weird text'), 'hace weird text');
    });
});

describe('translateHealth', () => {
    test('traduce estados de salud', () => {
        assert.equal(translateHealth(''), '');
        assert.equal(translateHealth('healthy'), 'saludable');
        assert.equal(translateHealth('unhealthy'), 'no saludable');
        assert.equal(translateHealth('health: starting'), 'verificando salud');
        assert.equal(translateHealth('  custom  '), 'custom');
    });
});

describe('translateContainerStatus', () => {
    test('traduce contenedores en marcha con salud y pausa', () => {
        assert.deepEqual(translateContainerStatus('Up 2 hours (healthy)'), {
            text: 'En marcha hace 2 horas · saludable',
            tone: 'running',
        });
        assert.deepEqual(translateContainerStatus('Up 5 minutes (unhealthy)'), {
            text: 'En marcha hace 5 minutos · no saludable',
            tone: 'running',
        });
        assert.deepEqual(translateContainerStatus('Up 1 minute (health: starting)'), {
            text: 'En marcha hace 1 minuto · verificando salud',
            tone: 'running',
        });
        assert.deepEqual(translateContainerStatus('Up About a minute'), {
            text: 'En marcha hace aprox. 1 minuto',
            tone: 'running',
        });
        assert.deepEqual(translateContainerStatus('Up 3 minutes (paused)'), {
            text: 'En pausa hace 3 minutos',
            tone: 'paused',
        });
        assert.deepEqual(translateContainerStatus('Up (healthy)'), {
            text: 'En marcha · saludable',
            tone: 'running',
        });
        assert.deepEqual(translateContainerStatus('Up (paused)'), {
            text: 'En pausa',
            tone: 'paused',
        });
    });

    test('traduce contenedores detenidos', () => {
        assert.deepEqual(translateContainerStatus('Exited (137) 5 minutes ago'), {
            text: 'Detenido hace 5 minutos (código 137)',
            tone: 'exited',
        });
        assert.deepEqual(translateContainerStatus('Exited (0)'), {
            text: 'Detenido (código 0)',
            tone: 'exited',
        });
        assert.deepEqual(translateContainerStatus('exited'), {
            text: 'Detenido',
            tone: 'exited',
        });
    });

    test('traduce el resto de estados y usa el estado normalizado', () => {
        assert.deepEqual(translateContainerStatus('Created'), {text: 'Creado', tone: 'created'});
        assert.deepEqual(translateContainerStatus('', 'created'), {text: 'Creado', tone: 'created'});
        assert.deepEqual(translateContainerStatus('Paused'), {text: 'En pausa', tone: 'paused'});
        assert.deepEqual(translateContainerStatus('', 'paused'), {text: 'En pausa', tone: 'paused'});
        assert.deepEqual(translateContainerStatus('Restarting (1) 2 seconds ago'), {
            text: 'Reiniciando…',
            tone: 'restarting',
        });
        assert.deepEqual(translateContainerStatus('', 'restarting'), {
            text: 'Reiniciando…',
            tone: 'restarting',
        });
        assert.deepEqual(translateContainerStatus('Dead'), {text: 'Terminado', tone: 'dead'});
        assert.deepEqual(translateContainerStatus('', 'dead'), {text: 'Terminado', tone: 'dead'});
        assert.deepEqual(translateContainerStatus('Removal In Progress'), {
            text: 'Eliminando…',
            tone: 'restarting',
        });
        assert.deepEqual(translateContainerStatus('Weird', 'custom'), {
            text: 'Weird',
            tone: 'custom',
        });
        assert.deepEqual(translateContainerStatus(''), {
            text: 'Desconocido',
            tone: 'exited',
        });
        assert.deepEqual(translateContainerStatus(null, 42), {
            text: 'Desconocido',
            tone: 'exited',
        });
    });
});

describe('computeDiskBreakdown', () => {
    test('prefiere los totales explícitos de Docker', () => {
        const result = computeDiskBreakdown({
            ImageUsage: {TotalSize: 100},
            ContainerUsage: {TotalSize: 200},
            VolumeUsage: {TotalSize: 300},
            BuildCacheUsage: {TotalSize: 400},
        });
        assert.deepEqual(result, {
            images: 100,
            containers: 200,
            volumes: 300,
            buildCache: 400,
            total: 1000,
        });
    });

    test('usa LayersSize y suma arreglos como respaldo', () => {
        const result = computeDiskBreakdown({
            LayersSize: 150,
            Containers: [{SizeRw: 10}, {SizeRw: 20}, {SizeRw: 'x'}],
            Volumes: [{UsageData: {Size: 30}}, {}, {UsageData: {Size: 40}}],
            BuildCache: [{Size: 50}, {Size: 60}],
        });
        assert.deepEqual(result, {
            images: 150,
            containers: 30,
            volumes: 70,
            buildCache: 110,
            total: 360,
        });
    });

    test('devuelve ceros si faltan datos', () => {
        assert.deepEqual(computeDiskBreakdown({}), {
            images: 0,
            containers: 0,
            volumes: 0,
            buildCache: 0,
            total: 0,
        });
        assert.deepEqual(computeDiskBreakdown({
            ImageUsage: null,
            ContainerUsage: null,
            VolumeUsage: null,
            BuildCacheUsage: null,
        }), {
            images: 0,
            containers: 0,
            volumes: 0,
            buildCache: 0,
            total: 0,
        });
    });
});

describe('decodeDockerLogStream', () => {
    const encoder = new TextEncoder();

    function frame(type, text) {
        const payload = encoder.encode(text);
        const header = new Uint8Array(8);
        header[0] = type;
        header[4] = (payload.length >>> 24) & 0xff;
        header[5] = (payload.length >>> 16) & 0xff;
        header[6] = (payload.length >>> 8) & 0xff;
        header[7] = payload.length & 0xff;
        return Uint8Array.from([...header, ...payload]);
    }

    test('devuelve vacío para entradas vacías o inválidas', () => {
        assert.equal(decodeDockerLogStream(new Uint8Array()), '');
        assert.equal(decodeDockerLogStream(null), '');
        assert.equal(decodeDockerLogStream('texto'), '');
    });

    test('decodifica texto plano eliminando retornos de carro', () => {
        assert.equal(decodeDockerLogStream(encoder.encode('hola\r\nmundo\r\n')), 'hola\nmundo');
    });

    test('decodifica frames multiplexados de Docker', () => {
        const first = frame(1, 'stdout line\n');
        const second = frame(2, 'stderr line');
        const merged = Uint8Array.from([...first, ...second]);
        assert.equal(decodeDockerLogStream(merged), 'stdout line\nstderr line');
    });

    test('ignora cabeceras HTTP antes del cuerpo multiplexado', () => {
        const header = encoder.encode('HTTP/1.1 200 OK\r\nContent-Type: application/vnd.docker.raw-stream\r\n\r\n');
        const body = frame(1, 'log line');
        const merged = Uint8Array.from([...header, ...body]);
        assert.equal(decodeDockerLogStream(merged), 'log line');
    });

    test('tolera frames truncados o con tipo inválido', () => {
        const truncatedHeader = new Uint8Array([1, 0, 0, 0, 0, 0, 0, 10, 65, 66]);
        assert.equal(typeof decodeDockerLogStream(truncatedHeader), 'string');
        const badType = new Uint8Array([9, 0, 0, 0, 0, 0, 0, 1, 65]);
        assert.equal(typeof decodeDockerLogStream(badType), 'string');
        assert.equal(typeof decodeDockerLogStream(new Uint8Array([1])), 'string');
    });
});

describe('containerMemory', () => {
    test('devuelve 0 sin estadísticas', () => {
        assert.equal(containerMemory(null), 0);
        assert.equal(containerMemory({}), 0);
    });

    test('resta la memoria inactiva disponible', () => {
        assert.equal(containerMemory({memory_stats: {usage: 1000}}), 1000);
        assert.equal(containerMemory({
            memory_stats: {usage: 1000, stats: {total_inactive_file: 200}},
        }), 800);
        assert.equal(containerMemory({
            memory_stats: {usage: 1000, stats: {inactive_file: 300}},
        }), 700);
        assert.equal(containerMemory({
            memory_stats: {usage: 1000, stats: {cache: 400}},
        }), 600);
        assert.equal(containerMemory({
            memory_stats: {usage: 100, stats: {total_inactive_file: 500}},
        }), 0);
    });
});
