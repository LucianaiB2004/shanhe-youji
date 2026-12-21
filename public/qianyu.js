let station, allChapters, onChange;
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
    '仅在具备明确步行可达性算法时返回数值 walk15MinScore（0 到 100）。无依据的字段或站点请省略，不要用设施数推算客流。',
    ...items,
  ].join('\n');
}

export function openImport(options) {
  ({ station, allChapters, onChange } = options);
  document.getElementById('qianyuPromptBox').value = generateBatchQianyuPrompt(options.chapter);
  document.getElementById('qianyuModalStatus').textContent = '';
  qModal.showModal();
}

document.getElementById('closeQianyuModalBtn').addEventListener('click', () => qModal.close());

document.getElementById('copyQianyuPromptBtn').addEventListener('click', async () => {
  const box = document.getElementById('qianyuPromptBox');
  try {
    await navigator.clipboard.writeText(box.value);
    document.getElementById('qianyuModalStatus').textContent = '已复制单轮合并指令';
  } catch {
    document.getElementById('qianyuModalStatus').textContent = '已选中提问，请手动复制';
    box.select();
  }
});

document.getElementById('fillDemoQianyuBtn').addEventListener('click', () => {
  const currEv = station;
  const demo = {
    [currEv.id]: {
      source: 'demo',
      heatLevel: '高热力文化核心区',
      peakHours: '10:00-12:30, 14:30-19:30',
      visitorPortrait: '跨城亲子研学与青年文化客群占主导',
      walk15MinScore: 93.5,
      ancientVsModernGapInsight: '历史课本认知度极高，周边千米现代文旅与生活消费形成强耦合集聚效应（演示数据，可替换为千舆真实输出）',
      commercialOpportunity: '适合布局互动式史地实景研学空间与主题文创茶饮',
    },
  };
  document.getElementById('qianyuPasteBox').value = JSON.stringify(demo, null, 2);
});

document.getElementById('injectQianyuBtn').addEventListener('click', () => {
  const raw = document.getElementById('qianyuPasteBox').value.trim();
  if (!raw) {
    document.getElementById('qianyuModalStatus').textContent = '请先粘贴结果或填入示例';
    return;
  }
  try {
    const parsed = JSON.parse(raw);
    const mapObj = parsed?.slots ?? parsed;
    const pairs = mapObj && typeof mapObj === 'object' && !Array.isArray(mapObj) ? Object.entries(mapObj) : [];
    if (!pairs.length) throw new Error('需提供以站点 ID 为键的非空对象');
    const validIds = new Set(allChapters.flatMap((c) => c.events.map((e) => e.id)));
    const labels = ['heatLevel', 'peakHours', 'visitorPortrait', 'ancientVsModernGapInsight', 'commercialOpportunity'];
    for (const [id, value] of pairs) {
      if (!validIds.has(id)) throw new Error(`站点 ID 无法匹配：${id}`);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${id} 需要指标对象`);
      if (!labels.some((name) => typeof value[name] === 'string' && value[name].trim()) && value.walk15MinScore == null) {
        throw new Error(`${id} 缺少可展示的指标`);
      }
      if (labels.some((name) => value[name] != null && typeof value[name] !== 'string')) throw new Error(`${id} 的描述字段应为文本`);
      if (value.walk15MinScore != null && (!Number.isFinite(value.walk15MinScore) || value.walk15MinScore < 0 || value.walk15MinScore > 100)) {
        throw new Error(`${id} 的步行评分须为 0 到 100 的数值`);
      }
    }
    const target = Object.hasOwn(mapObj, station.id) ? station.id : pairs[0][0];
    onChange(mapObj, target);
    qModal.close();
  } catch (err) {
    document.getElementById('qianyuModalStatus').textContent = `导入失败 · ${err.message}`;
  }
});

document.getElementById('clearQianyuBtn').addEventListener('click', () => {
  try {
    onChange(null);
    document.getElementById('qianyuPasteBox').value = '';
    document.getElementById('qianyuModalStatus').textContent = '已清除本机导入，恢复作品数据';
  } catch (error) {
    document.getElementById('qianyuModalStatus').textContent = '清除失败，请检查浏览器的本地存储权限';
  }
});
