export function atlasLayout(events, width, height, atlasZoom, atlasFocus) {
  const narrow = width < 600;
  const safe = { x: 0, y: narrow ? 39 : 50, w: width - (narrow ? 26 : 42), h: height - (narrow ? 86 : 94) };
  const coords = events.map((item) => item.coordinates);
  const lngs = coords.map(([lng]) => lng);
  const lats = coords.map(([, lat]) => lat);
  const dLng = Math.max(...lngs) - Math.min(...lngs);
  const dLat = Math.max(...lats) - Math.min(...lats);
  const middleLng = (Math.max(...lngs) + Math.min(...lngs)) / 2;
  const middleLat = (Math.max(...lats) + Math.min(...lats)) / 2;
  const cosLat = Math.cos(middleLat * Math.PI / 180);
  const yScale = Math.min((safe.w - Math.min(156, safe.w * .29)) / Math.max(1, dLng * cosLat),
    (safe.h - Math.min(80, safe.h * .23)) / Math.max(1, dLat)) * atlasZoom;
  const xScale = yScale * cosLat;
  const [lng, lat] = atlasFocus || [middleLng, middleLat];
  const x0 = safe.x + safe.w / 2 - lng * xScale;
  const y0 = safe.y + safe.h / 2 + lat * yScale;
  const project = ([x, y]) => [x0 + x * xScale, y0 - y * yScale];
  return { x0, y0, xScale, yScale, lng, lat, project };
}

function gridAndScale(width, height, projection) {
  const { x0, y0, xScale, yScale } = projection;
  const step = [0.5, 1, 2, 5, 10, 20].find((n) => n * xScale >= 70) || 30;
  let lines = '';
  for (let lng = Math.ceil(-x0 / xScale / step) * step; lng < (width - x0) / xScale; lng += step) {
    const x = x0 + lng * xScale;
    lines += `<path class="atlas-rule" d="M${x} 0v${height}"/><text class="atlas-degree" x="${x + 5}" y="16">${lng}°E</text>`;
  }
  for (let lat = Math.ceil((y0 - height) / yScale / step) * step; lat < y0 / yScale; lat += step) {
    const y = y0 - lat * yScale;
    lines += `<path class="atlas-rule" d="M0 ${y}h${width}"/><text class="atlas-degree" transform="translate(13 ${y - 5}) rotate(-90)">${lat}°N</text>`;
  }
  const km = [10, 20, 50, 100, 200, 500, 1000].find((n) => n * yScale / 111.2 >= 38) || 1000;
  const length = km * yScale / 111.2;
  return lines + `<g class="atlas-scale" transform="translate(22 ${height - 20})"><path d="M0 -4v4h${length}v-4"/><text y="-9">${km} km</text></g>`;
}

export function positionAtlasLabel(node, occupied, width, height) {
  const { x, y, text } = node;
  const w = text.replace(' · ', ' ').length * 14 + 10;
  const h = 24;
  const candidates = [];
  for (const dy of [0, -24, 24, -46, 46, -68, 68, -91, 91]) {
    for (const offset of [13, -13, 30, -30, 52, -52]) {
      const left = x + offset - (offset < 0 ? w : 0);
      const top = y + dy - h / 2;
      const overlaps = occupied.reduce((sum, box) => sum +
        Math.max(0, Math.min(left + w, box.x + box.w) - Math.max(left, box.x)) *
        Math.max(0, Math.min(top + h, box.y + box.h) - Math.max(top, box.y)), 0);
      const clipped = Math.max(0, 6 - left, left + w + 6 - width, 20 - top, top + h + 8 - height);
      const distance = Math.hypot(offset, dy);
      candidates.push({ x: left, y: top, w, h, score: clipped * 100 + overlaps * 8 + distance });
    }
  }
  const best = candidates.sort((a, b) => a.score - b.score)[0];
  occupied.push(best);
  return best;
}

export function createPaperAtlas({ reader, atlasPanel, atlasSvg, state, onSelect, escapeHtml, syncReferenceMarker }) {
  const geography = document.createElement('div');
  geography.className = 'atlas-geography';
  geography.setAttribute('aria-hidden', 'true');
  atlasPanel.prepend(geography);
  let atlasZoom = 1;
  let atlasFocus = null;
  let atlasProjection = null;
  let atlasDrag = null;

  let lastStation, layoutKey;

  function updateSelection(index) {
    for (const node of atlasSvg.querySelectorAll('[data-vnode]')) {
      const active = Number(node.dataset.vnode) === index;
      if (node.getAttribute('aria-pressed') !== String(active)) {
        node.classList.toggle('is-current', active);
        node.setAttribute('aria-pressed', String(active));
      }
      node.querySelector('.atlas-dot').setAttribute('r', active ? 8 : 5.5);
    }
    for (const path of atlasSvg.querySelectorAll('[data-leg]')) {
      path.classList.toggle('atlas-route--current', Number(path.dataset.leg) === (index || 1));
    }
    syncReferenceMarker();
  }

  function drawVectorWorld() {
    if (reader.hidden || !atlasPanel.classList.contains('is-active')) return;
    const { chapter, eventIdx, visible } = state();
    if (atlasZoom > 1 && lastStation !== eventIdx) atlasFocus = chapter.events[eventIdx].coordinates;
    lastStation = eventIdx;
    const width = Math.round(atlasPanel.clientWidth);
    const height = Math.round(atlasPanel.clientHeight);
    if (width < 100 || height < 110) return;
    const evs = chapter.events;
    const key = [chapter.id, width, height, atlasZoom, atlasFocus, visible].join('|');
    if (layoutKey === key) {
      updateSelection(eventIdx);
      return;
    }
    layoutKey = key;
    const view = atlasLayout(evs, width, height, atlasZoom, atlasFocus);
    atlasProjection = view;
    atlasSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    atlasSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    atlasSvg.setAttribute('role', 'group');
    atlasSvg.setAttribute('aria-label', `${chapter.shortTitle}，站点按经纬度排列，连线仅示访问次序`);
    atlasPanel.dataset.zoomed = String(atlasZoom > 1);
    // Both Natural Earth layers use the same geographic extent, 30 pixels per degree.
    const [west, north] = view.project([85, 54]);
    geography.style.transform = `translate(${west}px, ${north}px) scale(${view.xScale / 30}, ${view.yScale / 30})`;
    let out = gridAndScale(width, height, view);
    for (const [name, coords] of [['黄河', [110.75, 36.9]], ['长江', [116.85, 30.55]], ['东海', [124.3, 28]], ['南海', [113.3, 19.0]]]) {
      const [x, y] = view.project(coords);
      out += `<text class="atlas-water-name" x="${x}" y="${y}" aria-hidden="true">${name}</text>`;
    }
    for (let i = 1; i < evs.length; i++) {
      if (!visible.includes(i) || !visible.includes(i - 1)) continue;
      const [x, y] = view.project(evs[i - 1].coordinates);
      const [x2, y2] = view.project(evs[i].coordinates);
      const selected = i === (eventIdx || 1);
      out += `<path data-leg="${i}" class="atlas-route${selected ? ' atlas-route--current' : ''}" d="M${x} ${y} L${x2} ${y2}"/>`;
    }
    const nodes = visible.map((i) => {
      const [x, y] = view.project(evs[i].coordinates);
      const place = evs[i].ancientPlace;
      const compact = width < 460 || height < 290;
      const edge = i === 0 ? '起 · ' : i === evs.length - 1 ? '终 · ' : '';
      const label = compact ? (evs[i].mapLabel || place) : place;
      return { i, x, y, active: i === eventIdx, text: edge + label };
    }).filter(({x, y}) => x > 0 && x < width && y > 0 && y < height);
    const occupied = nodes.map(({ x, y }) => ({ x: x - 11, y: y - 11, w: 22, h: 22 }));
    const panelBounds = atlasPanel.getBoundingClientRect();
    for (const tool of reader.querySelectorAll('.lens-switcher, .camera-orb-group, .atlas-map-tools, .map-legend')) {
      const bounds = tool.getBoundingClientRect();
      occupied.push({ x: bounds.x - panelBounds.x - 4, y: bounds.y - panelBounds.y - 4, w: bounds.width + 8, h: bounds.height + 8 });
    }
    occupied.push({ x: 0, y: height - 49, w: 94, h: 49 });
    for (const n of nodes) {
      n.box = positionAtlasLabel(n, occupied, width, height);
    }
    for (const { i, x, y, active, box, text } of nodes) {
      const textX = box.x + box.w / 2, textY = box.y + box.h / 2;
      const edgeX = box.x > x ? box.x : box.x + box.w;
      const title = escapeHtml(`${i + 1}. ${evs[i].yearLabel}，${evs[i].ancientPlace}`);
      out += `<g class="atlas-station${active ? ' is-current' : ''}" role="button" tabindex="0" aria-label="${title}" aria-pressed="${active}" data-vnode="${i}"><title>${title}</title>
        <path class="atlas-leader" d="M${x} ${y}L${edgeX} ${textY}"/>
        <circle class="atlas-target" cx="${x}" cy="${y}" r="13"/>
        <circle class="atlas-dot" cx="${x}" cy="${y}" r="5.5"/>
        <rect class="atlas-label-box" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="2"/>
        <text class="atlas-label" x="${textX}" y="${textY + 5}" text-anchor="middle">${escapeHtml(text)}</text></g>`;
    }
    const focusedNode = atlasSvg.contains(document.activeElement) ? document.activeElement.dataset.vnode : null;
    atlasSvg.innerHTML = out;
    updateSelection(eventIdx);
    if (focusedNode != null) atlasSvg.querySelector(`[data-vnode="${Number(focusedNode)}"]`)?.focus({ preventScroll: true });
    atlasPanel.querySelector('[data-atlas-zoom="in"]').disabled = atlasZoom >= 4;
    atlasPanel.querySelector('[data-atlas-zoom="out"]').disabled = atlasZoom <= 1;
  }

  function resetAtlasView(redraw = true) {
    atlasZoom = 1;
    atlasFocus = null;
    lastStation = null;
    if (redraw) drawVectorWorld();
  }

  function initPaperAtlas() {
    const tools = document.createElement('div');
    tools.className = 'atlas-map-tools';
    tools.innerHTML = '<span class="atlas-north" aria-label="上北"><b>N</b><i></i></span><div class="atlas-zoom"><button type="button" data-atlas-zoom="in" aria-label="放大路线图">+</button><button type="button" data-atlas-zoom="out" aria-label="缩小路线图">−</button></div>';
    atlasPanel.append(tools);
    tools.addEventListener('click', (e) => {
      const zoom = e.target.closest('[data-atlas-zoom]')?.dataset.atlasZoom;
      if (!zoom) return;
      atlasZoom = Math.min(4, Math.max(1, atlasZoom * (zoom === 'in' ? 2 : .5)));
      const {chapter, eventIdx} = state();
      atlasFocus = atlasZoom === 1 ? null : chapter.events[eventIdx].coordinates;
      drawVectorWorld();
    });
    function choose(e) {
      const target = e.target.closest('[data-vnode]');
      if (!target) return;
      if (e.type === 'keydown' && !['Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      onSelect(Number(target.dataset.vnode));
    }
    atlasSvg.addEventListener('click', choose);
    atlasSvg.addEventListener('keydown', choose);
    atlasSvg.addEventListener('pointerdown', (e) => {
      if (!atlasProjection || atlasZoom === 1 || e.target.closest('[data-vnode]') || e.button !== 0) return;
      atlasDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, lng: atlasProjection.lng, lat: atlasProjection.lat };
      atlasSvg.setPointerCapture(e.pointerId);
    });
    let dragFrame = null;
    atlasSvg.addEventListener('pointermove', (e) => {
      if (!atlasDrag || atlasDrag.id !== e.pointerId) return;
      atlasFocus = [Math.max(83, Math.min(149, atlasDrag.lng - (e.clientX - atlasDrag.x) / atlasProjection.xScale)),
        Math.max(5, Math.min(53, atlasDrag.lat + (e.clientY - atlasDrag.y) / atlasProjection.yScale))];
      if (dragFrame == null) {
        dragFrame = requestAnimationFrame(() => {
          dragFrame = null;
          drawVectorWorld();
        });
      }
    });
    atlasSvg.addEventListener('lostpointercapture', () => { atlasDrag = null; });
    new ResizeObserver(() => drawVectorWorld()).observe(atlasPanel);
  }

  initPaperAtlas();
  return { draw: drawVectorWorld, reset: resetAtlasView };
}
