import { CHORD_PATTERNS, NOTE_NAMES_FLAT, NOTE_NAMES_SHARP } from "@midide/core";

/** 参与匹配的和弦品质，名称与后缀直接取自 @midide/core 的 CHORD_PATTERNS，保证和弦名与 IDE 一致。 */
export const MATCHED_QUALITIES = [
  "major",
  "minor",
  "diminished",
  "augmented",
  "suspended_fourth",
  "suspended_second",
  "dominant_seventh",
  "major_seventh",
  "minor_seventh",
  "half_diminished",
  "diminished_seventh",
] as const;

export interface ChordTemplate {
  rootPc: number;
  quality: string;
  suffix: string;
  intervals: number[];
  /** 含泛音权重的 12 维模板，已归一化为单位长度。 */
  vector: Float64Array;
}

export interface ChordMatch {
  name: string;
  rootPc: number;
  quality: string;
  /** 组成音的音级（0 = C）。 */
  pitchClasses: number[];
  /** 余弦相似度 0..1（含小幅调整）。 */
  score: number;
}

// 每个和弦音的前 4 个泛音：频率比 1,2,3,4 → 相对半音 0,12,19,24，权重按 decay^(h-1) 递减。
const HARMONIC_OFFSETS = [0, 12, 19, 24];

/** 根音拼写：常用写法（C# / Eb / F# / Ab / Bb）；也可强制全部用升号或降号。 */
export type Spelling = "common" | "sharps" | "flats";
const COMMON_FLAT_PCS = new Set([3, 8, 10]);
export function rootName(pc: number, spelling: Spelling = "common"): string {
  if (spelling === "sharps") return NOTE_NAMES_SHARP[pc];
  if (spelling === "flats") return NOTE_NAMES_FLAT[pc];
  return COMMON_FLAT_PCS.has(pc) ? NOTE_NAMES_FLAT[pc] : NOTE_NAMES_SHARP[pc];
}

export function buildTemplates(harmonicDecay = 0.45): ChordTemplate[] {
  const templates: ChordTemplate[] = [];
  for (const quality of MATCHED_QUALITIES) {
    const pattern = CHORD_PATTERNS.find(p => p.quality === quality);
    if (!pattern) throw new Error(`@midide/core 缺少和弦品质 ${quality}`);
    const intervals = [...pattern.intervals].sort((a, b) => a - b);
    for (let rootPc = 0; rootPc < 12; rootPc++) {
      const vector = new Float64Array(12);
      for (const interval of intervals) {
        HARMONIC_OFFSETS.forEach((offset, h) => { vector[(rootPc + interval + offset) % 12] += harmonicDecay ** h; });
      }
      let norm = 0;
      for (const v of vector) norm += v * v;
      norm = Math.sqrt(norm);
      for (let i = 0; i < 12; i++) vector[i] /= norm;
      templates.push({ rootPc, quality, suffix: pattern.suffix, intervals, vector });
    }
  }
  return templates;
}

export interface MatchOptions {
  spelling?: Spelling;
  /** 四音和弦得分乘以该系数（小于 1 时更偏向三和弦）。 */
  seventhPenalty?: number;
  /** 低音区最强音级等于根音时的加分。 */
  bassRootBonus?: number;
}

/** 用余弦相似度把一帧音级能量与全部和弦模板比较，按得分从高到低返回。 */
export function rankChords(chroma: Float64Array, bass: Float64Array | null, templates: ChordTemplate[], options: MatchOptions = {}): ChordMatch[] {
  const seventhPenalty = options.seventhPenalty ?? 1;
  const bassRootBonus = options.bassRootBonus ?? 0.03;
  let norm = 0;
  for (const v of chroma) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm === 0) return [];
  let bassPc = -1;
  if (bass) {
    let best = 0;
    for (let i = 0; i < 12; i++) if (bass[i] > best) { best = bass[i]; bassPc = i; }
  }
  const results: ChordMatch[] = [];
  for (const t of templates) {
    let dot = 0;
    for (let i = 0; i < 12; i++) dot += chroma[i] * t.vector[i];
    let score = dot / norm;
    if (t.intervals.length > 3) score *= seventhPenalty;
    if (bassPc === t.rootPc) score += bassRootBonus;
    results.push({
      name: rootName(t.rootPc, options.spelling) + t.suffix,
      rootPc: t.rootPc,
      quality: t.quality,
      pitchClasses: t.intervals.map(i => (t.rootPc + i) % 12),
      score,
    });
  }
  return results.sort((a, b) => b.score - a.score);
}
