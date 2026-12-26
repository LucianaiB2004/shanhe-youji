import { copyChapter, editStops } from './stop-editor.js';
import { loadStyle, downloadJson, decodeJson } from './editor.js';
import { parseStory } from './creator.js';

loadStyle('./studio.css');
const studio = document.createElement('dialog');
studio.id = 'studio';
studio.setAttribute('aria-labelledby', 'studio-title');
studio.innerHTML = `
  <header><strong tabindex="-1" autofocus><img width="35" height="35" src="./assets/brand/seal-96.webp" alt="">知史识地　/　创作 · Skill</strong>
    <button id="leaveStudio">返回图册　×</button></header>
  <main>
    <section class="studio-intro">

      <h1 id="studio-title">写下你的山河</h1>
      <p>选两个到过的地方，写下在那里发生的事。</p>
      <div class="case-start">
        <b>选一卷，照着改</b>
        <div class="studio-actions" id="caseButtons"></div>
        <small>改写会新建一份副本，保留原卷。</small>
      </div>
      <div class="studio-modes" role="group" aria-label="选择创作方式">
        <button aria-pressed="true">历史人物</button><button aria-pressed="false">我的足迹</button>
      </div>
      <p id="studio-hint"></p>
      <div class="studio-actions">
        <button id="copySkill">复制创作指令</button>
        <a href="./skills/story-atlas/SKILL.md" download="SKILL.md">下载 SKILL.md ↓</a>
      </div>
      <details><summary>怎样使用 Skill？</summary>
        <p>将下载的 SKILL.md 放进智能体的 skills/story-atlas 文件夹，或直接复制指令给 AI。提供人物、时间、地点和材料，核对返回的坐标和来源，再把 JSON 粘贴到编辑区。</p>
        <textarea id="skillText" aria-label="创作指令" readonly></textarea>
      </details>
    </section>
    <section class="studio-edit">
      <div class="studio-line"><h2>人物卷</h2>
        <select aria-label="打开本机作品或示例" id="storyLibrary"></select>
        <input type="file" accept=".json,.txt" hidden id="storyFile">
        <button id="loadStory">导入文件</button><a href="./data/story-template.json" download="story-template.json">下载模板 ↓</a><button id="formatStory">格式化</button>
      </div>
      <div class="studio-actions editor-mode">
        <button id="formMode" aria-pressed="false">逐站填写</button>
        <button id="jsonMode" aria-pressed="true">JSON 源码</button>
      </div>
      <div id="stopEditor" hidden></div>
      <textarea id="draft" aria-label="人物卷 JSON" spellcheck="false" autocomplete="off" placeholder="粘贴人物卷 JSON"></textarea>
      <div role="status" id="studioResult"></div>
      <div class="studio-actions studio-save">
        <button id="exportStory">导出 JSON</button><button id="saveStory">保存到本机</button>
        <button id="readStory">地图预览 →</button>
      </div>
      <small>请用公共地标代替住址。保存仅限本机，换设备前请导出。</small>
    </section>
  </main>`;
document.body.append(studio);

const ui = id => studio.querySelector('#' + id);
const draft = ui('draft');
const result = ui('studioResult');
const library = ui('storyLibrary');
const file = ui('storyFile');
const modes = [...studio.querySelectorAll('.studio-modes button')];
const prefix = 'gh-story-v1:';
let published = [], formDraft, model;
let read, sample = '', dirty = false;

function message(text, invalid = false) {
  result.textContent = text;
  result.classList.toggle('invalid', invalid);
}

function setMode(i) {
  modes.forEach((button, n) => button.setAttribute('aria-pressed', String(i === n)));
  const brief = i ? '根据我提供的回忆按年份排序，保留第一人称，隐去姓名、住址等隐私。'
    : '依据可核验文献梳理人物足迹，逐站在 source 中注明出处，标明存疑之处。';
  ui('studio-hint').textContent = i ? '从一段回忆出发，选取求学、迁居或旅行途中的公共地标。'
    : '把人物名和参考材料交给 AI，生成按年份排列、有文献出处的行迹。';
  const example = !i && model ? JSON.stringify(model, null, 2) : sample;
  if (!i && model) ui('studio-hint').textContent = '创作指令已附' + model.name + '卷前两站。让 AI 参照写法，为新人物重查史料与坐标。';
  ui('skillText').value = '请使用 story-atlas 为《山河有迹》创作人物卷。' + brief +
    '缺材料先提问。选 2 至 16 站，year 为非零整数，公元前用负数。坐标必须核实为中国境内高德 GCJ-02 [经度,纬度]，地点或坐标存疑先请我确认。' +
    '每站可补充 inquiry 古今探究问题和 quiz 随堂题，含 question、options 三个选项、answerIndex 正确项序号（从 0 开始）、explanation 解析。只返回与以下例子同结构的 JSON，不沿用示例 id 和内容，不添加多余字段。\n' + example;
}
modes.forEach((button, i) => button.onclick = () => setMode(i));
setMode(0);
ui('copySkill').onclick = async () => {
  try {
    await navigator.clipboard.writeText(ui('skillText').value);
    message('已复制创作指令，可粘贴给 AI 并补充你的材料。');
    ui('copySkill').textContent = '已复制 ✓';
    setTimeout(() => { ui('copySkill').textContent = '复制创作指令'; }, 2200);
  } catch {
    studio.querySelector('details').open = true;
    ui('skillText').select();
    message('请手动复制已选中的创作指令');
  }
};
function refreshLibrary(key = '') {
  library.replaceChildren(new Option('小禾 · 虚构示例', ''), new Option('新卷草稿', 'draft'));
  library.options[1].disabled = true;
  try {
    for (const name of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      try {
        library.add(new Option(parseStory(localStorage.getItem(name), published).shortTitle, name));
      } catch { /* Keep other saved stories readable. */ }
    }
  } catch { /* Export and preview also work without storage. */ }
  library.value = key;
}
function validate(action) {
  try {
    const chapter = parseStory(draft.value, published);
    const data = decodeJson(draft.value);
    message(chapter.shortTitle + ' · ' + chapter.events.length + ' 站 · ' + chapter.eraSpan);
    action?.(chapter, data);
  } catch (error) {
    message(error.message, true);
  }
}
function showForm(show) {
  draft.hidden = show;
  ui('stopEditor').hidden = !show;
  ui('formMode').setAttribute('aria-pressed', String(show));
  ui('jsonMode').setAttribute('aria-pressed', String(!show));
  ui('formatStory').hidden = show;
}
ui('jsonMode').onclick = () => showForm(false);
studio.addEventListener('toggle', e => {
  if (e.target.tagName === 'DETAILS' && e.target.open) {
    e.target.scrollIntoView({ block:'nearest' });
  }
}, true);
function openForm(data) {
  formDraft = data;
  editStops(ui('stopEditor'), data, edited => {
    draft.value = JSON.stringify(edited, null, 2);
    dirty = true;
    library.value = activeKey = 'draft';
    validate();
  });
  showForm(true);
}
ui('formMode').onclick = () => {
  if (formDraft && JSON.stringify(formDraft, null, 2) === draft.value) showForm(true);
  else validate((_, data) => openForm(data));
};
function replaceDraft(text, changed = false) {
  formDraft = null;
  showForm(false);
  draft.value = text;
  draft.scrollTop = 0;
  dirty = changed;
  if (changed) library.value = activeKey = 'draft';
  validate((_, data) => { draft.value = JSON.stringify(data, null, 2); });
}

function canReplace() {
  return !dirty || window.confirm('当前修改尚未保存，确定替换编辑内容？');
}
let activeKey = '';
library.onchange = () => {
  if (!canReplace()) { library.value = activeKey; return; }
  activeKey = library.value;
  replaceDraft(activeKey ? localStorage.getItem(activeKey) : sample);
  ui('formMode').click();
};
draft.oninput = e => {
  dirty = true;
  library.value = activeKey = 'draft';
  if (e.inputType === 'insertFromPaste') replaceDraft(draft.value, true);
  else message('修改尚未保存');
};
ui('formatStory').onclick = () => replaceDraft(draft.value, dirty);
ui('loadStory').onclick = () => file.click();
file.onchange = async () => {
  const chosen = file.files[0];
  file.value = '';
  if (!chosen || !canReplace()) return;
  try { replaceDraft(await chosen.text(), true); }
  catch { message('无法读取文件，请粘贴人物卷 JSON。', true); }
};
ui('readStory').onclick = () => validate(chapter => {
  read(chapter);
  studio.close();
});
ui('saveStory').onclick = () => validate((chapter, data) => {
  const key = prefix + chapter.id;
  try {
    const old = localStorage.getItem(key);
    if (old && old !== JSON.stringify(data) && !window.confirm('本机已有相同卷编号。是否覆盖？另存请修改或移除卷 id。')) return;
    localStorage.setItem(key, JSON.stringify(data));
    dirty = false;
    refreshLibrary(activeKey = key);
    message('已保存到本机 · ' + chapter.shortTitle);
  } catch { message('浏览器未能保存，请导出 JSON 留存。', true); }
});
ui('exportStory').onclick = () => validate((chapter, data) => downloadJson(chapter.id, data));
ui('leaveStudio').onclick = () => studio.close();
studio.onclose = () => {
  if (new URLSearchParams(location.search).get('view') === 'skill') history.replaceState(null, '', location.pathname);
};

export function openStudio(onRead, chapters = []) {
  published = chapters.filter(c => !c.custom);
  ui('caseButtons').replaceChildren(...published.map(chapter => {
    const button = document.createElement('button');
    const art = new Image();
    art.src = chapter.events[0].mediaUrl;
    art.alt = '';
    const stops = document.createElement('span');
    stops.textContent = chapter.events.length + ' 站　→';
    button.append(art, chapter.shortTitle, stops);
    button.onclick = () => {
      if (!canReplace()) return;
      const copy = copyChapter(chapter);
      model = { ...copy, events: copy.events.slice(0, 2) };
      setMode(0);
      replaceDraft(JSON.stringify(copy), true);
      ui('formMode').click();
      studio.querySelector('.studio-edit').scrollIntoView({ block: 'start' });
    };
    return button;
  }));
  read = onRead;
  refreshLibrary(activeKey);
  studio.showModal();
}

fetch('./data/story-template.json').then(r => r.json()).then(data => {
  sample = JSON.stringify(data, null, 2);
  setMode(modes[1].ariaPressed === 'true' ? 1 : 0);
  if (!draft.value && !dirty) { replaceDraft(sample); ui('formMode').click(); }
}).catch(() => message('示例加载失败，可直接粘贴 JSON。', true));
