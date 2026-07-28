import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";

/** 钢琴左手基本低音:根音(+八度)落在 C2–C3 */
export class PianoBasicBassPattern implements PatternGenerator {
  readonly program = 0;

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    if (chord.notes.length === 0) return [];
    const { actualDuration } = windowTicks(win);
    const durationBeats = ticksToBeats(actualDuration);

    let root = Math.min(...chord.notes);
    while (root > 48) root -= 12;
    while (root < 36) root += 12;

    const octave = root + 12;
    const events: PatternNote[] = [
      { startBeat: win.startBeat, durationBeats, midi: root, velocity: 90 },
    ];
    if (octave <= 48) {
      events.push({ startBeat: win.startBeat, durationBeats, midi: octave, velocity: 90 });
    }
    return events;
  }
}
