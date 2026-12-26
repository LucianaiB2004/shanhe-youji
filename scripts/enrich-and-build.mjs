#!/usr/bin/env node
/** Build the local atlas and its AMap QR codes. --offline requires a complete response cache. */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ANCIENT_ROAD_FACTOR,
  buildDeterministicAmapLinks,
  DeterministicAmapClient,
  mergeQianyuSpatialInsight,
  planDeterministicRouteStrategy,
} from '../src/amap-deterministic-engine.mjs';

const require = createRequire(import.meta.url);

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..');
const QRCode = require(require.resolve('qrcode', { paths: [projectRoot, join(projectRoot, '..', 'toolchain')] }));

const seedPath = join(projectRoot, 'data', 'chapters-seed.json');
const qianyuSlotsPath = join(projectRoot, 'data', 'qianyu-slots.json');
const cacheDir = join(projectRoot, '.cache', 'amap-http');
const publicDir = join(projectRoot, 'public');
const dataOutDir = join(publicDir, 'data');
const qrOutDir = join(publicDir, 'assets', 'qr');

function writeTextIfChanged(path, contents) {
  if (existsSync(path) && readFileSync(path, 'utf8') === contents) return;
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, contents, 'utf8');
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function main() {
  const start = performance.now();
  const offline = process.argv.includes('--offline');
  const apiKey =
    process.env.AMAP_MAPS_API_KEY || process.env.AMAP_KEY || process.env.AMAP_WEBSERVICE_KEY;
  if (!offline && !apiKey) {
    throw new Error('请设置高德 Web 服务 Key，或使用 --offline 从已有缓存重建');
  }

  mkdirSync(dataOutDir, { recursive: true });
  mkdirSync(qrOutDir, { recursive: true });

  const seed = JSON.parse(readFileSync(seedPath, 'utf8'));
  const qianyuRaw = existsSync(qianyuSlotsPath)
    ? JSON.parse(readFileSync(qianyuSlotsPath, 'utf8'))
    : { slots: {} };
  const qianyuSlots = qianyuRaw.slots || {};

  const client = new DeterministicAmapClient({
    apiKey,
    cacheDir,
    minIntervalMs: 380,
    offline,
  });

  const enrichedChapters = [];
  const reports = {};
  const chapterQrFiles = new Map();
  for (const chapter of seed.chapters) {
    const enrichedEvents = [];
    for (let i = 0; i < chapter.events.length; i += 1) {
      const ev = chapter.events[i];
      const resolvedPoi = await client.resolvePlaceSmart(ev.searchQuery, {
        city: ev.searchCity,
        expectedProvince: ev.expectedProvince,
        expectedPoiId: ev.expectedPoiId,
      });

      const { appTaxiUri } = buildDeterministicAmapLinks(resolvedPoi);
      chapterQrFiles.set(join(qrOutDir, 'taxi-' + ev.id + '.svg'),
        await QRCode.toString(appTaxiUri, { type: 'svg', margin: 4, width: 220 }));

      const liveBaseline = await client.scanNearbyByRadius(resolvedPoi.coordinates, {
        radiusMeters: 1000,
      });

      const liveWeather = await client.getLiveWeather(resolvedPoi.city || ev.searchCity);
      const rawInsight = mergeQianyuSpatialInsight(liveBaseline, qianyuSlots[ev.id] || null);
      if (rawInsight.qianyuEnriched) reports[ev.id] = rawInsight.qianyuMetrics;
      const spatialInsight = {
        radiusMeters: liveBaseline.radiusMeters,
        observedSince: liveBaseline.observedSince,
        observedThrough: liveBaseline.observedThrough,
        poiCounts: rawInsight.poiCounts,
        avgDiningRating: rawInsight.avgDiningRating,
        avgDiningCost: rawInsight.avgDiningCost,
        topNearbyPois: rawInsight.topNearbyPois,
        qianyuEnriched: rawInsight.qianyuEnriched,
        // Keep full reports out of the cover payload. Loaded on chapter entry.
        qianyuMetrics: null,
      };

      let legFromPrev = null;
      if (i > 0) {
        const prev = enrichedEvents[i - 1];
        const routePlan = planDeterministicRouteStrategy({
          origin: prev.coordinates,
          destination: resolvedPoi.coordinates,
          eraMode: 'historical',
          ancientSpeedKmPerDay: chapter.ancientSpeedKmPerDay ?? 25,
        });
        const driving = await client.getDrivingMetrics(prev.coordinates, resolvedPoi.coordinates);
        legFromPrev = {
          fromAncientPlace: prev.ancientPlace,
          straightKm: routePlan.straightKm,
          estimatedAncientRoadKm: routePlan.estimatedAncientRoadKm,
          estimatedAncientDays: routePlan.estimatedAncientDays,
          modernDrivingKm: driving?.distanceKm ?? null,
          modernDrivingHours: driving?.durationHours ?? null,
        };
      }

      const { searchQuery, searchCity, expectedProvince, expectedPoiId, ...runtimeEvent } = ev;
      enrichedEvents.push({
        ...runtimeEvent,
        coordinates: resolvedPoi.coordinates,
        resolvedPoi: {
          poiId: resolvedPoi.poiId,
          name: resolvedPoi.name,
          province: resolvedPoi.province,
          city: resolvedPoi.city,
          district: resolvedPoi.district,
          address: resolvedPoi.address,
          type: resolvedPoi.type,
          keytag: resolvedPoi.keytag,
          rating: resolvedPoi.rating,
        },
        liveWeather: liveWeather
          ? { city: liveWeather.city, weather: liveWeather.weather, temperatureC: liveWeather.temperatureC, reportTime: liveWeather.reportTime }
          : null,
        spatialInsight,
        legFromPrev,
      });
    }

    // An existing AMap share keeps the title used to issue it, even after editorial revisions.
    const { studyMapTitle = chapter.title, ...publicChapter } = chapter;
    const personalStudyMap = await client.createPersonalStudyMap({
      orgName: `知史识地·${chapter.protagonist.name}研学地图`,
      title: studyMapTitle,
      points: enrichedEvents.map((e) => ({
        name: `${e.ancientPlace}（${e.resolvedPoi.name}）`,
        coordinates: e.coordinates,
        poiId: e.resolvedPoi.poiId,
      })),
      sceneType: 1,
    });

    if (personalStudyMap?.schemaUri) {
      const qrSvg = await QRCode.toString(personalStudyMap.schemaUri, {
        type: 'svg',
        margin: 1,
        width: 176,
        color: { dark: '#181715', light: '#FFFFFF' },
      });
      const svgFilename = `${chapter.id}.svg`;
      chapterQrFiles.set(join(qrOutDir, svgFilename), qrSvg);
      personalStudyMap.qrCodeImageUrl = `./assets/qr/${svgFilename}`;
    }

    enrichedChapters.push({
      ...publicChapter,
      ancientRoadFactor: ANCIENT_ROAD_FACTOR,
      events: enrichedEvents,
      personalStudyMap,
    });
  }

  const outJsonPath = join(dataOutDir, 'chapters.json');
  const previousText = existsSync(outJsonPath) ? readFileSync(outJsonPath, 'utf8') : '';
  let lastBuild;
  if (previousText) {
    try {
      lastBuild = JSON.parse(previousText).appMeta?.builtAt;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      console.warn('已有数据包无法解析，将用本次构建结果替换。');
    }
  }
  const finalPayload = {
    appMeta: {
      ...seed.appMeta,
      builtAt: lastBuild,
      coordinateSystem: 'GCJ-02',
    },
    chapters: enrichedChapters,
  };

  // builtAt marks a change of published content, so an identical replay keeps its ETag.
  if (!lastBuild || JSON.stringify(finalPayload) !== previousText) {
    finalPayload.appMeta.builtAt = new Date().toISOString();
  }
  const jsonText = JSON.stringify(finalPayload);
  const reportText = JSON.stringify(reports);
  if (apiKey && (jsonText.includes(apiKey) || reportText.includes(apiKey))) {
    throw new Error('安全断言失败：输出数据包含明文 API Key');
  }
  for (const [path, svg] of chapterQrFiles) writeTextIfChanged(path, svg);
  writeTextIfChanged(join(dataOutDir, 'qianyu.json'), reportText);
  writeTextIfChanged(outJsonPath, jsonText);

  console.log(
    `编译成功 · ${enrichedChapters.length} 卷 · 缓存命中 ${client.stats.cacheHits} · 网络请求 ${client.stats.networkRequests} · 编译 ${Math.round(performance.now() - start)} ms`
  );
}

main().catch((err) => {
  console.error('编译失败:', err.message);
  process.exitCode = 1;
});
