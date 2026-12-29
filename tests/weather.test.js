import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {describeWeather} from '../src/lib/weather.js';

describe('describeWeather', () => {
    test('traduce cielo despejado y parcialmente nublado de día y de noche', () => {
        assert.deepEqual(describeWeather(0, 1), {
            description: 'Despejado',
            iconFile: 'clear-day.svg',
        });
        assert.deepEqual(describeWeather(0, 0), {
            description: 'Despejado',
            iconFile: 'clear-night.svg',
        });
        assert.deepEqual(describeWeather(1, 1), {
            description: 'Despejado',
            iconFile: 'clear-day.svg',
        });
        assert.deepEqual(describeWeather(1, 0), {
            description: 'Despejado',
            iconFile: 'clear-night.svg',
        });
        assert.deepEqual(describeWeather(2, 1), {
            description: 'Parc. nublado',
            iconFile: 'partly-cloudy-day.svg',
        });
        assert.deepEqual(describeWeather(2, 0), {
            description: 'Parc. nublado',
            iconFile: 'partly-cloudy-night.svg',
        });
    });

    test('traduce nubosidad, niebla, lluvia, nieve y tormenta', () => {
        assert.deepEqual(describeWeather(3, 1), {
            description: 'Nublado',
            iconFile: 'overcast.svg',
        });
        assert.deepEqual(describeWeather(45, 1), {
            description: 'Niebla',
            iconFile: 'fog.svg',
        });
        assert.deepEqual(describeWeather(48, 1), {
            description: 'Niebla',
            iconFile: 'fog.svg',
        });
        assert.deepEqual(describeWeather(51, 1), {
            description: 'Llovizna',
            iconFile: 'drizzle.svg',
        });
        assert.deepEqual(describeWeather(57, 1), {
            description: 'Llovizna',
            iconFile: 'drizzle.svg',
        });
        assert.deepEqual(describeWeather(61, 1), {
            description: 'Lluvia',
            iconFile: 'rain.svg',
        });
        assert.deepEqual(describeWeather(67, 1), {
            description: 'Lluvia',
            iconFile: 'rain.svg',
        });
        assert.deepEqual(describeWeather(71, 1), {
            description: 'Nieve',
            iconFile: 'snow.svg',
        });
        assert.deepEqual(describeWeather(77, 1), {
            description: 'Nieve',
            iconFile: 'snow.svg',
        });
        assert.deepEqual(describeWeather(80, 1), {
            description: 'Chubascos',
            iconFile: 'rain.svg',
        });
        assert.deepEqual(describeWeather(82, 1), {
            description: 'Chubascos',
            iconFile: 'rain.svg',
        });
        assert.deepEqual(describeWeather(85, 1), {
            description: 'Nieve',
            iconFile: 'snow.svg',
        });
        assert.deepEqual(describeWeather(86, 1), {
            description: 'Nieve',
            iconFile: 'snow.svg',
        });
        assert.deepEqual(describeWeather(95, 1), {
            description: 'Tormenta',
            iconFile: 'storm.svg',
        });
        assert.deepEqual(describeWeather(96, 1), {
            description: 'Tormenta',
            iconFile: 'storm.svg',
        });
        assert.deepEqual(describeWeather(99, 1), {
            description: 'Tormenta',
            iconFile: 'storm.svg',
        });
    });

    test('usa valores por defecto para códigos desconocidos', () => {
        assert.deepEqual(describeWeather(999, 1), {
            description: 'Clima',
            iconFile: 'cloudy.svg',
        });
        assert.deepEqual(describeWeather(-1, 0), {
            description: 'Clima',
            iconFile: 'cloudy.svg',
        });
    });
});
