import { CHORD_VELOCITY } from "../constants";
import type { ParsedChord } from "../chords";
import { chordNoteAt } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";
import type { TimeSignature } from "../types";

/** 节奏型分解和弦:按拍号选择固定分解型(类似电子琴自动伴奏) */
export class RhythmicArpeggioPattern implements PatternGenerator {
  readonly program = 0; // 钢琴,与原版一致
  private readonly ts: TimeSignature;

  constructor(ts: TimeSignature) {
    this.ts = ts;
  }

  private patternIndices(noteCount: number): number[] {
    const { numerator: num, denominator: den } = this.ts;
    if (noteCount === 3) {
      if (num === 4 && den === 4) return [0, 1, 2, 1, 2, 1, 2, 3];
      if (num === 3 && den === 4) return [0, 1, 2, 0, 1, 2];
      if (num === 6 && den === 8) return [0, 2, 1, 0, 2, 1];
      if (num === 2 && den === 4) return [0, 1, 0, 2];
      return Array(Math.floor((num * 2) / 3)).fill([0, 1, 2]).flat();
    }
    if (noteCount === 4) {
      if (num === 4 && den === 4) return [0, 1, 2, 3, 0, 1, 2, 3];
      if (num === 3 && den === 4) return [0, 1, 2, 0, 3, 2];
      if (num === 6 && den === 8) return [0, 3, 1, 0, 2, 3];
      if (num === 2 && den === 4) return [0, 3, 1, 2];
      return Array(Math.floor(num / 2)).fill([0, 1, 2, 3]).flat();
    }
    const base = Array.from({ length: noteCount }, (_, i) => i);
    const repeated = Array(Math.floor((num * 2) / Math.max(1, noteCount)) || 1).fill(base).flat();
    return repeated.slice(0, num * 2);
  }

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    const notes = chord.notes;
    if (notes.length === 0) return [];

    const { actualDuration } = windowTicks(win);

    let idx = this.patternIndices(notes.length);
    if (idx.length === 0) idx = [0];

    // 按窗口在小节内的位置裁剪模式
    const total = idx.length;
    idx = idx.slice(Math.floor(win.fromRatio * total), Math.floor(win.toRatio * total));
    if (idx.length === 0) return [];

    const unit = Math.floor(actualDuration / idx.length);
    const events: PatternNote[] = [];
    let currentTick = 0;

    for (let i = 0; i < idx.length; i++) {
      const midi = chordNoteAt(notes, idx[i]);
      const isLast = i === idx.length - 1;
      const dur = isLast ? Math.max(1, actualDuration - (idx.length - 1) * unit) : unit;
      events.push({
        startBeat: win.startBeat + ticksToBeats(currentTick),
        durationBeats: ticksToBeats(dur),
        midi,
        velocity: CHORD_VELOCITY,
      });
      currentTick += dur;
    }
    return events;
  }
}
