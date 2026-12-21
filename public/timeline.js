// Marks stay on their exact dates. Only the two rows of labels move to avoid collisions.
const pitch = 122;

export function railWidth(events, chronological) {
  const span = events.at(-1)?.year - events[0]?.year;
  return Math.max((events.length - 1) * pitch, chronological && span > 0 ? Math.min(1054, span * 17) : 0);
}

export function timelineStops(events, chronological, width) {
  const count = events.length;
  const first = events[0]?.year;
  const span = events.at(-1)?.year - first;
  const byYear = chronological && span > 0 && events.every(({ year }, i) =>
    Number.isFinite(year) && (!i || year >= events[i - 1].year));
  const marks = events.map(({ year }, i) => byYear ? (year - first) / span : count === 1 ? .5 : i / (count - 1));
  const labels = [];
  return marks.map((mark, i) => {
    const dot = mark * width;
    const next = marks[i + 2] * width;
    // Reserve space for the remaining labels in this row, then fit the current pair symmetrically.
    const left = (labels[i - 2] ?? -pitch) + pitch;
    const right = width - Math.floor((count - 1 - i) / 2) * pitch;
    const preferred = next - dot < pitch ? (dot + next - pitch) / 2 : dot;
    labels[i] = Math.min(right, Math.max(left, preferred));
    return { mark, shift: labels[i] - dot, gap: byYear && i ? dot - marks[i - 1] * width : 0 };
  });
}

export function travelMs(from, to, chronological, online) {
  const years = to.year - from.year;
  if (chronological && Number.isFinite(years)) return Math.min(4800, 1100 + 110 * Math.max(1, years));
  const km = to.legFromPrev?.straightKm || 320;
  return online ? Math.min(7200, Math.max(4600, Math.round(3500 + km * 4.2))) : 2800;
}

// A cancelled utterance can emit "end" or "error" after another has already started.
export function createNarrator(host, onStatus) {
  const synth = host.speechSynthesis;
  const available = !!synth && typeof host.SpeechSynthesisUtterance === 'function';
  let current, timer;

  function stop() {
    host.clearTimeout(timer);
    if (!current) return;
    current = null;
    synth.cancel();
    onStatus();
  }

  function read(text, next) {
    stop();
    if (!text || !available) {
      if (next) timer = host.setTimeout(next, 2200);
      return;
    }
    const utter = new host.SpeechSynthesisUtterance(text);
    current = utter;
    utter.lang = 'zh-CN';
    utter.rate = 0.98;
    const voices = synth.getVoices?.() || [];
    const voice = voices.find(v => /Yunxi|Kangkang|Xiaoxiao|Yaoyao|Huihui/i.test(v.name)) ||
      voices.find(v => /^zh[-_]CN/i.test(v.lang)) || voices.find(v => /^zh/i.test(v.lang));
    if (voice) utter.voice = voice;
    function finish() {
      if (current !== utter) return;
      host.clearTimeout(timer);
      current = null;
      onStatus();
      if (next) timer = host.setTimeout(next, 850);
    }
    utter.onend = utter.onerror = finish;
    onStatus();
    timer = host.setTimeout(() => {
      if (current !== utter) return;
      finish();
      synth.cancel();
    }, Math.max(7000, text.length * 320));
    try { synth.speak(utter); } catch { finish(); }
  }

  return { available, read, stop, get speaking() { return !!current; } };
}
