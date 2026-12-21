import { createNarrator, railWidth, timelineStops, travelMs } from './timeline.js';

const RUNTIME_CFG = window.__AMAP_RUNTIME_CONFIG__ || {};

let APP_DATA = null;
let chapterIdx = 0;
let eventIdx = 0;
let phaseFilter = 'ALL';
let rhythm = 'uniform';
let currentLens = 'paper';
let showRadarRing = true;
let isPitched = true;
let showBenchmarkOverlay = true;
let deckCollapsed = false;

// Playback, Speech Narration & Drone Orbit State
let playing = false;
let playRafId = null;
let waitingAtStation = false;
let voiceAuto = false;
let playVoiceMuted = false;

let orbiting = false;
let orbitRafId = null;
let orbitAngle = 0;

const solvedChallenges = new Set();
let localQianyuSlots = {};
try {
  localQianyuSlots = JSON.parse(localStorage.getItem('gh-qianyu-v3') || '{}') || {};
} catch {}

// AMap + Loca 2.0 Engine Refs
let scene, map, locaContainer, streetLayer, satelliteLayer, roadNetLayer;
let mountedChapterId = null;
let vectorMode = true;
let onlineLoad = null;

// DOM Refs
const htmlEl = document.documentElement;
const overtureVeil = document.getElementById('overtureVeil');
const storyDeck = document.getElementById('storyDeck');
const hudEngineTag = document.getElementById('hudEngineTag');
const hudCoordReadout = document.getElementById('hudCoordReadout');
const hudWeatherReadout = document.getElementById('hudWeatherReadout');
const medalCountText = document.getElementById('medalCountText');
const playProgressCircle = document.getElementById('playProgressCircle');
const playOrbGlyph = document.getElementById('playOrbGlyph');
const constellationNodes = document.getElementById('constellationNodes');
const constellationProgress = document.getElementById('constellationProgress');

function ch() {
  return APP_DATA.chapters[chapterIdx];
}
function ev() {
  return ch().events[eventIdx];
}
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function updateMedalHud() {
  if (!APP_DATA) return;
  const quizzes = ch().events.filter((e) => e.quiz);
  const solved = quizzes.filter((e) => solvedChallenges.has(e.id)).length;
  medalCountText.textContent = `${solved}/${quizzes.length}`;
}

async function bootSpatialWorld() {
  const { createScene } = await import('./online-map.js');
  scene = await createScene(RUNTIME_CFG, stopDroneOrbit, (index) => {
    haltPlayback();
    jumpToStation(index);
  });
  ({ map, locaContainer, streetLayer, satelliteLayer, roadNetLayer } = scene);
}

const atlasSvg = document.getElementById('vectorWorldSvg');
const atlasPanel = document.getElementById('vectorWorldFallback');
let paper;

function drawVectorWorld() {
  if (vectorMode) paper?.draw();
}

function setMapControls() {
  const online = !vectorMode && !!map;
  for (const id of ['orbitCameraBtn', 'pitchToggleBtn', 'radarRingBtn']) {
    const button = document.getElementById(id);
    button.hidden = !online;
    if (!button.dataset.onlineTitle) button.dataset.onlineTitle = button.title;
    button.title = online ? button.dataset.onlineTitle : '在线地图可用时开启';
  }
}

function activateVectorWorld(tagText) {
  vectorMode = true;
  atlasPanel.classList.add('is-active');
  document.getElementById('amapWorld').setAttribute('inert', '');
  hudEngineTag.textContent = tagText;
  setMapControls();
  drawVectorWorld();
}

function mountChapter3DScene() {
  if (vectorMode || !scene) return drawVectorWorld();
  map?.resize();
  scene.mount(ch(), eventIdx);
  mountedChapterId = ch().id;
  sync3DSceneHighlight(false);
  fitFullChapterHorizon();
}

function fitFullChapterHorizon() {
  if (vectorMode) paper?.reset();
  else scene?.fit(visibleStationIndices());
}

function flyCameraToStation(stationObj) {
  if (vectorMode || !map) return;
  const [lng, lat] = stationObj.coordinates;
  map.setZoomAndCenter(13.4, [lng, lat], false, 780);
  if (isPitched) {
    map.setPitch(currentLens === 'satellite' ? 42 : 50, false, 780);
  }
}

function sync3DSceneHighlight(flyTo, keepTrail = false) {
  if (vectorMode || !scene) return drawVectorWorld();
  const refIdx = !document.getElementById('hpanel-radar').hidden ? referenceIndex : -1;
  scene.sync(ch(), eventIdx, visibleStationIndices(), showRadarRing, refIdx, keepTrail);
  if (flyTo) flyCameraToStation(ev());
}

async function applyTerrainLens(lensName) {
  if (playing) haltPlayback();
  currentLens = lensName;
  htmlEl.dataset.lens = lensName;

  document.querySelectorAll('[data-set-lens]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.setLens === lensName);
    btn.setAttribute('aria-pressed', String(btn.dataset.setLens === lensName));
  });
  if (lensName === 'paper' || !RUNTIME_CFG.key || (lensName === 'cosmos' && vectorMode)) {
    stopDroneOrbit();
    locaContainer?.animate.stop();
    activateVectorWorld(lensName === 'cosmos' ? '夜读图 · GCJ-02' : '路线图 · GCJ-02');
    return;
  }
  if (reader.hidden) return;
  if (!onlineLoad) onlineLoad = bootSpatialWorld();
  hudEngineTag.textContent = '正在载入高德底图…';
  try {
    await onlineLoad;
  } catch {
    onlineLoad = null;
    if (currentLens === lensName) {
      applyTerrainLens('paper');
      hudEngineTag.textContent = '在线底图未就绪 · 路线图';
    }
    return;
  }
  if (currentLens !== lensName || reader.hidden) {
    if (vectorMode || reader.hidden) locaContainer?.animate.stop();
    return;
  }
  try {
    vectorMode = false;
    atlasPanel.classList.remove('is-active');
    document.getElementById('amapWorld').removeAttribute('inert');
    setMapControls();
    hudEngineTag.textContent =
      lensName === 'satellite' ? '高德卫星影像 · GCJ-02' : lensName === 'cosmos' ? '高德夜读地图 · GCJ-02' : '高德街道地图 · GCJ-02';
    locaContainer?.animate.start();
    if (lensName === 'satellite') {
      streetLayer?.hide();
      satelliteLayer?.show();
      roadNetLayer?.show();
      if (isPitched) map.setPitch(42, true);
    } else {
      satelliteLayer?.hide();
      roadNetLayer?.hide();
      streetLayer?.show();
      if (isPitched) map.setPitch(46, true);
    }
    if (mountedChapterId !== ch().id) {
      mountChapter3DScene();
    } else {
      map?.resize();
      sync3DSceneHighlight(false);
    }
  } catch {
    applyTerrainLens('paper');
    hudEngineTag.textContent = '在线底图未就绪 · 路线图';
  }
}

document.querySelectorAll('[data-set-lens]').forEach((btn) => {
  btn.addEventListener('click', () => applyTerrainLens(btn.dataset.setLens));
});

function startDroneOrbit() {
  if (!map) return;
  orbiting = true;
  document.getElementById('orbitCameraBtn').setAttribute('aria-pressed', 'true');
  flyCameraToStation(ev());
  orbitAngle = map.getRotation() || 0;

  const spin = () => {
    if (!orbiting || !map) return;
    orbitAngle = (orbitAngle + 0.18) % 360;
    map.setRotation(orbitAngle, true);
    orbitRafId = requestAnimationFrame(spin);
  };
  orbitRafId = requestAnimationFrame(spin);
}

function stopDroneOrbit() {
  orbiting = false;
  cancelAnimationFrame(orbitRafId);
  document.getElementById('orbitCameraBtn').setAttribute('aria-pressed', 'false');
}

document.getElementById('orbitCameraBtn').addEventListener('click', () => {
  orbiting ? stopDroneOrbit() : startDroneOrbit();
});

document.getElementById('radarRingBtn').addEventListener('click', (e) => {
  showRadarRing = !showRadarRing;
  e.currentTarget.setAttribute('aria-pressed', String(showRadarRing));
  sync3DSceneHighlight(false);
});

document.getElementById('pitchToggleBtn').addEventListener('click', (e) => {
  isPitched = !isPitched;
  e.currentTarget.setAttribute('aria-pressed', String(isPitched));
  if (map) map.setPitch(isPitched ? 52 : 0, false, 480);
});

document.getElementById('fitChinaBtn').addEventListener('click', () => {
  stopDroneOrbit();
  fitFullChapterHorizon();
});

function setDeckCollapsed(value) {
  deckCollapsed = value;
  storyDeck.hidden = value;
  reader.classList.toggle('map-only', value);
  const button = document.getElementById('collapseDeckBtn');
  button.setAttribute('aria-pressed', String(value));
  button.title = value ? '打开故事页' : '收起故事页';
  button.querySelector('span').textContent = button.title;
  requestAnimationFrame(() => map?.resize());
}

document.getElementById('collapseDeckBtn').addEventListener('click', () => setDeckCollapsed(!deckCollapsed));

// Compare the same five searches, using one linear scale for each pair.
const categories = [
  ['cultureAndRelics', '文旅与展馆'],
  ['dining', '餐饮'],
  ['teaAndCafe', '茶馆与咖啡'],
  ['hotel', '住宿'],
  ['transitStops', '公共交通'],
];
let comparisonId = null;
const compareStations = document.getElementById('compareStations');
const compareToggle = document.getElementById('toggleBenchmarkBtn');

let referenceIndex = -1;

function syncReferenceMarker() {
  const visible = !document.getElementById('hpanel-radar').hidden;
  for (const node of atlasSvg.querySelectorAll('[data-vnode]')) {
    node.classList.toggle('is-reference', visible && Number(node.dataset.vnode) === referenceIndex);
  }
  if (!vectorMode && scene && APP_DATA) {
    scene.sync(ch(), eventIdx, visibleStationIndices(), showRadarRing, visible ? referenceIndex : -1);
  }
}

function renderComparison() {
  const current = ev();
  const others = ch().events.filter((item) => item !== current);
  const reference = others.find((item) => item.id === comparisonId)
    || others.find((item) => item.id === ch().compareWith)
    || others[0];
  const compare = showBenchmarkOverlay && reference;
  referenceIndex = compare ? ch().events.indexOf(reference) : -1;
  syncReferenceMarker();
  compareToggle.hidden = !reference;
  compareToggle.textContent = compare ? '只看本站' : '对比另一站';
  compareToggle.setAttribute('aria-pressed', String(!!compare));
  compareStations.hidden = !compare;
  compareStations.replaceChildren();
  if (compare) {
    for (const item of others) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.ancientPlace;
      button.setAttribute('aria-pressed', String(item === reference));
      button.addEventListener('click', () => {
        comparisonId = item.id;
        renderComparison();
        compareStations.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      });
      compareStations.append(button);
    }
  }

  const here = current.spatialInsight.poiCounts;
  const there = compare ? reference.spatialInsight.poiCounts : null;
  const insight = document.getElementById('compareInsight');
  insight.hidden = !compare;
  if (compare) {
    const a = current.resolvedPoi.name;
    const b = reference.resolvedPoi.name;
    insight.textContent = `同为一公里半径，餐饮类检索在${a}附近返回 ${here.dining} 条，在${b}附近返回 ${there.dining} 条。` + (reference.anchorNote || '');
  }
  const legend = document.getElementById('radarLegendRow');
  legend.innerHTML = `<span>${escapeHtml(current.ancientPlace)}</span>` +
    (compare ? `<span>${escapeHtml(reference.ancientPlace)}</span>` : '');
  const rows = categories.map(([key, label]) => {
    const values = compare ? [here[key], there[key]] : [here[key]];
    const maximum = Math.max(1, ...(compare ? values : Object.values(here)));
    const bars = values.map((value, i) => {
      const place = i === 0 ? current : reference;
      return `<div class="pair-bar" aria-label="${escapeHtml(place.ancientPlace)}，${label} ${value} 条">
        <i><b style="width:${100 * value / maximum}%"></b></i><span>${value}</span></div>`;
    });
    return `<div class="pbar-row"><span>${label}</span><div>${bars.join('')}</div></div>`;
  });
  document.getElementById('precisionMeterRows').innerHTML = rows.join('');
  const dates = new Set([current, ...(compare ? [reference] : [])].map((item) => {
    const time = item.spatialInsight.observedThrough;
    return time ? new Date(time).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '日期未记载';
  }));
  document.getElementById('snapshotDate').textContent =
    `高德周边检索 · ${[...dates].join('、')}。按参访点直线半径 1 公里统计，单位为检索条数。` +
    (compare ? '各行分别按两站较大值绘制。' : '各行使用同一比例。') + '分类可能交叉，不能推算客流。';
}

compareToggle.addEventListener('click', () => {
  showBenchmarkOverlay = !showBenchmarkOverlay;
  renderComparison();
});

// 封面、选卷与阅读状态
const reader = document.getElementById('reader');
const resumeButton = document.getElementById('enterDirectBtn');
const fullscreen = document.getElementById('fullscreenBtn');
const appreciate = document.getElementById('appreciateBtn');

async function openBook(index, station = 0) {
  overtureVeil.hidden = true;
  reader.hidden = false;
  if (index != null) {
    setDeckCollapsed(false);
    selectHoloTab(holoTabs[0]);
    switchChapter(index, station);
  }
  if (vectorMode) {
    if (!paper) {
      const { createPaperAtlas } = await import('./paper-map.js');
      paper ??= createPaperAtlas({
        reader, atlasPanel, atlasSvg, escapeHtml, syncReferenceMarker,
        state: () => ({ chapter: ch(), eventIdx, visible: visibleStationIndices() }),
        onSelect: (i) => { haltPlayback(); jumpToStation(i); },
      });
    }
    drawVectorWorld();
  } else if (index == null) {
    map?.resize();
    locaContainer?.animate.start();
  }
  if (reader.hidden) return;
  document.getElementById('reopenOvertureBtn').focus({ preventScroll: true });
}

function renderOvertureCards() {
  const box = document.getElementById('overtureRouteCards');
  APP_DATA.chapters.forEach((chapter, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-slate';
    btn.dataset.chapter = chapter.id;
    const name = chapter.protagonist.name;
    const events = chapter.events;
    const title = chapter.shortTitle.split('·')[0].trim();
    btn.innerHTML = `
      <span class="route-portrait" aria-hidden="true"></span>
      <span class="route-name">${escapeHtml(name)}<small>${escapeHtml(title)}</small></span>
      <span class="route-question">${escapeHtml(chapter.question || chapter.title)}</span>
      <span class="route-action">${events.length} 站<svg width="32" height="14" viewBox="0 0 32 14" aria-hidden="true"><path d="M1 7h29l-7-6M30 7l-7 6" stroke="currentColor" stroke-width="1.5" fill="none"/></svg></span>`;
    btn.addEventListener('click', () => openBook(index));
    box.append(btn);
  });
}

resumeButton.addEventListener('click', () => openBook());
document.getElementById('reopenOvertureBtn').addEventListener('click', () => {
  haltPlayback();
  stopVoiceNarration();
  stopDroneOrbit();
  locaContainer?.animate.stop();
  reader.hidden = true;
  overtureVeil.hidden = false;
  resumeButton.hidden = false;
  resumeButton.textContent = `续读 · ${ev().ancientPlace} →`;
  resumeButton.focus({ preventScroll: true });
});

document.getElementById('showGuide').addEventListener('click', () => document.getElementById('guide').showModal());
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    fullscreen.title = '当前浏览器未允许全屏';
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreen.title = document.fullscreenElement ? '退出全屏' : '全屏阅读';
  fullscreen.setAttribute('aria-label', fullscreen.title);
});

async function openGallery() {
  if (!APP_DATA) return;
  haltPlayback();
  stopVoiceNarration();
  stopDroneOrbit();
  const { showGallery } = await import('./gallery.js');
  showGallery(APP_DATA.chapters, reader.hidden ? undefined : ev().id, (chapter, station) => {
    if (chapter == null) {
      if (!reader.hidden) document.getElementById('reopenOvertureBtn').click();
      return;
    }
    openBook(chapter, station);
  });
}
appreciate.addEventListener('click', openGallery);
document.getElementById('deckMediaBox').addEventListener('click', openGallery);
document.querySelector('.view-art').addEventListener('click', openGallery);

document.getElementById('medalOrb').addEventListener('click', () => {
  haltPlayback();
  setDeckCollapsed(false);
  selectHoloTab(holoTabs[0]);
  document.querySelector('.challenge-btn')?.focus({ preventScroll: true });
  document.querySelector('.challenge-card').scrollIntoView({ block: 'start' });
});

function renderChapterGlider() {
  const nav = document.getElementById('chapterGlider');
  nav.innerHTML = '';
  APP_DATA.chapters.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'glider-tab';
    if (idx === chapterIdx) btn.setAttribute('aria-current', 'true');
    btn.dataset.chapter = c.id;
    btn.innerHTML = '<i class="route-portrait" aria-hidden="true"></i>' + escapeHtml(c.shortTitle);
    btn.addEventListener('click', () => {
      switchChapter(idx);
      nav.children[idx].focus({ preventScroll: true });
    });
    nav.appendChild(btn);
  });
}

function switchChapter(newIdx, station = 0) {
  haltPlayback();
  stopSpeechOnly();
  stopDroneOrbit();
  chapterIdx = newIdx;
  comparisonId = null;
  eventIdx = station;
  phaseFilter = 'ALL';
  paper?.reset(false);
  renderChapterGlider();
  updateMedalHud();
  renderPhaseChips();
  buildConstellationNodes();
  mountChapter3DScene();
  renderHoloDeck();
  if (voiceAuto) speakStationStory();
}

function visibleStationIndices() {
  return ch().events.flatMap((item, idx) => phaseFilter === 'ALL' || item.phase === phaseFilter ? [idx] : []);
}

function renderPhaseChips() {
  const bar = document.getElementById('phasePillsBar');
  const phases = ['ALL', ...new Set(ch().events.map((e) => e.phase))];
  bar.innerHTML = '';
  phases.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `phase-chip${p === phaseFilter ? ' is-active' : ''}`;
    btn.setAttribute('aria-pressed', String(p === phaseFilter));
    btn.textContent = p === 'ALL' ? `全卷 (${ch().events.length})` : p;
    btn.addEventListener('click', () => {
      haltPlayback();
      phaseFilter = p;
      for (const chip of bar.children) {
        chip.classList.toggle('is-active', chip === btn);
        chip.setAttribute('aria-pressed', String(chip === btn));
      }
      bar.scrollLeft = btn.offsetLeft + (btn.offsetWidth - bar.clientWidth) / 2;
      const visible = visibleStationIndices();
      jumpToStation(visible.includes(eventIdx) ? eventIdx : visible[0], false);
    });
    bar.appendChild(btn);
  });
  bar.scrollLeft = 0;
}

const rhythms = document.querySelectorAll('[data-rhythm]');
rhythms.forEach(btn => btn.addEventListener('click', () => {
  if (rhythm === btn.dataset.rhythm) return;
  rhythm = btn.dataset.rhythm;
  for (const option of rhythms) option.setAttribute('aria-pressed', String(option === btn));
  updateConstellationPositions();
}));

function buildConstellationNodes() {
  constellationNodes.innerHTML = '';
  ch().events.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'star-stop';
    const gap = idx ? '，距上一站 ' + (item.year - ch().events[idx - 1].year) + ' 年' : '';
    btn.title = item.yearLabel + '，' + item.ancientPlace + gap;
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML =
      `<span class="star-stop__dot"></span>` +
      `<span class="star-stop__label">${item.year} · ${escapeHtml(item.ancientPlace)}</span>`;
    btn.addEventListener('click', () => {
      haltPlayback();
      jumpToStation(idx);
    });
    constellationNodes.appendChild(btn);
  });
  updateConstellationPositions();
}

function updateConstellationPositions() {
  const evs = ch().events;
  const rail = constellationNodes.parentElement;
  const chronological = rhythm === 'chronological';
  rail.dataset.stagger = String(chronological);
  const minWidth = railWidth(evs, chronological);
  rail.style.minWidth = minWidth + 'px';
  const width = rail.clientWidth || minWidth;
  const stops = timelineStops(evs, chronological, width);
  const visible = new Set(visibleStationIndices());
  stops.forEach(({ mark, shift, gap }, idx) => {
    const btn = constellationNodes.children[idx];
    btn.style.left = mark * 100 + '%';
    btn.style.setProperty('--shift', shift + 'px');
    btn.disabled = !visible.has(idx);
    if (gap >= 76) {
      btn.dataset.gap = (evs[idx].year - evs[idx - 1].year) + ' 年';
      btn.style.setProperty('--gap', gap / 2 + 'px');
    } else delete btn.dataset.gap;
    if (idx === eventIdx) btn.setAttribute('aria-current', 'step');
    else btn.removeAttribute('aria-current');
  });
  const current = stops[eventIdx];
  const track = rail.parentElement;
  track.scrollLeft = rail.offsetLeft + width * current.mark + current.shift - track.clientWidth / 2;
  constellationProgress.style.width = current.mark * 100 + '%';
  for (const id of ['prevStationBtn', 'nextStationBtn', 'playAstrolabeBtn']) {
    document.getElementById(id).disabled = visible.size < 2;
  }
}

// Voice Narration (Web Speech API)
const voiceBtn = document.getElementById('voiceNarrateBtn');
const voiceBtnText = document.getElementById('voiceBtnText');
const inlineVoiceBtn = document.getElementById('inlineVoiceBtn');

const narrator = createNarrator(window, syncVoiceUi);
const stopSpeechOnly = narrator.stop;

function syncVoiceUi() {
  const speaking = narrator.speaking;
  const active = playing ? !playVoiceMuted && narrator.available : voiceAuto;
  for (const btn of [voiceBtn, inlineVoiceBtn]) {
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  voiceBtnText.textContent = speaking ? '讲解中 · 停止' : active ? '伴读已开' : '语音讲解';
  inlineVoiceBtn.textContent = active ? '停止讲解' : '听讲解';
  document.getElementById('deckHistRecord').classList.toggle('is-speaking', speaking);
}

function stopVoiceNarration() {
  voiceAuto = false;
  stopSpeechOnly();
  syncVoiceUi();
}

function speakStationStory(next) {
  const text = [ev().historicalRecord, ev().geoThesis].join(' ').trim();
  narrator.read(playing && playVoiceMuted ? '' : text, next);
}

function toggleVoiceAction() {
  if (!narrator.available) {
    hudEngineTag.textContent = '当前浏览器暂不支持语音合成';
    return;
  }
  if (playing) {
    playVoiceMuted = !playVoiceMuted;
    if (waitingAtStation) speakStationStory(playNextTravelLeg);
    syncVoiceUi();
  } else if (voiceAuto) {
    stopVoiceNarration();
  } else {
    voiceAuto = true;
    speakStationStory();
  }
}

voiceBtn?.addEventListener('click', toggleVoiceAction);
inlineVoiceBtn?.addEventListener('click', toggleVoiceAction);

// Story, sources and quiz
function renderHoloDeck() {
  const currCh = ch();
  const currEv = ev();
  const poi = currEv.resolvedPoi || {};
  // 时间与参访点
  hudCoordReadout.textContent = `${currEv.coordinates[0].toFixed(4)}°E, ${currEv.coordinates[1].toFixed(4)}°N`;
  const w = currEv.liveWeather;
  hudWeatherReadout.textContent = w ? `${w.city} · ${w.weather} ${w.temperatureC == null ? '气温未记录' : w.temperatureC + '℃'} · ${w.reportTime?.slice(0, 10) || ''} 快照` : '';
  document.getElementById('chronosNowLabel').textContent =
    `${String(eventIdx + 1).padStart(2, '0')} / ${String(currCh.events.length).padStart(2, '0')} · ${currEv.yearLabel}`;

  // Do not substitute another station’s artwork on a load failure.
  const mediaBox = document.getElementById('deckMediaBox');
  const illustration = new Image();
  illustration.alt = currEv.title;
  illustration.width = currEv.mediaWidth || 840;
  illustration.height = currEv.mediaHeight || 560;
  illustration.referrerPolicy = 'no-referrer';
  illustration.onerror = () => {
    if (mediaBox.contains(illustration)) mediaBox.textContent = '插画加载失败，点击重新打开';
  };
  illustration.src = currEv.mediaUrl;
  mediaBox.replaceChildren(illustration);

  document.getElementById('deckEraBadge').textContent = `${currEv.yearLabel} · ${currEv.categoryTag || currEv.phase}`;
  const cleanKeytag = poi.keytag || '';
  document.getElementById('deckPoiGrade').textContent = [
    cleanKeytag,
    poi.rating ? `高德 ${poi.rating} 分` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('deckStationTitle').textContent = currEv.title;

  const modernName = [...new Set([poi.province, poi.city, poi.district, poi.name].filter(Boolean))].join(' ');
  document.getElementById('deckDualPlace').innerHTML =
    `<strong>${escapeHtml(currEv.ancientPlace)}</strong>　今日参访 · ${escapeHtml(modernName)}`;
  const note = document.getElementById('anchorNote');
  note.hidden = !currEv.anchorNote;
  note.textContent = currEv.anchorNote || '';

  const gauge = document.getElementById('collisionGauge');
  const leg = currEv.legFromPrev;
  gauge.hidden = !leg;
  if (leg) {
    const driving = leg.modernDrivingHours > 0 ? `${leg.modernDrivingHours} 小时` : '未采集';
    const factor = currCh.ancientRoadFactor ?? 1.32;
    gauge.innerHTML = `<details>
      <summary>从${escapeHtml(leg.fromAncientPlace)}至此 <b>古行约 ${leg.estimatedAncientDays} 日</b> <b>驾车 ${driving}</b></summary>
      <p>参访点直线相距 ${leg.straightKm} 公里。古行按距离 × ${factor}、每日 ${currCh.ancientSpeedKmPerDay} 公里估算，最低按半日计。实际古道和用时待考。${leg.modernDrivingKm ? `高德驾车路线快照为 ${leg.modernDrivingKm} 公里。` : ''}</p>
    </details>`;
  }

  // Panel A: Spatial Thesis, Record & Challenge
  document.getElementById('chapterShortRef').textContent = currCh.shortTitle;
  document.getElementById('deckGeoThesis').textContent = currEv.geoThesis;
  document.getElementById('deckHistRecord').textContent = currEv.historicalRecord;
  const confText = { confirmed: '有文献记载', inferred: '现代区位推定', disputed: '学术存疑' };
  document.getElementById('deckConfidence').textContent = confText[currEv.confidence] || '史料待核';

  document.getElementById('deckCitations').innerHTML = (currEv.sources || [])
    .map((s) => `<a href="${escapeHtml(s.url)}" target="_blank" rel="noreferrer">${escapeHtml(s.label)}</a>`)
    .join('');

  document.getElementById('drawerEditorialLead').textContent = currCh.editorialLead;
  document.getElementById('drawerTextbooks').innerHTML = currCh.textbookRefs
    .map((t) => `<span>${escapeHtml(t)}</span>`)
    .join('');

  const optsBox = document.getElementById('challengeOptions');
  const expBox = document.getElementById('challengeExplain');
  const stateTxt = document.getElementById('challengeStateText');
  optsBox.innerHTML = '';
  expBox.hidden = true;

  if (currEv.quiz) {
    const solved = solvedChallenges.has(currEv.id);
    document.getElementById('challengeQuestion').textContent = currEv.quiz.question;
    stateTxt.textContent = solved ? '已答对' : '择一作答';

    currEv.quiz.options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `challenge-btn${solved && idx === currEv.quiz.answerIndex ? ' is-right' : ''}`;
      const code = String.fromCharCode(65 + idx);
      btn.innerHTML = `<span>${code}. ${escapeHtml(opt)}</span><span class="mono">${solved && idx === currEv.quiz.answerIndex ? '正确' : ''}</span>`;
      btn.addEventListener('click', () => {
        haltPlayback();
        const right = idx === currEv.quiz.answerIndex;
        [...optsBox.children].forEach((b, bi) => {
          b.classList.remove('is-right', 'is-wrong');
          b.querySelector('.mono').textContent = bi === currEv.quiz.answerIndex ? '正确' : '';
          if (bi === currEv.quiz.answerIndex) b.classList.add('is-right');
          else if (bi === idx) b.classList.add('is-wrong');
        });
        if (right) {
          solvedChallenges.add(currEv.id);
          stateTxt.textContent = '回答正确';
          updateMedalHud();
        } else {
          stateTxt.textContent = '再想一想，解析见下方';
        }
        expBox.textContent = currEv.quiz.explanation;
        expBox.hidden = false;
      });
      optsBox.appendChild(btn);
    });

    if (solved) {
      expBox.textContent = currEv.quiz.explanation;
      expBox.hidden = false;
    }
  }

  renderActiveSupplement();
  positionDeck();
}

function positionDeck() {
  const scroller = document.getElementById('deckScroller');
  const hasSupplement = document.getElementById('hpanel-story').hidden;
  scroller.scrollTop = 0;
  if (hasSupplement) {
    const tabs = document.querySelector('.holo-tabs');
    scroller.scrollTop = Math.max(0, tabs.offsetTop - (scroller.clientHeight < 480 ? 0 : 95));
  }
}

function renderActiveSupplement() {
  if (!document.getElementById('hpanel-radar').hidden) renderNearby();
  if (!document.getElementById('hpanel-depart').hidden) renderDeparture();
}

function renderNearby() {
  const currEv = ev();
  renderComparison();
  const sp = currEv.spatialInsight || {};
  const qSlot = localQianyuSlots[currEv.id] || (sp.qianyuEnriched ? sp.qianyuMetrics : null);
  const qStateEl = document.getElementById('qianyuSlotState');
  const qBox = document.getElementById('qianyuHoloContent');

  if (qSlot) {
    qStateEl.textContent = qSlot.source === 'demo' || /演示数据/.test(qSlot.ancientVsModernGapInsight || '') ? '示例数据' :
      localQianyuSlots[currEv.id] ? '本机导入 · 来源待核' : '作品收录';
    qBox.innerHTML =
      `<div class="qianyu-grid">` +
      `<div class="qianyu-cell"><small>客流热力等级</small><strong>${escapeHtml(qSlot.heatLevel || '—')}</strong></div>` +
      `<div class="qianyu-cell"><small>潮汐高峰窗口</small><strong>${escapeHtml(qSlot.peakHours || '—')}</strong></div>` +
      `<div class="qianyu-cell"><small>核心到访客群</small><strong>${escapeHtml(qSlot.visitorPortrait || '—')}</strong></div>` +
      `<div class="qianyu-cell"><small>15min 生活圈评分</small><strong>${Number.isFinite(qSlot.walk15MinScore) ? `${qSlot.walk15MinScore} / 100` : '—'}</strong></div>` +
      `</div>` +
      (qSlot.ancientVsModernGapInsight ? `<p class="deck-prose deck-prose--muted" style="font-size:13.5px;margin-bottom:8px">${escapeHtml(qSlot.ancientVsModernGapInsight)}</p>` : '') +
      (qSlot.commercialOpportunity ? `<p class="deck-prose" style="font-size:13.5px;color:var(--gold)">选址建议：${escapeHtml(qSlot.commercialOpportunity)}</p>` : '');
  } else {
    qStateEl.textContent = '未接入';
    qBox.innerHTML =
      `<p class="deck-prose deck-prose--muted">上图取自高德开放平台的周边检索快照。本站尚未收录千舆客流与高峰时段。</p>` +
      `<button type="button" class="compare-toggle" id="inlineOpenQianyuBtn">导入千舆数据 →</button>`;
    document.getElementById('inlineOpenQianyuBtn')?.addEventListener('click', openQianyuModal);
  }

  document.getElementById('diningMetricNote').textContent = [
    sp.avgDiningRating ? `餐饮样本均分 ${sp.avgDiningRating}` : '',
    sp.avgDiningCost ? `样本人均 ¥${sp.avgDiningCost}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const anchors = sp.topNearbyPois || [];
  document.getElementById('nearbyAnchorList').innerHTML = anchors.length
    ? anchors
        .map(
          (p) =>
            `<div class="poi-item">` +
            `<span>${escapeHtml(p.name)} <small style="color:var(--ink-dim)">(${escapeHtml(p.category)})</small></span>` +
            `<span class="mono" style="color:var(--gold)">${p.distanceMeters == null ? '距离未记录' : p.distanceMeters + 'm'}${p.rating ? ` · ★${p.rating}` : ''}</span>` +
            `</div>`
        )
        .join('')
    : `<div class="poi-item"><span>本次检索未返回可展示的周边场所。</span></div>`;

}

function renderDeparture() {
  const currCh = ch();
  const currEv = ev();
  const poi = currEv.resolvedPoi || {};
  const pMap = currCh.personalStudyMap;
  const qrCard = document.getElementById('departQrCard');
  qrCard.textContent = '本卷整卷路线暂未生成，可使用下方单站导航。';
  if (pMap?.schemaUri) {
    qrCard.innerHTML =
      `<div class="qr-holo-box"><img loading="lazy" src="${escapeHtml(pMap.qrCodeImageUrl)}" alt="${escapeHtml(currCh.shortTitle)}高德专属研学路线二维码" width="116" height="116"></div>` +
      `<div>` +
      `<p class="deck-prose deck-prose--muted" style="font-size:13.5px;margin-bottom:12px">用手机高德地图扫码，查看本卷 ${pMap.pointCount} 个参访点。</p>` +
      `<a class="cta-gold" href="${escapeHtml(pMap.schemaUri)}">打开全卷路线 →</a>` +
      `</div>`;
  }

  const [lng, lat] = currEv.coordinates;
  const encName = encodeURIComponent(poi.name || currEv.ancientPlace);
  const naviUri = `amapuri://navi?sourceApplication=geo_history_ai&lon=${lng}&lat=${lat}&poiname=${encName}&dev=0&style=2`;
  const taxiUri = `amapuri://drive/takeTaxi?sourceApplication=geo_history_ai&dlon=${lng}&dlat=${lat}&dname=${encName}`;
  const webUri = `https://uri.amap.com/marker?position=${lng},${lat}&name=${encName}&src=geo-history-ai&coordinate=gaode&callnative=1`;

  document.getElementById('dispatchActionGrid').innerHTML =
    `<a class="dispatch-tile" href="${escapeHtml(naviUri)}"><span>高德导航</span><span class="mono" style="color:var(--gold)">→</span></a>` +
    `<a class="dispatch-tile" href="${escapeHtml(taxiUri)}"><span>高德打车</span><span class="mono" style="color:var(--jade)">→</span></a>` +
    `<a class="dispatch-tile dispatch-tile--wide" href="${escapeHtml(webUri)}" target="_blank" rel="noreferrer"><span>在高德网页端打开「${escapeHtml(poi.name || currEv.ancientPlace)}」的位置</span><span class="mono">→</span></a>`;
}

// Tabs, Astrolabe Ring Playback & Station Navigation
const holoTabs = [...document.querySelectorAll('.holo-tabs [role="tab"]')];
const holoPanels = [...document.querySelectorAll('.holo-panels > [role="tabpanel"]')];

function selectHoloTab(targetBtn, focus = false) {
  holoTabs.forEach((btn, i) => {
    const selected = btn === targetBtn;
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
    const panel = holoPanels[i];
    if (selected) {
      panel.removeAttribute('hidden');
      panel.setAttribute('tabindex', '0');
    } else {
      panel.setAttribute('hidden', 'until-found');
      panel.removeAttribute('tabindex');
    }
  });
  if (focus) targetBtn.focus();
  if (APP_DATA) renderActiveSupplement();
  syncReferenceMarker();
  positionDeck();
}

holoTabs.forEach((btn, i) => {
  btn.addEventListener('click', () => {
    haltPlayback();
    selectHoloTab(btn);
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      selectHoloTab(holoTabs[(i + dir + holoTabs.length) % holoTabs.length], true);
    }
  });
});
holoPanels.forEach((p, i) => p.addEventListener('beforematch', () => selectHoloTab(holoTabs[i], false)));

function jumpToStation(idx, flyCamera = true) {
  if (!visibleStationIndices().includes(idx)) return;
  stopSpeechOnly();
  eventIdx = idx;
  updateConstellationPositions();
  renderHoloDeck();
  if (!flyCamera && !vectorMode) fitFullChapterHorizon();
  sync3DSceneHighlight(flyCamera);
  if (voiceAuto && !playing) speakStationStory();
}

function setPlayGlyph(isPlaying) {
  const button = document.getElementById('playAstrolabeBtn');
  button.setAttribute('aria-pressed', String(isPlaying));
  button.setAttribute('aria-label', isPlaying ? '暂停行迹播放' : '逐站行迹播放');
  playOrbGlyph.innerHTML = isPlaying
    ? '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><rect x="3" y="2.5" width="2.6" height="9" fill="currentColor"/><rect x="8.4" y="2.5" width="2.6" height="9" fill="currentColor"/></svg>'
    : '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3.5 2.3 11.2 7l-7.7 4.7V2.3Z" fill="currentColor"/></svg>';
}

function haltPlayback() {
  playing = false;
  waitingAtStation = false;
  cancelAnimationFrame(playRafId);
  scene?.stopTravel?.();
  stopSpeechOnly();
  syncVoiceUi();
  playProgressCircle.style.strokeDashoffset = '122.5';
  setPlayGlyph(false);
}

function playNextTravelLeg() {
  if (!playing) return;
  waitingAtStation = false;
  const visible = visibleStationIndices();
  const next = visible.find((i) => i > eventIdx);
  if (next == null) {
    haltPlayback();
    return;
  }

  const online = !vectorMode && !!scene?.animateTravel;
  const durationMs = travelMs(ev(), ch().events[next], rhythm === 'chronological', online);

  const onArriveNext = () => {
    if (!playing) return;
    eventIdx = next;
    updateConstellationPositions();
    renderHoloDeck();
    sync3DSceneHighlight(false, true);
    playProgressCircle.style.strokeDashoffset = '0';

    waitingAtStation = true;
    speakStationStory(playNextTravelLeg);
  };

  if (online) {
    scene.animateTravel(ch(), eventIdx, next, {
      durationMs,
      framePair: true,
      onProgress: (ratio) => {
        playProgressCircle.style.strokeDashoffset = String((122.5 * (1 - ratio)).toFixed(1));
      },
      onDone: onArriveNext,
    });
  } else {
    const started = performance.now();
    const tickFallback = (now) => {
      if (!playing) return;
      const ratio = Math.max(0, Math.min(1, (now - started) / durationMs));
      playProgressCircle.style.strokeDashoffset = String((122.5 * (1 - ratio)).toFixed(1));
      if (ratio >= 1) onArriveNext();
      else playRafId = requestAnimationFrame(tickFallback);
    };
    playRafId = requestAnimationFrame(tickFallback);
  }
}

document.getElementById('playAstrolabeBtn').addEventListener('click', () => {
  if (playing) {
    haltPlayback();
    return;
  }
  stopDroneOrbit();
  stopSpeechOnly();
  const visible = visibleStationIndices();
  if (eventIdx === visible.at(-1)) {
    eventIdx = visible[0];
    updateConstellationPositions();
    renderHoloDeck();
    sync3DSceneHighlight(false, false);
  }
  playing = true;
  playVoiceMuted = false;
  setPlayGlyph(true);
  syncVoiceUi();
  playNextTravelLeg();
});

function advanceStation(direction) {
  haltPlayback();
  const visible = visibleStationIndices();
  jumpToStation(visible[(visible.indexOf(eventIdx) + direction + visible.length) % visible.length], true);
}
document.getElementById('prevStationBtn').addEventListener('click', () => advanceStation(-1));
document.getElementById('nextStationBtn').addEventListener('click', () => advanceStation(1));

// Local Qianyu import
function updateQianyu(entries, targetId) {
  if (!entries) {
    localStorage.removeItem('gh-qianyu-v3');
    localQianyuSlots = {};
    renderActiveSupplement();
    return;
  }
  const next = { ...localQianyuSlots, ...entries };
  try {
    localStorage.setItem('gh-qianyu-v3', JSON.stringify(next));
  } catch {
    throw new Error('浏览器无法保存数据，请检查本地存储权限与剩余空间');
  }
  localQianyuSlots = next;

  const nextChapter = APP_DATA.chapters.findIndex((c) => c.events.some((item) => item.id === targetId));
  setDeckCollapsed(false);
  if (chapterIdx !== nextChapter) switchChapter(nextChapter);
  const nextStation = ch().events.findIndex((item) => item.id === targetId);
  if (!visibleStationIndices().includes(nextStation)) {
    phaseFilter = 'ALL';
    renderPhaseChips();
  }
  if (nextStation !== eventIdx) jumpToStation(nextStation);
  selectHoloTab(document.getElementById('htab-radar'));
  requestAnimationFrame(() => {
    const section = document.querySelector('.qianyu-holo-box');
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
  });
}

async function openQianyuModal() {
  haltPlayback();
  try {
    const { openImport } = await import('./qianyu.js');
    openImport({ chapter: ch(), station: ev(), allChapters: APP_DATA.chapters, onChange: updateQianyu });
  } catch {
    hudEngineTag.textContent = '导入工具加载失败，请刷新重试';
  }
}
document.getElementById('openQianyuModalBtn').addEventListener('click', openQianyuModal);

// Boot
async function fetchChaptersWithRetry() {
  try {
    const res = await fetch('./data/chapters.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    await new Promise((r) => setTimeout(r, 350));
    const res2 = await fetch('./data/chapters.json');
    if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
    return await res2.json();
  }
}

async function boot() {
  const coverErrorEl = document.getElementById('coverError');
  coverErrorEl.hidden = true;
  APP_DATA = await fetchChaptersWithRetry();
  coverErrorEl.hidden = true;
  activateVectorWorld("路线图 · GCJ-02");
  new ResizeObserver(() => {
    if (!reader.hidden) updateConstellationPositions();
  }).observe(document.querySelector('.rail-window'));
  const streetBtn = document.querySelector('[data-set-lens="street"]');
  const satellite = document.querySelector('[data-set-lens="satellite"]');
  streetBtn.hidden = satellite.hidden = !RUNTIME_CFG.key;
  updateMedalHud();
  renderOvertureCards();
  appreciate.disabled = false;
  syncVoiceUi();
  htmlEl.dataset.ready = '1';
}

boot().catch((err) => {
  document.getElementById('coverError').hidden = false;
  hudEngineTag.textContent = `加载异常: ${err.message}`;
});
