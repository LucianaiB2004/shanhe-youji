import { marker } from './places.js';
import { fieldQuestions } from './questions.js';

// Copy only author fields. Each copy has its own identity and no imported traffic.
export function copyChapter(chapter) {
  return {
    id: 'copy-' + crypto.getRandomValues(new Uint32Array(2)).join('-'),
    name: chapter.protagonist.name,
    title: chapter.shortTitle.split(' · ')[0] + '（改写）',
    intro: chapter.editorialLead,
    events: chapter.events.map(e => ({
      year: e.year, phase: e.phase, city: e.resolvedPoi.city, place: e.resolvedPoi.name,
      coordinates: [...e.coordinates], title: e.title,
      story: e.ancientPlace + '　' + e.historicalRecord + '\n' + e.geoThesis,
      source: e.sources.map(s => s.label).join('、'),
      inquiry: fieldQuestions[e.id], quiz: structuredClone(e.quiz),
    })),
  };
}

export function editStops(root, data, update) {
  let index = 0;
  const stops = data.events;
  function draw() {
    const stop = stops[index];
    root.replaceChildren();
    root.scrollTop = 0;
    const row = (parent, cls) => {
      const div = document.createElement('div');
      div.className = cls;
      parent.append(div);
      return div;
    };
    const button = (parent, text, action, disabled = false) => {
      const btn = document.createElement('button');
      btn.textContent = text;
      btn.onclick = action;
      btn.disabled = disabled;
      parent.append(btn);
    };
    const field = (parent, title, owner, key, type = 'text', optional = false) => {
      const label = document.createElement('label');
      label.textContent = title;
      const input = document.createElement(type === 'area' ? 'textarea' : 'input');
      if (type !== 'area') input.type = type;
      if (type === 'number') input.step = 'any';
      input.value = owner[key] ?? '';
      input.oninput = () => {
        if (optional && !input.value.trim()) delete owner[key];
        else owner[key] = type === 'number' ? (input.value ? input.valueAsNumber : null) : input.value;
        refresh();
        update(data);
      };
      label.append(input);
      parent.append(label);
    };
    const headings = row(root, 'author-names');
    field(headings, '人物', data, 'name');
    field(headings, '卷名', data, 'title');
    const intro = document.createElement('details');
    intro.innerHTML = '<summary>全卷导读</summary>';
    root.append(intro);
    field(intro, '开篇的话', data, 'intro', 'area', true);
    const nav = row(root, 'studio-line author-nav');
    const select = document.createElement('select');
    select.setAttribute('aria-label', '选择编辑站点');
    stops.forEach(() => select.add(new Option()));
    select.selectedIndex = index;
    select.onchange = () => { index = select.selectedIndex; draw(); };
    nav.append(select);
    button(nav, '＋ 加一站', () => {
      stops.push({ year: stops.at(-1).year, place: '', coordinates: [null, null], story: '' });
      index = stops.length - 1;
      draw();
      update(data);
    }, stops.length >= 16);
    button(nav, '删本站', () => {
      if (!confirm('确定从草稿中删除第 ' + (index + 1) + ' 站？')) return;
      stops.splice(index, 1);
      index = Math.min(index, stops.length - 1);
      draw();
      update(data);
    }, stops.length <= 2);
    const place = row(root, 'author-place');
    field(place, '年份', stop, 'year', 'number');
    field(place, '城市', stop, 'city', 'text', true);
    field(place, '参访点', stop, 'place');
    const pos = row(root, 'author-pos');
    field(pos, '高德经度', stop.coordinates, 0, 'number');
    field(pos, '纬度', stop.coordinates, 1, 'number');
    const link = document.createElement('a');
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = '核对位置 →';
    pos.append(link);
    function refresh() {
      stops.forEach((item, i) => {
        select.options[i].text = (i + 1) + ' / ' + stops.length + '　' + (item.place || '待填地点');
      });
      link.hidden = !stop.place || !stop.coordinates.every(Number.isFinite);
      if (!link.hidden) link.href = marker({ name: stop.place, coordinates: stop.coordinates });
    }
    refresh();
    const theme = row(root, 'author-names');
    field(theme, '阶段', stop, 'phase', 'text', true);
    field(theme, '本站标题', stop, 'title', 'text', true);
    field(root, '故事 · 把人物与当地的山河联系起来', stop, 'story', 'area');
    field(root, '史料或手记出处', stop, 'source', 'area', true);
    field(root, '古今探究 · 今天到访时，想观察什么？', stop, 'inquiry', 'area', true);
    const quiz = document.createElement('details');
    quiz.innerHTML = '<summary>随堂题</summary>';
    root.append(quiz);
    const body = row(quiz, 'author-quiz');
    function renderQuiz() {
      body.replaceChildren();
      const q = stop.quiz;
      if (!q) {
        button(body, '添加三选一问题', () => {
          stop.quiz = { question: '', options: ['', '', ''], answerIndex: 0, explanation: '' };
          renderQuiz();
          update(data);
        });
        return;
      }
      field(body, '题目', q, 'question', 'area');
      const answer = document.createElement('select');
      answer.setAttribute('aria-label', '正确答案');
      q.options.forEach((_, i) => {
        const key = 'ABC'[i];
        field(body, '选项 ' + key, q.options, i);
        answer.add(new Option('正确答案 · ' + key, i));
      });
      answer.selectedIndex = q.answerIndex;
      answer.onchange = () => { q.answerIndex = answer.selectedIndex; update(data); };
      body.append(answer);
      field(body, '答案解析', q, 'explanation', 'area');
      button(body, '删除随堂题', () => {
        if (!confirm('确认删除本站随堂题？')) return;
        delete stop.quiz;
        renderQuiz();
        update(data);
      });
    }
    renderQuiz();
  }
  draw();
}
