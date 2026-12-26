import { loadStyle, downloadJson, decodeJson } from './editor.js';

loadStyle('./qianyu.css');
document.body.insertAdjacentHTML('beforeend', `
  <dialog id="qianyuModal" closedby="any" aria-labelledby="qianyuModalTitle">
    <div class="modal-holo">
      <div class="modal-holo__head"><h2 id="qianyuModalTitle">导入高德千舆数据</h2><button type="button" class="micro-pill" id="closeQianyuModalBtn">关闭</button></div>
      <details><summary>查看本卷提问</summary>
        <textarea id="qianyuPromptBox" aria-label="本卷提问" class="holo-textarea" rows="5" readonly></textarea>
        <button type="button" class="compare-toggle" id="copyQianyuPromptBtn">复制提问</button>
      </details>
      <div class="modal-field__bar">
        <label for="qianyuPasteBox" id="volumeName"></label>
        <div><input type="file" id="qianyuFile" accept=".txt,.json" hidden>
          <button type="button" class="compare-toggle" id="selectQianyuFile">选择文件</button>
          <button type="button" class="compare-toggle" id="prettyJson">格式化</button>
          <button type="button" class="compare-toggle" id="downloadJson">导出 JSON</button>
        </div>
      </div>
      <textarea id="qianyuPasteBox" spellcheck="false" autocomplete="off" class="holo-textarea" placeholder="粘贴以站点 ID 为键的 JSON 对象"></textarea>
      <span id="qianyuModalStatus" role="status"></span>
      <div class="modal-holo__foot">
        <button type="button" class="compare-toggle" id="clearQianyuBtn">恢复本卷原始数据</button>
        <button type="button" class="cta-gold" id="injectQianyuBtn">导入并查看</button>
      </div>
    </div>
  </dialog>`);

let station, allChapters, onChange, getSlots, canCompare, chapter, edited;
let session = 0;
const qModal = document.getElementById('qianyuModal');
if (!('closedBy' in HTMLDialogElement.prototype)) {
  qModal.addEventListener('click', (e) => {
    if (e.target !== qModal) return;
    const r = qModal.getBoundingClientRect();
    const inside = r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right;
    if (!inside) qModal.close();
  });
}

function generateBatchQianyuPrompt(chapterObj) {
  const items = chapterObj.events.map(
    (item, i) =>
      `${i + 1}. ${item.resolvedPoi?.city || ''} ${item.resolvedPoi?.name || ''}（关联地名：${item.ancientPlace}），ID "${item.id}"`
  );
  return [
    '请核对以下研学参访点，并在允许用于独立应用的范围内比较各点直线半径 1 公里内的汇总指标。',
    '只返回合法 JSON 对象，键为下列站点 ID。各站可选文本字段为 heatLevel、peakHours、visitorPortrait、ancientVsModernGapInsight（含来源、日期和范围）、commercialOpportunity。',
    '为便于客流对照，heatLevel 中请写明热度、统计期（YYYY-MM-DD至YYYY-MM-DD）、半径、工作日日均约…万人次、节假日日均约…万人次、去重设备约…万台。peakHours 中按“工作日峰值…时；节假日峰值…时”分别列出。请保留实际统计口径，不可将周末自行改称节假日。',
    '仅在具备明确步行可达性算法时返回数值 walk15MinScore（0 到 100）。无依据的字段或站点请省略，不要用设施数推算客流。',
    ...items,
  ].join('\n');
}

function volumeSlots() {
  const slots = { ...getSlots() };
  for (const { id, referenceId } of chapter.events) {
    if (referenceId && !slots[id]) slots[id] = slots[referenceId];
  }
  return slots;
}

function fillVolume() {
  const slots = volumeSlots();
  const data = {};
  for (const { id } of chapter.events) {
    if (!slots[id]) continue;
    const row = { ...slots[id] };
    if (row.source === 'user-qianyu') {
      delete row.source;
      if (!row.queriedAt) delete row.queriedAt;
      if (row.walk15MinScore == null) delete row.walk15MinScore;
    }
    data[id] = row;
  }
  const total = Object.keys(data).length;
  paste.value = total ? JSON.stringify(data, null, 2) : '';
  paste.scrollTop = 0;
  edited = false;
  status.textContent = (total ? '已载入 ' + total + ' 站，可直接修改' : '可粘贴或选择文件') + ' · 导入仅保存在本机';
}
document.addEventListener('reports-ready', () => {
  if (qModal.open && !edited) fillVolume();
});

export function openImport(options) {
  session++;
  ({ station, allChapters, onChange, getSlots, canCompare, chapter } = options);
  document.getElementById('qianyuPromptBox').value = generateBatchQianyuPrompt(chapter);
  document.getElementById('volumeName').textContent = chapter.protagonist.name + '卷 · JSON';
  qModal.querySelector('details').open = false;
  document.getElementById('injectQianyuBtn').disabled = false;
  fillVolume();
  qModal.showModal();
}

document.getElementById('closeQianyuModalBtn').addEventListener('click', () => qModal.close());

document.getElementById('copyQianyuPromptBtn').addEventListener('click', async () => {
  const box = document.getElementById('qianyuPromptBox');
  try {
    await navigator.clipboard.writeText(box.value);
    status.textContent = '已复制单轮合并指令';
  } catch {
    status.textContent = '已选中提问，请手动复制';
    box.select();
  }
});

const fileInput = document.getElementById('qianyuFile');
const paste = document.getElementById('qianyuPasteBox');
const status = document.getElementById('qianyuModalStatus');
function formatEditor(download = false) {
  try {
    const data = decodeJson(paste.value);
    paste.value = JSON.stringify(data, null, 2);
    paste.scrollTop = 0;
    if (download) downloadJson('shanhe-' + chapter.id, data);
    status.textContent = download ? '已导出当前编辑内容' : '已格式化 · 导入后保存至本机';
    return true;
  } catch (e) {
    status.textContent = 'JSON 格式有误 · ' + e.message;
    return false;
  }
}
paste.oninput = e => {
  edited = true;
  status.textContent = '已修改 · 导入后保存至本机';
  if (e.inputType === 'insertFromPaste') formatEditor();
};
document.getElementById('prettyJson').onclick = () => formatEditor();
document.getElementById('downloadJson').onclick = () => formatEditor(true);
document.getElementById('selectQianyuFile').onclick = () => fileInput.click();
fileInput.onchange = async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const submit = document.getElementById('injectQianyuBtn');
  const ticket = session;
  submit.disabled = true;
  try {
    const text = await file.text();
    if (ticket !== session) return;
    edited = true;
    paste.value = text;
    if (formatEditor()) status.textContent = '已读取 ' + file.name + '，请核对后导入';
  } catch {
    status.textContent = '文件无法读取，请粘贴 JSON 文本';
  } finally {
    submit.disabled = false;
    fileInput.value = '';
  }
};

function showChanges(changes, selected) {
  if (!changes) return;
  const receipt = document.getElementById('importReceipt');
  receipt.textContent += changes.length ? ' · ' + changes.length + ' 站有变化' : ' · 与现有数据相同';
  if (!selected || selected.fields.length !== 1) return;
  const detail = document.querySelector('.flow-source details[data-field="' + selected.fields[0] + '"]');
  if (!detail || detail.open) return;
  const link = document.createElement('button');
  link.type = 'button';
  link.textContent = '查看' + detail.querySelector('summary').textContent + ' →';
  link.onclick = () => {
    detail.open = true;
    detail.querySelector('summary').focus({ preventScroll: true });
    detail.scrollIntoView({ block: 'start' });
  };
  receipt.append(link);
}

document.getElementById('injectQianyuBtn').addEventListener('click', () => {
  const raw = paste.value.trim();
  if (!raw) {
    status.textContent = '请先粘贴结果或选择文件';
    return;
  }
  try {
    const parsed = decodeJson(raw);
    const mapObj = parsed?.slots ?? parsed;
    const pairs = mapObj && typeof mapObj === 'object' && !Array.isArray(mapObj) ? Object.entries(mapObj) : [];
    if (!pairs.length) throw new Error('需提供以站点 ID 为键的非空对象');
    const validIds = new Set(allChapters.flatMap((c) => c.events.map((e) => e.id)));
    const labels = ['heatLevel', 'peakHours', 'visitorPortrait', 'ancientVsModernGapInsight', 'commercialOpportunity'];
    for (const [id, value] of pairs) {
      if (!validIds.has(id)) throw new Error(`站点 ID 无法匹配：${id}`);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${id} 需要指标对象`);
      if (value.source === 'demo' || /演示数据，可替换为千舆真实输出/.test(value.ancientVsModernGapInsight)) {
        throw new Error('请用千舆返回的实际数据替换格式示例');
      }
      if (!labels.some((name) => typeof value[name] === 'string' && value[name].trim()) && value.walk15MinScore == null) {
        throw new Error(`${id} 缺少可展示的指标`);
      }
      if (labels.some((name) => value[name] != null && typeof value[name] !== 'string')) throw new Error(`${id} 的描述字段应为文本`);
      if (value.walk15MinScore != null && (!Number.isFinite(value.walk15MinScore) || value.walk15MinScore < 0 || value.walk15MinScore > 100)) {
        throw new Error(`${id} 的步行评分须为 0 到 100 的数值`);
      }
    }
    const previous = canCompare() ? volumeSlots() : null;
    const fields = [...labels, 'walk15MinScore'];
    const changes = previous && pairs.map(([id, value]) => ({
      id, fields: fields.filter(key => (previous[id]?.[key] ?? null) !== (value[key] ?? null)),
    })).filter(change => change.fields.length);
    const selected = changes?.find(change => change.id === station.id) || changes?.[0];
    const target = selected?.id || (Object.hasOwn(mapObj, station.id) ? station.id : pairs[0][0]);
    onChange(mapObj, target);
    showChanges(changes, selected);
    qModal.close();
  } catch (err) {
    status.textContent = `导入失败 · ${err.message}`;
  }
});

document.getElementById('clearQianyuBtn').addEventListener('click', () => {
  try {
    onChange(null);
    fillVolume();
    status.textContent = '已清除本卷本机导入，恢复作品数据';
  } catch (error) {
    status.textContent = '清除失败，请检查浏览器的本地存储权限';
  }
});
