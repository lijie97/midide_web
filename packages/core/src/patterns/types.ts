import type { ParsedChord } from "../chords";

/** 模式生成的原始音符(相对拍,由编译器补充音名/小节等信息) */
export interface PatternNote {
  startBeat: number;
  durationBeats: number;
  midi: number;
  velocity: number;
}

/**
 * 一次和弦演奏的时间窗口。
 * 与原版语义一致:窗口不跨小节(和弦最长响到本小节结束),
 * fromRatio/toRatio 是窗口在小节内的相对位置(0.0-1.0)。
 */
export interface PatternWindow {
  /** 和弦起始的绝对拍 */
  startBeat: number;
  /** 窗口结束的绝对拍(下一个和弦或小节结束) */
  endBeat: number;
  measureStartBeat: number;
  beatsPerMeasure: number;
  fromRatio: number;
  toRatio: number;
}

export interface PatternGenerator {
  /** GM 音色号(轨道级,鼓轨为 undefined) */
  readonly program?: number;
  /** 是否走 GM 鼓通道 */
  readonly isDrum?: boolean;
  generate(chord: ParsedChord, win: PatternWindow): PatternNote[];
}

export const PATTERN_TICKS_PER_BEAT = 480;

/** 与原版 int tick 运算对齐的辅助换算 */
export function beatsToTicks(beats: number): number {
  return Math.round(beats * PATTERN_TICKS_PER_BEAT);
}

export function ticksToBeats(ticks: number): number {
  return ticks / PATTERN_TICKS_PER_BEAT;
}

/** 原版各模式共用的窗口换算:返回 [起始tick, 实际时长tick] */
export function windowTicks(win: PatternWindow): { startTick: number; actualDuration: number; measureTicks: number } {
  const measureTicks = beatsToTicks(win.beatsPerMeasure);
  const actualStart = Math.floor(win.fromRatio * measureTicks);
  const actualEnd = Math.floor(win.toRatio * measureTicks);
  return {
    startTick: beatsToTicks(win.startBeat),
    actualDuration: Math.max(1, actualEnd - actualStart),
    measureTicks,
  };
}
