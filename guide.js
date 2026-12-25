import { loadStyle } from './editor.js';
import { summarize } from './qianyu-metrics.js';

loadStyle('./guide.css');
const guide = document.createElement('dialog');
guide.id = 'guide';
guide.setAttribute('aria-labelledby', 'guideTitle');
guide.setAttribute('closedby', 'any');
guide.innerHTML = `
  <header>
    <h2 id="guideTitle">读图指南</h2>
    <nav aria-label="指南目录">
      <button data-section="read">三遍读法</button>
      <button data-section="compare">比客流</button>
      <button data-section="amap">为什么选高德</button>
      <button data-section="write">写新卷</button>
    </nav>
    <button id="closeGuide" autofocus>关闭</button>
  </header>
  <article>
    <div class="guide-lead">
      <div>
        <h3>灵魂三问</h3>
        <ol>
          <li><span>一</span><div>背过「大江东去」，<br>那段江在<b>哪里</b>？</div></li>
          <li><span>二</span><div>一千年过去，<br>江边还记得<b>谁</b>？</div></li>
          <li><span>三</span><div>把你的足迹连起来，<br>又是怎样的<b>故事</b>？</div></li>
        </ol>
      </div>
      <p>我们在语文书里读赤壁，在地理书里找长江。<br>苏轼站在江边时，这两页书原本就在一起。</p>
      <small>知史识地　／　AI 史地读本　·　两卷十三站</small>
    </div>
    <section id="read">
      <div class="guide-head">
        <h3>每一站，读三遍</h3>
        <div class="guide-choices" role="group" aria-label="选一位人物试读">
          <button>刘备 · 当阳长坂</button>
          <button>苏轼 · 黄州赤鼻矶</button>
        </div>
      </div>
      <div class="guide-passes" aria-live="polite">
        <div>
          <strong>史 <em>×</em> 地</strong>
          <div><small>第一遍　·　读故事</small><h4>历史与地理的结合</h4>
            <p>读历史，知道发生了什么。打开地图，再问一句，为什么偏偏在这里？</p>
            <button data-tab="story"><b id="guidePrompt"></b><span></span></button>
            <small>高德地图　／　对照山河、距离和今天的路线</small>
          </div>
        </div>
        <div>
          <strong>古 <em>×</em> 今</strong>
          <div><small>第二遍　·　看客流与周边</small><h4>古代与今天的对比</h4>
            <p>把时间拨到今天。谁会经过这里？他们几点来，又为什么停下脚步？</p>
            <button data-tab="radar"><b></b><span></span></button>
            <small>高德千舆　／　看一公里内的客流、来访人群和商铺</small>
          </div>
        </div>
        <div>
          <strong>图 <em>×</em> 行</strong>
          <div><small>第三遍　·　去研学</small><h4>课堂与实地的连接</h4>
            <p>带着一个问题出发。到了现场，找一条课本里没有写下的线索。</p>
            <button data-tab="depart"><b></b><span></span></button>
            <small>高德 MCP　／　扫码带走整卷参访点</small>
          </div>
        </div>
      </div>
    </section>
    <section id="compare">
      <h3>名气大的地方，<wbr>今天一定人多吗？</h3>
      <div id="guideResult" aria-live="polite"></div>
      <div class="guide-source">高德千舆　·　2026.12.15 — 12.21<span>工作日日均客流（万人次）　点站名查看详情 →</span></div>
      <div id="guideRows" aria-live="polite"></div>
      <small>随书报告约数，参访点半径 1 公里，含过路人，不能当作入园人数。正文优先展示本机导入的数据。</small>
      <div class="guide-reflect">
        <h4>哪一站对后人的影响更深？</h4>
        <p>武侯祠旁就是锦里，逛街的人也会被计入。东坡书院周边的客流在苏轼卷里最少，可一座书院、一个地名、一首词，又影响了多少人？</p>
      </div>
    </section>
    <section id="amap">
      <h3>地图有很多，<wbr>为什么选高德？</h3>
      <p>老师说「周六去赤壁」。搜到一个地址，全班就能出发了吗？</p>
      <dl>
        <div><dt>高德个人专属地图 Skill</dt><dd>先找对赤壁</dd><dd>参考 Skill 的查点和排线方法，给 AI 加上「苏轼、黄州、1082 年」三条线索，再对照文献核实。</dd></div>
        <div><dt>高德开放平台</dt><dd>从古地名到门牌号</dd><dd>用 Web 服务核对地址、车站和驾车路线。打开 JS API 地图，就能找到黄冈公园路 11 号。</dd></div>
        <div><dt>高德千舆</dt><dd>谁在这里，几点最忙？</dd><dd>那周东坡赤壁周边，约 85.9% 的来访人群常住黄冈。周末下午五点最忙，附近还有约 120 条餐饮记录。</dd></div>
        <div><dt>高德 MCP</dt><dd>全班带走同一张图</dd><dd>用专属地图接口把苏轼走过的五站串起来。家长扫一次码，就能在手机高德里看到整卷参访点。</dd></div>
      </dl>
      <button data-visit="sushi-huangzhou-1082">去东坡赤壁研学　→</button>
    </section>
    <section id="write">
      <div>
        <h3>下一卷，想写谁？</h3>
        <p>可以是李白，也可以是你。把几页旅行笔记交给 AI，用创作 Skill 把它们编成自己的地图。</p>
        <div class="guide-steps">
          <div><b>1</b>选人物<small>找两段经历</small></div>
          <div><b>2</b>交给 AI<small>用创作 Skill</small></div>
          <div><b>3</b>核对<small>时间与出处</small></div>
          <div><b>4</b>上图<small>导入 JSON</small></div>
        </div>
        <button id="guideCreate">打开样卷，写自己的故事　→</button>
      </div>
      <div class="guide-notebook">
        <small>虚构样卷　／　小禾</small>
        <h4>沿江见闻</h4>
        <div><small>2012　·　白帝城</small>书页里的江峡</div>
        <div><small>2018　·　荆州古城</small>城墙离水有多远</div>
        <div><small>2024　·　东坡赤壁</small>给下一位读者留一页</div>
      </div>
    </section>
    <section class="guide-end">
      <small>写在最后　／　我们想做的下一步</small>
      <h3>下一堂课，在你的家乡</h3>
      <p>我们想让孩子对着地图提问，沿着 AI 标出的出处翻回原书。<br>也想把全班的走访笔记合成一张家乡地图，留给下一届同学接着写。</p>
      <details><summary>操作与资料说明</summary>
        <p>点地图编号或年表切换站点。选「按年代」看两站相隔几年。播放时可开关语音。点插画或「赏画」打开图册，按 Esc 返回。左上角的山河印可回封面续读。</p>
        <p>两卷共 27 条文献引用、65 组周边检索和 11 段驾车路线。地图需要联网，使用 GCJ-02 坐标。连线仅示先后，古行用时按假设速度估算。插画为艺术演绎。今天的参访点与古址可能有距离，请留意各站说明。</p>
        <p>千舆报告记录特定时段的情况，热度颜色越暖，站点日均客流越高。出发前请另行核实当天的开放时间和交通状况。</p>
      </details>
    </section>
  </article>`;
document.body.append(guide);

const shortNames = {
  'gongan-209': '荆州古城',
  'baidi-223': '白帝城景区停车场',
  'chengdu-214': '成都武侯祠',
  'sushi-hangzhou-1071': '杭州苏堤',
  'sushi-huizhou-1094': '惠州西湖',
};

const examples = [
  {
    id: 'changban-208',
    passes: [
      ['刘备先走，为什么还被追上了？', '襄阳到当阳约 134 公里。带着百姓的队伍，走得过轻骑吗？'],
      ['今天的长坂，几点最忙？', '工作日下午五点是客流高峰。看看公园旁有哪些店和车站。'],
      ['长坂坡公园，谁的名字最常出现？', '当阳 · 长坂路　／　记下碑文里的人名，再翻一翻史书。'],
    ],
  },
  {
    id: 'sushi-huangzhou-1082',
    passes: [
      ['苏轼眼前的赤壁，就是周瑜的战场吗？', '一处在武汉上游，一处在下游。沿着长江，找一找黄州。'],
      ['到了周末，两处东坡旧迹都更热闹吗？', '比起工作日，苏堤周边日均客流从 3.88 万升到 7.18 万，东坡赤壁却从 8.9 万降到 8.33 万人次。'],
      ['站到江边，还看得见词里的景色吗？', '黄冈 · 公园路 11 号　／　读一句「乱石穿空」，找一找眼前的景。'],
    ],
  },
];
const find = selector => guide.querySelector(selector);
find('#closeGuide').onclick = () => guide.close();
guide.onclose = () => {
  if (new URLSearchParams(location.search).get('view') === 'guide') history.replaceState(null, '', location.pathname);
};
for (const button of guide.querySelectorAll('[data-section]')) {
  button.onclick = () => find('#' + button.dataset.section).scrollIntoView();
}

async function compare(chapters, requestReports) {
  const rows = find('#guideRows');
  if (rows.childElementCount) return;
  rows.textContent = '正在读取随书报告…';
  const data = await requestReports();
  const groups = chapters.map(c => c.events.map(event => ({ event, ...summarize(data?.[event.id]) })));
  const all = groups.flat();
  if (!all.every(r => r.start === '2026-12-15' && r.end === '2026-12-21' && r.radius === 1000 && r.work)) {
    rows.textContent = '暂时无法按相同口径比较十三站，请稍后重新打开指南。';
    return;
  }
  const max = Math.max(...all.map(r => Number(r.work)));
  rows.replaceChildren(...groups.map((group, index) => {
    const column = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = chapters[index].shortTitle;
    column.append(title);
    for (const { event, work } of group) {
      const button = document.createElement('button');
      button.dataset.visit = event.id;
      button.innerHTML = '<span></span><i></i><b></b>';
      button.firstChild.textContent = shortNames[event.id] ?? event.resolvedPoi.name;
      button.title = event.resolvedPoi.name + ' · 查看客流与周边';
      button.querySelector('i').style.width = (work / max * 100) + '%';
      button.lastChild.textContent = work;
      button.setAttribute('aria-label', event.resolvedPoi.name + '，日均约' + work + '万人次，查看客流与周边');
      column.append(button);
    }
    return column;
  }));
  const daily = id => Number(all.find(row => row.event.id === id)?.work);
  const ratio = daily('chengdu-214') / daily('xinye-201');
  find('#guideResult').innerHTML = `
    <div>古隆中<b>${daily('xinye-201').toFixed(2)}<small>万人次</small></b></div>
    <div>成都武侯祠<b>${daily('chengdu-214')}<small>万人次</small></b></div>
    <div>武侯祠周边客流约为古隆中的<b>${ratio.toFixed(1)} 倍</b></div>`;
}

export function openGuide(chapters, visit, create, requestReports) {
  function go(id, tab) {
    const volume = chapters.findIndex(c => c.events.some(e => e.id === id));
    const station = chapters[volume].events.findIndex(e => e.id === id);
    guide.close();
    visit(volume, station, tab);
  }
  const choices = [...guide.querySelectorAll('.guide-choices button')];
  function choose(index) {
    const { id, passes } = examples[index];
    choices.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === index)));
    guide.querySelectorAll('.guide-passes > div').forEach((panel, i) => {
      panel.querySelector('button b').textContent = passes[i][0];
      panel.querySelector('button span').textContent = passes[i][1];
      const button = panel.querySelector('button');
      button.onclick = () => go(id, button.dataset.tab);
    });
  }
  choices.forEach((button, i) => button.onclick = () => choose(i));
  find('#guideRows').onclick = event => {
    const button = event.target.closest('button');
    if (button) go(button.dataset.visit, 'radar');
  };
  const depart = find('#amap button');
  depart.onclick = () => go(depart.dataset.visit, 'depart');
  find('#guideCreate').onclick = () => {
    guide.close();
    create();
  };
  choose(1);
  find('details').open = false;
  guide.showModal();
  guide.scrollTop = 0;
  compare(chapters, requestReports);
}
