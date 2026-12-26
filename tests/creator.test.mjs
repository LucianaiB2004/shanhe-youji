import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseStory } from '../public/creator.js';
import { timelineStops } from '../public/timeline.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const template = read('public/data/story-template.json');
const parse = obj => parseStory(JSON.stringify(obj));

test('创作模板可直接阅读，原文、地点和阶段完整，未提供的数据保持空缺', () => {
  const draft = JSON.parse(template);
  const chapter = parseStory(template);
  assert.equal(chapter.id, 'custom-river-notebook');
  assert.equal(chapter.custom, true);
  assert.equal(chapter.shortTitle, '沿江见闻 · 小禾');
  assert.equal(chapter.protagonist.name, draft.name);
  assert.equal(chapter.events.length, 3);
  assert.equal(chapter.personalStudyMap, null);
  for (const [i, item] of chapter.events.entries()) {
    const src = draft.events[i];
    assert.equal(item.custom, true);
    assert.ok(item.id.startsWith(chapter.id + '.' + src.id + '.auto-'));
    assert.equal(item.id, parseStory(template).events[i].id);
    assert.ok(!item.id.includes(String(src.coordinates[0])));
    assert.equal(item.geoThesis, src.story);
    assert.equal(item.historicalRecord, src.source);
    assert.equal(item.phase, src.phase);
    assert.deepEqual(item.coordinates, src.coordinates);
    assert.equal(item.resolvedPoi.name, src.place);
    assert.equal(item.spatialInsight.poiCounts, null);
    assert.equal(item.spatialInsight.qianyuMetrics, null);
    assert.equal(item.legFromPrev, null);
    assert.deepEqual(item.quiz, src.quiz ?? null);
    assert.equal(item.inquiry, src.inquiry);
    assert.equal(item.liveWeather, null);
    assert.equal(item.mediaUrl, null);
  }
});

test('最小人物卷可跨纪年和同年，稳定标识不随正文或其他站点改动', () => {
  const input = { name: '行者', title: '示例', events: [
    { year: -1, place: '甲', coordinates: [100, 30], story: '甲地旧事' },
    { year: 1, place: '乙', coordinates: [101, 30], story: '乙地旧事' },
  ] };
  const before = parse(input);
  assert.equal(before.events[0].yearLabel, '公元前 1 年');
  assert.equal(before.events[0].timelineLabel, '前1');
  assert.equal(before.events[1].yearLabel, '1 年');
  assert.equal(before.events[1].historicalRecord, '');
  const stops = timelineStops(before.events, true, 122);
  assert.equal(stops[1].gap, 122);
  assert.equal(before.events[1].year - before.events[0].year, 1);
  input.events[1].story += '，附记';
  input.events.splice(1, 0, { ...input.events[1], place: '丙' });
  const after = parse(input);
  assert.equal(before.id, after.id);
  assert.equal(before.events[1].id, after.events[2].id);
  assert.equal(new Set(after.events.map(e => e.id)).size, 3);
  assert.deepEqual(parseStory('\uFEFF\u0060\u0060\u0060json\n' + template + '\n\u0060\u0060\u0060'), parseStory(template));
});

test('同年同地可用显式编号分开记录，满 16 站仍可定位，遇到重复编号报错', () => {
  const events = Array.from({ length: 16 }, (_, n) => ({
    id: 'note-' + n, year: 2020, place: '公园', coordinates: [101, 31], story: '第 ' + (n + 1) + ' 次观察',
  }));
  const draft = { name: '观鸟人', title: '四季', events };
  const chapter = parse(draft);
  assert.equal(chapter.events.length, 16);
  assert.equal(new Set(chapter.events.map(item => item.id)).size, 16);
  assert.equal(chapter.events.at(-1).title, '公园');
  assert.equal(chapter.events.at(-1).geoThesis, '第 16 次观察');
  delete events[0].id;
  delete events[15].id;
  assert.throws(() => parse(draft), /第 16 站.*id 重复/);
});

test('创作导入按站点报告时间、坐标、编号和内容错误，拒绝外来资源字段', () => {
  const draft = JSON.parse(template);
  const update = patch => parse({ ...draft, events: [draft.events[0], { ...draft.events[1], ...patch }] });
  assert.throws(() => parseStory(''), /JSON/);
  assert.throws(() => parseStory('{\n"name":}'), /JSON/);
  assert.throws(() => parse(null), /对象/);
  assert.throws(() => parse({ ...draft, events: [] }), /2.*16/);
  assert.throws(() => parse({ ...draft, events: Array(17).fill(draft.events[0]) }), /2.*16/);
  assert.throws(() => parse({ ...draft, name: '' }), /name/);
  assert.throws(() => parse({ ...draft, id: '../item' }), /id/);
  assert.throws(() => parse({ ...draft, ['__proto__']: { x: 1 } }), /字段/);
  for (const patch of [
    { year: 0 }, { year: 2000 }, { year: 2014.5 }, { year: '2018' },
    { coordinates: [30, 110] }, { coordinates: [110] }, { coordinates: ['110', 30] },
    { coordinates: [110, null] }, { coordinates: [0, 0] },
    { source: '<img src=x>' }, { place: '\uD800' }, { phase: 'ALL' },
    { story: ' ' }, { story: 5 }, { story: 'a'.repeat(5001) },
    { id: draft.events[0].id }, { mediaUrl: 'https://example.org/image' },
    { sources: [{ url: 'javascript:alert(1)' }] }, { liveWeather: { temperatureC: 10 } },
  ]) assert.throws(() => update(patch), /第 2 站/);
});

test('网页下载版与项目 Skill 一致，技能内示例也可直接导入', () => {
  const skill = read('.agents/skills/story-atlas/SKILL.md').replaceAll('\r\n', '\n');
  assert.equal(read('public/skills/story-atlas/SKILL.md').replaceAll('\r\n', '\n'), skill);
  const examples = Array.from(skill.matchAll(/\x60{3}json\n([\s\S]+?)\n\x60{3}/g));
  assert.ok(examples.length);
  for (const [, json] of examples) assert.ok(parseStory(json).events.length >= 2);
});

test('换址隔离自建卷报告，坐标完全相同时才提供随书周边', () => {
  const draft = JSON.parse(template);
  const chapters = JSON.parse(read('public/data/chapters.json')).chapters;
  const preview = () => parseStory(JSON.stringify(draft), chapters).events;
  const [first] = preview();
  assert.equal(first.referenceId, 'baidi-223');
  assert.ok(first.spatialInsight.topNearbyPois.length > 0);
  draft.events[0].coordinates = draft.events[1].coordinates;
  assert.throws(preview, /坐标对应/);
  draft.events[0].coordinates = [109.57, 31.04];
  assert.notEqual(preview()[0].id, first.id);
  assert.equal(preview()[0].spatialInsight.poiCounts, null);
  assert.equal(preview()[0].referenceId, undefined);
});

test('创作卷题目须有三个不同选项、合法序号和纯文本解析', () => {
  const draft = JSON.parse(template);
  for (const patch of [{ answerIndex: 3 }, { answerIndex: '1' }, { options: ['甲', '乙'] },
    { options: ['甲', ' 甲', '丙'] }, { question: '' }, { explanation: '<img>' }, { solved: true }]) {
    draft.events[0].quiz = { ...draft.events[1].quiz, ...patch };
    assert.throws(() => parse(draft), /第 1 站/);
  }
});
