import { loadExternalScript } from './amap-loader.js';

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

// On a small map move only overlapping number labels, keeping all geographic
// anchors, rings and route endpoints on their original coordinates.
export function labelShifts(points) {
  const order = points.map((_, i) => i).sort((a, b) => points[a][0] - points[b][0]);
  const shifts = points.map(() => 0);
  // Share a collision's displacement between neighbours to preserve west-east order.
  for (let pass = 0; pass < points.length * 2; pass++) {
    let changed = false;
    for (const [i, left] of order.entries()) {
      for (const right of order.slice(i + 1)) {
        const dy = points[left][1] - points[right][1];
        if (Math.abs(dy) >= 27) continue;
        const gap = points[right][0] + shifts[right] - points[left][0] - shifts[left];
        const correction = (Math.sqrt(27 ** 2 - dy ** 2) - gap) / 2;
        if (correction <= 0.05) continue;
        shifts[left] -= correction;
        shifts[right] += correction;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return shifts.map(Math.round);
}

function fitMarkers(map, targets, immediately) {
  const { width, height } = map.getSize();
  if (!targets.length || width <= 20 || height <= 20) return;
  const avoid = height < 420 || width < 520 ? [76, 56, 36, 50] : [140, 64, 68, 96];
  map.setFitView(targets, immediately, avoid, 11);
}

async function loadMap(AMapRef, positions, onDrag) {
  if (typeof AMapRef.getConfig === 'function') {
    AMapRef.getConfig().appname = 'amap-jsapi-skill';
  }
  const streetLayer = new AMapRef.TileLayer({ zIndex: 2, zooms: [3, 20] });
  let satelliteLayer;
  const roadNetLayer = new AMapRef.TileLayer.RoadNet({ visible: false, opacity: 0.88, zIndex: 3, zooms: [3, 20] });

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
    layers: [streetLayer, roadNetLayer],
  });
  try {
    roadNetLayer.hide();
    // Frame the selected chapter before the first tiles are requested.
    fitMarkers(map, positions.map(position => new AMapRef.Marker({ position })), true);
    await new Promise((resolve, reject) => {
      function complete() {
        clearTimeout(timer);
        map.off('complete', complete);
        resolve();
      }
      const timer = setTimeout(() => {
        map.off('complete', complete);
        reject(new Error('高德底图加载超时'));
      }, 25000);
      map.on('complete', complete);
    });

    if (AMapRef.Scale) map.addControl(new AMapRef.Scale({ position: { left: '10px', bottom: '22px' } }));
    if (AMapRef.ToolBar) map.addControl(new AMapRef.ToolBar({ position: { right: '22px', bottom: '46px' } }));
    map.on('dragstart', onDrag);
    const notice = document.getElementById('satelliteNotice');
    const tag = document.getElementById('hudEngineTag');
    const titles = { street: '高德街道地图', satellite: '高德卫星影像', cosmos: '高德夜读地图' };
    let ready = false;
    let timer;
    function stopWaiting() {
      clearTimeout(timer);
      notice.hidden = true;
    }
    function waitForImage() {
      clearTimeout(timer);
      notice.hidden = false;
      notice.disabled = true;
      notice.textContent = '正在载入卫星影像…';
      timer = setTimeout(() => {
        notice.disabled = false;
        notice.textContent = '卫星影像加载较慢，点此重试';
      }, 10000);
    }
    // The SDK can emit complete only once per layer. Use a fresh layer for
    // a changed viewport or a manual retry. Keep the base map and overlays.
    function requestImage() {
      waitForImage();
      if (satelliteLayer) map.removeLayer(satelliteLayer);
      const layer = new AMapRef.TileLayer.Satellite({ zIndex: 1, zooms: [3, 20] });
      satelliteLayer = layer;
      layer.on('complete', () => {
        if (layer !== satelliteLayer || notice.hidden) return;
        ready = true;
        setLens('satellite');
      });
      map.addLayer(layer);
    }
    notice.onclick = requestImage;
    // Street tiles stay above the satellite layer until it covers this view.
    // Discard a stale completion when the reader has chosen another lens.
    function setLens(lens) {
      if (lens === 'satellite' && !ready) {
        tag.textContent = titles.street + ' · GCJ-02';
        if (notice.hidden) requestImage();
        return;
      }
      stopWaiting();
      if (lens === 'satellite') {
        satelliteLayer.show();
        streetLayer.hide();
        roadNetLayer.show();
      } else {
        satelliteLayer?.hide();
        roadNetLayer.hide();
        streetLayer.show();
      }
      tag.textContent = titles[lens] + ' · GCJ-02';
    }
    function resetImage() {
      if (document.documentElement.dataset.lens !== 'satellite') ready = false;
    }
    map.on('movestart', resetImage);
    map.on('zoomstart', resetImage);
    map.on('resize', resetImage);
    return { map, setLens, stopWaiting };
  } catch (error) {
    map.destroy();
    throw error;
  }
}

// Loca is optional. Load it in the background and use the latest chapter
// and station when it arrives, without restarting the travel animation.
function createEffects(map, key) {
  let active = false, disposed = false;
  let container, pulse, scatter, Source;
  let latest, previousRoute, previousPoint;
  function dispose() {
    disposed = true;
    const old = container;
    container = null;
    try { old?.destroy(); } catch { /* Leave the JS API map usable. */ }
  }
  function render() {
    if (!container || !latest) return;
    const { chapter, station, visible } = latest;
    try {
      const route = chapter.id + ':' + visible.map(i => i + '@' + chapter.events[i].coordinates).join(';');
      if (previousRoute !== route) {
        const lines = buildChapterLineGeoJSON(chapter);
        lines.features = lines.features.filter(({ properties: { index } }) =>
          visible.includes(index) && visible.includes(index + 1));
        pulse.setSource(new Source({ data: lines }));
        pulse.setStyle({
          altitude: 0, lineWidth: 4.2, headColor: '#FFE082',
          trailColor: 'rgba(217, 72, 54, 0.28)', interval: 0.4, duration: 2400,
        });
        previousRoute = route;
      }
      if (previousPoint !== station) {
        scatter.setSource(new Source({ data: buildActivePointGeoJSON(station) }));
        scatter.setStyle({
          unit: 'px', size: [68, 68], borderWidth: 0,
          color: 'rgba(229, 180, 91, 0.42)', duration: 1800, animate: true,
        });
        previousPoint = station;
      }
    } catch {
      dispose();
    }
  }
  loadExternalScript(`https://webapi.amap.com/loca?v=2.0.0&key=${encodeURIComponent(key)}`, 'Loca', 12000)
    .then(Loca => {
      if (disposed) return;
      Source = Loca.GeoJSONSource;
      container = new Loca.Container({ map });
      pulse = new Loca.PulseLineLayer({ zIndex: 18, opacity: 0.96, zooms: [3, 20] });
      scatter = new Loca.ScatterLayer({ zIndex: 16, opacity: 0.9, zooms: [3, 20] });
      container.add(pulse);
      container.add(scatter);
      render();
      if (active) container?.animate.start();
    }).catch(dispose);
  return {
    sync(chapter, station, visible) {
      latest = { chapter, station, visible };
      render();
    },
    setActive(value) {
      active = value;
      try {
        if (active) container?.animate.start();
        else container?.animate.stop();
      } catch {
        dispose();
      }
    },
    dispose,
  };
}

export async function createScene({ AMapRef, key, positions, onDrag, onSelect }) {
  const { map, setLens, stopWaiting } = await loadMap(AMapRef, positions, onDrag);
  const effects = createEffects(map, key);
  let mapBeacons = [];
  let mapBaseArcs = [];
  let walkCircleOuter = null;
  let walkCircleInner = null;
  let travelerMarker = null;
  let travelerChip = null;
  let travelerEl = null;
  let travelActiveArc = null;
  let travelRafId = null;

  const world = document.getElementById('amapWorld');
  let visibleBeacons = [];
  const flowKey = document.getElementById('flowKey');
  let flowMarkers = [];
  let flow;
  function clearFlow() {
    flowKey.hidden = true;
    flow = null;
    flowMarkers.forEach(marker => {
      try { marker?.setMap(null); } catch { /* Optional overlay only. */ }
    });
    flowMarkers = [];
    for (const marker of mapBeacons) marker.getContent().removeAttribute('title');
  }

  function setFlow(data) {
    if (!data) return clearFlow();
    flow = data;
    layoutBeacons();
  }

  function layoutFlow(height, zoomed) {
    if (!flow) return;
    let shown = false;
    try {
      mapBeacons.forEach((marker, i) => {
        const ratio = flow.ratios[i];
        let spot = flowMarkers[i];
        const button = marker.getContent();
        button.removeAttribute('title');
        if (!(ratio > 0) || zoomed || !visibleBeacons.includes(marker)) {
          spot?.hide();
          return;
        }
        if (!spot) {
          const node = document.createElement('div');
          node.className = 'station-heat';
          node.setAttribute('aria-hidden', 'true');
          spot = new AMapRef.Marker({
            position: marker.getPosition(), content: node,
            anchor: 'top-left', zIndex: 11, bubble: true, clickable: false,
          });
          flowMarkers[i] = spot;
          spot.setMap(map);
        }
        const node = spot.getContent();
        node.style.setProperty('--heat', flow.colors[i]);
        node.style.setProperty('--diameter', Math.min(164, Math.max(92, height / 4)) * (0.58 + 0.42 * Math.sqrt(ratio)) + 'px');
        node.dataset.value = flow.values[i];
        button.title = button.getAttribute('aria-label') + ' · ' + flow.name + '日均约 ' + flow.values[i] + ' 万人次';
        spot.show();
        shown = true;
      });
      flowKey.replaceChildren(flow.name + '客流 低', document.createElement('i'), '高');
      flowKey.hidden = !shown;
    } catch {
      // Unsupported heat overlays must not interrupt the map or report.
      clearFlow();
    }
  }

  function layoutBeacons() {
    const { width, height } = map.getSize();
    const zoomed = map.getZoom() >= 7.5;
    const compact = !zoomed && (width < 720 || height < 550);
    world.classList.toggle('amap-zoomed', zoomed);
    layoutFlow(height, zoomed);
    world.classList.toggle('amap-compact', compact);
    const shifts = compact && map.lngLatToContainer ? labelShifts(visibleBeacons.map(marker => {
      const pixel = map.lngLatToContainer(marker.getPosition());
      return [pixel.getX(), pixel.getY()];
    })) : [];
    visibleBeacons.forEach((marker, i) => {
      marker.getContent().style.setProperty('--shift', (shifts[i] || 0) + 'px');
    });
  }
  map.on('zoomend', layoutBeacons);
  map.on('moveend', layoutBeacons);
  map.on('resize', layoutBeacons);
  map.on('rotateend', layoutBeacons);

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
    clearFlow();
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
        anchor: 'top-left',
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
    if (!currCh.custom) travelerEl.append(face);
    travelerEl.append(travelerChip);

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
    fitMarkers(map, visible.map(i => mapBeacons[i]).filter(Boolean), false);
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
      const { width, height } = map.getSize();
      const avoid = width < 520 || height < 420 ? [86, 42, 44, 56] : [112, 96, 110, 120];
      map.setFitView([mapBeacons[fromIdx], mapBeacons[toIdx]], false, avoid, 9);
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
        travelerChip.textContent = `${fromName} → ${toName} · ${curKm}/${Math.round(totalKm)} km` + (currCh.custom ? '' : ` · 古行约 ${ancientDays} 日`);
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

    visibleBeacons = visible.map(i => mapBeacons[i]);
    layoutBeacons();
    effects.sync(currCh, currEv, visible);
    if (travelRafId == null) placeTravelerAt(currCh, eventIdx, keepTrail);
  }

  function destroy() {
    stopTravel();
    stopWaiting();
    clearFlow();
    effects.dispose();
    map.destroy();
  }

  return { map, mount, fit, sync, setLens, setFlow, setActive: effects.setActive, animateTravel, stopTravel, destroy };
}
