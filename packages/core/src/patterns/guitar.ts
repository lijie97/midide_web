import { CHORD_VELOCITY } from "../constants";
import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { beatsToTicks, ticksToBeats, windowTicks } from "./types";

/** 吉他扫弦:从低到高快速依次触发,同时结束 */
export class GuitarStrumsPattern implements PatternGenerator {
  readonly program = 48;
  private readonly strumBeats: number;

  constructor(strumBeats = 0.05) {
    this.strumBeats = strumBeats;
  }

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    const notes = [...chord.notes].sort((a, b) => a - b);
    if (notes.length === 0) return [];

    const { actualDuration } = windowTicks(win);
    const strumTicks = beatsToTicks(this.strumBeats);
    const endBeat = win.startBeat + ticksToBeats(actualDuration);

    return notes.map((midi, i) => {
      const start = win.startBeat + ticksToBeats(i * strumTicks);
      return {
        startBeat: start,
        durationBeats: Math.max(ticksToBeats(1), endBeat - start),
        midi,
        velocity: CHORD_VELOCITY,
      };
    });
  }
}
