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
      <button data-section="amap">选高德</button>
      <button data-section="write">写新卷</button>
    </nav>
    <button id="closeGuide" autofocus>关闭</button>
  </header>
  <article>
    <div class="guide-lead">
      <div>
        <h3>灵魂三问</h3>
        <ol>
          <li><span aria-hidden="true">一</span><div>背过「大江东去」，<wbr>你能在地图上找到那段江吗？</div></li>
          <li><span aria-hidden="true">二</span><div>一千年后，<wbr>江边还留着苏轼的哪些痕迹？</div></li>
          <li><span aria-hidden="true">三</span><div>把你走过的地方连起来，<wbr>会讲出一个怎样的故事？</div></li>
        </ol>
      </div>
      <div>
        <strong>知史识地 · 山河有迹</strong>
        <p>我们在语文书里读赤壁，在地理书里找长江。可苏轼站在江边时，这两页书原本就在一起。</p>
        <p>这本史地读本把两页书铺在一张地图上。跟着刘备和苏轼走完十三站，你也能请 AI 帮你把自己的故事编成一卷。</p>
      </div>
    </div>
    <section id="read">
      <h3>每一站，读三遍</h3>
      <div class="guide-choices" role="group" aria-label="选一位人物试读">
        <button>刘备 · 当阳长坂</button>
        <button>苏轼 · 黄州赤鼻矶</button>
      </div>
      <div class="guide-passes" aria-live="polite">
        <div><small>第一遍　历史与地理</small><h4 id="guidePrompt"></h4><p></p><button data-tab="story">读故事 →</button></div>
        <div><small>第二遍　古代与今天</small><h4></h4><p></p><button data-tab="radar">看客流与周边 →</button></div>
        <div><small>第三遍　从图上到脚下</small><h4></h4><p></p><button data-tab="depart">去研学 →</button></div>
      </div>
    </section>
    <section id="compare">
      <h3>名气大的地方，今天一定人多吗？</h3>
      <p>古隆中与成都武侯祠，都讲刘备和诸葛亮的故事。猜一猜，工作日哪一处周围的人更多？</p>
      <div class="guide-source">高德千舆 · 2026 年 12 月 15 日至 21 日<span>工作日日均客流（万人次，约数）</span></div>
      <div id="guideRows" aria-live="polite"></div>
      <small>两卷用同一把尺。每站统计今天参访点直线半径 1 公里内的网格客流，包含路过的人，同一个人也可能被多次计入。这里用随书报告，点站名可看详情，正文优先展示你在本机导入的数据。</small>
      <p id="guideResult"></p>
      <h4>那，哪一站对后人的影响更深？</h4>
      <p>换个问法。杭州人每天走过的苏堤，为什么姓苏？儋州东坡书院周边的工作日客流在苏轼卷里排最后。可一千年过去了，海南的孩子为什么还在这里读东坡？一条堤、一座书院、课本里的一首词，都是人们记住他的方式。选两站，各找一条证据，说说你会把哪一站写进家乡的课本。</p>
    </section>
    <section id="amap">
      <h3>地图有很多，为什么选高德？</h3>
      <p>老师说「周六我们去赤壁」。搜出一个地址，全班就能出发了吗？先得找对诗里的江岸，再看看今天那里是什么样，最后让每个家庭收到同一份路线。</p>
      <dl>
        <div><dt>搜到好几个赤壁，去哪一个？</dt><dd>高德个人专属地图 Skill</dd><dd>我们参考它整理地点、编排行程的方法，先给 AI 补上「苏轼、黄州、1082 年」这些线索，再对照文献，分清词人眼前的江岸和他遥想的战场。</dd></div>
        <div><dt>古地名怎么落到今天的街道上？</dt><dd>高德 Web 服务与 JS API</dd><dd>用地点检索核对黄冈的东坡赤壁和附近车站，把参访点标在地图上。两站之间还能对照今天的驾车距离，想想古人过江会多走哪些路。</dd></div>
        <div><dt>下午五点，江边会不会挤？</dt><dd>高德千舆</dd><dd>报告里，东坡赤壁周边的周末客流在 17 时达到峰值。一公里内有约 120 条餐饮记录，来访人群中约 85.9% 常住黄冈。放学、下班、出门吃饭，都可能是人们走到这里的理由。</dd></div>
        <div><dt>家长怎么把整卷带走？</dt><dd>高德 MCP 专属地图接口</dd><dd>编卷时把参访点按顺序放进同一张高德专属地图，生成分享链接和二维码。打开「去研学」，扫一次就能带走整卷，省去一家一家重搜地名的麻烦。</dd></div>
      </dl>
      <p>这样，从课堂上读到的黄州，到千舆统计的那一公里，再到手机里要去的公园路 11 号，始终对着同一个地方。</p>
      <button data-visit="sushi-huangzhou-1082">查看东坡赤壁的地址与整卷地图 →</button>
    </section>
    <section id="write">
      <h3>下一卷，想写谁？</h3>
      <p>小禾翻出爸爸的旅行笔记。2012 年，白帝城。2018 年，荆州古城。2024 年，东坡赤壁。把三页笔记摊开，原来爸爸一次次去的，都是同一条长江。</p>
      <p>这是创作页里的虚构样卷《沿江见闻》。换成你，可以写李白，也可以从自己第一次搬家写起。</p>
      <div class="guide-steps">
        <div><strong>一　挑出两个地方</strong>找一张旧车票、一篇日记，记下哪一年、在哪里、发生了什么。</div>
        <div><strong>二　请 AI 整理</strong>把材料和创作 Skill（story-atlas）交给 AI，让它按样卷格式写出 JSON，给每一站留下出处。</div>
        <div><strong>三　自己做编辑</strong>逐站核对年份、坐标和引用。把 JSON 粘进创作页，导入后在地图上重走一遍。</div>
      </div>
      <button id="guideCreate">打开样卷，写自己的故事 →</button>
      <h3>下一堂课，在你的家乡</h3>
      <p>我们希望孩子以后能直接对着地图提问，读到 AI 的回答，也能翻到它引用的那一页书。等大家走访回来，老师还可以把全班的笔记合成一张家乡地图，留给下一届同学接着写。</p>
      <p class="guide-end">也许，你放学路上天天经过的那座桥，就是别人读历史的第一站。</p>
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
      ['刘备先走，为什么还是被追上了？', '从襄阳到当阳，图上两站相距约 134 公里。刘备带着百姓和行李，曹军派出轻骑。把两队的脚程换一换，结果会怎样？'],
      ['今天的长坂，几点最热闹？', '千舆报告里，长坂坡公园周边的工作日客流在下午五点达到高峰。看看附近有哪些店和车站。你觉得路过的人都来读三国吗？'],
      ['公园里，谁的名字最常出现？', '到当阳长坂路，记下碑文或地名里出现的人名。回来翻一翻史书，看看同行的百姓又是怎样被写下来的。'],
    ],
  },
  {
    id: 'sushi-huangzhou-1082',
    passes: [
      ['苏轼眼前的赤壁，就是周瑜打仗的地方吗？', '沿长江找到武汉。黄州赤鼻矶在下游，今天的三国赤壁古战场景区在上游。再读「人道是」，这三个字里藏着谁的说法？'],
      ['到了周末，两处东坡旧迹都更热闹吗？', '千舆报告里，杭州苏堤周边日均客流从工作日的 3.88 万人次升到周末的 7.18 万。黄州东坡赤壁却从 8.9 万降到 8.33 万。你猜为什么？'],
      ['站到江边，还看得见词里的景色吗？', '在黄冈公园路 11 号，找一处能看见江面的地方。读一遍「乱石穿空，惊涛拍岸」，记下眼前看见的，再圈出靠想象补上的。'],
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
  find('#guideResult').textContent = '成都武侯祠周边的工作日日均客流，约为古隆中的 ' + ratio.toFixed(1) +
    ' 倍。可你在成都武侯祠门口数到的，可能是去上班的邻居、送餐的骑手，也可能是来拜谒的游客。武侯祠旁就是锦里商业街。这个倍数能说明街区有多忙，却算不出诸葛亮在两地的影响力。';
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
      panel.querySelector('h4').textContent = passes[i][0];
      panel.querySelector('p').textContent = passes[i][1];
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
