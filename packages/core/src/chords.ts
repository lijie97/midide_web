import { NOTE2MIDI } from "./constants";

export interface ParsedChord {
  symbol: string;
  root: string;
  quality: string;
  /** 组成音的 MIDI 音高(根音低一个八度,如 C 和弦根音 = C3 = 48);O 和弦为空数组 */
  notes: number[];
}

const QUALITY_INTERVALS: [string[], number[]][] = [
  [["m"], [0, 3, 7]],
  [["aug", "+"], [0, 4, 8]],
  [["dim", "o", "°"], [0, 3, 6]],
  [["sus4"], [0, 5, 7]],
  [["sus2"], [0, 2, 7]],
  [["7"], [0, 4, 7, 10]],
  [["m7", "min7"], [0, 3, 7, 10]],
  [["maj7"], [0, 4, 7, 11]],
  [["m7b5", "ø"], [0, 3, 6, 10]],
  [["dim7", "o7", "°7"], [0, 3, 6, 9]],
  [["6"], [0, 4, 7, 9]],
  [["m6"], [0, 3, 7, 9]],
  [["9", "7(9)"], [0, 4, 7, 10, 14]],
  [["m9", "min9"], [0, 3, 7, 10, 14]],
  [["maj9"], [0, 4, 7, 11, 14]],
  [["11"], [0, 4, 7, 10, 14, 17]],
  [["13"], [0, 4, 7, 10, 14, 17, 21]],
  [["7#9", "7(9#)"], [0, 4, 7, 10, 13]],
];

/** 与原版一致的品质 → 音程表(在小写归一化下,M7 与 m7 存在歧义,以大小写原文优先区分) */
function qualityToIntervals(qualRaw: string): number[] | null {
  // 大小写敏感的特例:M7 = 大七,M9 = 大九
  if (qualRaw === "M7") return [0, 4, 7, 11];
  if (qualRaw === "M9") return [0, 4, 7, 11, 14];

  const qual = qualRaw.toLowerCase();
  if (qual === "") return [0, 4, 7];
  for (const [names, intervals] of QUALITY_INTERVALS) {
    if (names.includes(qual)) return intervals;
  }
  return null;
}

/**
 * 解析和弦符号 → MIDI 音高列表。
 * 支持: C、Cm、Caug/C+、Cdim/Co、Csus4、Csus2、C7、Cm7、CM7/Cmaj7、
 *       Cm7b5、Cdim7/Co7、C6、Cm6、C9、Cmaj9、C11、C13、C7#9;O = 无和弦。
 * 未知品质时按大三和弦处理(与原版一致),返回 quality 供上层告警。
 */
export function parseChordSymbol(symbol: string): ParsedChord | null {
  const sym = symbol.trim();
  if (sym.toUpperCase() === "O") {
    return { symbol: sym, root: "", quality: "", notes: [] };
  }

  let root = sym[0]?.toUpperCase() ?? "";
  let idx = 1;
  if (sym.length > 1 && (sym[1] === "#" || sym[1] === "b")) {
    root += sym[1];
    idx += 1;
  }
  if (!(root in NOTE2MIDI)) return null;

  const qualRaw = sym.slice(idx);
  const intervals = qualityToIntervals(qualRaw) ?? [0, 4, 7];

  const rootPitch = NOTE2MIDI[root] - 12; // 低一个八度
  return {
    symbol: sym,
    root,
    quality: qualRaw,
    notes: intervals.map((iv) => rootPitch + iv),
  };
}

/** 是否为已知和弦品质(用于诊断提示) */
export function isKnownQuality(qualRaw: string): boolean {
  return qualityToIntervals(qualRaw) !== null;
}

/** 和弦音按索引取音,越界自动升八度(对应原版 Chord.__getitem__) */
export function chordNoteAt(notes: number[], index: number): number {
  let i = index;
  let octave = 0;
  while (i >= notes.length) {
    i -= notes.length;
    octave += 1;
  }
  return notes[i] + octave * 12;
}
