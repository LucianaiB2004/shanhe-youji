import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { summarize } from '../public/qianyu-metrics.js';

const readData = file => JSON.parse(readFileSync(new URL('../data/' + file, import.meta.url), 'utf8'));
const { slots } = readData('qianyu-slots.json');
const empty = {
  heat: null, weekend: null, weekendPeak: null, work: null, holiday: null, workPeak: null, holidayPeak: null,
  devices: null, start: null, end: null, radius: null,
};

test('刘备卷八个站点保留千舆原文的单位、小数精度、统计期与峰值', () => {
  const expected = {
    'zhuo-161':     ['低',   '2.22', '2.40', '17', '15', '2.14'],
    'xuzhou-194':   ['高',   '53.9', '64.5', '17', '15', '44.2'],
    'xuchang-198':  ['高',   '42.4', '49.2', '17', '17', '33.0'],
    'xinye-201':    ['低',   '1.20', '1.66', '12', '17', '1.83'],
    'changban-208': ['中高', '24.4', '27.8', '17', '17', '11.7'],
    'gongan-209':   ['中高', '22.2', '22.0', '17', '17', '13.7'],
    'chengdu-214':  ['极高', '88.1', '79.8', '17', '17', '93.4'],
    'baidi-223':    ['低',   '1.24', '1.18', '10', '15', '1.32'],
  };
  const liubei = readData('chapters-seed.json').chapters.find(c => c.id === 'liubei-shuhan');
  assert.deepEqual(liubei.events.map(e => e.id), Object.keys(expected));
  for (const [id, [heat, work, holiday, workPeak, holidayPeak, devices]] of Object.entries(expected)) {
    const slot = slots[id];
    assert.equal(slot.source, 'user-qianyu');
    assert.equal(slot.walk15MinScore, undefined);
    for (const field of ['heatLevel', 'peakHours', 'visitorPortrait', 'ancientVsModernGapInsight', 'commercialOpportunity']) {
      assert.ok(slot[field]?.trim(), id + ' ' + field);
    }
    assert.deepEqual(summarize(Object.freeze(slot)), {
      heat, work, holiday, workPeak, holidayPeak, devices, weekend: null, weekendPeak: null,
      start: '2026-12-15', end: '2026-12-21', radius: 1000,
    }, id);
  }
});

test('仅解析有明确口径的数据，保留零值和小数末尾的零', () => {
  assert.deepEqual(summarize({
    heatLevel: '中低。2024-02-29至2024-03-01，半径0.5公里。工作日日均0.00万人次。',
    peakHours: '节假日峰值0时（次高10时）。',
    visitorPortrait: '半径500米，去重设备约0.070万台。',
    commercialOpportunity: '2025-01-01至2025-02-02，半径3公里，工作日日均约1万人次。',
  }), {
    ...empty, heat: '中低', work: '0.00', holidayPeak: '0', devices: '0.070',
    start: '2024-02-29', end: '2024-03-01', radius: 500,
  });
});

test('统计期、范围或指标存在歧义时不选择其中一项', () => {
  assert.deepEqual(summarize({
    heatLevel: '2026-12-15至2026-12-21，半径1公里。工作日日均1万人次、工作日日均2万人次。去重设备2.8万台。',
    peakHours: '工作日峰值16时；工作日峰值18时。',
    visitorPortrait: '2026-12-16至2026-12-22，半径900米，去重设备2.7万台。',
  }), empty);
  for (const heatLevel of ['2026-02-29至2026-03-01', '2026-12-21至2026-12-15', '2026-12-15至21']) {
    assert.deepEqual(summarize({ heatLevel }), empty);
  }
});

test('不猜测无效日期、峰段、次高峰、近似单位或未限定的客流数字', () => {
  assert.deepEqual(summarize({
    heatLevel: '高热力文化核心区。非工作日日均约1万人次，节假日日均1000人，直径1公里。7天合计约7万人次。',
    peakHours: '工作日峰值24时（次高13时）；节假日峰值9时30分，午后14-16时。',
    visitorPortrait: '去重用户约1万人，未去重设备约0.5万台。',
  }), empty);
  assert.deepEqual(summarize({ heatLevel: '工作日日均1万人次至2万人次，去重设备0.8万台以上。' }), empty);
});

test('忽略非文本、继承属性与标记注入', () => {
  for (const input of [
    null, undefined, false, ['高'], 12, '高', Object.create({ heatLevel: '高' }),
    { heatLevel: ['低'], peakHours: { toString() { throw Error('unexpected coercion'); } } },
    { heatLevel: '<img onerror="工作日日均3万人次">', peakHours: '<script>工作日峰值17时</script>' },
    { heatLevel: '工作日日均-1万人次，节假日日均1e3万人次，半径0米。' },
  ]) assert.deepEqual(summarize(input), empty);
});

test('东坡志分开统计周末和节假日，不改变用户报告口径', () => {
  const rows = readData('chapters-seed.json').chapters[1].events.map(e => summarize(slots[e.id]));
  assert.deepEqual(rows.map(m => [m.work, m.weekend, m.workPeak, m.weekendPeak]), [
    ['3.88', '7.18', '15', '15'], ['37.27', '43.9', '17', '17'], ['8.9', '8.33', '17', '17'],
    ['18.86', '19.5', '11', '16'], ['3.81', '3.86', '11', '12'],
  ]);
  for (const row of rows) {
    assert.equal(row.holiday, null);
    assert.equal(row.holidayPeak, null);
    assert.equal(row.radius, 1000);
    assert.equal(row.start, '2026-12-15');
    assert.equal(row.end, '2026-12-21');
  }
});
