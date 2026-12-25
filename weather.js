// Only the public atlas's 13 approximate locations may leave the browser.
// Never forward a local travel diary, a search term or the user's position.
const locations = new Map([
  ['zhuo-161', ['涿州', 115.95, 39.43]],
  ['xuzhou-194', ['徐州', 117.19, 34.25]],
  ['xuchang-198', ['许昌', 113.83, 34.03]],
  ['xinye-201', ['襄阳', 112.04, 32.01]],
  ['changban-208', ['当阳', 111.79, 30.83]],
  ['gongan-209', ['荆州', 112.20, 30.35]],
  ['chengdu-214', ['成都', 104.05, 30.65]],
  ['baidi-223', ['奉节', 109.57, 31.05]],
  ['sushi-hangzhou-1071', ['杭州', 120.14, 30.24]],
  ['sushi-mizhou-1075', ['诸城', 119.41, 36.00]],
  ['sushi-huangzhou-1082', ['黄州', 114.87, 30.45]],
  ['sushi-huizhou-1094', ['惠州', 114.39, 23.09]],
  ['sushi-danzhou-1097', ['儋州', 109.36, 19.74]],
]);

// https://open-meteo.com/en/docs — current is a 15-minute model estimate.
const descriptions = {
  0: '晴', 1: '少云', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇',
  51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 56: '冻毛雨', 57: '冻毛雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '小阵雨', 81: '阵雨', 82: '强阵雨', 85: '阵雪', 86: '强阵雪',
  95: '雷暴', 96: '雷暴伴雹', 97: '强雷暴', 99: '雷暴伴雹',
};
const minute = 60000;
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function weatherLocation(event) {
  const entry = locations.get(event?.id);
  if (!entry || !Array.isArray(event.coordinates) || !entry.slice(1).every((n, i) => {
    const coord = event.coordinates[i];
    return Number.isFinite(coord) && Number(coord.toFixed(2)) === n;
  })) return null;
  const [name, longitude, latitude] = entry;
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({ latitude, longitude, current: 'temperature_2m,weather_code', timeformat: 'unixtime' });
  return { name, url };
}

export function parseCurrent(data, now = Date.now()) {
  const { temperature_2m: temp, weather_code: code, time } = data?.current || {};
  const stamp = time * 1000;
  if (data?.current_units?.temperature_2m !== '°C' || data.current_units.time !== 'unixtime' ||
      !Number.isFinite(temp) || !Number.isInteger(code) || !descriptions[code] ||
      !Number.isFinite(time) || now - stamp > 60 * minute || stamp - now > 2 * minute) {
    throw new Error('天气数据缺失或已过期');
  }
  return { stamp, label: descriptions[code] + ' ' + temp + '℃' };
}

const cache = new Map();
let activePoint, ui, timer;

async function refresh(point, state) {
  state.pending = true;
  try {
    const response = await fetch(point.url, {
      signal: AbortSignal.timeout(10000), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
    if (!response.ok) throw new Error('天气接口不可用');
    state.value = parseCurrent(await response.json());
    state.failed = false;
    // Revisit just after the next model time, with a one-minute minimum gap.
    state.next = Math.max(Date.now() + minute, state.value.stamp + 15 * minute + 20000);
  } catch {
    state.failed = true;
    state.next = Date.now() + minute;
  } finally {
    state.pending = false;
    if (activePoint?.name === point.name) paint();
  }
}

function mount() {
  const host = document.getElementById('hudWeatherReadout');
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('./weather.css', import.meta.url);
  document.head.append(style);
  host.innerHTML = `
    <a class="weather-source" href="https://open-meteo.com/" target="_blank" rel="noreferrer" aria-label="天气来源 Open-Meteo" hidden>
      <span>Open-Meteo</span><span>天气源</span>
    </a>
    <button type="button" aria-controls="weatherDetails" aria-expanded="false" title="查看北京时间与天气来源">
      <span class="weather-now"></span>
      <time><span class="weather-date"></span><span class="weather-clock"></span></time>
      <span class="weather-stamp"></span>
    </button>
    <span id="weatherDetails" hidden>
      <span></span>
      <span>Open-Meteo 中文转译 · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></span>
    </span>`;
  const button = host.querySelector('button');
  const details = host.querySelector('#weatherDetails');
  function toggle(open) {
    button.setAttribute('aria-expanded', String(open));
    details.hidden = !open;
  }
  button.onclick = () => toggle(details.hidden);
  host.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !details.hidden) {
      toggle(false);
      button.focus({ preventScroll: true });
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!details.hidden && !host.contains(e.target)) toggle(false);
  });
  window.addEventListener('online', () => {
    const state = cache.get(activePoint?.name);
    if (state?.failed) state.next = 0;
    paint();
  });
  document.addEventListener('visibilitychange', paint);
  return {
    details, toggle, reader: document.getElementById('reader'), source: host.querySelector('.weather-source'),
    day: host.querySelector('.weather-date'), time: host.querySelector('.weather-clock'),
    now: host.querySelector('.weather-now'), stamp: host.querySelector('.weather-stamp'),
  };
}

function paint() {
  clearTimeout(timer);
  if (document.hidden) return;
  const now = Date.now();
  timer = setTimeout(paint, 1010 - now % 1000);
  if (ui.reader.hidden) return;
  const [date, time] = clock.format(now).split(' ');
  if (ui.day.textContent !== date) ui.day.textContent = date;
  if (ui.time.textContent !== time) ui.time.textContent = time;
  const state = cache.get(activePoint?.name);
  if (state && !state.pending && now >= state.next) refresh(activePoint, state);
  const value = state?.value;
  const valid = value && now - value.stamp <= 60 * minute;
  const status = state?.failed ? '更新失败' : state?.pending ? '更新中' : '';
  const when = valid ? clock.format(value.stamp).slice(5, 16) : '';
  const summary = !state ? '北京时间' : activePoint.name + ' ' +
    (valid ? (state.failed ? '上次' : '') + value.label : state.failed ? '天气暂无' : '天气加载中');
  const stamp = status || (valid ? when.slice(-5) + ' 估计' : '');
  if (ui.now.textContent !== summary) ui.now.textContent = summary;
  if (ui.stamp.textContent !== stamp) ui.stamp.textContent = stamp;
  const detail = '北京时间 ' + date + '\n' +
    (!state ? '自建站点未查询天气' : valid ? '天气模型估计 · ' + when + (state.failed ? '（上次）' : '') :
      state.failed ? '天气暂不可用，稍后自动重试' : '正在查询天气');
  if (ui.details.firstElementChild.textContent !== detail) ui.details.firstElementChild.textContent = detail;
}

export function updateWeather(event) {
  ui ??= mount();
  activePoint = weatherLocation(event);
  if (activePoint && !cache.has(activePoint.name)) cache.set(activePoint.name, { next: 0 });
  ui.source.hidden = ui.details.lastElementChild.hidden = !activePoint;
  ui.toggle(false);
  paint();
}
