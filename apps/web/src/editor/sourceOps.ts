import {
  DUR2BEAT,
  MAJOR_INTERVALS,
  NOTE2MIDI,
  lex,
  tokenBeats,
  type NoteToken,
  type RestToken,
  type ScoreToken,
} from "@midide/core";

/**
 * 琴键瀑布 → 源码的编辑抽象。
 * 源码是唯一事实:所有可视化手势都折算成文本编辑(经 CodeMirror 派发,可撤销),
 * 再由重编译驱动 IR/瀑布/KTV 更新。
 */
export interface SourceEdit {
  /** 1 起始行,0 起始列 */
  from: { line: number; col: number };
  /** 省略 = 纯插入 */
  to?: { line: number; col: number };
  insert: string;
}

/** 不经 CodeMirror 直接把编辑应用到文本(编辑器折叠时的兜底,不进 undo 历史) */
export function applyEditsToSource(source: string, edits: SourceEdit[]): string {
  const starts: number[] = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") starts.push(i + 1);
  const off = (p: { line: number; col: number }) => {
    const base = starts[Math.min(Math.max(p.line, 1), starts.length) - 1];
    return Math.min(base + p.col, source.length);
  };
  const resolved = edits
    .map((e) => ({ from: off(e.from), to: e.to ? off(e.to) : off(e.from), insert: e.insert }))
    .sort((a, b) => b.from - a.from);
  let out = source;
  for (const e of resolved) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

// ── 元数据:追加伴奏模式 ────────────────────────────────

/** #CHORD_PATTERN 追加一个模式(无此行则在文件头补一行) */
export function addPatternToMeta(source: string, name: string): SourceEdit | null {
  const { tokens } = lex(source);
  let lastHeaderMetaLine = 0;
  for (const tok of tokens) {
    if (tok.type === "note" || tok.type === "rest" || tok.type === "chord" || tok.type === "barline" || tok.type === "patternSwitch") {
      break;
    }
    if (tok.type !== "meta") continue;
    lastHeaderMetaLine = tok.span.line;
    if (tok.key === "CHORD_PATTERN") {
      const patterns = tok.value.split(",").map((s) => s.trim()).filter(Boolean);
      if (patterns.includes(name)) return null;
      patterns.push(name);
      return {
        from: { line: tok.span.line, col: tok.span.colStart },
        to: { line: tok.span.line, col: tok.span.colEnd },
        insert: `#CHORD_PATTERN=${patterns.join(",")}`,
      };
    }
  }
  const line = lastHeaderMetaLine > 0 ? lastHeaderMetaLine + 1 : 1;
  return { from: { line, col: 0 }, insert: `#CHORD_PATTERN=${name}\n` };
}

// ── 小节遍历(镜像 compile 的拍点核算) ──────────────────

interface MeasureWalkHit {
  /** 该 token 起始时的小节号/绝对拍 */
  measureIndex: number;
  beat: number;
  token: ScoreToken;
}

function metaOf(tokens: ScoreToken[]): { unitBeats: number; beatsPerMeasure: number; key: string; transpose: number; initialPatterns: string[] } {
  const raw: Record<string, string> = {};
  let musicStarted = false;
  for (const tok of tokens) {
    if (tok.type === "note" || tok.type === "rest" || tok.type === "chord" || tok.type === "barline" || tok.type === "patternSwitch") musicStarted = true;
    if (tok.type === "meta" && !musicStarted && !(tok.key in raw)) raw[tok.key] = tok.value;
  }
  const unitBeats = DUR2BEAT[(raw["UNIT"] ?? "q").toLowerCase()] ?? 1;
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec((raw["TIME"] ?? "4/4").trim());
  const beatsPerMeasure = m ? (Number(m[1]) * 4) / Number(m[2]) : 4;
  const key = (raw["KEY"] ?? "C").trim();
  const transpose = Number.isFinite(Number(raw["TRANSPOSE"])) && raw["TRANSPOSE"] ? Number(raw["TRANSPOSE"]) : 0;
  const initialPatterns = (raw["CHORD_PATTERN"] ?? "block").split(",").map((s) => s.trim()).filter(Boolean);
  return { unitBeats, beatsPerMeasure, key, transpose, initialPatterns };
}

/** 顺序遍历所有 token,产出每个 token 的小节号与绝对拍(与 compile 同规则:小节不足自动补齐) */
function walkTokens(tokens: ScoreToken[], unitBeats: number, beatsPerMeasure: number): MeasureWalkHit[] {
  const hits: MeasureWalkHit[] = [];
  let beat = 0;
  let measureIndex = 1;
  let measureStart = 0;
  let written = 0;
  for (const tok of tokens) {
    hits.push({ measureIndex, beat, token: tok });
    if (tok.type === "barline") {
      if (beatsPerMeasure - written > 1e-6) beat = measureStart + beatsPerMeasure;
      measureIndex += 1;
      measureStart = beat;
      written = 0;
    } else if (tok.type === "note" || tok.type === "rest") {
      const b = tokenBeats(tok.duration, tok.dots, unitBeats);
      beat += b;
      written += b;
    }
  }
  return hits;
}

// ── 临时乐器(小节起点伴奏切换) ─────────────────────────

/** 某小节起点生效的伴奏集(用于右键菜单预填) */
export function activePatternsAtMeasure(source: string, measureIndex: number): string[] {
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const hits = walkTokens(tokens, meta.unitBeats, meta.beatsPerMeasure);
  let active = [...meta.initialPatterns];
  let sawMusic = false;
  for (const h of hits) {
    const isMusic = h.token.type === "note" || h.token.type === "rest" || h.token.type === "chord";
    if (isMusic && h.measureIndex >= measureIndex) break;
    if (h.token.type === "patternSwitch") active = [...h.token.patterns];
    // 乐中 #CHORD_PATTERN= 行与 compile 同语义
    if (h.token.type === "meta" && h.token.key === "CHORD_PATTERN" && sawMusic) {
      active = h.token.value.split(",").map((s) => s.trim()).filter(Boolean);
    }
    if (isMusic || h.token.type === "barline" || h.token.type === "patternSwitch") sawMusic = true;
  }
  return active;
}

/** 在指定小节起点插入/替换 <CHORD_PATTERN:...>(临时乐器切换) */
export function insertPatternSwitchAtMeasure(
  source: string,
  measureIndex: number,
  patterns: string[],
): SourceEdit | null {
  if (patterns.length === 0) return null;
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const hits = walkTokens(tokens, meta.unitBeats, meta.beatsPerMeasure);
  const text = `<CHORD_PATTERN:${patterns.join(",")}>`;

  let firstMusic: MeasureWalkHit | null = null;
  let existingSwitch: MeasureWalkHit | null = null;
  for (const h of hits) {
    if (h.measureIndex < measureIndex) continue;
    if (h.measureIndex > measureIndex) break;
    if (h.token.type === "patternSwitch" && !firstMusic) {
      existingSwitch = h;
      continue;
    }
    if (h.token.type === "note" || h.token.type === "rest" || h.token.type === "chord") {
      firstMusic = h;
      break;
    }
  }

  if (existingSwitch) {
    const s = existingSwitch.token.span;
    return {
      from: { line: s.line, col: s.colStart },
      to: { line: s.line, col: s.colEnd },
      insert: text,
    };
  }
  if (firstMusic) {
    const s = firstMusic.token.span;
    return { from: { line: s.line, col: s.colStart }, insert: `${text} ` };
  }
  return null;
}

// ── 录入 grid:按拍读写和弦记号 ─────────────────────────

const BEAT_EPS = 1e-3;

/**
 * 在指定拍写入/替换和弦记号(录入 grid 的写格)。
 * - 该拍已有和弦 → 原地替换
 * - 否则插到覆盖该拍的节奏 token 前(和弦从那个 token 起生效)
 * - 超出曲尾 → null
 */
export function setChordAtBeat(source: string, beat: number, symbol: string): SourceEdit | null {
  if (!symbol.trim()) return clearChordAtBeat(source, beat);
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const hits = walkTokens(tokens, meta.unitBeats, meta.beatsPerMeasure);

  for (const h of hits) {
    if (h.token.type === "chord" && Math.abs(h.beat - beat) < BEAT_EPS) {
      return {
        from: { line: h.token.span.line, col: h.token.span.colStart },
        to: { line: h.token.span.line, col: h.token.span.colEnd },
        insert: symbol.trim(),
      };
    }
  }
  for (const h of hits) {
    const tok = h.token;
    if (tok.type !== "note" && tok.type !== "rest") continue;
    const dur = tokenBeats(tok.duration, tok.dots, meta.unitBeats);
    if (beat + BEAT_EPS < h.beat || beat >= h.beat + dur - BEAT_EPS) continue;
    return {
      from: { line: tok.span.line, col: tok.span.colStart },
      insert: `${symbol.trim()} `,
    };
  }
  // 该拍不在任何节奏 token 里:「整小节和弦」(C |)或空小节(| |)。
  // 把该小节按拍铺 0 重建,和弦落到准确的拍上。
  return materializeChordInBareMeasure(source, hits, meta, beat, symbol.trim());
}

/** 无节奏内容的小节:铺每拍一个 0,保留原有和弦/切换记号,插入新和弦 */
function materializeChordInBareMeasure(
  source: string,
  hits: MeasureWalkHit[],
  meta: { unitBeats: number; beatsPerMeasure: number },
  beat: number,
  symbol: string,
): SourceEdit | null {
  const bpm = meta.beatsPerMeasure;
  const mIdx = Math.floor(beat / bpm + BEAT_EPS) + 1;
  const mStart = (mIdx - 1) * bpm;

  const inMeasure = hits.filter(
    (h) =>
      h.measureIndex === mIdx &&
      (h.token.type === "chord" || h.token.type === "patternSwitch"),
  );
  const hasRhythm = hits.some(
    (h) => h.measureIndex === mIdx && (h.token.type === "note" || h.token.type === "rest"),
  );
  const closing = hits.find((h) => h.measureIndex === mIdx && h.token.type === "barline");
  if (hasRhythm || !closing) return null;

  const line = inMeasure[0]?.token.span.line ?? closing.token.span.line;
  if (inMeasure.some((h) => h.token.span.line !== line) || closing.token.span.line !== line) {
    return null;
  }
  const lines = source.split(/\r\n|\r|\n/);
  const lineText = lines[line - 1] ?? "";

  const switches = inMeasure
    .filter((h) => h.token.type === "patternSwitch")
    .map((h) => lineText.slice(h.token.span.colStart, h.token.span.colEnd));
  const items = inMeasure
    .filter((h) => h.token.type === "chord" && Math.abs(h.beat - beat) >= BEAT_EPS)
    .map((h) => ({ beat: h.beat, text: lineText.slice(h.token.span.colStart, h.token.span.colEnd) }));
  items.push({ beat, text: symbol });
  items.sort((a, b) => a.beat - b.beat);

  const parts: string[] = [...switches];
  let cur = mStart;
  for (const it of items) {
    while (it.beat - cur > BEAT_EPS) {
      parts.push("0");
      cur += meta.unitBeats;
    }
    parts.push(it.text);
  }
  while (mStart + bpm - cur > BEAT_EPS) {
    parts.push("0");
    cur += meta.unitBeats;
  }
  const content = parts.join(" ");

  if (inMeasure.length > 0) {
    const colStart = Math.min(...inMeasure.map((h) => h.token.span.colStart));
    const colEnd = Math.max(...inMeasure.map((h) => h.token.span.colEnd));
    return { from: { line, col: colStart }, to: { line, col: colEnd }, insert: content };
  }
  const s = closing.token.span;
  return { from: { line: s.line, col: s.colStart }, insert: `${content} ` };
}

/** 删除正好落在该拍的和弦记号(连带后面的空格) */
export function clearChordAtBeat(source: string, beat: number): SourceEdit | null {
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const hits = walkTokens(tokens, meta.unitBeats, meta.beatsPerMeasure);
  const lines = source.split(/\r\n|\r|\n/);

  for (const h of hits) {
    if (h.token.type !== "chord" || Math.abs(h.beat - beat) >= BEAT_EPS) continue;
    const s = h.token.span;
    const lineText = lines[s.line - 1] ?? "";
    const colEnd = lineText[s.colEnd] === " " ? s.colEnd + 1 : s.colEnd;
    return { from: { line: s.line, col: s.colStart }, to: { line: s.line, col: colEnd }, insert: "" };
  }
  return null;
}

/** 删除全部和弦记号(录入 grid「清空全部」) */
export function clearAllChords(source: string): SourceEdit[] {
  const { tokens } = lex(source);
  const lines = source.split(/\r\n|\r|\n/);
  const edits: SourceEdit[] = [];
  for (const tok of tokens) {
    if (tok.type !== "chord") continue;
    const lineText = lines[tok.span.line - 1] ?? "";
    const colEnd = lineText[tok.span.colEnd] === " " ? tok.span.colEnd + 1 : tok.span.colEnd;
    edits.push({
      from: { line: tok.span.line, col: tok.span.colStart },
      to: { line: tok.span.line, col: colEnd },
      insert: "",
    });
  }
  return edits;
}

/** 在文末追加一行空小节(每拍一个 0,方便 grid 逐拍写和弦) */
export function appendEmptyMeasuresRow(source: string, bars: number): SourceEdit {
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const beatsPerBar = Math.max(1, Math.round(meta.beatsPerMeasure / meta.unitBeats));
  const bar = Array(beatsPerBar).fill("0").join(" ");
  const row = Array(Math.max(1, bars)).fill(bar).join(" | ") + " |";
  const lines = source.split(/\r\n|\r|\n/);
  const lastLine = lines.length;
  const lastCol = lines[lastLine - 1]?.length ?? 0;
  const prefix = lastCol > 0 ? "\n" : "";
  return { from: { line: lastLine, col: lastCol }, insert: `${prefix}${row}\n` };
}

// ── 旋律录制:整小节量化重写 ─────────────────────────────

export interface RecordedNote {
  /** 实际弹的 MIDI 音高(未反演 TRANSPOSE) */
  midi: number;
  /** 绝对拍(已吸附网格) */
  startBeat: number;
  durationBeats: number;
}

/** 时值后缀表(单位=UNIT 拍数),贪心分解;t=0.125 保证 16 分网格总能表达 */
const DUR_SUFFIXES: [string, number][] = [
  ["w", 4],
  ["h.", 3],
  ["h", 2],
  [".", 1.5],
  ["", 1],
  ["e.", 0.75],
  ["e", 0.5],
  ["s.", 0.375],
  ["s", 0.25],
  ["t", 0.125],
];

function durationSuffixes(beats: number, unitBeats: number): string[] {
  const parts: string[] = [];
  let left = beats;
  for (const [suffix, units] of DUR_SUFFIXES) {
    const b = units * unitBeats;
    while (left >= b - 1e-6) {
      parts.push(suffix);
      left -= b;
    }
  }
  return parts;
}

/**
 * 用录到的音重写一个小节(旋律录制的落盘单元):
 * - 音符吸附网格后铺进小节,空隙补休止符
 * - 原有和弦/伴奏切换记号按拍保留(落在音符中间的吸附到音符起点)
 * - 没录到任何音则不动该小节(调用方负责跳过)
 * 小节内容跨多行时放弃(返回 null)。
 */
export function writeMelodyMeasure(
  source: string,
  measureIndex: number,
  notes: RecordedNote[],
): SourceEdit | null {
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const hits = walkTokens(tokens, meta.unitBeats, meta.beatsPerMeasure);
  const lines = source.split(/\r\n|\r|\n/);

  const isMusic = (t: ScoreToken) =>
    t.type === "note" || t.type === "rest" || t.type === "chord" || t.type === "patternSwitch";
  const inMeasure = hits.filter((h) => h.measureIndex === measureIndex && isMusic(h.token));
  const closing = hits.find((h) => h.measureIndex === measureIndex && h.token.type === "barline");
  if (inMeasure.length === 0 && !closing) return null;

  const line = inMeasure[0]?.token.span.line ?? closing!.token.span.line;
  if (inMeasure.some((h) => h.token.span.line !== line)) return null;
  const lineText = lines[line - 1] ?? "";
  const sliceOf = (s: SourceSpan0) => lineText.slice(s.colStart, s.colEnd);

  const measureStart = inMeasure[0]?.beat ?? closing!.beat;
  const measureEnd = measureStart + meta.beatsPerMeasure;

  // 裁剪到本小节 + 单声部去重叠(后起音截断前一个)
  const segs = notes
    .map((n) => ({
      midi: n.midi,
      start: Math.max(n.startBeat, measureStart),
      end: Math.min(n.startBeat + n.durationBeats, measureEnd),
      tieOut: n.startBeat + n.durationBeats > measureEnd + 1e-6,
    }))
    .filter((s) => s.end - s.start > 1e-6)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i + 1 < segs.length; i++) {
    if (segs[i].end > segs[i + 1].start + 1e-6) {
      segs[i].end = segs[i + 1].start;
      segs[i].tieOut = false;
    }
  }
  const clean = segs.filter((s) => s.end - s.start > 1e-6);

  const chordQ = inMeasure
    .filter((h) => h.token.type === "chord")
    .map((h) => ({ beat: h.beat, text: sliceOf(h.token.span) }))
    .sort((a, b) => a.beat - b.beat);
  const switches = inMeasure
    .filter((h) => h.token.type === "patternSwitch")
    .map((h) => sliceOf(h.token.span));

  const parts: string[] = [...switches];
  let ci = 0;

  /** 休止符逐单位拍填 0(不合并成 0h/0w),保持和弦格可精确落在任意拍 */
  const pushRest = (from: number, to: number) => {
    const u = meta.unitBeats;
    let cur = from;
    while (to - cur > 1e-6) {
      const nextBoundary = Math.min(to, (Math.floor(cur / u + 1e-6) + 1) * u);
      for (const p of durationSuffixes(nextBoundary - cur, u)) parts.push(`0${p}`);
      cur = nextBoundary;
    }
  };
  /** 补休止填缝,途中把和弦记号放到它自己的拍上 */
  const emitRests = (from: number, to: number) => {
    let cur = from;
    while (ci < chordQ.length && chordQ[ci].beat < to - 1e-6) {
      const cb = Math.max(cur, chordQ[ci].beat);
      pushRest(cur, cb);
      parts.push(chordQ[ci].text);
      ci++;
      cur = cb;
    }
    pushRest(cur, to);
  };

  let cursor = measureStart;
  for (const s of clean) {
    emitRests(cursor, s.start);
    // 落在音符中间的和弦记号吸附到音符起点
    while (ci < chordQ.length && chordQ[ci].beat < s.end - 1e-6) {
      parts.push(chordQ[ci].text);
      ci++;
    }
    const deg = midiToDegreeText(s.midi - meta.transpose, meta.key);
    if (!deg) {
      pushRest(s.start, s.end);
      cursor = s.end;
      continue;
    }
    const toks = durationSuffixes(s.end - s.start, meta.unitBeats).map((p) => `${deg}${p}`);
    parts.push(toks.join("^ ") + (s.tieOut ? "^" : ""));
    cursor = s.end;
  }
  emitRests(cursor, measureEnd);
  while (ci < chordQ.length) {
    parts.push(chordQ[ci].text);
    ci++;
  }

  const content = parts.join(" ");
  if (inMeasure.length > 0) {
    const colStart = Math.min(...inMeasure.map((h) => h.token.span.colStart));
    const colEnd = Math.max(...inMeasure.map((h) => h.token.span.colEnd));
    return { from: { line, col: colStart }, to: { line, col: colEnd }, insert: content };
  }
  const s = closing!.token.span;
  return { from: { line: s.line, col: s.colStart }, insert: `${content} ` };
}

type SourceSpan0 = { line: number; colStart: number; colEnd: number };

// ── 补全休止符:欠拍小节补 0 ────────────────────────────

/**
 * 把欠拍小节补满休止符(编辑菜单「补全休止符」)。
 * 只处理有节奏内容的欠拍小节(裸删音符留下的洞);
 * 「整小节和弦」(C |)与空小节(| |)是惯用法,不动。
 * 缺口按 UNIT 贪心分解成 0w/0h/0/0e/0s/0t。
 */
export function fillIncompleteMeasures(source: string): SourceEdit[] {
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const edits: SourceEdit[] = [];

  let written = 0;
  let hadRhythm = false;
  let lastMusicTok: ScoreToken | null = null;

  const restsFor = (missing: number): string | null => {
    const letters: [string, number][] = [
      ["w", 4 * meta.unitBeats],
      ["h", 2 * meta.unitBeats],
      ["", meta.unitBeats],
      ["e", 0.5 * meta.unitBeats],
      ["s", 0.25 * meta.unitBeats],
      ["t", 0.125 * meta.unitBeats],
    ];
    const parts: string[] = [];
    let left = missing;
    for (const [letter, beats] of letters) {
      while (left >= beats - 1e-6) {
        parts.push(`0${letter}`);
        left -= beats;
      }
    }
    // 连音残渣(如 1/3 拍)无法用常规时值表达,放弃该小节
    if (left > 1e-6) return null;
    return parts.join(" ");
  };

  for (const tok of tokens) {
    if (tok.type === "barline") {
      const missing = meta.beatsPerMeasure - written;
      if (missing > 1e-6 && hadRhythm) {
        const rests = restsFor(missing);
        if (rests) {
          edits.push({ from: { line: tok.span.line, col: tok.span.colStart }, insert: `${rests} ` });
        }
      }
      written = 0;
      hadRhythm = false;
    } else if (tok.type === "note" || tok.type === "rest") {
      written += tokenBeats(tok.duration, tok.dots, meta.unitBeats);
      hadRhythm = true;
      lastMusicTok = tok;
    }
  }

  // 曲尾没有小节线的残余小节:在最后一个音符后补齐并收上小节线
  if (written > 1e-6 && written < meta.beatsPerMeasure - 1e-6 && hadRhythm && lastMusicTok) {
    const rests = restsFor(meta.beatsPerMeasure - written);
    if (rests) {
      edits.push({
        from: { line: lastMusicTok.span.line, col: lastMusicTok.span.colEnd },
        insert: ` ${rests} |`,
      });
    }
  }

  return edits;
}

// ── 左键:设置该拍的旋律音 ──────────────────────────────

/**
 * 主旋律单声部约束下的点击语义:
 * - 该拍是休止 → 换成音符(时值沿用休止符)
 * - 该拍已有音符 → 改音高(时值/附点/连音线保留)
 * 返回 null 表示该拍不在已有内容里(不做隐式扩谱)。
 */
export function setMelodyNoteAt(source: string, beat: number, displayMidi: number): SourceEdit | null {
  const { tokens } = lex(source);
  const meta = metaOf(tokens);
  const hits = walkTokens(tokens, meta.unitBeats, meta.beatsPerMeasure);

  // 显示音高含 #TRANSPOSE,写谱前还原
  const rawMidi = displayMidi - meta.transpose;
  const degreeText = midiToDegreeText(rawMidi, meta.key);
  if (!degreeText) return null;

  for (const h of hits) {
    const tok = h.token;
    if (tok.type !== "note" && tok.type !== "rest") continue;
    const dur = tokenBeats(tok.duration, tok.dots, meta.unitBeats);
    if (beat + 1e-6 < h.beat || beat >= h.beat + dur - 1e-6) continue;

    if (tok.type === "rest") {
      const r = tok as RestToken;
      return {
        from: { line: r.span.line, col: r.span.colStart },
        to: { line: r.span.line, col: r.span.colEnd },
        insert: `${degreeText}${r.duration}${r.dots}`,
      };
    }
    const nt = tok as NoteToken;
    return {
      from: { line: nt.span.line, col: nt.span.colStart },
      to: { line: nt.span.line, col: nt.span.colEnd },
      insert: `${degreeText}${nt.duration}${nt.dots}${nt.tie ? "^" : ""}`,
    };
  }
  return null;
}

/**
 * 删除旋律音:音符换成同时值休止符(补 0),小节时序不塌。
 * span 为事件 origin(连音线合并后覆盖多个 token,逐个替换、各保时值)。
 */
export function melodyNoteToRest(
  source: string,
  span: { line: number; colStart: number; colEnd: number },
): SourceEdit[] {
  const { tokens } = lex(source);
  const edits: SourceEdit[] = [];
  for (const tok of tokens) {
    if (tok.type !== "note") continue;
    if (tok.span.line !== span.line) continue;
    if (tok.span.colStart < span.colStart || tok.span.colEnd > span.colEnd) continue;
    edits.push({
      from: { line: tok.span.line, col: tok.span.colStart },
      to: { line: tok.span.line, col: tok.span.colEnd },
      insert: `0${tok.duration}${tok.dots}`,
    });
  }
  return edits;
}

/** MIDI → 简谱度数文本(前置升号 + 八度点),如 61(C 调) → "#1"、72 → "1'" */
export function midiToDegreeText(midi: number, key: string): string | null {
  const root = NOTE2MIDI[normalizeKey(key)] ?? 60;
  const rel = midi - root;
  const octaveShift = Math.floor(rel / 12);
  const pc = rel - octaveShift * 12;

  let degree = MAJOR_INTERVALS.indexOf(pc);
  let acc = "";
  if (degree < 0) {
    degree = MAJOR_INTERVALS.indexOf(pc - 1);
    acc = "#";
  }
  if (degree < 0) return null;

  const octMarks = octaveShift > 0 ? "'".repeat(octaveShift) : ",".repeat(-octaveShift);
  return `${acc}${degree + 1}${octMarks}`;
}

/**
 * 把音高吸附到调内大调音级(1 2 3 4 5 6 7,无升号)。
 * 口哨录入时用:偏半音的吹法落成最近的调内音。
 */
export function snapMidiToKey(midi: number, key: string): number {
  const root = NOTE2MIDI[normalizeKey(key)] ?? 60;
  const baseOct = Math.floor((midi - root) / 12);
  let best = root + baseOct * 12;
  let bestDist = Infinity;
  for (let oct = baseOct - 1; oct <= baseOct + 1; oct++) {
    for (const iv of MAJOR_INTERVALS) {
      const cand = root + oct * 12 + iv;
      const d = Math.abs(cand - midi);
      if (d < bestDist - 1e-9) {
        bestDist = d;
        best = cand;
      }
    }
  }
  return best;
}

function normalizeKey(key: string): string {
  const s = key.trim();
  if (!s) return "C";
  const head = s[0].toUpperCase();
  return s.length > 1 && (s[1] === "#" || s[1] === "b") ? head + s[1] : head;
}
