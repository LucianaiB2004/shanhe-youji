import { encode, marker, route } from './places.js';
import { loadStyle } from './editor.js';

loadStyle('./travel.css');
const byId = id => document.getElementById(id);
const mobile = /Android|iPhone|iPad|iPod|HarmonyOS/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function web(url, label, cls) {
  const a = element('a', label, cls);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function qr(src, alt, size) {
  const img = new Image(size, size);
  img.src = src;
  img.alt = alt;
  img.onerror = () => img.replaceWith(element('span', '二维码暂时不可用，请使用下方链接。'));
  return img;
}

const dialog = element('dialog');
dialog.id = 'tripDialog';
dialog.setAttribute('aria-labelledby', 'tripTitle');
dialog.setAttribute('closedby', 'any');
document.body.append(dialog);

function showTrip(title, url, code, body) {
  const heading = element('h2', title);
  heading.id = 'tripTitle';
  const close = element('button', '关闭');
  close.onclick = () => dialog.close();
  const header = element('header');
  header.append(heading, close);
  dialog.replaceChildren(header);
  if (mobile) {
    const launch = element('a', '用高德地图 App 打开 →', 'cta-gold');
    launch.href = url;
    dialog.append(launch);
  }
  if (!mobile && code) dialog.append(qr(code, title + '二维码', 208));
  dialog.append(...body);
  dialog.showModal();
  dialog.scrollTop = 0;
  // Keep the fallback on screen if the browser blocks the handoff.
  if (mobile) {
    try { location.href = url; } catch { dialog.querySelector('a').focus(); }
  }
}

function action(label, callback, cls = 'dispatch-tile') {
  const button = element('button', label, cls);
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = callback;
  return button;
}

let activeVolume;
function renderVolume(chapter) {
  if (activeVolume === chapter) return;
  activeVolume = chapter;
  const card = byId('departQrCard');
  const map = chapter.personalStudyMap;
  card.replaceChildren();
  if (!map?.schemaUri) {
    card.textContent = '本卷暂无专属地图，请使用单站导航。';
    return;
  }
  const open = () => {
    const stops = element('div', null, 'poi-list');
    chapter.events.forEach((event, i) => {
      stops.append(web(marker(event), (i + 1) + '　' + event.resolvedPoi.name, 'poi-item'));
    });
    showTrip(chapter.shortTitle + ' · 全卷路线', map.schemaUri, map.qrCodeImageUrl, [
      element('p', (mobile ? '' : '用高德地图扫码打开整卷。') + '也可以逐站打开高德网页版。'), stops,
    ]);
  };
  const picture = action('', open, 'qr-holo-box');
  picture.append(qr(map.qrCodeImageUrl, chapter.shortTitle + '高德专属研学路线二维码', 116));
  const info = element('div');
  info.append(element('p', '手机高德扫码，带走 ' + map.pointCount + ' 个参访点。', 'method-note'),
    action('打开全卷路线 →', open, 'cta-gold'));
  card.append(picture, info);
}

export function renderDeparture(chapter, event) {
  const poi = event.resolvedPoi;
  const [lng, lat] = event.coordinates;
  const address = [...new Set([poi.province, poi.city, poi.district, poi.address].filter(Boolean))].join(' ') ||
    event.coordinates.join(', ');
  const url = marker(event);
  byId('visitPlace').replaceChildren(web(url, poi.name));
  byId('visitAddress').replaceChildren(web(url, address));
  const taxi = 'amapuri://drive/takeTaxi?sourceApplication=geo_history_ai&dlon=' + lng +
    '&dlat=' + lat + '&dname=' + encode(poi.name).replaceAll("'", '%27');
  const code = chapter.custom ? null : './assets/qr/taxi-' + event.id + '.svg';
  const openTaxi = () => {
    const copy = element('button', '复制目的地', 'cta-gold');
    const destination = poi.name + '　' + address;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(destination);
        copy.textContent = '已复制，可在高德打车粘贴';
      } catch {
        copy.replaceWith(element('p', '请长按或选中上方目的地文字复制。'));
      }
    };
    showTrip('高德打车', taxi, code, [
      element('strong', destination),
      element('p', (code && !mobile ? '用手机高德扫码，' : '') + '在 App 内选择上车点并确认行程。未打开时，可复制目的地到高德打车。'),
      copy, web(url, '在高德网页查看目的地 →'),
    ]);
  };
  byId('dispatchActionGrid').replaceChildren(
    web(route(event), '高德导航 · 规划到这里的路线 →', 'dispatch-tile'),
    action('高德打车 · ' + (mobile ? '打开 App' : code ? '手机扫码' : '复制目的地') + ' →', openTaxi),
    web(url, '高德地图 · 查看本站位置 →', 'dispatch-tile')
  );
  renderVolume(chapter);
}
