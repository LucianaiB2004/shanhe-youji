import { loadStyle } from './editor.js';

loadStyle('./evidence.css');

// Pair the ten original age bands. The open-ended last band includes 65+.
const ageBands = {
  '19–29': ['19-24岁', '25-29岁'],
  '30–39': ['30-34岁', '35-39岁'],
  '40–49': ['40-44岁', '45-49岁'],
  '50–59': ['50-54岁', '55-59岁'],
  '60+': ['60-64岁', '65岁以上'],
};
const percent = n => n.toFixed(2) + '%';
const count = n => n.toLocaleString('zh-CN');

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

const note = text => node('p', 'method-note', text);

function breakdown(parent, label, values, format) {
  const rows = node('div', 'evidence-bars');
  rows.append(node('strong', '', label));
  const max = Math.max(...Object.values(values));
  for (const [name, value] of Object.entries(values)) {
    const item = node('div');
    const track = node('i');
    track.style.setProperty('--fill', (max ? value / max * 100 : 0) + '%');
    item.append(node('span', '', name), track, node('span', '', format(value)));
    rows.append(item);
  }
  parent.append(rows);
}

function ageMatrix(box, rows, current, onStation, evidence, profile) {
  const comparable = [];
  for (const row of rows) {
    const other = evidence[row.event.referenceId || row.event.id]?.profile;
    if (other?.start !== profile.start || other.end !== profile.end) continue;
    const values = Object.values(ageBands).map(([a, b]) => other.age[a] + other.age[b]);
    if (values.every(Number.isFinite)) comparable.push({ row, values });
  }
  const selected = comparable.find(({ row }) => row.index === current.index);
  if (!selected) return;
  const young = +selected.values[0].toFixed(2);
  const rank = 1 + comparable.filter(({ values }) => +values[0].toFixed(2) > young).length;
  const matrix = node('div', 'age-matrix');
  const head = node('div', 'flow-head');
  head.append(node('strong', '', '年龄分布热力图'), node('span', 'age-key', '占比由低到高'));
  const insight = node('p', 'age-insight', current.event.ancientPlace + '的 19–29 岁客群占 ');
  insight.append(node('b', '', percent(young)));
  if (comparable.length > 1) insight.append('，本卷 ' + comparable.length + ' 站中排第 ' + rank + '。');
  matrix.append(head, insight, note('点行切站 · 每格为本站年龄段占比（%）'));
  const labels = node('div', 'age-row age-head');
  labels.append(node('span', '', '年龄 / 岁'));
  for (const name of Object.keys(ageBands)) labels.append(node('span', '', name.replace('–', '-')));
  matrix.append(labels);
  for (const { row, values } of comparable) {
    const button = node('button', 'age-row');
    button.type = 'button';
    button.dataset.station = row.event.id;
    if (row.index === current.index) button.setAttribute('aria-current', 'true');
    button.append(node('span', '', row.event.ancientPlace));
    const summary = ['切换至' + row.event.ancientPlace];
    values.forEach((value, i) => {
      const cell = node('span', 'age-cell', Math.round(value));
      cell.dataset.level = Math.min(5, Math.floor(value / 8));
      cell.title = Object.keys(ageBands)[i] + ' 岁占 ' + percent(value);
      summary.push(cell.title);
      button.append(cell);
    });
    button.setAttribute('aria-label', summary.join('，'));
    button.onclick = () => {
      // goToFlow resets the deck to the tab bar. Restore the selected row's position.
      const top = button.getBoundingClientRect().top;
      const scroller = button.closest('.holo-deck__scroll');
      onStation(row.index);
      // The cached workbook promise mounts the next matrix asynchronously.
      requestAnimationFrame(() => {
        const active = (scroller || box).querySelector('.age-row[aria-current="true"]');
        if (active?.dataset.station !== row.event.id) return;
        active.focus({ preventScroll: true });
        if (scroller) scroller.scrollTop += active.getBoundingClientRect().top - top;
      });
    };
    matrix.append(button);
  }
  box.append(matrix);
}

function portrait(parent, profile) {
  const { devices, gender, age, cities, workTravel, holidayTravel } = profile;
  const top = values => Object.entries(values).filter(([name]) => name !== '其他')
    .sort((a, b) => b[1] - a[1])[0];
  const lead = values => {
    const [name, value] = top(values);
    return name + ' ' + percent(value);
  };
  const listing = node('div', 'portrait-brief');
  for (const [label, info] of [
    ['性别', Object.entries(gender).map(([key, value]) => key + ' ' + percent(value)).join(' · ')],
    ['常驻城市首位', lead(cities)],
    ['出行偏好首位', '工作日 ' + lead(workTravel) + '\n节假日 ' + lead(holidayTravel)],
  ]) {
    listing.append(node('span', '', label), node('span', '', info));
  }
  const more = node('details', 'portrait-detail');
  more.append(node('summary', '', '查看年龄、常驻城市与出行偏好明细'));
  breakdown(more, '年龄分布', age, percent);
  breakdown(more, '常驻城市', cities, percent);
  breakdown(more, '工作日出行偏好', workTravel, percent);
  breakdown(more, '节假日出行偏好', holidayTravel, percent);
  parent.append(node('strong', '', '千舆客群画像 · ' + count(devices) + ' 台设备'),
    note(profile.start + ' 至 ' + profile.end + '，全期设备数与日均人次口径不同。'), listing, more);
}

function facilities(parent, poi) {
  const summary = node('div', 'poi-summary');
  parent.append(summary);
  if (!poi) {
    summary.append(note('本站缺少千舆业态统计表，可另看下方的周边配套快照。'));
    return;
  }
  breakdown(summary, '千舆业态 · ' + count(poi.total) + ' 条分类命中', poi.groups, count);
  summary.append(note(poi.date + ' · 半径 ' + poi.radius + ' 米 · 查询 ' + poi.codeCount + ' 个分类码'),
    note('同一地点可能命中多类，不能与周边配套快照的地点数直接比较。'));
}

export function renderEvidence(box, rows, current, onStation, evidence) {
  const record = evidence?.[current.event.referenceId || current.event.id];
  if (!record?.profile) return;
  const section = node('div', 'qianyu-evidence');
  ageMatrix(section, rows, current, onStation, evidence, record.profile);
  portrait(section, record.profile);
  facilities(section, record.poi);
  box.append(section);
}
