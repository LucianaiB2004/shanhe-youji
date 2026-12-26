import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyChapter } from '../public/stop-editor.js';
import { parseStory } from '../public/creator.js';

const { chapters } = JSON.parse(readFileSync(new URL('../public/data/chapters.json', import.meta.url)));
for (const chapter of chapters) {
  test('改写 ' + chapter.shortTitle + ' 保留题目、坐标与来源，原卷独立', () => {
    const draft = copyChapter(chapter);
    const copy = parseStory(JSON.stringify(draft), chapters);
    assert.notEqual(draft.id, copyChapter(chapter).id);
    assert.equal(copy.events.length, chapter.events.length);
    for (const [i, stop] of copy.events.entries()) {
      const original = chapter.events[i];
      assert.notEqual(stop.id, original.id);
      assert.ok(stop.historicalRecord);
      assert.ok(stop.inquiry);
      assert.deepEqual(stop.quiz, original.quiz);
      assert.deepEqual(stop.coordinates, original.coordinates);
      assert.notEqual(draft.events[i].coordinates, original.coordinates);
      assert.notEqual(draft.events[i].quiz.options, original.quiz.options);
    }
  });
}
