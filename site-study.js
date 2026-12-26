// Traffic, profile samples and POI searches have distinct denominators.
export const dateConflict = slot => /2026-12-20、12-21/.test(slot?.heatLevel);
const name = row => row.event.ancientPlace;
const ref = row => row.event.referenceId || row.event.id;
const count = (row, key) => row.event.spatialInsight.poiCounts?.[key];
const scopes = ['客流较低', '公交站多', '餐饮多', '文旅多'];
const criteria = ['', 'transitStops', 'dining', 'cultureAndRelics'];

export function candidates(rows, day, key) {
  const usable = rows.filter(r => r.metrics[day] != null && Number.isFinite(+r.metrics[day]) &&
    !(day === 'weekend' && dateConflict(r.slot)) &&
    (!key || (r.metrics.radius === 1000 && Number.isFinite(count(r, key)))));
  return usable.sort((a,b) => (key && count(b,key) - count(a,key)) || a.metrics[day] - b.metrics[day]);
}

function cityShare(row, evidence) {
  const profile = evidence?.[ref(row)]?.profile;
  if (!profile || profile.start !== row.metrics.start || profile.end !== row.metrics.end) return;
  return profile.cities[row.event.resolvedPoi.city];
}

const partners = {
  'xinye-201': 'chengdu-214', 'chengdu-214': 'xinye-201',
  'sushi-hangzhou-1071': 'sushi-huangzhou-1082', 'sushi-huangzhou-1082': 'sushi-hangzhou-1071',
};
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

export function compareSites(box, rows, current, day, label, evidence, onStation) {
  if (day === 'weekend' && rows.some(r => dateConflict(r.slot))) {
    box.append(el('p', '周末日期分组待核，本页保留原值。切回工作日可比较研学地点。', 'scope-warning'));
    return;
  }
  const others = rows.filter(r => r !== current);
  const other = others.find(r => ref(r) === partners[ref(current)]) ||
    others.sort((a,b) => Math.abs(b.metrics[day]-current.metrics[day]) - Math.abs(a.metrics[day]-current.metrics[day]))[0];
  const picker = el('select');
  picker.setAttribute('aria-label','选择研学对照地点');
  for (const r of others) picker.add(new Option(name(r),r.index));
  picker.value = other.index;
  const head = el('label', '两地对读');
  head.append(picker);
  const result = el('div');
  const choose = () => {
    const b = others.find(r => r.index === +picker.value);
    const pair = [current,b];
    const [hi,lo] = [...pair].sort((a,b) => b.metrics[day]-a.metrics[day]);
    const max = +hi.metrics[day], min = +lo.metrics[day];
    const ratio = max / min;
    const insight = max === min ? '两地所报日均客流相同。' :
      min > 0 && ratio >= 1.1 && Number.isFinite(ratio) ?
        name(hi) + '约为' + name(lo) + '的 ' + ratio.toFixed(1) + ' 倍。' :
        name(hi) + '比' + name(lo) + '多约 ' + +((max-min)*10000).toFixed(2) + ' 人次。';
    result.replaceChildren(el('p', label + '日均客流，' + insight, 'site-finding'));
    const table = el('table');
    const line = (title, values) => {
      const tr = table.insertRow();
      tr.append(el('th', title), ...values.map(v => el(title ? 'td' : 'th',v)));
    };
    line('',pair.map(name));
    line('日均 / 万人次',pair.map(r=>r.metrics[day]));
    const shares = pair.map(r=>cityShare(r,evidence));
    const hasShares = shares.every(Number.isFinite);
    if (hasShares) line('常住本市',shares.map(v=>v+'%'));
    const alt = ['holiday','weekend'].find(key => pair.every(r =>
      +r.metrics.work > 0 && r.metrics[key] != null && Number.isFinite(+r.metrics[key]) &&
      !(key === 'weekend' && dateConflict(r.slot))));
    if (alt) {
      const change = pair.map(r => 100 * (r.metrics[alt] / r.metrics.work - 1));
      if (change.every(Number.isFinite)) {
        line((alt === 'holiday' ? '节假日' : '周末') + '较工作日',change.map(v => (v > 0 ? '+' : '') + v.toFixed(1) + '%'));
      }
    }
    const facilities = pair.every(r => r.metrics.radius === 1000 && r.event.spatialInsight.poiCounts);
    if (facilities) line('餐饮 / 公交站',pair.map(r=>count(r,'dining')+' / '+count(r,'transitStops')));
    result.append(table);
    if (hasShares) {
      const gap = Math.abs(shares[0]-shares[1]).toFixed(2);
      result.append(el('p', '两地常住本市的客群占比相差 ' + gap + ' 个百分点。常住地能说明来访目的吗？到现场找一条支持你判断的线索。'));
    }
    if (facilities) {
      const dates = [...new Set(pair.map(r => r.event.spatialInsight.observedThrough?.slice(0,10)).filter(Boolean))];
      result.append(el('small','配套为高德 ' + dates.join('、') + ' 一公里检索条数，和客流分期采集。'));
    }
  };
  picker.onchange = choose;
  choose();
  box.className = 'site-study';
  box.append(head,result);
  if (rows.some(r => !r.event.spatialInsight.poiCounts || r.metrics.radius !== 1000)) return;
  const filter = el('select');
  filter.setAttribute('aria-label','选择研学偏好');
  scopes.forEach((s,i)=>filter.add(new Option(s,criteria[i])));
  const title = el('label','研学选点');
  title.append(filter);
  const picks = el('div','', 'site-picks');
  function rank() {
    const key = filter.value;
    const ranked = candidates(rows, day, key);
    picks.replaceChildren(el('small',label+' · '+ranked.length+' 站按'+(key?'检索条数降序，同值优先低客流':'日均客流升序')+'，列前两站。'));
    for (const r of ranked.slice(0,2)) {
      const btn = el('button',name(r));
      btn.type = 'button';
      btn.append(el('span',(key ? count(r,key)+' 条 · ' : '') + r.metrics[day]+' 万人次 '+(r === current ? '本站' : '→')));
      btn.onclick = () => onStation(r.index);
      picks.append(btn);
    }
    const quiet = candidates(rows, day, '')[0];
    const served = candidates(rows, day, key || 'transitStops')[0];
    if (served && quiet !== served) {
      const metric = key || 'transitStops';
      const gap = count(served, metric) - count(quiet, metric);
      const cost = +(served.metrics[day] - quiet.metrics[day]).toFixed(4);
      if (gap > 0 && cost > 0) picks.append(el('p', '怎么取舍？' + name(served) + '比' + name(quiet) +
        '多 ' + gap + ' 条' + scopes[criteria.indexOf(metric)].slice(0,-1) + '记录，日均客流也多 ' + cost + ' 万人次。'));
    }
    picks.append(el('small','检索条数不代表接待容量，客流也包含过路人。出发前请核实开放和交通情况。'));
  }
  filter.onchange = rank;
  rank();
  box.append(title,picks);
}
