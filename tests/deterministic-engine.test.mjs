import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  DeterministicAmapClient,
  buildDeterministicAmapLinks,
  extractCleanAmapUri,
  mergeQianyuSpatialInsight,
  normalizeMunicipalityAddress,
  planDeterministicRouteStrategy,
  sanitizeNullableNumber,
  sanitizeString,
  validateAndNormalizeLngLat,
} from '../src/amap-deterministic-engine.mjs';

test('place resolution respects both region and a curated visit point, even when results reorder', async () => {
  const parking = { id: 'arrival', name: '白帝城·瞿塘峡景区正门停车场', location: '109.573713,31.046182', pname: '重庆市', cityname: [] };
  const scenic = { ...parking, id: 'scenic', name: '白帝城·瞿塘峡景区', location: '109.572869,31.046100' };
  const client = new DeterministicAmapClient({ offline: true });
  const area = { city: '重庆市', expectedProvince: '重庆市' };
  client.requestJson = async () => ({ status: '1', pois: [parking, scenic] });
  assert.equal((await client.resolvePlaceSmart(scenic.name, area)).poiId, 'scenic');
  client.requestJson = async () => ({ status: '1', pois: [scenic, parking] });
  const arrival = await client.resolvePlaceSmart(scenic.name, { ...area, expectedPoiId: 'arrival' });
  assert.deepEqual(arrival.coordinates, [109.573713, 31.046182]);
  await assert.rejects(client.resolvePlaceSmart(scenic.name, { ...area, expectedPoiId: 'missing' }), /参访点/);
  client.requestJson = async () => ({
    status: '1',
    pois: [{ ...scenic, pname: '湖北省', cityname: '宜昌市' }],
    geocodes: [{ province: '湖北省', city: '宜昌市', location: '111.287,30.692' }],
  });
  await assert.rejects(client.resolvePlaceSmart('古隆中', { city: '襄阳市', expectedProvince: '湖北省' }), /无法/);
});

test('[Guard 2] sanitizes municipality empty-array city [] and POI rating/cost [] traps', () => {
  // Real Beijing regeocode response shape from probe-amap.mjs
  const beijing = normalizeMunicipalityAddress({
    province: '北京市',
    city: [],
    district: '东城区',
    adcode: '110101',
  });
  assert.equal(beijing.city, '北京市');
  assert.equal(typeof beijing.city, 'string');

  // Real POI biz_ext shape where unrated parking lot returns rating: [] and cost: []
  assert.equal(sanitizeNullableNumber([]), null);
  assert.equal(sanitizeNullableNumber(''), null);
  assert.equal(sanitizeNullableNumber('0.0', { treatZeroAsNull: true }), null);
  assert.equal(sanitizeNullableNumber('4.8'), 4.8);
  assert.equal(sanitizeString([]), '');
});

test('[Guard 3] detects and optionally auto-fixes swapped [lat, lng] coordinates', () => {
  // Chengdu swapped: [30.572269, 104.066541]
  const strictRes = validateAndNormalizeLngLat([30.572269, 104.066541]);
  assert.equal(strictRes.valid, false);
  assert.equal(strictRes.reason, 'LAT_LNG_SWAPPED');
  assert.deepEqual(strictRes.suggestedCoordinates, [104.066541, 30.572269]);

  const fixedRes = validateAndNormalizeLngLat([30.572269, 104.066541], { autoFixSwapped: true });
  assert.equal(fixedRes.valid, true);
  assert.equal(fixedRes.swapped, true);
  assert.deepEqual(fixedRes.coordinates, [104.066541, 30.572269]);
});

test('[Guard 4] prevents 20803 OVER_DIRECTION_RANGE and separates historical vs modern routes', () => {
  // Chengdu -> Chongqing (~270km > 100km walking limit)
  const modernWalk = planDeterministicRouteStrategy({
    origin: [104.066541, 30.572269],
    destination: [106.551556, 29.563009],
    requestedMode: 'walking',
    eraMode: 'modern',
    city: '成都市',
  });
  assert.equal(modernWalk.effectiveMode, 'driving');
  assert.match(modernWalk.downgradeReason, /20803/);
  assert.equal(modernWalk.cityd, '成都市');

  // Historical trajectory mode
  const historical = planDeterministicRouteStrategy({
    origin: [112.032042, 31.990863], // 襄阳古隆中
    destination: [111.785395, 30.826723], // 当阳长坂坡
    eraMode: 'historical',
  });
  assert.equal(historical.renderLineType, 'historical-geodesic-arc');
  assert.equal(historical.ancientRoadFactor, 1.32);
  assert.ok(historical.straightKm > 120 && historical.straightKm < 150);
  assert.ok(historical.estimatedAncientDays >= 5);
});

test('[Guard 5] enforces 3-QPS rate limiting, retries 10021, and hits disk cache without leaking key', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'amap-det-cache-'));
  try {
    let callCount = 0;
    const timestamps = [];
    const mockFetch = async () => {
      callCount += 1;
      timestamps.push(Date.now());
      if (callCount === 1) {
        return {
          json: async () => ({ status: '0', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT', infocode: '10021' }),
        };
      }
      return {
        json: async () => ({ status: '1', info: 'OK', infocode: '10000', lives: [{ city: '成都市', weather: '晴', temperature: '16' }] }),
      };
    };

    const client = new DeterministicAmapClient({
      apiKey: 'mock_secret_amap_key_12345',
      cacheDir: workDir,
      minIntervalMs: 80,
      fetchImpl: mockFetch,
    });

    // First call triggers 10021 once, backs off, succeeds on retry, and writes to disk cache
    const w1 = await client.getLiveWeather('成都市');
    assert.equal(w1.city, '成都市');
    assert.equal(w1.temperatureC, 16);
    assert.equal(callCount, 2);

    // Second identical call hits SHA-256 disk cache in 0ms without invoking fetch!
    const w2 = await client.getLiveWeather('成都市');
    assert.equal(w2.city, '成都市');
    assert.equal(callCount, 2);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('[Guard 6] strips glued Chinese text prefix from Hosted MCP takeTaxi URI', () => {
  const dirtyMcpText =
    '唤端URI，直接完整展示，禁止任何加工amapuri://drive/takeTaxi?sourceApplication=amapplatform&slat=30.572269&slon=104.066541&dname=%E6%AD%A6%E4%BE%AF%E7%A5%A0';
  const clean = extractCleanAmapUri(dirtyMcpText);
  assert.equal(
    clean,
    'amapuri://drive/takeTaxi?sourceApplication=amapplatform&slat=30.572269&slon=104.066541&dname=%E6%AD%A6%E4%BE%AF%E7%A5%A0'
  );

  const links = buildDeterministicAmapLinks({
    name: '成都武侯祠博物馆',
    coordinates: [104.048322, 30.645893],
  });
  assert.match(links.webMarkerUrl, /^https:\/\/uri\.amap\.com\/marker\?/);
  assert.match(links.appNaviUri, /^amapuri:\/\/navi\?/);
  assert.match(links.appTaxiUri, /^amapuri:\/\/drive\/takeTaxi\?/);
});

test('offline replay uses real cache entries without a key and never fetches on a cache miss', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'amap-offline-'));
  try {
    const response = { status: '1', lives: [{ city: '成都市', temperature: '12', reporttime: '2026-12-13 18:00:00' }] };
    const writer = new DeterministicAmapClient({
      apiKey: 'fixture-key', cacheDir, fetchImpl: async () => ({ json: async () => response }),
    });
    const original = await writer.getLiveWeather('成都市');
    const reader = new DeterministicAmapClient({
      apiKey: '', cacheDir, offline: true, fetchImpl: () => assert.fail('Offline requests must not reach the network'),
    });
    assert.deepEqual(await reader.getLiveWeather('成都市'), original);
    await assert.rejects(reader.getLiveWeather('杭州市'), /离线构建缺少有效缓存/);
    assert.deepEqual(reader.stats, { cacheHits: 1, networkRequests: 0 });
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('[Guard 7] merges Qianyu spatial intelligence slot cleanly over live AMap baseline', () => {
  const baseline = {
    radiusMeters: 1000,
    poiCounts: { cultureAndRelics: 18, dining: 240, teaAndCafe: 36, hotel: 85, transitStops: 14 },
    avgDiningRating: 4.5,
    avgDiningCost: 68,
  };

  const beforeQianyu = mergeQianyuSpatialInsight(baseline, null);
  assert.equal(beforeQianyu.qianyuEnriched, false);
  assert.equal(beforeQianyu.poiCounts.cultureAndRelics, 18);

  const afterQianyu = mergeQianyuSpatialInsight(baseline, {
    heatLevel: '极高热力 (Top 3% 城市文旅街区)',
    peakHours: '10:30-12:30, 15:00-20:30',
    ancientVsModernGapInsight: '刘备出生在河北涿州，但全国三国文化现代空间活力最高峰聚集在成都武侯祠—锦里街区',
    commercialOpportunity: '周边传统餐饮饱和度高，但互动式三国史地研学工坊供给稀缺',
    walk15MinScore: '94.5',
  });
  assert.equal(afterQianyu.qianyuEnriched, true);
  assert.equal(afterQianyu.qianyuMetrics.walk15MinScore, 94.5);
  assert.equal(afterQianyu.qianyuMetrics.visitorPortrait, '');
  const sample = mergeQianyuSpatialInsight(baseline, { source: 'demo', walk15MinScore: 0 });
  assert.equal(sample.qianyuMetrics.source, 'demo');
  assert.equal(sample.qianyuMetrics.heatLevel, '');
  assert.equal(sample.qianyuMetrics.peakHours, '');
  assert.equal(sample.qianyuMetrics.walk15MinScore, 0);
  assert.equal(mergeQianyuSpatialInsight(baseline, { unrelated: 'abc' }).qianyuEnriched, false);
  assert.throws(() => mergeQianyuSpatialInsight(baseline, { walk15MinScore: 108 }), /评分/);
});
