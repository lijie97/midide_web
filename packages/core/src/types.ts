/** 源码位置:line 为 1 起始,列为 0 起始、end 不含。 */
export interface SourceSpan {
  line: number;
  colStart: number;
  colEnd: number;
}

export type Severity = "error" | "warning" | "info";

export interface Diagnostic {
  severity: Severity;
  message: string;
  span?: SourceSpan;
}

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export interface ScoreMeta {
  title?: string;
  /** 调号根音,如 "C" / "F#" / "Bb" */
  key: string;
  tempo: number;
  timeSignature: TimeSignature;
  /** 基本单位音符对应的四分音拍数(UNIT=q → 1) */
  unitBeats: number;
  transpose: number;
  /** 文件头声明的初始伴奏模式 */
  initialPatterns: string[];
  /** 原始元数据键值对 */
  raw: Record<string, string>;
}

export interface MeasureIR {
  /** 小节号,1 起始 */
  index: number;
  /** 小节起始的绝对拍(四分音拍) */
  startBeat: number;
  /** 理论拍数 */
  beats: number;
  /** 实际书写拍数(不足会被补齐,超出会报错) */
  actualBeats: number;
}

export type TrackKind = "melody" | "pattern" | "metronome";

/** 吉他上的发声位置 */
export interface GuitarPosition {
  /** 弦号 1–6(1 = 高音 E) */
  string: number;
  /** 品位,0 = 空弦 */
  fret: number;
}

export type StrumDirection = "down" | "up" | "mute";

/** 扫弦信息:同一次扫弦的各音共享 direction 与 onsetBeat */
export interface StrumInfo {
  direction: StrumDirection;
  /** 这次扫弦的起点拍(未加弦间错开),用作分组与谱面对齐 */
  onsetBeat: number;
}

export interface NoteEventIR {
  /** 绝对起始拍(四分音拍) */
  startBeat: number;
  durationBeats: number;
  /** 实际发声的 MIDI 音高(已含 TRANSPOSE) */
  midi: number;
  /** 人类可读音名,如 "F#4"(C4=60) */
  pitchName: string;
  velocity: number;
  /** 所属小节号,1 起始 */
  measureIndex: number;
  /** 产生该音符的源码记号原文,如 "3'^" 或 "Am7" */
  sourceText?: string;
  /** 源码位置,支撑双向定位 */
  origin?: SourceSpan;
  /** 吉他模式生成的音:所在弦与品位 */
  guitar?: GuitarPosition;
  /** 扫弦生成的音:方向与所属扫弦 */
  strum?: StrumInfo;
}

export interface TrackIR {
  id: string;
  name: string;
  kind: TrackKind;
  /** kind === "pattern" 时的模式名 */
  patternName?: string;
  channel: number;
  /** GM 音色号(鼓轨无) */
  program?: number;
  events: NoteEventIR[];
}

/** KTV / -w 用和弦时间轴(时长可跨小节,到下一和弦) */
export interface ChordEventIR {
  symbol: string;
  startBeat: number;
  durationBeats: number;
  measureIndex: number;
  origin?: SourceSpan;
}

/**
 * `;` 注释/歌词时间轴。
 * 注释写在区段落点:显示从上一注释(或曲首)到本注释落点;
 * 末条从上一落点一直显示到曲尾。
 */
export interface AnnotationIR {
  text: string;
  /** 显示区间起点(上一注释落点或 0) */
  startBeat: number;
  durationBeats: number;
  measureIndex: number;
  /** 注释在乐谱中书写位置对应的拍(段落分界) */
  markBeat: number;
  origin?: SourceSpan;
}

export interface ScoreIR {
  meta: ScoreMeta;
  measures: MeasureIR[];
  tracks: TrackIR[];
  /** 和弦进度(含 O→显示层可画 ∅) */
  chords: ChordEventIR[];
  /** 分号注释/歌词 */
  annotations: AnnotationIR[];
  totalBeats: number;
  diagnostics: Diagnostic[];
}

export interface CompileOptions {
  /** 是否生成节拍器轨 */
  metronome?: boolean;
  /** 节拍器强/弱拍力度 */
  metronomeVelocity?: [number, number];
}
