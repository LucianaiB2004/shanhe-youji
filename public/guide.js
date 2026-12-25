import { loadStyle } from './editor.js';

loadStyle('./guide.css');
const guide = document.createElement('dialog');
guide.id = 'guide';
guide.setAttribute('aria-labelledby', 'guideTitle');
guide.setAttribute('closedby', 'any');
guide.innerHTML = `
  <header>
    <h2 id="guideTitle">读图指南</h2>
    <button type="button" class="micro-pill" id="closeGuide" autofocus>关闭</button>
  </header>
  <div class="guide-body">
    <h3>跟着人物的足迹，<span>读懂课本里的故事。</span></h3>
    <p>读历史，我们问「发生了什么？」看地图，我们多问一句「为什么偏偏在这里？」在「知史识地」，你可以从刘备、苏轼的故事开始，也可以请 AI 把你喜欢的人物和故事整理成一堂自己的史地课。</p>
    <div class="guide-choices" role="group" aria-label="选一位人物试读">
      <button type="button">蜀汉纪 · 刘备</button>
      <button type="button">东坡志 · 苏轼</button>
    </div>
    <div class="guide-lesson">
      <figure>
        <img alt="">
        <figcaption><span></span><strong></strong></figcaption>
      </figure>
      <div class="guide-steps">
        <button data-tab="story"><b>读故事</b><span></span></button>
        <button data-tab="radar"><b>客流与周边</b><span></span></button>
        <button data-tab="depart"><b>去研学</b><span></span></button>
      </div>
    </div>
    <aside><strong>哪一站对后人的影响更深？</strong> 一条街很热闹，也许只是因为大家上班都要经过那里。再找一找，今天还有哪些地名、纪念馆或课文，讲着这个人的故事？选两站，说说你的理由。</aside>
    <section>
      <h4>为什么选高德？</h4>
      <p>假如你要带全班去东坡赤壁，只知道它在哪里，够吗？哪天人少，附近有没有公交站，从学校怎么走？高德千舆帮你比较往日的客流，高德地图帮你找到车站、规划路线。课堂上研究的那个点，出门时还能接着用。</p>
      <dl>
        <dt>高德地图</dt><dd>用高德 JS API 看江河与城市，切到卫星影像认地形。高德 Web 服务帮我们核对今天的参访点、周边设施和驾车路线。</dd>
        <dt>高德千舆</dt><dd>比较各站附近一天有多少人次经过、几点最忙、周围有哪些店。图上的颜色越暖，站点客流越高。这里展示的是报告统计期内的客流，包含路过的人。</dd>
        <dt>高德 Skill</dt><dd>高德「个人专属地图」Skill 教 AI 怎样查地点、排路线。我们参考这套做法，把课本里的古地名对应到今天能导航的参访点。</dd>
        <dt>高德 MCP</dt><dd>制作图册时，我们调用高德 MCP 专属地图接口，把每卷的参访点存成一张地图。打开「去研学」，用手机高德扫码，就能带着整卷出发。</dd>
      </dl>
    </section>
    <section class="guide-create">
      <h4>下一卷，想写谁？</h4>
      <p>可以写李白，也可以写自己。试着讲讲「我第一次离开家乡，去了哪里？」选两处公共地标，把回忆和「知史识地」自制的创作 Skill 交给 AI。核对它整理的时间和地点，导入生成的 JSON，就能在地图上重走这段路。</p>
      <button class="cta-gold" id="guideCreate">创作新卷 · Skill →</button>
    </section>
    <details><summary>读图操作与资料说明</summary>
      <p>点地图编号或年表切换站点。「按年代」可以看相隔几年，播放时可开关语音。读完故事试试随堂测。点左上角的山河印返回封面，稍后可续读。</p>
      <p>点插画或「赏画」打开图册，滑动或按左右键翻页，按 Esc 返回。地图需联网，连线仅示先后，古行用时按假设速度估算，插画为艺术演绎。</p>
      <p>两卷共 13 站、27 条文献引用、65 组周边检索和 11 段驾车路线。站点采用 GCJ-02 坐标。古地名与今天的参访点可能有距离，请留意各站说明，出发前核实开放情况。</p>
      <p>2026 高德空间智能开发者大赛 · V2 图师独立应用</p>
    </details>
  </div>`;
document.body.append(guide);

const examples = [
  {
    id: 'changban-208',
    question: '刘备为什么在长坂被追上？',
    story: '从襄阳往南找到当阳。一队人带着家人和行李步行，另一队骑着快马追赶。看看史书里两队人一天各走了多远。',
    radar: '今天的长坂和成都，哪一站附近更热闹？看看高德千舆的客流，再比一比两地周围的展馆和车站。',
    depart: '如果你住在当阳附近，和家人去长坂坡公园，找一处讲述三国故事的印记。'
  },
  {
    id: 'sushi-huangzhou-1082',
    question: '苏轼写的赤壁，就是周瑜打仗的地方吗？',
    story: '读到「人道是，三国周郎赤壁」，先在地图上找黄州。顺着长江看看，苏轼眼前的江岸和他想象中的战场在哪里？',
    radar: '把黄州的东坡赤壁和杭州的苏堤放在一起看。哪一站周末比工作日更热闹？你猜是什么吸引了大家？',
    depart: '如果你在黄冈，和家人去东坡赤壁。面向长江读一遍「大江东去」，看看你眼前的江水流向哪边。'
  }
];

const choices = [...guide.querySelectorAll('.guide-choices button')];
const steps = [...guide.querySelectorAll('[data-tab]')];
guide.querySelector('#closeGuide').onclick = () => guide.close();
guide.onclose = () => {
  if (new URLSearchParams(location.search).get('view') === 'guide') history.replaceState(null, '', location.pathname);
};

export function openGuide(chapters, visit, create) {
  function choose(example) {
    const volume = chapters.findIndex(c => c.events.some(e => e.id === example.id));
    const station = chapters[volume].events.findIndex(e => e.id === example.id);
    const event = chapters[volume].events[station];
    choices.forEach((btn, i) => btn.setAttribute('aria-pressed', String(examples[i] === example)));
    guide.querySelector('img').src = event.mediaUrl;
    guide.querySelector('figcaption span').textContent = event.ancientPlace + ' · ' + event.yearLabel;
    guide.querySelector('figcaption strong').textContent = example.question;
    for (const button of steps) {
      const tab = button.dataset.tab;
      button.querySelector('span').textContent = example[tab];
      button.onclick = () => {
        guide.close();
        visit(volume, station, tab);
      };
    }
  }
  choices.forEach((button, i) => button.onclick = () => choose(examples[i]));
  guide.querySelector('#guideCreate').onclick = () => {
    guide.close();
    create();
  };
  choose(examples[0]);
  guide.querySelector('details').open = false;
  guide.showModal();
  guide.scrollTop = 0;
}
