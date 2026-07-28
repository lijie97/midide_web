import { CHORD_VELOCITY } from "../constants";
import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";

/** 分解和弦:组成音依次演奏,均匀铺满窗口 */
export class ArpeggioChordPattern implements PatternGenerator {
  readonly program = 48;

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    const notes = chord.notes;
    if (notes.length === 0) return [];

    const { actualDuration } = windowTicks(win);
    const single = Math.floor(actualDuration / notes.length);
    const singleBeats = ticksToBeats(single);

    return notes.map((midi, i) => ({
      startBeat: win.startBeat + i * singleBeats,
      durationBeats: singleBeats,
      midi,
      velocity: CHORD_VELOCITY,
    }));
  }
}
