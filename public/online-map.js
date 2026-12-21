function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)));
}

function computeArcPoints(start, end, segments = 32) {
  const [x1, y1] = start;
  const [x2, y2] = end;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const bend = Math.min(2.2, dist * 0.16);
  const cx = mx - (dy / dist) * bend;
  const cy = my + (dx / dist) * bend;
  const coords = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    coords.push([
      Number(((1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t ** 2 * x2).toFixed(6)),
      Number(((1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t ** 2 * y2).toFixed(6)),
    ]);
  }
  return coords;
}

function buildChapterLineGeoJSON(chapterObj) {
  const features = [];
  for (let i = 0; i < chapterObj.events.length - 1; i += 1) {
    const a = chapterObj.events[i];
    const b = chapterObj.events[i + 1];
    features.push({
      type: 'Feature',
      properties: { index: i, phase: b.phase },
      geometry: {
        type: 'LineString',
        coordinates: computeArcPoints(a.coordinates, b.coordinates, 36),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

function buildActivePointGeoJSON(stationObj) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: stationObj.ancientPlace },
        geometry: { type: 'Point', coordinates: stationObj.coordinates },
      },
    ],
  };
}

// ============================================================================
// 2. Load AMap JSAPI 2.0 + Official Loca 2.0 3D WebGL Visualization Engine
// ============================================================================
function loadExternalScript(src, globalName, timeoutMs = 9500) {
  return new Promise((resolve, reject) => {
    if (window[globalName]) return resolve(window[globalName]);
    const s = document.createElement('script');
    s.src = src;
    const timer = setTimeout(() => reject(new Error(`${globalName} 加载超时`)), timeoutMs);
    s.onload = () => {
      clearTimeout(timer);
      window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} 未挂载`));
    };
    s.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`${globalName} 网络受限`));
    };
    document.head.appendChild(s);
  });
}

async function loadMap(config, onDrag) {
  if (config.securityKey) {
    window._AMapSecurityConfig = { securityJsCode: config.securityKey };
  }

  const AMapRef = await loadExternalScript(
    `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.key)}&plugin=AMap.Scale,AMap.ToolBar`,
    'AMap'
  );
  if (typeof AMapRef.getConfig === 'function') {
    AMapRef.getConfig().appname = 'amap-jsapi-skill';
  }
  const streetLayer = new AMapRef.TileLayer({
    zIndex: 1,
    zooms: [3, 20],
    dataZooms: [3, 18],
    tileUrl: 'https://wprd0{1,2,3,4}.is.autonavi.com/appmaptile?x=[x]&y=[y]&z=[z]&lang=zh_cn&size=1&scl=1&style=7',
  });
  const satelliteLayer = new AMapRef.TileLayer.Satellite({ zIndex: 2, zooms: [3, 20] });
  const roadNetLayer = new AMapRef.TileLayer.RoadNet({ opacity: 0.88, zIndex: 3, zooms: [3, 20] });

  const map = new AMapRef.Map('amapWorld', {
    center: [111.5, 32.2],
    zoom: 5.2,
    pitch: 0,
    rotation: 0,
    viewMode: '3D',
    dragEnable: true,
    zoomEnable: true,
    scrollWheel: true,
    doubleClickZoom: true,
    touchZoom: true,
    pitchEnable: true,
    rotateEnable: true,
    keyboardEnable: true,
    skyColor: '#10221d',
    resizeEnable: true,
    layers: [streetLayer, satelliteLayer, roadNetLayer],
  });
  try {
    satelliteLayer.hide();
    roadNetLayer.hide();
    await new Promise((resolve) => {
      const ready = () => {
        clearTimeout(timer);
        map.off('complete', ready);
        resolve();
      };
      const timer = setTimeout(ready, 700);
      map.on('complete', ready);
    });

    map.addControl(new AMapRef.Scale({ position: { left: '16px', bottom: '36px' } }));
    map.addControl(new AMapRef.ToolBar({ position: { right: '22px', bottom: '46px' } }));
    map.on('dragstart', onDrag);
    const worldEl = document.getElementById('amapWorld');
    const syncZoomClass = () => worldEl.classList.toggle('amap-zoomed', map.getZoom() >= 7.5);
    map.on('zoomend', syncZoomClass);
    syncZoomClass();
    const base = { AMapRef, map, streetLayer, satelliteLayer, roadNetLayer };

    let locaContainer;
    try {
      const LocaRef = await loadExternalScript(
        `https://webapi.amap.com/loca?v=2.0.0&key=${encodeURIComponent(config.key)}`,
        'Loca',
        8000
      );
      locaContainer = new LocaRef.Container({ map });
      const pulseLayer = new LocaRef.PulseLineLayer({
        zIndex: 18,
        opacity: 0.96,
        visible: true,
        zooms: [3, 20],
      });
      const scatterLayer = new LocaRef.ScatterLayer({
        zIndex: 16,
        opacity: 0.9,
        visible: true,
        zooms: [3, 20],
      });
      locaContainer.add(pulseLayer);
      locaContainer.add(scatterLayer);
      return { ...base, LocaRef, locaContainer, pulseLayer, scatterLayer };
    } catch {
      // The JSAPI base map works independently of the optional Loca overlays.
      locaContainer?.destroy();
      return base;
    }
  } catch (error) {
    map.destroy();
    throw error;
  }
}

export async function createScene(config, onDrag, onSelect) {
  const layers = await loadMap(config, onDrag);
  const { AMapRef, LocaRef, map, pulseLayer, scatterLayer } = layers;
  let mapBeacons = [];
  let mapBaseArcs = [];
  let walkCircleOuter = null;
  let walkCircleInner = null;
  let travelerMarker = null;
  let travelerChip = null;
  let travelerEl = null;
  let travelActiveArc = null;
  let travelRafId = null;

  function hasViewportSize() {
    const size = map.getSize?.();
    return Boolean(size && size.width > 20 && size.height > 20);
  }

  function stopTravel() {
    if (travelRafId != null) {
      cancelAnimationFrame(travelRafId);
      travelRafId = null;
    }
    travelerEl?.classList.remove('is-moving');
  }

  function placeTravelerAt(currCh, stationIdx, keepTrail = false) {
    stopTravel();
    const st = currCh.events[stationIdx];
    if (!st || !travelerMarker) return;
    travelerMarker.setPosition(st.coordinates);
    if (travelerEl) travelerEl.dataset.chapter = currCh.id;
    if (travelerChip) {
      travelerChip.textContent = `${currCh.protagonist.name} · ${st.ancientPlace}`;
    }
    if (!keepTrail) travelActiveArc?.hide();
  }

  function mount(currCh, eventIdx) {
    stopTravel();
    mapBeacons.forEach((m) => m.setMap(null));
    mapBaseArcs.forEach((l) => l.setMap(null));
    if (walkCircleOuter) walkCircleOuter.setMap(null);
    if (walkCircleInner) walkCircleInner.setMap(null);
    if (travelerMarker) travelerMarker.setMap(null);
    if (travelActiveArc) travelActiveArc.setMap(null);
    mapBeacons = [];
    mapBaseArcs = [];

    // 只连相邻站，弧线不作为历史行军路线。
    mapBaseArcs = currCh.events.slice(1).map((item, idx) => {
      const pts = computeArcPoints(currCh.events[idx].coordinates, item.coordinates, 36);
      const poly = new AMapRef.Polyline({
        path: pts,
        strokeColor: '#D94836',
        strokeWeight: 2.6,
        strokeOpacity: 0.45,
        showDir: true,
        zIndex: 12,
      });
      poly.setMap(map);
      return poly;
    });

    travelActiveArc = new AMapRef.Polyline({
      path: [currCh.events[eventIdx].coordinates],
      strokeColor: '#E04F33',
      strokeWeight: 4.5,
      strokeOpacity: 0.95,
      showDir: true,
      zIndex: 26,
    });
    travelActiveArc.setMap(map);
    travelActiveArc.hide();

    // Optional Loca animation.
    if (LocaRef && pulseLayer) {
      pulseLayer.setStyle({
        altitude: 0,
        lineWidth: 4.2,
        headColor: '#FFE082',
        trailColor: 'rgba(217, 72, 54, 0.28)',
        interval: 0.4,
        duration: 2400,
      });
    }

    // Dual 1km / 500m radius rings (straight-line radius, not a walking isochrone)
    walkCircleOuter = new AMapRef.Circle({
      center: currCh.events[eventIdx].coordinates,
      radius: 1000,
      strokeColor: '#E5B45B',
      strokeWeight: 1.8,
      strokeOpacity: 0.85,
      strokeStyle: 'dashed',
      fillColor: '#D94836',
      fillOpacity: 0.13,
      zIndex: 20,
    });
    walkCircleInner = new AMapRef.Circle({
      center: currCh.events[eventIdx].coordinates,
      radius: 500,
      strokeColor: '#3CC7B2',
      strokeWeight: 1,
      strokeOpacity: 0.55,
      strokeStyle: 'dashed',
      fillColor: '#3CC7B2',
      fillOpacity: 0.06,
      zIndex: 21,
    });
    walkCircleOuter.setMap(map);
    walkCircleInner.setMap(map);

    // 阅读站点
    mapBeacons = currCh.events.map((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `star-beacon${idx === eventIdx ? ' is-active' : ''}`;
      const number = document.createElement('span');
      number.className = 'star-beacon__idx';
      number.textContent = String(idx + 1).padStart(2, '0');
      const label = document.createElement('span');
      label.className = 'star-beacon__name';
      label.textContent = item.ancientPlace;
      btn.setAttribute('aria-label', `${item.yearLabel} · ${item.ancientPlace}`);
      btn.append(number, label);
      const marker = new AMapRef.Marker({
        position: item.coordinates,
        anchor: 'center',
        content: btn,
        title: `${item.yearLabel} · ${item.ancientPlace}`,
        zIndex: idx === eventIdx ? 240 : 120 + idx,
      });
      marker.setMap(map);
      marker.on('click', () => onSelect(idx));
      return marker;
    });

    // 人物头像动态行迹标记
    travelerEl = document.createElement('div');
    travelerEl.className = 'traveler-avatar';
    travelerEl.dataset.chapter = currCh.id;
    const face = document.createElement('i');
    face.className = 'route-portrait traveler-avatar__face';
    face.setAttribute('aria-hidden', 'true');
    travelerChip = document.createElement('span');
    travelerChip.className = 'traveler-avatar__chip';
    travelerChip.textContent = `${currCh.protagonist.name} · ${currCh.events[eventIdx].ancientPlace}`;
    travelerEl.append(face, travelerChip);

    travelerMarker = new AMapRef.Marker({
      position: currCh.events[eventIdx].coordinates,
      anchor: 'bottom-center',
      offset: new AMapRef.Pixel(0, -24),
      content: travelerEl,
      zIndex: 260,
    });
    travelerMarker.setMap(map);
  }

  function fit(visible) {
    if (mapBeacons.length && hasViewportSize()) {
      const targets = visible.map((i) => mapBeacons[i]).filter(Boolean);
      const { width, height } = map.getSize();
      const avoid = height < 420 || width < 520 ? [58, 36, 36, 46] : [140, 64, 68, 96];
      if (targets.length) map.setFitView(targets, false, avoid, 11);
    }
  }

  function animateTravel(currCh, fromIdx, toIdx, { durationMs = 5600, framePair = true, onProgress, onDone } = {}) {
    stopTravel();
    const fromEv = currCh.events[fromIdx];
    const toEv = currCh.events[toIdx];
    if (!fromEv || !toEv || !travelerMarker) {
      onDone?.();
      return;
    }
    if (framePair && hasViewportSize() && mapBeacons[fromIdx] && mapBeacons[toIdx]) {
      map.setFitView([mapBeacons[fromIdx], mapBeacons[toIdx]], false, [96, 96, 110, 120], 9);
    }
    const segments = 140;
    const pts = computeArcPoints(fromEv.coordinates, toEv.coordinates, segments);
    const leg = toIdx === fromIdx + 1 ? toEv.legFromPrev : null;
    const totalKm = leg?.straightKm || Number(haversineKm(fromEv.coordinates, toEv.coordinates).toFixed(1));
    const ancientDays = leg?.estimatedAncientDays || Number(((totalKm * (currCh.ancientRoadFactor || 1.32)) / (currCh.ancientSpeedKmPerDay || 24)).toFixed(1));
    const fromName = fromEv.mapLabel || fromEv.ancientPlace;
    const toName = toEv.mapLabel || toEv.ancientPlace;

    travelerEl?.classList.add('is-moving');
    travelActiveArc?.setPath([pts[0]]);
    travelActiveArc?.show();

    const startTs = performance.now();
    const step = (now) => {
      const raw = Math.min(1, (now - startTs) / Math.max(300, durationMs));
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * raw);
      const exactIdx = eased * segments;
      const i0 = Math.min(segments, Math.floor(exactIdx));
      const i1 = Math.min(segments, i0 + 1);
      const frac = exactIdx - i0;
      const lng = pts[i0][0] + (pts[i1][0] - pts[i0][0]) * frac;
      const lat = pts[i0][1] + (pts[i1][1] - pts[i0][1]) * frac;

      travelerMarker.setPosition([lng, lat]);
      const traced = pts.slice(0, i0 + 1);
      traced.push([lng, lat]);
      travelActiveArc?.setPath(traced);

      if (travelerChip) {
        const curKm = Math.round(totalKm * eased);
        travelerChip.textContent = `${fromName} → ${toName} · ${curKm}/${Math.round(totalKm)} km · 古行约 ${ancientDays} 日`;
      }
      onProgress?.(raw);

      if (raw < 1) {
        travelRafId = requestAnimationFrame(step);
      } else {
        travelRafId = null;
        travelerEl?.classList.remove('is-moving');
        if (travelerChip) {
          travelerChip.textContent = `${currCh.protagonist.name} · ${toEv.ancientPlace}`;
        }
        onDone?.();
      }
    };
    travelRafId = requestAnimationFrame(step);
  }

  function sync(currCh, eventIdx, visible, showRadarRing, referenceIdx = -1, keepTrail = false) {
    const currEv = currCh.events[eventIdx];
    mapBaseArcs.forEach((line, i) => {
      if (visible.includes(i) && visible.includes(i + 1)) line.show();
      else line.hide();
    });
    if (pulseLayer && LocaRef) {
      const lines = buildChapterLineGeoJSON(currCh);
      lines.features = lines.features.filter(({ properties: { index } }) => visible.includes(index) && visible.includes(index + 1));
      pulseLayer.setSource(new LocaRef.GeoJSONSource({ data: lines }));
    }
    mapBeacons.forEach((m, idx) => {
      visible.includes(idx) ? m.show() : m.hide();
      const el = m.getContent();
      if (el?.classList) {
        const active = idx === eventIdx;
        const ref = idx === referenceIdx && !active;
        el.classList.toggle('is-active', active);
        el.classList.toggle('is-reference', ref);
        m.setzIndex?.(active ? 240 : ref ? 220 : 120 + idx);
      }
    });

    if (walkCircleOuter && walkCircleInner) {
      walkCircleOuter.setCenter(currEv.coordinates);
      walkCircleInner.setCenter(currEv.coordinates);
      if (showRadarRing) {
        walkCircleOuter.show();
        walkCircleInner.show();
      } else {
        walkCircleOuter.hide();
        walkCircleInner.hide();
      }
    }

    if (LocaRef && scatterLayer) {
      const ptGeo = new LocaRef.GeoJSONSource({ data: buildActivePointGeoJSON(currEv) });
      scatterLayer.setSource(ptGeo);
      scatterLayer.setStyle({
        unit: 'px',
        size: [68, 68],
        borderWidth: 0,
        color: 'rgba(229, 180, 91, 0.42)',
        duration: 1800,
        animate: true,
      });
    }
    placeTravelerAt(currCh, eventIdx, keepTrail);
  }

  return { ...layers, mount, fit, sync, animateTravel, stopTravel, placeTravelerAt };
}
