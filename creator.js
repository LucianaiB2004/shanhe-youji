// Convert only the documented author fields. Never accept a reader chapter
// verbatim: image URLs, links, measured data and quiz state are app-owned.
const chapterKeys = ['name', 'title', 'id', 'intro', 'events'];
const eventKeys = ['id', 'year', 'place', 'coordinates', 'story', 'city', 'phase', 'title', 'source', 'inquiry', 'quiz'];

function checkFields(value, keys, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(where + '需要 JSON 对象');
  }
  const extra = Object.keys(value).find(key => !keys.includes(key));
  if (extra !== undefined) {
    throw new Error(where + '含有未支持的字段，请只保留 ' + keys.join('、'));
  }
}

function text(value, label, limit, fallback) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' 需要非空文字');
  const trimmed = value.trim().replace(/\r\n?/g, '\n');
  if (/[<>\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(trimmed)) {
    throw new Error(label + ' 请使用纯文本，去掉尖括号或异常字符');
  }
  if ([...trimmed].length > limit) throw new Error(label + ' 请缩短至 ' + limit + ' 字以内');
  return trimmed;
}

// Keep keys stable across prose edits and station insertions. Authors can
// supply an explicit id to preserve identity when renaming a place or person.
function keyFor(id, values, where) {
  if (id !== undefined) {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)) {
      throw new Error(where + 'id 须以小写字母或数字开头，仅用小写字母、数字、短横线和下划线，最多 40 位');
    }
    return id;
  }
  let code = 2166136261;
  for (const char of JSON.stringify(values)) code = Math.imul(code ^ char.codePointAt(0), 16777619);
  return 'auto-' + (code >>> 0).toString(36);
}

function checkPoint(point, where) {
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) {
    throw new Error(where + 'coordinates 须为两个数字组成的数组 [经度, 纬度]');
  }
  const [lng, lat] = point;
  // Same bounds as the existing GCJ-02 reader. Ask for a correction instead of
  // guessing reversed coordinates or silently changing a personal itinerary.
  if (lng < 73.3 || lng > 135.2 || lat < 3.8 || lat > 53.7) {
    throw new Error(where + 'coordinates 超出图册范围，请核对 GCJ-02 坐标，经度在前、纬度在后');
  }
}

function readQuiz(quiz, where) {
  if (quiz === undefined) return null;
  checkFields(quiz, ['question', 'options', 'answerIndex', 'explanation'], where + 'quiz');
  if (!Array.isArray(quiz.options) || quiz.options.length !== 3 ||
      ![0, 1, 2].includes(quiz.answerIndex)) {
    throw new Error(where + 'quiz 需提供三个选项，answerIndex 依次为 0、1 或 2');
  }
  const options = quiz.options.map(opt => text(opt, where + '选项', 120));
  if (new Set(options).size !== 3) throw new Error(where + '选项重复');
  return {
    question: text(quiz.question, where + '题目', 200),
    options, answerIndex: quiz.answerIndex,
    explanation: text(quiz.explanation, where + '解析', 500),
  };
}

export function parseStory(input, published = []) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('请粘贴人物卷 JSON');
  if (input.length > 256000) throw new Error('人物卷过长，请精简后导入');
  const json = input.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1');
  let draft;
  try {
    draft = JSON.parse(json);
  } catch (err) {
    const pos = err.message.match(/position (\d+)/)?.[1];
    const line = pos ? '第 ' + json.slice(0, Number(pos)).split('\n').length + ' 行附近' : '';
    throw new Error('JSON ' + line + '格式有误，请核对双引号、逗号和括号');
  }
  checkFields(draft, chapterKeys, '人物卷');
  const name = text(draft.name, '人物名 name', 24);
  const title = text(draft.title, '卷名 title', 40);
  const id = 'custom-' + keyFor(draft.id, [name, title], '人物卷');
  const intro = text(draft.intro, '导读 intro', 1000, '');
  if (!Array.isArray(draft.events) || draft.events.length < 2 || draft.events.length > 16) {
    throw new Error('events 需要包含 2 至 16 站');
  }

  const references = published.flatMap(c => c.events);
  const ids = new Set();
  const events = draft.events.map((entry, i) => {
    const where = '第 ' + (i + 1) + ' 站的 ';
    checkFields(entry, eventKeys, where);
    const { year, coordinates } = entry;
    if (!Number.isInteger(year) || year === 0 || Math.abs(year) > 9999) {
      throw new Error(where + 'year 应为非零整数，公元前年份用负数，最多四位');
    }
    if (i && year < draft.events[i - 1].year) throw new Error(where + 'year 早于上一站，请按时间先后排列');
    checkPoint(coordinates, where);
    const place = text(entry.place, where + 'place', 32);
    const city = text(entry.city, where + 'city', 32, '');
    const phase = text(entry.phase, where + 'phase', 16, '足迹');
    if (phase === 'ALL') throw new Error(where + 'phase 请换个名称，ALL 已用作全卷筛选');
    const stationId = id + '.' + keyFor(entry.id, [year, place, coordinates], where);
    if (ids.has(stationId)) throw new Error(where + 'id 重复，请为同年同地点的不同事件分别指定 id');
    ids.add(stationId);
    // Only packaged coordinates can supply measured data. Never use a name alone.
    const match = references.find(item => item.coordinates.every((x, j) => x === coordinates[j]));
    if (match && references.some(item => item !== match &&
        [item.ancientPlace, item.mapLabel, item.resolvedPoi.name, item.resolvedPoi.name.replace(/历史文化旅游区$/, '')].includes(place))) {
      throw new Error(where + '坐标对应' + match.resolvedPoi.name + '，请核对地点和经纬度');
    }
    return {
      custom: true, id: stationId + '.' + keyFor(undefined, coordinates, where), phase, coordinates,
      referenceId: match?.id,
      inquiry: text(entry.inquiry, where + '古今探究', 300, ''),
      // The timeline subtracts consecutive years. There is no year zero in the input.
      year: year < 0 ? year + 1 : year,
      yearLabel: year < 0 ? '公元前 ' + -year + ' 年' : year + ' 年',
      timelineLabel: year < 0 ? '前' + -year : String(year),
      ancientPlace: place, mapLabel: place, resolvedPoi: match?.resolvedPoi ?? { name: place, city },
      title: text(entry.title, where + 'title', 72, place),
      geoThesis: text(entry.story, where + 'story', 5000),
      historicalRecord: text(entry.source, where + 'source', 500, ''),
      confidence: 'custom', sources: [], quiz: readQuiz(entry.quiz, where), mediaUrl: null,
      liveWeather: null, legFromPrev: null,
      spatialInsight: match?.spatialInsight ?? { poiCounts: null, topNearbyPois: [], qianyuMetrics: null, qianyuEnriched: false },
    };
  });

  return {
    id, custom: true, title, shortTitle: title + ' · ' + name, protagonist: { name },
    eraSpan: events[0].yearLabel + ' 至 ' + events.at(-1).yearLabel,
    editorialLead: intro, textbookRefs: [], personalStudyMap: null, events,
  };
}
