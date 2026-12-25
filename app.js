import { loadSdk } from './amap-loader.js';
import { createNarrator, railWidth, timelineStops, travelMs } from './timeline.js';

const RUNTIME_CFG = window.__AMAP_RUNTIME_CONFIG__ || {};

let APP_DATA = null, published;
let chapterIdx = 0;
let eventIdx = 0;
let phaseFilter = 'ALL';
let rhythm = 'uniform';
let currentLens = 'street';
let showRadarRing = true;
let isPitched = false;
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
  const saved = JSON.parse(localStorage.getItem('gh-qianyu-v3') || '{}');
  // The previous version persisted its format example as if it were a report.
  localQianyuSlots = Object.fromEntries(Object.entries(saved).filter(([, slot]) =>
    slot && slot.source !== 'demo' && !/演示数据，可替换为千舆真实输出/.test(slot.ancientVsModernGapInsight)));
} catch {}

// AMap + Loca 2.0 Engine Refs
let scene, map;
let loadingMap = false;
let mountedChapterId = null;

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

const mapWorld = document.getElementById('amapWorld');
const mapStatus = document.getElementById('mapStatus');
const retryMap = document.getElementById('retryMapBtn');

function showMapStatus(message, failed = false) {
  mapWorld.inert = !!message;
  mapWorld.setAttribute('aria-busy', String(!!message && !failed));
  mapStatus.hidden = !message;
  document.getElementById('mapMessage').textContent = message;
  retryMap.hidden = !failed;
  for (const id of ['orbitCameraBtn', 'pitchToggleBtn', 'radarRingBtn', 'fitChinaBtn']) {
    document.getElementById(id).hidden = !!message;
  }
}

function mountChapter3DScene() {
  if (!scene) return;
  map.resize();
  scene.mount(ch(), eventIdx);
  mountedChapterId = ch().id;
  sync3DSceneHighlight(false);
  fitFullChapterHorizon();
}

function fitFullChapterHorizon() {
  scene?.fit(visibleStationIndices());
}

function flyCameraToStation(stationObj) {
  if (!map) return;
  const [lng, lat] = stationObj.coordinates;
  map.setZoomAndCenter(13.4, [lng, lat], false, 780);
  if (isPitched) {
    map.setPitch(currentLens === 'satellite' ? 42 : 50, false, 780);
  }
}

function sync3DSceneHighlight(flyTo, keepTrail = false) {
  if (!scene) return;
  const refIdx = !document.getElementById('hpanel-radar').hidden ? referenceIndex : -1;
  scene.sync(ch(), eventIdx, visibleStationIndices(), showRadarRing, refIdx, keepTrail);
  if (flyTo) flyCameraToStation(ev());
}

// Only the latest selection is applied when the shared map finishes loading.
async function displayMap() {
  if (reader.hidden || loadingMap) return;
  if (!RUNTIME_CFG.key) {
    showMapStatus('高德地图缺少 AMAP_JSAPI_KEY，请检查站点配置。', true);
    return;
  }
  loadingMap = true;
  try {
    if (!scene) {
      showMapStatus('正在连接高德地图…');
      const [AMapRef, { createScene }] = await Promise.all([loadSdk(RUNTIME_CFG), import('./online-map.js')]);
      if (reader.hidden) return;
      showMapStatus('正在载入高德底图…');
      scene = await createScene({
        AMapRef, key: RUNTIME_CFG.key,
        positions: visibleStationIndices().map(i => ch().events[i].coordinates),
        onDrag: stopDroneOrbit,
        onSelect(index) {
          haltPlayback();
          jumpToStation(index);
        },
      });
      map = scene.map;
    }
    if (reader.hidden) return;
    scene.setLens(currentLens);
    if (isPitched) map.setPitch(currentLens === 'satellite' ? 42 : 46, true);
    if (mountedChapterId !== ch().id) {
      mountChapter3DScene();
    } else {
      map.resize();
      sync3DSceneHighlight(false);
    }
    syncFlowMap();
    scene.setActive(true);
    showMapStatus('');
  } catch {
    stopDroneOrbit();
    scene?.destroy();
    scene = map = mountedChapterId = null;
    mapWorld.replaceChildren();
    showMapStatus('高德地图加载失败，请检查网络和地图授权。', true);
  } finally {
    loadingMap = false;
  }
}

retryMap.addEventListener('click', () => {
  if (RUNTIME_CFG.key) displayMap();
  else location.reload();
});
window.addEventListener('online', () => {
  if (!reader.hidden && !scene && RUNTIME_CFG.key) displayMap();
});
document.querySelectorAll('[data-set-lens]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (playing) haltPlayback();
    currentLens = htmlEl.dataset.lens = btn.dataset.setLens;
    for (const option of document.querySelectorAll('[data-set-lens]')) {
      option.classList.toggle('is-active', option === btn);
      option.setAttribute('aria-pressed', String(option === btn));
    }
    displayMap();
  });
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

function renderComparison() {
  const current = ev();
  const others = ch().events.filter((item) => item !== current);
  const reference = others.find((item) => item.id === comparisonId)
    || others.find((item) => item.id === ch().compareWith)
    || others[0];
  const compare = showBenchmarkOverlay && reference;
  referenceIndex = compare ? ch().events.indexOf(reference) : -1;
  sync3DSceneHighlight(false);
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

function openBook(index, station = 0, draft) {
  overtureVeil.hidden = true;
  reader.hidden = false;
  if (index != null) {
    setDeckCollapsed(false);
    selectHoloTab(holoTabs[0]);
    if (draft) APP_DATA.chapters[index] = draft;
    switchChapter(index, station);
  }
  displayMap();
  loadReports();
  document.getElementById('reopenOvertureBtn').focus({ preventScroll: true });
}

const createButton = document.getElementById('createStory');
async function showStudio() {
  haltPlayback();
  stopVoiceNarration();
  stopDroneOrbit();
  try {
    const { openStudio } = await import('./studio.js');
    openStudio(chapter => openBook(published.length, 0, chapter));
  } catch {
    window.alert('创作页暂时无法加载，请刷新重试。');
  }
}
createButton.onclick = showStudio;

function renderOvertureCards() {
  const box = document.getElementById('overtureRouteCards');
  APP_DATA.chapters.forEach((chapter, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'route-slate';
    btn.dataset.chapter = chapter.id;
    const events = chapter.events;
    btn.innerHTML = `
      <span class="route-portrait" aria-hidden="true"></span>
      <span class="route-name">${escapeHtml(chapter.shortTitle)}</span>
      <span class="route-question">${escapeHtml(chapter.question || chapter.title)}</span>
      <span class="route-action">${events.length} 站 · ${escapeHtml(chapter.eraSpan.replace('公元 ', '').replace(' 至 ', '—'))}</span>`;
    btn.addEventListener('click', () => openBook(index));
    box.append(btn);
  });
}

resumeButton.addEventListener('click', () => openBook());
document.getElementById('reopenOvertureBtn').addEventListener('click', () => {
  haltPlayback();
  stopVoiceNarration();
  stopDroneOrbit();
  scene?.setActive(false);
  reader.hidden = true;
  overtureVeil.hidden = false;
  resumeButton.hidden = false;
  resumeButton.textContent = `续读 · ${ev().ancientPlace} →`;
  resumeButton.focus({ preventScroll: true });
});

const guideButton = document.getElementById('showGuide');
async function showGuide() {
  try {
    const { openGuide } = await import('./guide.js');
    openGuide(published, (volume, station, tab) => {
      openBook(volume, station);
      selectHoloTab(document.getElementById('htab-' + tab), true);
    }, showStudio, requestReports);
  } catch {
    window.alert('读图指南未能加载，请刷新重试。');
  }
}
guideButton.onclick = showGuide;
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
  showGallery(published, reader.hidden ? undefined : ev().id, (chapter, station) => {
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
  published.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'glider-tab';
    if (idx === chapterIdx) btn.setAttribute('aria-current', 'true');
    btn.dataset.chapter = c.id;
    btn.innerHTML = '<i class="route-portrait" aria-hidden="true"></i>' + '<span>' +
      escapeHtml(c.shortTitle.split('·')[0]) + '· </span>' + escapeHtml(c.protagonist.name);
    btn.addEventListener('click', () => {
      switchChapter(idx);
      nav.children[idx].focus({ preventScroll: true });
    });
    nav.appendChild(btn);
  });
  const skill = document.createElement('button');
  skill.className = 'glider-tab-skill';
  skill.textContent = ch().custom ? '编辑 · Skill' : '创作 · Skill';
  skill.onclick = showStudio;
  nav.append(skill);
}

function switchChapter(newIdx, station = 0) {
  haltPlayback();
  stopSpeechOnly();
  stopDroneOrbit();
  chapterIdx = newIdx;
  reader.classList.toggle('custom', !!ch().custom);
  referenceIndex = -1;
  comparisonId = null;
  eventIdx = station;
  phaseFilter = 'ALL';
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
      `<span class="star-stop__label">${escapeHtml(item.timelineLabel ?? item.year)} · ${escapeHtml(item.ancientPlace)}</span>`;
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
  import('./weather.js').then(m => m.updateWeather(ev())).catch(() => {
    hudWeatherReadout.textContent = '天气服务暂不可用';
  });
  document.getElementById('chronosNowLabel').textContent =
    `${String(eventIdx + 1).padStart(2, '0')} / ${String(currCh.events.length).padStart(2, '0')} · ${currEv.yearLabel}`;

  // Do not substitute another station’s artwork on a load failure.
  const mediaBox = document.getElementById('deckMediaBox');
  if (currEv.mediaUrl) {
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
  } else mediaBox.replaceChildren();
  document.getElementById('sec-chronicle').closest('section').hidden = !currEv.historicalRecord;
  document.getElementById('sec-chronicle').textContent = currCh.custom ? '资料来源' : '文献与故事';
  document.getElementById('sec-geothesis').textContent = currCh.custom ? '本站故事' : '地理线索';
  document.querySelector('.chapter-overview-drawer').hidden = !currCh.editorialLead;
  document.querySelector('.chapter-overview-drawer summary').textContent = currCh.custom ? '本卷导读' : '本卷导读与课文';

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
  if (currCh.custom) document.getElementById('deckDualPlace').textContent = modernName;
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
  const confText = { custom: '作者提供', confirmed: '有文献记载', inferred: '现代区位推定', disputed: '学术存疑' };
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

  refreshFlow();
  renderActiveSupplement();
  positionDeck();
}

function positionDeck() {
  const scroller = document.getElementById('deckScroller');
  const hasSupplement = document.getElementById('hpanel-story').hidden;
  scroller.scrollTop = 0;
  if (hasSupplement) {
    const tabs = document.querySelector('.holo-tabs');
    scroller.scrollTop = tabs.offsetTop;
  }
}

function renderActiveSupplement() {
  if (!document.getElementById('hpanel-radar').hidden) renderNearby();
  if (!document.getElementById('hpanel-depart').hidden) renderDeparture();
}

function renderNearby() {
  if (ch().custom) return;
  const currEv = ev();
  renderComparison();
  const sp = currEv.spatialInsight || {};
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
  document.getElementById('visitPlace').textContent = poi.name;
  document.getElementById('visitAddress').textContent =
    [...new Set([poi.province, poi.city, poi.district, poi.address].filter(Boolean))].join(' ') ||
    [lng, lat].join(', ');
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
  if (targetBtn.id === 'htab-radar' && flowMap && map?.getZoom() >= 7.5) fitFullChapterHorizon();
  syncFlowMap();
  if (APP_DATA) renderActiveSupplement();
  if (document.getElementById('hpanel-radar').hidden) sync3DSceneHighlight(false);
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
  if (!flyCamera) fitFullChapterHorizon();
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

  const online = !!scene;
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

// Keep the complete reports and chart code off the cover's critical path.
let renderFlow, reports, loadingReports;
const receipt = document.getElementById('importReceipt');

let pendingReports;
function requestReports() {
  if (reports) return Promise.resolve(reports);
  return pendingReports ??= fetch('./data/qianyu.json', { signal: AbortSignal.timeout?.(12000) })
    .then(r => r.ok ? r.json() : null).catch(() => null)
    .then(data => {
      if (!data) pendingReports = null;
      return data;
    });
}

async function loadReports() {
  if (loadingReports || reports) return;
  loadingReports = true;
  try {
    const request = requestReports();
    ({ renderFlow } = await import('./qianyu-view.js'));
    // Local imports must stay readable even if the separate report file is slow.
    if (Object.keys(localQianyuSlots).length) refreshFlow();
    reports = await request;
    document.dispatchEvent(new Event('reports-ready'));
    refreshFlow();
    if (!document.getElementById('hpanel-radar').hidden) positionDeck();
  } catch {
    document.getElementById('qianyuSlotState').textContent = '报告加载失败，请刷新重试';
  } finally {
    loadingReports = false;
  }
}

let flowMap;
function syncFlowMap() {
  scene?.setFlow(document.getElementById('hpanel-radar').hidden ? null : flowMap);
}

function refreshFlow() {
  if (receipt.dataset.station !== ev().id) receipt.hidden = true;
  renderFlow?.(ch(), eventIdx, localQianyuSlots, reports, goToFlow, openQianyuModal, data => {
    flowMap = data;
    syncFlowMap();
  });
}

function goToFlow(index) {
  haltPlayback();
  const filtered = phaseFilter !== 'ALL';
  if (filtered) {
    phaseFilter = 'ALL';
    renderPhaseChips();
  }
  if (index !== eventIdx || filtered) jumpToStation(index, false);
  else {
    refreshFlow();
    fitFullChapterHorizon();
  }
  selectHoloTab(document.getElementById('htab-radar'));
  const section = document.querySelector('.qianyu-holo-box');
  section.focus({ preventScroll: true });
  positionDeck();
}

document.getElementById('qianyuJump').addEventListener('click', () => goToFlow(eventIdx));

// Local Qianyu import
function updateQianyu(entries, targetId) {
  if (!entries) {
    const keep = { ...localQianyuSlots };
    for (const e of ch().events) delete keep[e.id];
    if (Object.keys(keep).length) localStorage.setItem('gh-qianyu-v3', JSON.stringify(keep));
    else localStorage.removeItem('gh-qianyu-v3');
    localQianyuSlots = keep;
    receipt.hidden = true;
    refreshFlow();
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
  goToFlow(ch().events.findIndex(item => item.id === targetId));
  const total = ch().events.filter(e => localQianyuSlots[e.id]).length;
  receipt.textContent = '已导入 ' + Object.keys(entries).length + ' 站 · ' + ch().protagonist.name + '卷本机已有 ' + total + '/' + ch().events.length + ' 站';
  receipt.dataset.station = targetId;
  receipt.hidden = false;
}

async function openQianyuModal() {
  haltPlayback();
  try {
    const { openImport } = await import('./qianyu.js');
    openImport({
      chapter: ch(), station: ev(), allChapters: APP_DATA.chapters, onChange: updateQianyu,
      getSlots: () => ({ ...reports, ...localQianyuSlots }), canCompare: () => !!reports,
    });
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
  published = APP_DATA.chapters.slice();
  createButton.disabled = guideButton.disabled = false;
  coverErrorEl.hidden = true;
  if (RUNTIME_CFG.key) {
    // Start the SDK while the reader chooses a chapter. Retry on entry if needed.
    loadSdk(RUNTIME_CFG).catch(() => {});
  }
  new ResizeObserver(() => {
    if (!reader.hidden) updateConstellationPositions();
  }).observe(document.querySelector('.rail-window'));
  updateMedalHud();
  renderOvertureCards();
  appreciate.disabled = false;
  syncVoiceUi();
  const params = new URLSearchParams(location.search);
  const id = params.get('station');
  const chapter = APP_DATA.chapters.findIndex(c => c.events.some(e => e.id === id));
  if (params.get('view') === 'guide') await showGuide();
  else if (params.get('view') === 'skill') await showStudio();
  else if (chapter >= 0) {
    openBook(chapter, APP_DATA.chapters[chapter].events.findIndex(e => e.id === id));
    if (params.get('view') === 'flow') selectHoloTab(document.getElementById('htab-radar'));
  }
  htmlEl.dataset.ready = '1';
}

boot().catch((err) => {
  document.getElementById('coverError').hidden = false;
  hudEngineTag.textContent = `加载异常: ${err.message}`;
});
