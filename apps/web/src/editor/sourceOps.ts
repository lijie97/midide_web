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

function normalizeKey(key: string): string {
  const s = key.trim();
  if (!s) return "C";
  const head = s[0].toUpperCase();
  return s.length > 1 && (s[1] === "#" || s[1] === "b") ? head + s[1] : head;
}
