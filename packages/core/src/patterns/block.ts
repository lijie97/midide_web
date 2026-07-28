import { CHORD_VELOCITY } from "../constants";
import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";

/** 柱式和弦:所有音同时演奏,持续整个窗口 */
export class BlockChordPattern implements PatternGenerator {
  readonly program = 48; // 弦乐,与原版一致

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    if (chord.notes.length === 0) return [];
    const { actualDuration } = windowTicks(win);
    const durationBeats = ticksToBeats(actualDuration);
    return chord.notes.map((midi) => ({
      startBeat: win.startBeat,
      durationBeats,
      midi,
      velocity: CHORD_VELOCITY,
    }));
  }
}
