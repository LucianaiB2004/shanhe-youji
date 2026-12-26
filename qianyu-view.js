import { marker } from './places.js';
import { summarize } from './qianyu-metrics.js';

import { loadStyle } from './editor.js';
loadStyle('./flow.css');

const evidence = Promise.all([
  import('./evidence.js'),
  fetch('./data/qianyu-evidence.json').then(r => r.ok ? r.json() : null),
]).catch(() => null);

import { fieldQuestions } from './questions.js';
import { compareSites, dateConflict } from './site-study.js';

// Nonlinear color steps keep the smaller stations visible on a shared axis.
function color(ratio) {
  return ['#008acc','#009771','#eab800','#f07714','#d72c2c'][Math.min(4, Math.floor(Math.sqrt(ratio) * 5))];
}

const byId = id => document.getElementById(id);
const section = document.querySelector('.qianyu-holo-box');
const content = byId('qianyuHoloContent');
const jump = byId('qianyuJump');
const count = byId('flowCount');
const state = byId('qianyuSlotState');
const days = { work: '工作日', holiday: '节假日', weekend: '周末' };
const preferences = new Map();
let preferredDay = 'work';

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(text, action, cls) {
  const btn = element('button', text, cls);
  btn.type = 'button';
  btn.onclick = action;
  return btn;
}

function demo(slot) {
  return slot?.source === 'demo' || /演示数据/.test(slot?.ancientVsModernGapInsight || '');
}

function showJump({ slot, metrics }, day) {
  const value = metrics[day];
  const peak = metrics[day + 'Peak'];
  jump.replaceChildren(element('b', demo(slot) ? '千舆示例' : '千舆客流'),
    element('span', value == null ? '查看本站报告' : days[day] + '日均约 ' + value + ' 万人次'),
    element('span', value != null && peak != null ? peak + ' 时高峰 →' : '→'));
}

function showChart(box, rows, current, onStation, onFlow) {
  const { start, end, radius } = current.metrics;
  const group = rows.filter(({ slot, metrics: m }) =>
    !demo(slot) && m.start === start && m.end === end && m.radius === radius);
  // A text-only or single-day report must never reset the reader's choice.
  const comparable = key => current.metrics[key] != null && group.filter(row => row.metrics[key] != null).length >= 2;
  const day = comparable(preferredDay) ? preferredDay : Object.keys(days).find(comparable);
  if (!start || !radius || demo(current.slot) || !day) {
    box.append(element('p', '暂无同一统计期、同一半径的其他站点可对照。', 'method-note'));
    return onFlow(null);
  }
  const matches = group.filter(row => row.metrics[day] != null);
  showJump(current, day);
  const chart = element('div', null, 'flow-chart');
  const header = element('div', null, 'flow-head');
  const switches = element('div', null, 'segmented-switch');
  header.append(element('strong', '日均客流对照'), switches);
  chart.append(header);
  const available = Object.keys(days).filter(key => group.some(row => row.metrics[key] != null));
  for (const key of available) {
    const name = days[key];
    const btn = button(name, () => {
      preferredDay = key;
      preferences.set(rows[0].event.id, key);
      chart.remove();
      showChart(box, rows, current, onStation, onFlow);
      box.querySelector('.flow-head [aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    btn.disabled = !comparable(key);
    btn.setAttribute('aria-pressed', String(day === key));
    switches.append(btn);
  }
  // Both day types share one scale so switching preserves absolute differences.
  const maximum = Math.max(...group.flatMap(row => available.map(key => Number(row.metrics[key]))));
  const ratios = rows.map(row => matches.includes(row) && maximum ? Number(row.metrics[day]) / maximum : 0);
  onFlow(maximum ? {
    name: days[day], ratios, colors: ratios.map(color),
    values: rows.map(row => matches.includes(row) ? row.metrics[day] : null),
  } : null);
  const key = element('div', null, 'heat-legend');
  key.append('低', element('i'), '高 · ' + days[day] + '日均客流，最高刻度 ' + maximum + ' 万人次');
  chart.append(key, element('p', '地图暖色表示本站客流较高，光晕只标站点，不代表街区分布。', 'method-note'));
  const columns = element('div', null, 'flow-row flow-labels');
  columns.append(element('span', '点站名跳转'), element('span', '网格求和'), element('span', '万人次'), element('span', '高峰'));
  chart.append(columns);
  for (const row of matches) {
    const value = row.metrics[day];
    const peak = row.metrics[day + 'Peak'];
    const btn = button(null, () => onStation(row.index), 'flow-row');
    btn.dataset.station = row.event.id;
    if (row === current) btn.setAttribute('aria-current', 'true');
    const track = element('i');
    const bar = element('b');
    bar.style.width = (maximum ? 100 * Number(value) / maximum : 0) + '%';
    bar.style.setProperty('--heat', color(ratios[row.index]));
    track.append(bar);
    const label = element('span', row.event.ancientPlace);
    label.dataset.number = String(row.index + 1).padStart(2, '0');
    btn.append(label, track, element('b', value),
      element('span', peak == null ? '—' : peak + ' 时'));
    chart.append(btn);
  }
  const study = element('div');
  chart.append(study);
  box.append(chart);
  evidence.then(result => {
    if (study.isConnected) compareSites(study, matches, current, day, days[day], result?.[1], onStation);
  });
}

function showReport(box, slot) {
  for (const [key, label] of Object.entries({
    heatLevel: '客流统计与范围', peakHours: '高峰时段', visitorPortrait: '客群画像',
    ancientVsModernGapInsight: '古今观察', commercialOpportunity: '配套与建议',
  })) {
    if (!slot[key]) continue;
    const detail = element('details');
    detail.dataset.field = key;
    detail.append(element('summary', label), element('p', slot[key]));
    box.append(detail);
  }
  if (Number.isFinite(slot.walk15MinScore)) box.append(element('p', '15 分钟步行评分 ' + slot.walk15MinScore + ' / 100'));
}

export function renderFlow(chapter, index, local, reports, onStation, onImport, onFlow) {
  const rows = chapter.events.map((event, index) => {
    const slot = local[event.id] || reports?.[event.referenceId || event.id] || event.spatialInsight.qianyuMetrics;
    return { event, slot, index, metrics: summarize(slot) };
  });
  preferredDay = preferences.get(rows[0].event.id) || 'work';
  const current = rows[index];
  const { slot, metrics: m, event } = current;
  const coverage = rows.filter(row => row.slot).length;
  count.hidden = !coverage;
  count.textContent = coverage + '/' + rows.length;
  byId('openQianyuModalBtn').title = '导入高德千舆数据 · 本卷已收录 ' + coverage + ' 站';
  byId('htab-radar').textContent = chapter.custom ? '千舆数据' : slot ? '客流与周边' : '看周边';
  jump.hidden = !slot;
  const panel = section.parentElement;
  const facilities = byId('sec-pentagon').closest('section');
  if (slot) panel.insertBefore(section, facilities);
  else facilities.after(section);
  content.replaceChildren();
  const extra = element('div');
  if (!chapter.custom || event.referenceId) evidence.then(result => {
    if (extra.isConnected && result?.[1]) result[0].renderEvidence(extra, rows, current, onStation, result[1]);
  });
  if (!slot) {
    onFlow(null);
    jump.replaceChildren();
    const missing = event.spatialInsight.qianyuEnriched;
    state.textContent = missing ? '数据未载入' : '未接入';
    content.append(element('p', missing ? '千舆报告未载入，请刷新重试。' : '本站暂无客流记录，可导入千舆返回的汇总数据。', 'method-note'));
    const open = button('导入千舆数据 →', onImport, 'compare-toggle');
    open.id = 'inlineOpenQianyuBtn';
    content.append(open, extra);
    if (event.inquiry) content.append(element('aside', '本站探究 · ' + event.inquiry, 'flow-inquiry'));
    return;
  }
  const example = demo(slot);
  state.textContent = example ? '示例数据' : local[event.id] ? '本机导入 · 来源待核'
    : slot.source === 'user-qianyu' ? '用户提供 · 来源待核' : '作品收录';
  showJump(current, m[preferredDay] != null ? preferredDay : Object.keys(days).find(k => m[k] != null) || 'work');
  const title = element('div', null, 'flow-title');
  title.append(element('strong', event.ancientPlace + (m.heat ? ' · 热度' + m.heat : '')));
  if (m.radius) title.append(element('span', '半径 ' + (m.radius / 1000) + ' 公里'));
  content.append(title);
  if (event.resolvedPoi?.name) {
    const visit = element('a', '参访点 · ' + event.resolvedPoi.name + ' →', 'method-note');
    visit.href = marker(event);
    visit.target = '_blank';
    visit.rel = 'noreferrer';
    content.append(visit);
  }
  const stats = element('div', null, 'flow-stats');
  for (const [key, name] of Object.entries(days)) {
    const peak = m[key + 'Peak'];
    if (m[key] == null && peak == null) continue;
    const item = element('div');
    item.append(element('span', name + (m[key] != null ? '日均约' : '')));
    if (m[key] != null) item.append(element('strong', m[key]), document.createTextNode(' 万人次'));
    if (peak != null) item.append(element('span', '高峰 ' + peak + ' 时'));
    stats.append(item);
  }
  if (stats.children.length) content.append(stats);
  if (dateConflict(slot)) content.append(element('p', '原报告把 12 月 20、21 日列为周末，实际为周日、周一。分组待核，建议比较工作日。', 'scope-warning'));
  const caption = [m.start && m.start + ' 至 ' + m.end, m.devices && '去重设备约 ' + m.devices + ' 万台'].filter(Boolean);
  if (caption.length) content.append(element('p', caption.join(' · '), 'method-note'));
  if (Object.keys(days).some(k => m[k] != null)) {
    content.append(element('p', '周边网格人次含通勤和过境，不能当作景区入园人数。', 'method-note'));
    const chart = element('div');
    content.append(chart);
    showChart(chart, rows, current, onStation, onFlow);
  } else onFlow(null);
  const source = element('div', null, 'flow-source');
  source.append(element('strong', '本站原文'), element('span', '统计与解读待核实', 'method-note'));
  showReport(source, slot);
  if (!stats.children.length && source.querySelector('details')) {
    content.append(element('p', '未识别到日均客流或高峰时刻，已展开原文。', 'method-note'));
    source.querySelector('details').open = true;
  }
  if (!chapter.custom || event.inquiry) {
    const inquiry = element('aside', null, 'flow-inquiry');
    inquiry.append(element('strong', event.inquiry ? '本站探究' : '古今对读 · 人多，影响就更大吗？'),
      element('p', event.inquiry ?? fieldQuestions[event.id] ?? '除了客流，你还能从哪些地名、建筑或课文里找到' + chapter.protagonist.name + '留下的痕迹？'));
    content.append(inquiry);
  }
  content.append(extra, source);
}
