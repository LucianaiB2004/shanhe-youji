import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { labelShifts } from '../public/online-map.js';

const { chapters } = JSON.parse(readFileSync(new URL('../public/data/chapters.json', import.meta.url), 'utf8'));

test('紧凑视图避让只偏移发生碰撞的编号，不修改锚点', () => {
  const points = [[20, 0], [15, 0], [21, 35], [80, 0]].map(Object.freeze);
  const offsets = labelShifts(Object.freeze(points));
  assert.equal(offsets[2], 0);
  assert.equal(offsets[3], 0);
  assert.ok(offsets[0] > 0 && offsets[1] < 0);
  assert.ok(points[0][0] + offsets[0] - points[1][0] - offsets[1] >= 26);
  const chain = labelShifts([[20, 0], [15, 0], [52, 0]]);
  assert.ok(52 + chain[2] - 20 - chain[0] >= 26);
  assert.ok(20 + chain[0] - 15 - chain[1] >= 26);
  assert.deepEqual(labelShifts([]), []);
  assert.deepEqual(labelShifts([[15, 27]]), [0]);
});

test('按两卷实际坐标投影，紧凑视图下直径 24px 的编号保持可点间隔', () => {
  for (const chapter of chapters) {
    for (let zoom = 3; zoom <= 7.5; zoom += 0.125) {
      const scale = 256 * 2 ** zoom / 360;
      const points = chapter.events.map(({ coordinates: [lng, lat] }) => [
        scale * lng, -scale * 180 / Math.PI * Math.asinh(Math.tan(lat * Math.PI / 180)),
      ]);
      const shifts = labelShifts(points);
      points.forEach(([x, y], i) => {
        for (let j = 0; j < i; j++) {
          const gap = Math.hypot(points[j][0] + shifts[j] - x - shifts[i], points[j][1] - y);
          assert.ok(gap >= 25, [chapter.id, zoom, i, j, gap].join(' '));
        }
      });
    }
  }
});
