import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DeterministicAmapClient as Client, buildDeterministicAmapLinks, extractCleanAmapUri, haversineKm,
  mergeQianyuSpatialInsight as merge, normalizeMunicipalityAddress, planDeterministicRouteStrategy as route,
  sanitizeNullableNumber as number, sanitizeString, validateAndNormalizeLngLat as normalize,
} from '../src/amap-deterministic-engine.mjs';

// Fixed state, no network or real credentials. Replay via --test-name-pattern.
let seed = 20261221;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const points = [[73.3, 3.8], [135.2, 53.7], [73.3, 53.7], [135.2, 3.8],
  ...Array.from({ length: 256 }, () => [73.3 + random() * 61.9, 3.8 + random() * 49.9])];
const bad = [undefined, null, false, true, NaN, Infinity, -Infinity, '', '  ', '\n', '0x64', '1km', [], [100], {}];
const offline = (requestJson) => Object.assign(new Client({ apiKey: '', offline: true }), { requestJson });
const client = (fetchImpl, options) => new Client({ apiKey: 'fixture-only', minIntervalMs: 0, fetchImpl, ...options });
const response = (data) => ({ json: async () => data });
const weather = { status: '1', lives: [{ city: '重庆市', temperature: '0' }] };

test('1 · curated identity and region survive permutations, invalid candidates and city fallback', async () => {
  const local = { pname: '重庆市', cityname: [], name: '白帝城', id: 'gate', location: '109.573713,31.046182' };
  const area = { city: '重庆', expectedProvince: '重庆市' };
  const others = [{ ...local, location: '0,0' }, { ...local, pname: '湖北省' }, { ...local, name: '停车场', id: 'lot' }];
  for (const other of others) for (const poses of [[local, other], [other, local]]) {
    const c = offline(async () => ({ status: '1', pois: poses }));
    for (const expectedPoiId of ['', 'gate']) {
      const p = await c.resolvePlaceSmart('白帝城', { ...area, expectedPoiId });
      assert.deepEqual([p.city, p.poiId, p.coordinates], ['重庆市', 'gate', [109.573713, 31.046182]]);
    }
    await assert.rejects(c.resolvePlaceSmart('白帝城', { ...area, expectedPoiId: 'missing' }), /参访点/);
  }
  const g = { province: '湖北省', city: '襄阳市', location: '112,32' };
  for (const invalid of [null, { ...g, city: '宜昌市' }, { ...g, location: [] }]) {
    const c = offline(async url => {
      if (url.pathname.includes('place')) return { status: '1', pois: [] };
      assert.equal(url.searchParams.get('city'), '襄阳市');
      return { status: '1', geocodes: [invalid, g] };
    });
    assert.deepEqual((await c.resolvePlaceSmart('隆中', { city: '襄阳市' })).coordinates, [112, 32]);
  }
});

test('2 · missing primitives differ from zero, and city normalization is idempotent', () => {
  for (const value of bad) assert.equal(number(value), null, JSON.stringify(value));
  for (const zero of [0, '0', '0.00', ' 0 ']) {
    assert.equal(number(zero), 0);
    assert.equal(number(zero, { treatZeroAsNull: true }), null);
  }
  for (const province of ['北京', '上海', '天津', '重庆']) for (const city of [null, '', '  ', [], [[]]]) {
    const clean = normalizeMunicipalityAddress({ province, city });
    assert.equal(clean.city, province);
    assert.deepEqual(normalizeMunicipalityAddress(clean), clean);
    assert.equal(sanitizeString(city, province), province);
  }
});

test('3 · both axis orders, representations and six-decimal round trips agree', () => {
  for (const [lng, lat] of points) {
    const pair = [lng, lat].map(n => Number(n.toFixed(6)));
    const reversed = normalize([lat, lng]);
    assert.equal(reversed.reason, 'LAT_LNG_SWAPPED');
    assert.deepEqual(reversed.suggestedCoordinates, pair);
    for (const form of [[lng, lat], { lng, lat }, { longitude: lng, latitude: lat }, [lng, lat].join(','), [lat, lng]]) {
      const value = normalize(form, { autoFixSwapped: true });
      assert.deepEqual(value.coordinates, pair);
      assert.deepEqual(normalize(value.locationString).coordinates, pair);
    }
  }
  for (const v of [...bad, 73.2999999, 135.2000001]) assert.equal(normalize([v, 30]).valid, false);
});

test('4 · route symmetry, historical speed monotonicity, threshold transitions and invalid speeds', () => {
  const origin = [115, 30];
  for (const destination of [origin, ...points, ...[0.85, 0.86, 4.31, 4.32].map(d => [115, 30 + d])]) {
    const km = haversineKm(origin, normalize(destination).coordinates);
    assert.ok(Math.abs(km - haversineKm(normalize(destination).coordinates, origin)) < 1e-8);
    for (const [requestedMode, limit] of [['walking', 95], ['riding', 480], ['bicycling', 480]]) {
      const r = route({ origin, destination, requestedMode, city: '襄阳' });
      assert.equal(r.effectiveMode, km > limit ? 'driving' : requestedMode);
      assert.equal(r.cityd, '襄阳');
    }
    const days = [12, 24, 48].map(ancientSpeedKmPerDay => {
      const r = route({ origin, destination, eraMode: 'historical', ancientSpeedKmPerDay });
      assert.equal(r.estimatedAncientRoadKm, Number((km * 1.32).toFixed(1)));
      assert.ok(r.estimatedAncientDays >= 0.5 && Number.isFinite(r.estimatedAncientDays));
      return r.estimatedAncientDays;
    });
    assert.ok(days[0] >= days[1] && days[1] >= days[2]);
  }
  for (const speed of [0, -1, null, NaN, Infinity, 'abc', ' ', Number.MIN_VALUE]) {
    assert.throws(() => route({ origin, destination: points[0], eraMode: 'historical', ancientSpeedKmPerDay: speed }), /速度/);
  }
});

test('5 · concurrent identical reads share one attempt, distinct reads stay separate, failures release the queue', async () => {
  let fail = true;
  const c = client(async () => {
    if (fail) throw Error('offline fixture');
    return response(weather);
  });
  for (const n of [2, 5, 100]) {
    const before = c.stats.networkRequests;
    const results = await Promise.allSettled(Array.from({ length: n }, () => c.getLiveWeather('重庆市')));
    assert.ok(results.every(r => fail ? r.status === 'rejected' : r.value.temperatureC === 0));
    assert.equal(c.stats.networkRequests - before, 1);
    fail = false;
  }
  await Promise.all(['A', 'B', 'C'].map(city => c.getLiveWeather(city)));
  assert.equal(c.stats.networkRequests, 6);
});

test('5 · cache replay ignores credential rotation, rejects malformed and failed payloads, never fetches offline', async t => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'atlas-property-'));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const writer = client(async () => response(weather), { cacheDir });
  const expected = await writer.getLiveWeather('重庆市');
  const [file] = readdirSync(cacheDir).map(f => join(cacheDir, f));
  assert.ok(!readFileSync(file, 'utf8').includes(writer.apiKey));
  for (const apiKey of ['', 'rotated']) {
    const reader = client(() => assert.fail('offline fetch'), { cacheDir, offline: true, apiKey });
    assert.deepEqual(await reader.getLiveWeather('重庆市'), expected);
    await assert.rejects(reader.getLiveWeather('上海市'), /缺少有效缓存/);
    assert.deepEqual(reader.stats, { cacheHits: 1, networkRequests: 0 });
  }
  for (const payload of [null, {}, [], { status: '0' }, { status: '0', code: 1 }, { status: '1', infocode: '10021' }]) {
    writeFileSync(file, payload ? JSON.stringify({ payload }) : '{');
    const reader = client(() => assert.fail('offline fetch'), { cacheDir, offline: true });
    await assert.rejects(reader.getLiveWeather('重庆市'), /缺少有效缓存/);
    assert.deepEqual(reader.stats, { cacheHits: 0, networkRequests: 0 });
  }
});

test('5 · failed HTTP requests, inconsistent statuses and reflected keys cannot populate the cache', async t => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'atlas-cache-'));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  for (const apiKey of ['fixture-reflected', 'fixture & /']) {
    for (const body of [{ status: '0', code: 1 }, { ...weather, echo: apiKey }, { ...weather, echo: encodeURIComponent(apiKey) }]) {
      const c = client(async () => response(body), { apiKey, cacheDir });
      await c.getLiveWeather('A');
      assert.deepEqual(readdirSync(cacheDir), []);
    }
  }
  for (const status of [400, 401, 503]) {
    const c = client(async () => ({ ...response(weather), ok: false, status }), { cacheDir });
    await assert.rejects(c.getLiveWeather('A'), new RegExp('HTTP ' + status));
    assert.deepEqual(readdirSync(cacheDir), []);
  }
});

test('5 · POST payloads, bypass requests and distinct cities never coalesce', async () => {
  const c = client(async () => response(weather));
  const url = new URL('https://example.invalid/resource');
  for (const options of [{ method: 'POST', body: { x: 1 } }, { bypassCache: true }]) {
    const before = c.stats.networkRequests;
    await Promise.all(Array.from({ length: 5 }, () => c.requestJson(url, options)));
    assert.equal(c.stats.networkRequests - before, 5);
  }
});

test('5 · generated request schedules retain minimum gaps and bounded exponential retries', async t => {
  for (const invalid of [-1, NaN, Infinity, '380', null]) {
    assert.throws(() => new Client({ minIntervalMs: invalid }), /间隔/);
    assert.throws(() => new Client({ maxRetries: invalid }), /重试/);
  }
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10000 });
  const drain = () => new Promise(resolve => setImmediate(resolve));
  for (const gap of [1, 80, 380]) {
    const times = [];
    const c = client(() => { times.push(Date.now()); return response(weather); }, { minIntervalMs: gap });
    const pending = Promise.all(['A', 'B', 'C'].map(k => c.getLiveWeather(k)));
    await drain();
    for (const n of [1, 2]) {
      t.mock.timers.tick(gap - 1);
      await drain();
      assert.equal(times.length, n);
      t.mock.timers.tick(1);
      await drain();
    }
    await pending;
    assert.equal(times.at(-1) - times[0], gap * 2);
  }
  for (const maxRetries of [0, 1, 2, 3]) {
    const c = client(() => response({ infocode: '10021' }), { maxRetries });
    const done = assert.rejects(c.getLiveWeather('A'), /10021/);
    await drain();
    for (let i = 0; i < maxRetries; i++) {
      t.mock.timers.tick(450 * 2 ** i);
      await drain();
    }
    await done;
    assert.equal(c.stats.networkRequests, 1 + maxRetries);
  }
});

test('6 · encoded names survive URI generation, prefix stripping and optional origin selection', () => {
  for (const [i, coordinates] of points.entries()) {
    const name = "武汉 & '  #?=% 中+" + i;
    const { appTaxiUri, webMarkerUrl, appNaviUri } = buildDeterministicAmapLinks({
      name, coordinates, originCoordinates: i % 2 ? points[0] : undefined,
    });
    for (const [uri, field] of [[appTaxiUri, 'dname'], [webMarkerUrl, 'name'], [appNaviUri, 'poiname']]) {
      assert.equal(new URL(uri).searchParams.get(field), name);
      assert.equal(extractCleanAmapUri('原样展示' + uri), uri);
    }
    assert.equal(new URL(appTaxiUri).searchParams.has('slon'), Boolean(i % 2));
  }
  for (const text of ['https://example.invalid', 'https://amap.com.example.invalid/', 'https://other@amap.com/', '无链接']) {
    assert.equal(extractCleanAmapUri(text), null);
  }
});

test('6 · maps use only valid points in order, with a 16-point cap and no foreign link', async () => {
  for (const n of [0, 1, 16, 17, 40]) {
    const valid = points.slice(0, n).map((coordinates, i) => ({ poiId: String(i), coordinates }));
    const c = offline((url, { body }) => {
      assert.ok(n > 0);
      assert.deepEqual(body.lineList[0].pointInfoList.map(p => p.poiId), valid.slice(0, 16).map(p => p.poiId));
      return { code: 1, data: { schemaUrl: '参考 https://example.com/ 打开amapuri://workInAmap/map' } };
    });
    const result = await c.createPersonalStudyMap({ points: [{ poiId: 'bad', coordinates: [0, 0] }, ...valid] });
    assert.equal(result?.pointCount ?? 0, Math.min(n, 16));
    if (n) assert.equal(result.schemaUri, 'amapuri://workInAmap/map');
  }
});

test('7 · Qianyu never overwrites measured counts, distinguishes missing and zero, rejects invalid scores', () => {
  for (let i = 0; i <= 100; i++) {
    const poiCounts = Object.freeze({ dining: i, hotel: 0 });
    const base = Object.freeze({ poiCounts });
    for (const score of [i, String(i)]) {
      const r = merge(base, { poiCounts: { hotel: 999 }, walk15MinScore: score });
      assert.equal(r.qianyuMetrics.walk15MinScore, i);
      assert.equal(r.poiCounts.hotel, 0);
      assert.equal(r.poiCounts.dining, i);
    }
  }
  for (const v of [null, undefined, '  ', '']) assert.equal(merge({}, { walk15MinScore: v }).qianyuEnriched, false);
  for (const v of [false, {}, [1], '0x55', 101, -1, Infinity, NaN]) assert.throws(() => merge({}, { walk15MinScore: v }), /评分/);
  for (const field of ['heatLevel', 'peakHours', 'visitorPortrait', 'ancientVsModernGapInsight', 'commercialOpportunity']) {
    for (const v of [false, 0, [], {}]) assert.throws(() => merge({}, { [field]: v }), /文本/);
  }
});

test('search counts come from count rather than detail length, missing measurements never become zero', async () => {
  for (const count of ['0', 0, '3', 401]) {
    const c = offline(() => ({ status: '1', count, pois: Number(count) ? [{ name: '测试地点' }] : [] }));
    const result = await c.scanNearbyByRadius(points[0]);
    assert.deepEqual(Object.values(result.poiCounts), Array(5).fill(Number(count)));
    if (Number(count)) assert.equal(result.topNearbyPois[0].distanceMeters, null);
  }
  for (const invalid of [...bad, -1, 0.5]) {
    const c = offline(() => ({ status: '1', count: invalid }));
    await assert.rejects(c.scanNearbyByRadius(points[0]), /计数/);
  }
  const samples = [1, 2, 3, 4, 5, 0, 9].map(n => ({ biz_ext: { rating: n, cost: String(n * 10) } }));
  const c = offline(() => ({ status: '1', count: 7, pois: samples }));
  const meters = await c.scanNearbyByRadius(points[0]);
  assert.deepEqual([meters.avgDiningRating, meters.avgDiningCost], [3, 30]);
});

test('4 · driving snapshots convert units, retain valid zero and reject unobserved values', async () => {
  const metrics = path => offline(() => ({ status: '1', route: { paths: [path] } }))
    .getDrivingMetrics(points[0], points[1]);
  const noNetwork = offline(() => assert.fail('same location must not be queried'));
  for (const point of points.slice(0, 12)) {
    assert.deepEqual(await noNetwork.getDrivingMetrics(point, point), { distanceKm: 0, durationHours: 0 });
    assert.equal(await noNetwork.getDrivingMetrics(point, null), null);
  }
  for (const n of [0, 1, 2, 10, 88]) {
    assert.deepEqual(await metrics({ distance: n * 1000, duration: String(n * 3600) }), { distanceKm: n, durationHours: n });
  }
  for (const invalid of [...bad, -1]) {
    assert.equal(await metrics({ distance: invalid, duration: '10' }), null);
    assert.equal(await metrics({ distance: 300, duration: invalid }), null);
  }
});
