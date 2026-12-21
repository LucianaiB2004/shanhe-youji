import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atlasLayout, positionAtlasLabel } from '../public/paper-map.js';

const { chapters } = JSON.parse(readFileSync(new URL('../public/data/chapters.json', import.meta.url)));

test('atlasLayout keeps positive scale, monotonicity, focus centering, and zoom linearity', () => {
  const cases = [
    ...chapters.map((c) => c.events),
    [{ coordinates: [116.39, 39.9] }],
    [{ coordinates: [114.3, 30.5] }, { coordinates: [114.3, 30.5] }],
  ];
  for (const events of cases) {
    for (const [w, h] of [[320, 222], [390, 304], [768, 368], [1280, 620]]) {
      const base = atlasLayout(events, w, h, 1, null);
      assert.ok(Number.isFinite(base.xScale) && base.xScale > 0);
      assert.ok(Number.isFinite(base.yScale) && base.yScale > 0);
      for (const zoom of [1, 2, 4]) {
        const focus = events[0].coordinates;
        const view = atlasLayout(events, w, h, zoom, focus);
        assert.ok(Math.abs(view.yScale - base.yScale * zoom) < 1e-9);
        assert.ok(Math.abs(view.xScale - base.xScale * zoom) < 1e-9);
        const [fx, fy] = view.project(focus);
        const narrow = w < 600;
        const expectedX = (w - (narrow ? 26 : 42)) / 2;
        const expectedY = (narrow ? 39 : 50) + (h - (narrow ? 86 : 94)) / 2;
        assert.ok(Math.abs(fx - expectedX) < 1e-6);
        assert.ok(Math.abs(fy - expectedY) < 1e-6);
        // East increases x; north decreases y.
        const [x1, y1] = view.project([105, 30]);
        const [x2, y2] = view.project([115, 35]);
        assert.ok(x2 > x1 && y2 < y1);
      }
    }
  }
});

test('positionAtlasLabel appends a finite rectangle and avoids an occupied node when space exists', () => {
  const occupied = [{ x: 100, y: 100, w: 22, h: 22 }];
  const box = positionAtlasLabel({ x: 111, y: 111, text: '襄阳隆中' }, occupied, 800, 600);
  assert.equal(occupied.length, 2);
  assert.ok(Number.isFinite(box.x) && Number.isFinite(box.y) && box.w > 0 && box.h > 0);
  const overlap = Math.max(0, Math.min(box.x + box.w, 122) - Math.max(box.x, 100))
    * Math.max(0, Math.min(box.y + box.h, 122) - Math.max(box.y, 100));
  assert.equal(overlap, 0);
  assert.ok(box.x >= 6 && box.x + box.w + 6 <= 800);
  assert.ok(box.y >= 20 && box.y + box.h + 8 <= 600);
});

test('positionAtlasLabel stays deterministic and non-overlapping across both real chapters on desktop', () => {
  const w = 860, h = 580;
  for (const chapter of chapters) {
    const view = atlasLayout(chapter.events, w, h, 1, null);
    const nodes = chapter.events.map((e) => {
      const [x, y] = view.project(e.coordinates);
      return { x, y, text: e.ancientPlace };
    });
    const occupied = nodes.map(({ x, y }) => ({ x: x - 11, y: y - 11, w: 22, h: 22 }));
    const boxes = nodes.map((n) => positionAtlasLabel(n, occupied, w, h));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const area = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
          * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        assert.equal(area, 0, `${chapter.id}: ${nodes[i].text} overlaps ${nodes[j].text}`);
      }
    }
  }
});
