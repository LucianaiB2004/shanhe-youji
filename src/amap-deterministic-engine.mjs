// Build-time AMap normalization, lookup and rate-limited cache. See docs/数据引擎不变量.md.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function sanitizeString(value, fallback = '') {
  if (Array.isArray(value)) return sanitizeString(value[0], fallback);
  return typeof value === 'string' || Number.isFinite(value) ? String(value).trim() || fallback : fallback;
}

export function sanitizeNullableNumber(value, { treatZeroAsNull = false } = {}) {
  // Reject blank strings, arrays and radix prefixes before Number() can coerce them.
  if (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    value = Number(value);
  }
  return Number.isFinite(value) && !(treatZeroAsNull && value === 0) ? value : null;
}

export function normalizeMunicipalityAddress(input = {}) {
  const province = sanitizeString(input?.province);
  return {
    province, city: sanitizeString(input?.city, province), district: sanitizeString(input?.district),
    township: sanitizeString(input?.township), adcode: sanitizeString(input?.adcode),
  };
}

// These disjoint axis intervals detect reversal. They do not represent a country boundary.
const inBounds = (lng, lat) => lng >= 73.3 && lng <= 135.2 && lat >= 3.8 && lat <= 53.7;
const invalid = (reason, message) => ({ valid: false, reason, message });

export function validateAndNormalizeLngLat(input, { autoFixSwapped = false } = {}) {
  let pair;
  if (typeof input === 'string') pair = input.split(',');
  else if (Array.isArray(input)) pair = input;
  else if (input && typeof input === 'object') pair = [input.lng ?? input.lon ?? input.longitude, input.lat ?? input.latitude];
  else return invalid('INVALID_TYPE', '坐标必须为经纬度数组、对象或字符串');
  if (pair.length !== 2) return invalid('INVALID_FORMAT', '坐标需要两个值，经度在前');
  const lng = sanitizeNullableNumber(pair[0]);
  const lat = sanitizeNullableNumber(pair[1]);
  if (lng === null || lat === null) return invalid('NON_FINITE', '经纬度必须为有限数字');
  const swapped = inBounds(lat, lng);
  if (!swapped && !inBounds(lng, lat)) return invalid('OUT_OF_CHINA_BOUNDS', '坐标超出图册范围');
  const fields = (swapped ? [lat, lng] : [lng, lat]).map(n => n.toFixed(6));
  const coordinates = fields.map(Number);
  if (swapped && !autoFixSwapped) {
    return { ...invalid('LAT_LNG_SWAPPED', '疑似经纬度顺序写反'), suggestedCoordinates: coordinates };
  }
  const result = { valid: true, swapped, coordinates, locationString: fields.join(',') };
  if (swapped) result.warning = '已纠正为经度在前';
  return result;
}

const normalized = input => validateAndNormalizeLngLat(input, { autoFixSwapped: true });

export function haversineKm(coordA, coordB) {
  const [lng1, lat1] = coordA;
  const [lng2, lat2] = coordB;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const ANCIENT_ROAD_FACTOR = 1.32;

export function planDeterministicRouteStrategy({
  origin,
  destination,
  requestedMode = 'driving',
  eraMode = 'modern', // 'historical' | 'modern'
  city = '',
  cityd = '',
  ancientSpeedKmPerDay = 25,
}) {
  const normOrigin = normalized(origin);
  const normDest = normalized(destination);
  if (!normOrigin.valid) throw new Error(`起点非法: ${normOrigin.message}`);
  if (!normDest.valid) throw new Error(`终点非法: ${normDest.message}`);

  const straightKm = haversineKm(normOrigin.coordinates, normDest.coordinates);
  if (eraMode === 'historical') {
    // Both the detour factor and the speed are teaching assumptions, not archival observations.
    const estimatedAncientRoadKm = straightKm * ANCIENT_ROAD_FACTOR;
    const speed = sanitizeNullableNumber(ancientSpeedKmPerDay);
    if (!(speed > 0) || !Number.isFinite(estimatedAncientRoadKm / speed)) throw new Error('古行速度须为可计算的正数');
    const estimatedAncientDays = Math.max(0.5, Number((estimatedAncientRoadKm / speed).toFixed(1)));
    return {
      renderLineType: 'historical-geodesic-arc',
      ancientRoadFactor: ANCIENT_ROAD_FACTOR,
      allowModernComparisonQuery: straightKm >= 0.5,
      comparisonApiMode: straightKm <= 3 ? 'walking' : 'driving',
      straightKm: Number(straightKm.toFixed(1)),
      estimatedAncientRoadKm: Number(estimatedAncientRoadKm.toFixed(1)),
      estimatedAncientDays,
      note: '历史轨迹使用古今空间关系弧线绘制，现代高德路网仅用于“古今时空压缩对比”，不冒充古人真实行军道路。',
    };
  }

  // Modern routing guardrails against 20803 OVER_DIRECTION_RANGE & missing cityd
  let effectiveMode = requestedMode;
  let downgradeReason = null;

  if (requestedMode === 'walking' && straightKm > 95) {
    effectiveMode = 'driving';
    downgradeReason = `两点直线距离 ${straightKm.toFixed(1)}km 超过 95km 步行预警值，改用驾车规划以规避 20803`;
  } else if ((requestedMode === 'bicycling' || requestedMode === 'riding') && straightKm > 480) {
    effectiveMode = 'driving';
    downgradeReason = `两点直线距离 ${straightKm.toFixed(1)}km 超过 480km 骑行预警值，改用驾车规划`;
  }

  const effectiveCity = sanitizeString(city);
  const effectiveCityD = sanitizeString(cityd) || effectiveCity;

  return {
    renderLineType: 'modern-road-polyline',
    effectiveMode,
    downgradeReason,
    straightKm: Number(straightKm.toFixed(1)),
    city: effectiveCity,
    cityd: effectiveCityD,
  };
}

export function extractCleanAmapUri(rawText) {
  for (const [uri] of sanitizeString(rawText).matchAll(/(?:amapuri|https?):\/\/[^\s"'<>]+/gi)) {
    const url = URL.parse(uri);
    if (!url?.hostname || url.username || url.password) continue;
    if (url.protocol === 'amapuri:' || /(^|\.)amap\.com$/i.test(url.hostname)) return uri;
  }
  return null;
}

// An apostrophe is also a delimiter in the link extractor.
const encodeName = (name, fallback) =>
  encodeURIComponent(sanitizeString(name, fallback).toWellFormed()).replaceAll("'", '%27');

export function buildDeterministicAmapLinks({ name, coordinates, originName, originCoordinates }) {
  const norm = normalized(coordinates);
  if (!norm.valid) throw new Error(norm.message);
  const [lng, lat] = norm.coordinates;
  const encodedName = encodeName(name, '目标地点');

  const webMarkerUrl = `https://uri.amap.com/marker?position=${lng},${lat}&name=${encodedName}&src=geo-history-ai&coordinate=gaode&callnative=1`;
  const appNaviUri = `amapuri://navi?sourceApplication=geo_history_ai&lon=${lng}&lat=${lat}&poiname=${encodedName}&dev=0&style=2`;

  let appTaxiUri = `amapuri://drive/takeTaxi?sourceApplication=geo_history_ai&dlon=${lng}&dlat=${lat}&dname=${encodedName}`;
  if (originCoordinates) {
    const normOrig = normalized(originCoordinates);
    if (normOrig.valid) {
      const [slng, slat] = normOrig.coordinates;
      appTaxiUri += `&slon=${slng}&slat=${slat}&sname=${encodeName(originName, '出发地')}`;
    }
  }

  return { webMarkerUrl, appNaviUri, appTaxiUri };
}

export function mergeQianyuSpatialInsight(liveBaseline = {}, qianyuSlot = null) {
  const baseline = {
    sourceType: 'amap-live-api-baseline',
    sourceLabel: '高德开放平台周边检索快照',
    radiusMeters: liveBaseline.radiusMeters || 1000,
    poiCounts: {
      cultureAndRelics: liveBaseline.poiCounts?.cultureAndRelics ?? 0,
      dining: liveBaseline.poiCounts?.dining ?? 0,
      teaAndCafe: liveBaseline.poiCounts?.teaAndCafe ?? 0,
      hotel: liveBaseline.poiCounts?.hotel ?? 0,
      transitStops: liveBaseline.poiCounts?.transitStops ?? 0,
    },
    avgDiningRating: liveBaseline.avgDiningRating ?? null,
    avgDiningCost: liveBaseline.avgDiningCost ?? null,
    topNearbyPois: Array.isArray(liveBaseline.topNearbyPois) ? liveBaseline.topNearbyPois : [],
  };

  const withoutMetrics = { ...baseline, qianyuEnriched: false, qianyuMetrics: null };
  if (!qianyuSlot || typeof qianyuSlot !== 'object' || Array.isArray(qianyuSlot)) return withoutMetrics;

  const fields = ['heatLevel', 'peakHours', 'visitorPortrait', 'ancientVsModernGapInsight', 'commercialOpportunity'];
  const descriptions = {};
  for (const field of fields) {
    if (qianyuSlot[field] != null && typeof qianyuSlot[field] !== 'string') {
      throw new Error(`千舆字段 ${field} 须为文本`);
    }
    descriptions[field] = sanitizeString(qianyuSlot[field]);
  }
  const rawScore = qianyuSlot.walk15MinScore;
  const score = sanitizeNullableNumber(rawScore);
  if (rawScore != null && !(typeof rawScore === 'string' && !rawScore.trim()) && (score === null || score < 0 || score > 100)) {
    throw new Error('千舆步行评分须为 0 到 100 的数值');
  }
  if (score === null && !Object.values(descriptions).some(Boolean)) return withoutMetrics;

  return {
    ...baseline,
    sourceType: 'qianyu-import',
    sourceLabel: '千舆导入数据与高德周边检索快照',
    qianyuEnriched: true,
    qianyuMetrics: {
      ...descriptions,
      source: sanitizeString(qianyuSlot.source),
      walk15MinScore: score,
      queriedAt: sanitizeString(qianyuSlot.queriedAt),
    },
  };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const throttled = data => String(data?.infocode) === '10021' || String(data?.info).includes('CUQPS_HAS_EXCEEDED_THE_LIMIT');
function cacheable(data) {
  if (!data || throttled(data)) return false;
  const signals = [['status', '1'], ['code', 1], ['errcode', 0]].filter(([key]) => Object.hasOwn(data, key));
  return signals.length > 0 && signals.every(([key, expected]) => data[key] === expected);
}

export class DeterministicAmapClient {
  constructor({
    apiKey = process.env.AMAP_MAPS_API_KEY || process.env.AMAP_KEY || process.env.AMAP_WEBSERVICE_KEY,
    cacheDir = null,
    minIntervalMs = 375,
    maxRetries = 3,
    fetchImpl = globalThis.fetch,
    offline = false,
  } = {}) {
    if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0 || !Number.isSafeInteger(maxRetries) || maxRetries < 0) {
      throw new Error('请求间隔须非负，重试次数须为非负整数');
    }
    this.apiKey = apiKey;
    this.cacheDir = cacheDir;
    this.minIntervalMs = minIntervalMs;
    this.maxRetries = maxRetries;
    this.fetchImpl = fetchImpl;
    this.offline = offline;
    this.stats = { cacheHits: 0, networkRequests: 0 };
    this._queue = Promise.resolve();
    this._lastRequestAt = -Infinity;
    this._inFlight = new Map();

    if (this.cacheDir) {
      mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  _url(path, params) {
    const url = new URL(path, 'https://restapi.amap.com');
    url.searchParams.set('key', this.apiKey || '');
    for (const [name, value] of Object.entries(params)) {
      if (value != null) url.searchParams.set(name, value);
    }
    return url;
  }

  _cachePathFor(cacheKey) {
    if (!this.cacheDir) return null;
    const hash = createHash('sha256').update(cacheKey).digest('hex').slice(0, 28);
    return join(this.cacheDir, `${hash}.json`);
  }

  async _scheduleRateLimited(fn) {
    const run = async () => {
      const earliest = this._lastRequestAt + this.minIntervalMs;
      while (Date.now() < earliest) await wait(Math.ceil(earliest - Date.now()));
      this._lastRequestAt = Date.now();
      return fn();
    };
    const next = this._queue.then(run, run);
    this._queue = next.catch(() => {});
    return next;
  }

  async requestJson(urlObj, { method = 'GET', body = null, bypassCache = false } = {}) {
    const urlStr = urlObj.toString();
    // Preserve the identity of existing disk entries even when replaying without credentials.
    const cacheUrl = new URL(urlStr);
    if (cacheUrl.searchParams.has('key')) cacheUrl.searchParams.set('key', '***KEY***');
    const content = body == null ? undefined : JSON.stringify(body);
    const identity = [method, cacheUrl, content].join(':');
    const cacheFile = !bypassCache && this._cachePathFor(identity);

    if (cacheFile && existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(readFileSync(cacheFile, 'utf8'));
        if (cacheable(cached.payload)) {
          this.stats.cacheHits += 1;
          return { ...cached.payload, _fromCache: true, _observedAt: cached.cachedAt };
        }
      } catch {
        // Corrupted cache entry; fall through to live fetch
      }
    }

    if (this.offline) throw new Error(`离线构建缺少有效缓存: ${method} ${urlObj.pathname}`);
    if (!this.apiKey) throw new Error('未配置高德 API Key（请设置环境变量 AMAP_MAPS_API_KEY 或 AMAP_KEY）');
    // Only overlap reads. Explicit refreshes and writes retain their own side effects.
    if (method !== 'GET' || bypassCache) return this._fetchJson(urlStr, method, content, cacheFile);
    if (!this._inFlight.has(identity)) {
      const request = this._fetchJson(urlStr, method, content, cacheFile);
      this._inFlight.set(identity, request.finally(() => this._inFlight.delete(identity)));
    }
    return this._inFlight.get(identity);
  }

  async _fetchJson(url, method, body, cacheFile) {
    for (let attempt = 0; ; attempt++) {
      const data = await this._scheduleRateLimited(async () => {
        this.stats.networkRequests++;
        const response = await this.fetchImpl(url, {
          method, body, headers: body ? { 'Content-Type': 'application/json' } : undefined,
          signal: AbortSignal.timeout(15000),
        });
        if (response.ok === false) throw new Error('高德请求失败，HTTP ' + response.status);
        return response.json();
      });
      if (throttled(data)) {
        if (attempt >= this.maxRetries) throw new Error('高德 QPS 重试次数已用尽 (10021)');
        await wait(450 * 2 ** attempt);
        continue;
      }
      const cachedAt = new Date().toISOString();
      if (cacheFile && cacheable(data)) {
        const payload = JSON.stringify(data);
        if (!payload.includes(this.apiKey) && !payload.includes(encodeURIComponent(this.apiKey))) {
          writeFileSync(cacheFile, `{"cachedAt":"${cachedAt}","payload":${payload}}`, 'utf8');
        }
      }
      return { ...data, _fromCache: false, _observedAt: cachedAt };
    }
  }

  async resolvePlaceSmart(query, { city = '', expectedProvince = '', expectedPoiId = '' } = {}) {
    const cleanQuery = sanitizeString(query);
    const cleanCity = sanitizeString(city);
    const cleanProv = sanitizeString(expectedProvince);
    if (!cleanQuery) throw new Error('地点查询词不能为空');

    const regionName = (name) => sanitizeString(name).replace(/(?:特别行政区|自治区|自治州|地区|省|市|区|县)$/u, '');
    const matchesRegion = (provinceName, cityName, districtName) => {
      if (cleanProv && regionName(provinceName) !== regionName(cleanProv)) return false;
      const locality = sanitizeString(cityName) || provinceName;
      return !cleanCity || [locality, districtName].some((name) => regionName(name) === regionName(cleanCity));
    };

    const search = await this.requestJson(this._url('/v5/place/text', {
      keywords: cleanQuery, region: cleanCity || null, show_fields: 'business,photos,navi', page_size: 5,
    }));
    // Discard candidates with invalid coordinates before ranking or selecting an ID.
    const candidates = search?.status === '1' && Array.isArray(search.pois)
      ? search.pois.filter(p => p && matchesRegion(p.pname, p.cityname, p.adname) && normalized(p.location).valid)
      : [];
    const poi = expectedPoiId
      ? candidates.find(p => p.id === expectedPoiId)
      : candidates.find(p => p.name === cleanQuery) ?? candidates[0];
    if (!poi && expectedPoiId) throw new Error('未匹配到指定参访点，请复核“' + cleanQuery + '”的高德 POI');

    let geo;
    if (!poi) {
      const address = cleanCity && !cleanQuery.includes(cleanCity) ? cleanCity + cleanQuery : cleanQuery;
      const result = await this.requestJson(this._url('/v3/geocode/geo', { address, city: cleanCity || null }));
      if (result?.status === '1' && Array.isArray(result.geocodes)) {
        geo = result.geocodes.find(p => p && matchesRegion(p.province, p.city, p.district) && normalized(p.location).valid);
      }
      if (!geo) throw new Error('无法在指定地区解析地点“' + cleanQuery + '”');
    }
    const biz = poi?.business;
    const addr = normalizeMunicipalityAddress(geo ?? { province: poi.pname, city: poi.cityname, district: poi.adname });
    return {
      channel: poi ? 'v5/place/text' : 'v3/geocode/geo',
      poiId: sanitizeString(poi?.id),
      name: sanitizeString(poi?.name ?? geo?.formatted_address, cleanQuery),
      coordinates: normalized((poi ?? geo).location).coordinates,
      province: addr.province, city: addr.city, district: addr.district,
      address: sanitizeString(poi?.address ?? geo?.formatted_address),
      type: sanitizeString(poi?.type ?? geo?.level),
      keytag: sanitizeString(biz?.keytag), rectag: sanitizeString(biz?.rectag),
      rating: sanitizeNullableNumber(biz?.rating, { treatZeroAsNull: true }),
      cost: sanitizeNullableNumber(biz?.cost, { treatZeroAsNull: true }),
      opentime: sanitizeString(biz?.opentime_week, sanitizeString(biz?.opentime_today)),
      businessArea: sanitizeString(biz?.business_area),
      photoUrl: sanitizeString(poi?.photos?.[0]?.url),
      regionMatched: true,
    };
  }

  async scanNearbyByRadius(coordinates, { radiusMeters = 1000 } = {}) {
    const norm = normalized(coordinates);
    if (!norm.valid) throw new Error(norm.message);

    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) throw new Error('检索半径须为正数');
    const categories = [
      { key: 'cultureAndRelics', types: '110000|140100|140200|140400' },
      { key: 'dining', types: '050100|050200|050300|050400' },
      { key: 'teaAndCafe', types: '050500|050600' },
      { key: 'hotel', types: '100100|100200' },
      { key: 'transitStops', types: '150500|150700' },
    ];

    const poiCounts = {};
    const observedTimes = [];
    const ratings = [];
    const costs = [];
    const topNearbyPois = [];

    for (const cat of categories) {
      const res = await this.requestJson(this._url('/v3/place/around', {
        location: norm.locationString, radius: radiusMeters, types: cat.types, offset: 15, page: 1, extensions: 'all',
      }));
      if (res.status !== '1') throw new Error(`周边 ${cat.key} 查询失败（高德状态码 ${sanitizeString(res.infocode, '未知')}）`);
      if (res._observedAt) observedTimes.push(res._observedAt);
      const count = sanitizeNullableNumber(res.count);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('周边检索计数无效，类别 ' + cat.key);
      poiCounts[cat.key] = count;

      if (!Array.isArray(res.pois)) continue;
      for (const poi of res.pois.slice(0, 6)) {
        if (!poi) continue;
        const r = sanitizeNullableNumber(poi.biz_ext?.rating, { treatZeroAsNull: true });
        const c = sanitizeNullableNumber(poi.biz_ext?.cost, { treatZeroAsNull: true });
        if (cat.key === 'dining') {
          if (r > 0) ratings.push(r);
          if (c > 0) costs.push(c);
        }
        if ((cat.key === 'cultureAndRelics' || cat.key === 'teaAndCafe') && topNearbyPois.length < 6) {
          const point = normalized(poi.location);
          topNearbyPois.push({
            poiId: sanitizeString(poi.id),
            coordinates: point.valid ? point.coordinates : null,
            name: sanitizeString(poi.name),
            category: cat.key === 'cultureAndRelics' ? '文旅古迹/展馆' : '茶馆/咖啡新消费',
            distanceMeters: sanitizeNullableNumber(poi.distance),
            rating: r,
          });
        }
      }
    }

    const avg = (arr) =>
      arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

    return {
      radiusMeters,
      observedSince: observedTimes.sort()[0] || null,
      observedThrough: observedTimes.at(-1) || null,
      poiCounts,
      avgDiningRating: avg(ratings),
      avgDiningCost: avg(costs),
      topNearbyPois,
    };
  }

  async getLiveWeather(cityOrAdcode) {
    const data = await this.requestJson(this._url('/v3/weather/weatherInfo', {
      city: sanitizeString(cityOrAdcode), extensions: 'base',
    }));
    const live = data?.lives?.[0];
    if (data?.status !== '1' || !live) return null;
    return {
      city: sanitizeString(live.city),
      weather: sanitizeString(live.weather),
      temperatureC: sanitizeNullableNumber(live.temperature),
      humidity: sanitizeNullableNumber(live.humidity),
      windDirection: sanitizeString(live.winddirection),
      reportTime: sanitizeString(live.reporttime),
    };
  }

  async getDrivingMetrics(originCoords, destCoords) {
    const o = normalized(originCoords);
    const d = normalized(destCoords);
    if (!o.valid || !d.valid) return null;
    if (haversineKm(o.coordinates, d.coordinates) < 0.2) {
      return { distanceKm: 0, durationHours: 0 };
    }
    const data = await this.requestJson(this._url('/v3/direction/driving', {
      origin: o.locationString, destination: d.locationString, extensions: 'base',
    }));
    const path = data?.route?.paths?.[0];
    const distance = sanitizeNullableNumber(path?.distance);
    const duration = sanitizeNullableNumber(path?.duration);
    if (data?.status !== '1' || distance === null || duration === null || distance < 0 || duration < 0) return null;
    return { distanceKm: Number((distance / 1000).toFixed(1)), durationHours: Number((duration / 3600).toFixed(1)) };
  }

  async createPersonalStudyMap({ orgName, title, points, sceneType = 1 }) {
    const validPoints = [];
    for (const point of points) {
      const poiId = sanitizeString(point?.poiId);
      const coords = normalized(point?.coordinates);
      if (!poiId || !coords.valid) continue;
      const [lon, lat] = coords.coordinates;
      validPoints.push({ name: sanitizeString(point.name), lon, lat, poiId });
      if (validPoints.length === 16) break;
    }
    if (!validPoints.length) return null;
    const url = this._url('/rest/wia/mcp/schema', { source: 'personal-map' });
    const payload = {
      channel: '60000001',
      orgName: sanitizeString(orgName, '知史识地·高德研学地图'),
      sceneType,
      lineList: [
        {
          title: sanitizeString(title, '史地互证研学路线'),
          pointInfoList: validPoints,
        },
      ],
    };

    const res = await this.requestJson(url, { method: 'POST', body: payload });
    if (res?.code != null && res.code !== 1) return null;
    const rawSchema = res?.data?.schemaUrl || '';
    const cleanSchema = extractCleanAmapUri(rawSchema);
    if (!cleanSchema) return null;

    return {
      schemaUri: cleanSchema,
      qrCodeImageUrl: `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(cleanSchema)}`,
      pointCount: validPoints.length,
    };
  }
}
