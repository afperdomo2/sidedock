import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {parseSsOutput} from '../src/lib/ports.js';

describe('parseSsOutput', () => {
    test('devuelve lista vacía con salida vacía o inválida', () => {
        assert.deepEqual(parseSsOutput(''), []);
        assert.deepEqual(parseSsOutput(null), []);
        assert.deepEqual(parseSsOutput(`
            LISTEN 0 128
            LISTEN 0 128 abc 0.0.0.0:*
            LISTEN 0 128 0.0.0.0:0 0.0.0.0:*
            LISTEN 0 128 0.0.0.0:70000 0.0.0.0:*
            LISTEN 0 128 :80 0.0.0.0:*
            LISTEN 0 128 0.0.0.0:abc 0.0.0.0:*
        `), []);
    });

    test('parsea IPv4, IPv6, direcciones locales y fusiona duplicados', () => {
        const output = [
            'LISTEN 0 511 0.0.0.0:3000 0.0.0.0:* users:(("node",pid=1234,fd=20))',
            'LISTEN 0 511 [::]:3000 [::]:* users:(("node",pid=1234,fd=21))',
            'LISTEN 0 4096 127.0.0.1:5432 0.0.0.0:* users:(("postgres",pid=222,fd=5))',
            'LISTEN 0 4096 [::1]:8080 [::]:* users:(("python",pid=333,fd=5))',
            'LISTEN 0 4096 *:3333 *:* users:(("vite",pid=101,fd=1))',
        ].join('\n');

        const ports = parseSsOutput(output);
        assert.deepEqual(ports.map(entry => entry.port), [3000, 3333, 5432, 8080]);

        const port3000 = ports[0];
        assert.equal(port3000.bind, 'todas');
        assert.equal(port3000.url, 'http://localhost:3000');
        assert.equal(port3000.process, 'node');
        assert.deepEqual(port3000.pids, [{pid: 1234, name: 'node'}]);
        assert.equal(port3000.service, 'Next.js / Node');
        assert.equal(port3000.web, true);
        assert.equal(port3000.dev, true);
        assert.equal(port3000.locked, false);
        assert.equal(port3000.docker, null);
        assert.deepEqual(port3000.killablePids, []);
        assert.equal(port3000.protectedOnly, false);

        const port3333 = ports[1];
        assert.equal(port3333.bind, 'todas');
        assert.equal(port3333.dev, true);

        const postgres = ports[2];
        assert.equal(postgres.bind, 'local');
        assert.equal(postgres.url, 'http://localhost:5432');
        assert.equal(postgres.service, 'PostgreSQL');
        assert.equal(postgres.web, false);
        assert.equal(postgres.dev, true);

        const python = ports[3];
        assert.equal(python.bind, 'local');
        assert.equal(python.host, undefined);
        assert.equal(python.url, 'http://localhost:8080');
        assert.equal(python.service, 'HTTP alternativo');
        assert.equal(python.dev, true);
        assert.equal(python.process, 'python');
    });

    test('resuelve direcciones personalizadas IPv4 e IPv6 con zona', () => {
        const output = [
            'LISTEN 0 4096 192.168.1.10:9001 0.0.0.0:* users:(("my-server",pid=444,fd=7))',
            'LISTEN 0 4096 [fe80::1%eth0]:9002 [::]:* users:(("node",pid=555,fd=9))',
        ].join('\n');
        const ports = parseSsOutput(output);

        const ipv4 = ports.find(entry => entry.port === 9001);
        assert.equal(ipv4.bind, '192.168.1.10');
        assert.equal(ipv4.url, 'http://192.168.1.10:9001');
        assert.equal(ipv4.service, '');
        assert.equal(ipv4.web, true);
        assert.equal(ipv4.dev, false);
        assert.equal(ipv4.process, 'my-server');

        const ipv6 = ports.find(entry => entry.port === 9002);
        assert.equal(ipv6.bind, 'fe80::1');
        assert.equal(ipv6.url, 'http://[fe80::1]:9002');
        assert.equal(ipv6.dev, true);
    });

    test('ordena PIDs múltiples y marca puertos bloqueados o desconocidos', () => {
        const output = [
            'LISTEN 0 4096 127.0.0.1:5001 0.0.0.0:* users:(("node",pid=300,fd=1),("node",pid=200,fd=2))',
            'LISTEN 0 4096 0.0.0.0:9100 0.0.0.0:*',
            'LISTEN 0 4096 0.0.0.0:40000 0.0.0.0:* users:(("unknown-bin",pid=666,fd=1))',
        ].join('\n');
        const ports = parseSsOutput(output);

        const multi = ports.find(entry => entry.port === 5001);
        assert.deepEqual(multi.pids, [
            {pid: 200, name: 'node'},
            {pid: 300, name: 'node'},
        ]);
        assert.equal(multi.process, 'node');
        assert.equal(multi.locked, false);

        const locked = ports.find(entry => entry.port === 9100);
        assert.equal(locked.locked, true);
        assert.equal(locked.process, '');
        assert.equal(locked.service, '');
        assert.equal(locked.web, true);
        assert.equal(locked.dev, false);

        const unknown = ports.find(entry => entry.port === 40000);
        assert.equal(unknown.process, 'unknown-bin');
        assert.equal(unknown.service, '');
        assert.equal(unknown.dev, false);
        assert.equal(unknown.protectedOnly, false);
    });
});
