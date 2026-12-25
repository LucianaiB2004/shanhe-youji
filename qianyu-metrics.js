// Extract only explicitly labelled figures. Conflicts stay in the source text.
function unique(text, pattern, read = m => m[1]) {
  let value = null;
  for (const match of text.matchAll(pattern)) {
    const next = read(match);
    if (next === null || (value !== null && value !== next)) return null;
    value = next;
  }
  return value;
}

function validDate(day) {
  const time = Date.parse(day);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day);
}

// Daily totals (万人次) and deduplicated devices (万台) retain their source precision.
export function summarize(slot) {
  function field(key) {
    const value = slot && Object.hasOwn(slot, key) ? slot[key] : null;
    return typeof value === 'string' && !/[<>]/.test(value) ? value.trim() : '';
  }
  const traffic = field('heatLevel');
  const peaks = field('peakHours');
  // The POI snapshot and editorial comments can have different dates and scopes.
  const scope = [traffic, peaks, field('visitorPortrait')].join('\n');
  const period = unique(scope, /(?<!\d)(\d{4}-\d{2}-\d{2})\s*至\s*(\d{4}-\d{2}-\d{2})(?!\d)/g,
    ([, a, b]) => validDate(a) && validDate(b) && a <= b ? a + '/' + b : null);
  const [start, end] = period?.split('/') ?? [null, null];
  const radius = unique(scope, /半径\s*(\d+(?:\.\d+)?)\s*(公里|千米|米)/g, ([, n, unit]) => {
    const meters = Number(n) * (unit === '米' ? 1 : 1000);
    return Number.isFinite(meters) && meters > 0 ? meters : null;
  });
  const daily = day => unique(traffic, new RegExp(
    '(?:^|口径|[。；，、,:：;\\s])' + day + '日均\\s*(?:约\\s*)?(\\d+(?:\\.\\d+)?)\\s*万人次(?=$|[（(。；，、,;\\s])', 'g'));
  const peak = day => unique(peaks, new RegExp(
    '(?:^|[。；，、,:：;\\s])' + day + '峰值\\s*([01]?\\d|2[0-3])\\s*时(?=$|[（(。；，、,;\\s])', 'g'));
  return {
    heat: traffic.match(/^(极高|高|中高|中等|中|中低|低|极低)(?=$|[（(。；，,;\s])/)?.[1] ?? null,
    work: daily('工作日'), holiday: daily('节假日'), weekend: daily('周末'),
    workPeak: peak('工作日'), holidayPeak: peak('节假日'), weekendPeak: peak('周末'),
    devices: unique(scope, /(?:^|天|[。；，、,:：;\s])去重(?:到达)?设备\s*(?:约\s*)?(\d+(?:\.\d+)?)\s*万台(?=$|[（(。；，、,;\s])/g),
    start, end, radius,
  };
}
