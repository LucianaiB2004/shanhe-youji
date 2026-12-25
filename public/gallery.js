// All pictures share one viewer. Paging never changes the reader until the reader asks to jump.
const dialog = document.createElement('dialog');
dialog.id = 'gallery';
dialog.setAttribute('aria-labelledby', 'artTitle');
dialog.innerHTML = `
  <header>
    <span><img src="./assets/brand/seal-96.webp" width="32" height="32" alt="">山河有迹</span>
    <span id="artCounter"></span>
    <button id="artClose" autofocus>关闭 ×</button>
  </header>
  <div id="artFrame"></div>
  <footer>
    <button id="artPrev" aria-label="上一幅">←</button>
    <div aria-live="polite" aria-atomic="true">
      <small id="artPlace"></small>
      <h2 id="artTitle"></h2>
    </div>
    <button id="artNext" aria-label="下一幅">→</button>
  </footer>
  <button id="artRead"></button>`;
document.body.append(dialog);

const find = (id) => dialog.querySelector('#' + id);
const frame = find('artFrame');
let pages, index, read, pending;

function turn(to) {
  index = Math.max(0, Math.min(pages.length - 1, to));
  const page = pages[index];
  find('artTitle').textContent = page.title;
  find('artPlace').textContent = page.place;
  find('artCounter').textContent = String(index + 1).padStart(2, '0') + ' / ' + pages.length;
  find('artPrev').disabled = index === 0;
  find('artNext').disabled = index === pages.length - 1;
  find('artRead').textContent = index ? '读这一站  →' : '返回选卷';

  const img = new Image();
  pending = img;
  frame.setAttribute('aria-busy', 'true');
  if (!frame.querySelector('img')) frame.textContent = '正在展开画卷…';
  img.alt = page.title;
  img.onload = async () => {
    await img.decode().catch(() => {});
    if (pending !== img) return;
    frame.style.setProperty('--art-backdrop', 'url("' + img.src + '")');
    frame.replaceChildren(img);
    frame.removeAttribute('aria-busy');
  };
  img.onerror = () => {
    if (pending !== img) return;
    frame.removeAttribute('aria-busy');
    const retry = document.createElement('button');
    retry.textContent = '画面加载失败，点击重试';
    retry.onclick = () => turn(index);
    frame.replaceChildren(retry);
  };
  img.src = page.src;
}

find('artClose').onclick = () => dialog.close();
find('artPrev').onclick = () => turn(index - 1);
find('artNext').onclick = () => turn(index + 1);
find('artRead').onclick = () => {
  const page = pages[index];
  dialog.close();
  read(page.chapter, page.station);
};
dialog.onkeydown = (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const targets = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: pages.length - 1 };
  if (Object.hasOwn(targets, e.key)) {
    e.preventDefault();
    turn(targets[e.key]);
  }
};
let swipe;
frame.onpointerdown = (e) => {
  swipe = e.isPrimary && e.target.tagName !== 'BUTTON' ? e : null;
  if (swipe) frame.setPointerCapture(e.pointerId);
};
frame.onpointercancel = () => { swipe = null; };
frame.onpointerup = (e) => {
  if (swipe?.pointerId !== e.pointerId) return;
  const dx = e.clientX - swipe.clientX;
  if (Math.abs(dx) > Math.max(44, Math.abs(e.clientY - swipe.clientY))) turn(index - Math.sign(dx));
  swipe = null;
};

export function showGallery(chapters, current, onRead) {
  read = onRead;
  pages = [{ title: '山河有迹', place: '扉页 · 青绿山水', src: document.querySelector('.overture__scroll img').src }];
  for (const [chapter, volume] of chapters.entries()) {
    for (const [station, e] of volume.events.entries()) {
      pages.push({ chapter, station, id: e.id, src: e.mediaUrl, title: e.title,
        place: [volume.protagonist.name, e.year + ' 年', e.ancientPlace].join(' · ') });
    }
  }
  turn(pages.findIndex((page) => page.id === current));
  if (!dialog.open) dialog.showModal();
}
