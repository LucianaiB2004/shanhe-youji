import { loadStyle } from './editor.js';

loadStyle('./guide.css');
const guide = document.createElement('dialog');
guide.id = 'guide';
guide.setAttribute('aria-labelledby', 'guideTitle');
guide.setAttribute('closedby', 'any');
guide.innerHTML = `
  <header>
    <h2 id="guideTitle">读图指南</h2>
    <button type="button" id="closeGuide" autofocus>关闭</button>
  </header>
  <article>
    <h3>灵魂三问</h3>
    <ol>
      <li><span aria-hidden="true">一</span><div>背过「大江东去」，<wbr>你能在地图上找到那段江吗？</div></li>
      <li><span aria-hidden="true">二</span><div>一千年后，<wbr>江边还留着苏轼的哪些痕迹？</div></li>
      <li><span aria-hidden="true">三</span><div>把你走过的地方连起来，<wbr>会讲出一个怎样的故事？</div></li>
    </ol>
    <h3>把历史课和地理课放在同一张地图上</h3>
    <p>小时候，我们在语文书里读赤壁，在地理书里找长江。可苏轼站在江边时，这两页书原本就在一起。</p>
    <p>「知史识地」把历史和地理放回一张地图，让孩子带着问题去读课本。先跟刘备走到长坂，或陪苏轼看一看黄州的江水。等你也有了想讲的故事，就请 AI 帮你整理成一卷自己的地图。</p>
    <div class="guide-choices" role="group" aria-label="选一位人物试读">
      <button type="button">刘备 · 当阳长坂</button>
      <button type="button">苏轼 · 黄州赤鼻矶</button>
    </div>
    <p id="guidePrompt" aria-live="polite"></p>
    <nav aria-label="从这一站开始">
      <button data-tab="story">读故事</button>
      <button data-tab="radar">客流与周边</button>
      <button data-tab="depart">去研学</button>
    </nav>
    <h3>为什么选高德？</h3>
    <p>在地图上找到东坡赤壁，只回答了「在哪儿」。假如周末要带全班去，几点人少？附近有公交站吗？下了车，往哪儿走？</p>
    <p><strong>高德千舆</strong>让我们看到各站过去一段时间的客流高峰、来访人群和周边店铺。试着比较杭州的苏堤和黄州的东坡赤壁。经过的人多，也许只是因为上班顺路。要说苏轼在哪里留下的影响更深，还得看看谁在念他的诗，哪条路留着他的名字。</p>
    <p>我们参考<strong>高德个人专属地图 Skill</strong>查地点、排路线的方法，用高德 Web 服务核对今天的地址、车站和行车路线。高德 JS API 让你在图上看清山河，<strong>高德 MCP 专属地图接口</strong>把一卷的参访点放进手机地图。离得近，就点「去研学」，带着课本到江边读一遍。</p>
    <h3>下一卷，写谁？</h3>
    <p>两卷十三站只是开头。我们把编一卷故事的方法写成了创作 Skill。你可以请 AI 找出李白诗里的地名，也可以讲讲自己从老家到新学校的那一年。选两个地方，核对时间、地点和出处，把 AI 整理的 JSON 导入，就能在地图上重走这段路。</p>
    <button id="guideCreate">写自己的故事 →</button>
    <h3>以后，希望把这堂课带到每个人的家乡</h3>
    <p>我们想让孩子直接对着地图提问，让 AI 把回答和出处放在一起。再往后，老师可以把全班的走访笔记合成一张家乡地图，留给下一届同学接着写。</p>
    <p class="guide-end">也许有一天，你放学路上天天经过的那座桥，就成了别人读历史的第一站。</p>
    <details><summary>操作与资料说明</summary>
      <p>点地图编号或年表切换站点。选「按年代」看两站相隔几年。播放时可开关语音。点插画或「赏画」打开图册，按 Esc 返回。左上角的山河印可回封面续读。</p>
      <p>地图需要联网。连线仅示先后，古行用时按假设速度估算。插画为艺术演绎。热度颜色越暖，站点日均客流越高，统计包含过路人。出行前请核实开放情况。</p>
      <p>两卷共 27 条文献引用、65 组周边检索和 11 段驾车路线。站点采用 GCJ-02 坐标。今天的参访点与古址可能有距离，请留意各站说明。</p>
    </details>
  </article>`;
document.body.append(guide);

const examples = [
  ['changban-208', '刘备带着百姓和行李南下，曹军骑马追赶。从襄阳到当阳，刘备为什么没能甩开追兵？'],
  ['sushi-huangzhou-1082', '苏轼写下「人道是，三国周郎赤壁」。他眼前的江岸，就是周瑜打仗的地方吗？'],
];
const choices = [...guide.querySelectorAll('.guide-choices button')];
guide.querySelector('#closeGuide').onclick = () => guide.close();
guide.onclose = () => {
  if (new URLSearchParams(location.search).get('view') === 'guide') history.replaceState(null, '', location.pathname);
};

export function openGuide(chapters, visit, create) {
  function choose(index) {
    const [id, prompt] = examples[index];
    const volume = chapters.findIndex(c => c.events.some(e => e.id === id));
    const station = chapters[volume].events.findIndex(e => e.id === id);
    choices.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === index)));
    guide.querySelector('#guidePrompt').textContent = prompt;
    for (const button of guide.querySelectorAll('[data-tab]')) {
      button.onclick = () => {
        guide.close();
        visit(volume, station, button.dataset.tab);
      };
    }
  }
  choices.forEach((button, i) => button.onclick = () => choose(i));
  guide.querySelector('#guideCreate').onclick = () => {
    guide.close();
    create();
  };
  choose(1);
  guide.querySelector('details').open = false;
  guide.showModal();
  guide.scrollTop = 0;
}
