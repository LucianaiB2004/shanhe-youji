import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { weatherLocation, parseCurrent } from '../public/weather.js';

const atlas = JSON.parse(readFileSync(new URL('../public/data/chapters.json', import.meta.url), 'utf8'));
const events = atlas.chapters.flatMap(ch => ch.events);

test('两卷 13 个内置参访点的天气查询仅包含约略坐标和必要的气象字段', () => {
  const points = events.map(weatherLocation).filter(Boolean);
  assert.equal(points.length, 13);
  assert.equal(new Set(points.map(p => p.name)).size, 13);
  for (const { url } of points) {
    assert.equal(url.origin, 'https://api.open-meteo.com');
    assert.deepEqual([...url.searchParams.keys()], ['latitude', 'longitude', 'current', 'timeformat']);
    assert.equal(url.searchParams.get('current'), 'temperature_2m,weather_code');
    assert.equal(url.searchParams.get('timeformat'), 'unixtime');
  }
});

test('自建站点、未知 ID 或位置不符时不请求天气', () => {
  for (const event of [null, {}, { ...events[0], id: 'private' }, { ...events[0], coordinates: [1, 2] }]) {
    assert.equal(weatherLocation(event), null);
  }
});

test('天气保留 0℃、晴天与负温，拒绝过期、缺失或不支持的模型值', () => {
  const now = Date.parse('2026-12-24T11:30:00Z');
  const current = { temperature_2m: 0, weather_code: 0, time: now / 1000 };
  const units = { temperature_2m: '°C', time: 'unixtime' };
  const read = (values, current_units = units) => parseCurrent({
    current: { ...current, ...values }, current_units,
  }, now);
  assert.deepEqual(read({}), { stamp: now, label: '晴 0℃' });
  assert.equal(read({ temperature_2m: -2.7, weather_code: 2 }).label, '多云 -2.7℃');
  for (const values of [
    { time: now / 1000 - 3601 }, { time: now / 1000 + 600 },
    { temperature_2m: null }, { temperature_2m: NaN }, { weather_code: null },
    { weather_code: 800 },
  ]) assert.throws(() => read(values));
  assert.throws(() => read({}, { ...units, temperature_2m: '°F' }));
  assert.throws(() => parseCurrent({ error: true }));
});
