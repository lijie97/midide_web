import { CHORD_VELOCITY } from "../constants";
import type { ParsedChord } from "../chords";
import { findAlternativeString, tryGuitarChord } from "../guitarChord";
import type { TimeSignature } from "../types";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";

const ARPEGGIO_PATTERNS: Record<string, number[]> = {
  "4/4": [5, 3, 2, 1, 3, 2, 3, 2],
  "3/4": [5, 3, 2, 3, 1, 3],
  "2/4": [5, 3, 2, 3],
  "6/8": [5, 3, 2, 3, 1, 3],
  "6/4": [5, 3, 2, 1, 3, 2, 3, 1, 5, 3, 2, 3],
};

/** 吉他分解和弦:按弦号序列弹奏真实指法 */
export class GuitarArpeggioChordPattern implements PatternGenerator {
  readonly program: number;
  private readonly pattern: number[];

  constructor(ts: TimeSignature, guitarProgram = 25) {
    const key = `${ts.numerator}/${ts.denominator}`;
    this.pattern = ARPEGGIO_PATTERNS[key] ?? this.defaultPattern(ts);
    this.program = guitarProgram;
  }

  private defaultPattern(ts: TimeSignature): number[] {
    const num = ts.numerator;
    const base = num <= 2 ? [5, 3, 2, 3] : num === 3 ? [5, 3, 2, 3, 1, 3] : [5, 3, 2, 1, 3, 2, 3, 2];
    const target = num * 2;
    if (base.length >= target) return base.slice(0, target);
    return Array(Math.ceil(target / base.length))
      .fill(base)
      .flat()
      .slice(0, target);
  }

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    if (chord.notes.length === 0) return [];
    const { actualDuration } = windowTicks(win);

    const gc = tryGuitarChord(chord.symbol);
    const patternLen = this.pattern.length;
    const startIdx = Math.floor(win.fromRatio * patternLen);
    const endIdx = Math.floor(win.toRatio * patternLen);
    const adjusted = this.pattern.slice(startIdx, endIdx);
    if (adjusted.length === 0) return [];

    const unit = Math.floor(actualDuration / adjusted.length);
    const last = actualDuration - unit * (adjusted.length - 1);
    const events: PatternNote[] = [];
    let tick = 0;

    for (let i = 0; i < adjusted.length; i++) {
      const dur = i === adjusted.length - 1 ? last : unit;
      let midi: number | null = null;
      if (gc) {
        const s = findAlternativeString(gc, adjusted[i]);
        midi = s !== null ? gc.pluck(s) : null;
      } else {
        // 回退:把弦号粗映射到和弦音索引
        const idx = Math.min(adjusted[i] - 1, chord.notes.length - 1);
        midi = chord.notes[Math.max(0, idx)];
      }
      if (midi !== null) {
        events.push({
          startBeat: win.startBeat + ticksToBeats(tick),
          durationBeats: ticksToBeats(dur),
          midi,
          velocity: CHORD_VELOCITY,
        });
      }
      tick += dur;
    }
    return events;
  }
}
