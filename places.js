// AMap URI Web uses GCJ-02 longitude first. Never infer an origin from a previous stop.
export const encode = value => encodeURIComponent(value.toWellFormed?.() ?? value);
const base = 'https://uri.amap.com/';
const query = '&src=geo-history-ai&coordinate=gaode';
const point = e => e.coordinates.join(',') + ',' + encode(e.resolvedPoi.name);

export function marker(place) {
  return base + 'marker?position=' + place.coordinates.join(',') + '&name=' +
    encode(place.resolvedPoi?.name || place.name) + query + '&callnative=0';
}

export function route(to, from) {
  return base + 'navigation?to=' + point(to) + (from ? '&from=' + point(from) : '') +
    '&mode=car' + query + '&callnative=1';
}

export function around([lng, lat], keyword) {
  return 'https://www.amap.com/ssr/embed/search?keyword=' + encode(keyword) +
    '&lng=' + lng + '&lat=' + lat + '&radius=1000';
}
