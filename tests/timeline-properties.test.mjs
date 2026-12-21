import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { railWidth, timelineStops, travelMs, createNarrator } from '../public/timeline.js';

const { chapters } = JSON.parse(readFileSync(new URL('../public/data/chapters.json', import.meta.url)));
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, `${x} ≠ ${y}`);

// Fixed seed keeps failing layouts replayable, including clustered years and ties.
function* samples() {
  for (const chapter of chapters) yield chapter.events;
  yield [];
  yield [{ year: 0 }];
  yield [{ year: 2 }, { year: 2 }, { year: 2 }];
  let seed = 207;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let n = 0; n < 512; n++) {
    let year = -400;
    yield Array.from({ length: 2 + next() % 32 }, () => ({ year: year += next() % (next() % 120 + 1) }));
  }
}

test('uniform and chronological marks keep their scale while label rows remain separated', () => {
  for (const events of samples()) {
    for (const chrono of [false, true]) {
      const min = railWidth(events, chrono);
      for (const width of [min, Math.max(720, min), min + 500]) {
        const stops = timelineStops(events, chrono, width);
        assert.equal(stops.length, events.length);
        const span = events.at(-1)?.year - events[0]?.year;
        const centers = stops.map(({ mark, shift }) => mark * width + shift);
        for (const [i, stop] of stops.entries()) {
          assert.ok(stop.mark >= 0 && stop.mark <= 1 && stop.gap >= 0);
          assert.ok(centers[i] >= -1e-8 && centers[i] <= width + 1e-8);
          const previous = i - (chrono ? 2 : 1);
          if (previous >= 0) assert.ok(centers[i] - centers[previous] >= 122 - 1e-8);
          if (!i) near(stop.mark, stops.length === 1 ? .5 : 0);
          else if (chrono && span) {
            const years = events[i].year - events[i - 1].year;
            near((stop.mark - stops[i - 1].mark) * span, years);
            near(stop.gap * span, years * width);
          } else near(stop.mark - stops[i - 1].mark, 1 / (stops.length - 1));
        }
      }
    }
  }
});

test('chronological playback depends on elapsed years even when filters skip stations', () => {
  for (const events of samples()) {
    const from = events[0];
    let last = 0;
    for (const to of events.slice(1)) {
      const duration = travelMs(from, to, true, false);
      assert.ok(duration >= 1210 && duration <= 4800 && duration >= last);
      if (last && duration < 4800 && to.year > from.year + 1) {
        assert.ok(duration > travelMs(from, { year: to.year - 1 }, true, false));
      }
      last = duration;
      assert.equal(duration, travelMs(from, { ...to, legFromPrev: { straightKm: 2000 } }, true, true));
      assert.equal(travelMs(from, to, false, false), 2800);
    }
  }
});

// Model browser event order without speaking or waiting in real time.
function fakeBrowser(mode) {
  const timers = new Set();
  const said = [];
  return {
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    fire() { for (const fn of [...timers]) { timers.delete(fn); fn(); } },
    SpeechSynthesisUtterance: class {},
    speechSynthesis: mode === 'absent' ? null : {
      speak(utter) {
        said.push(utter);
        if (mode === 'throw') throw new Error('Audio unavailable');
      },
      cancel() { if (mode === 'sync') said.at(-1).onerror(); },
    },
    said,
  };
}

test('mute, cancellation, late end/error and timeout must not skip a stop or block continuation', () => {
  for (const mode of ['absent', 'throw', 'sync', 'async']) {
    for (const muted of [true, false]) {
      for (const finish of ['onend', 'onerror', 'timeout', 'stop']) {
        const host = fakeBrowser(mode);
        const narrator = createNarrator(host, () => {});
        let arrivals = 0;
        narrator.read('上一站', () => assert.fail('stale arrival'));
        const stale = host.said.at(-1);
        narrator.read(muted ? '' : '本站', () => arrivals++);
        stale?.onend();
        stale?.onerror();
        assert.equal(narrator.speaking, !muted && ['sync', 'async'].includes(mode));
        if (finish === 'stop') narrator.stop();
        else if (finish !== 'timeout') host.said.at(-1)?.[finish]();
        host.fire();
        host.said.at(-1)?.onend();
        host.said.at(-1)?.onerror();
        host.fire();
        host.fire();
        assert.equal(narrator.speaking, false);
        assert.equal(arrivals, finish === 'stop' ? 0 : 1, [mode, muted, finish].join(' '));
      }
    }
  }
});
