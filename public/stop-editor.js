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
  let index = 0, page = 0, introOpen = false;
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
      return btn;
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
    intro.open = introOpen;
    intro.ontoggle = () => { if (intro.isConnected) introOpen = intro.open; };
    root.append(intro);
    field(intro, '开篇的话', data, 'intro', 'area', true);
    const nav = row(root, 'author-nav');
    const title = document.createElement('strong');
    title.textContent = '足迹目录';
    nav.append(title);
    const list = row(root, 'stop-list');
    list.setAttribute('role','group');
    list.setAttribute('aria-label','选择编辑站点');
    const links = stops.map((_, i) => {
      const link = button(list, '', () => {
        index = i;
        draw();
        root.querySelector('[aria-current]').focus({preventScroll:true});
        root.querySelector('.stop-pages').scrollIntoView({block:'nearest'});
      });
      link.dataset.order = String(i+1).padStart(2,'0');
      if (i === index) link.setAttribute('aria-current','step');
      return link;
    });
    button(nav, '＋ 加一站', () => {
      stops.push({ year: stops.at(-1).year, place: '', coordinates: [null, null], story: '' });
      index = stops.length - 1;
      page = 0;
      draw();
      root.querySelector('.author-place input').focus();
      update(data);
    }, stops.length >= 16);
    button(nav, '删本站', () => {
      if (!confirm('确定从草稿中删除第 ' + (index + 1) + ' 站？')) return;
      stops.splice(index, 1);
      index = Math.min(index, stops.length - 1);
      draw();
      root.querySelector('[aria-current]').focus();
      update(data);
    }, stops.length <= 2);
    const tabs = row(root, 'stop-pages');
    const panels = ['时间与地点','故事与出处','探究与测验'].map((label,i) => {
      const tab = button(tabs,label,() => {
        page = i;
        switchPage();
        if (panels[i].getBoundingClientRect().bottom > innerHeight) tabs.scrollIntoView({block:'start'});
      });
      tab.setAttribute('aria-controls','writing-'+i);
      const pane = row(root,'writing-page');
      pane.id = 'writing-'+i;
      return pane;
    });
    function switchPage() {
      panels.forEach((p,i) => {
        tabs.children[i].setAttribute('aria-pressed',String(page === i));
        p.hidden = page !== i;
      });
    }
    switchPage();
    const place = row(panels[0], 'author-place');
    field(place, '年份', stop, 'year', 'number');
    field(place, '城市', stop, 'city', 'text', true);
    field(place, '参访点', stop, 'place');
    const pos = row(panels[0], 'author-pos');
    field(pos, '高德经度', stop.coordinates, 0, 'number');
    field(pos, '纬度', stop.coordinates, 1, 'number');
    const link = document.createElement('a');
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = '核对位置 →';
    pos.append(link);
    function refresh() {
      stops.forEach((item, i) => {
        links[i].textContent = item.place || '待填地点';
      });
      link.hidden = !stop.place || !stop.coordinates.every(Number.isFinite);
      if (!link.hidden) link.href = marker({ name: stop.place, coordinates: stop.coordinates });
    }
    refresh();
    const theme = row(panels[0], 'author-names');
    field(theme, '阶段', stop, 'phase', 'text', true);
    field(theme, '本站标题', stop, 'title', 'text', true);
    field(panels[1], '本站故事', stop, 'story', 'area');
    field(panels[1], '史料或手记出处', stop, 'source', 'area', true);
    field(panels[2], '古今探究 · 今天到访时，想观察什么？', stop, 'inquiry', 'area', true);
    const quiz = row(panels[2], 'quiz-fields');
    const body = row(quiz, 'author-quiz');
    function renderQuiz() {
      body.replaceChildren();
      const q = stop.quiz;
      if (!q) {
        button(body, '添加三选一问题', () => {
          stop.quiz = { question: '', options: ['', '', ''], answerIndex: 0, explanation: '' };
          renderQuiz();
          body.querySelector('textarea').focus();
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
