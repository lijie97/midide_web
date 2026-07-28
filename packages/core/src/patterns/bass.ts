import { CHORD_VELOCITY } from "../constants";
import { clampMidi } from "../pitch";
import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { beatsToTicks, ticksToBeats } from "./types";
import type { TimeSignature } from "../types";

type BoolPattern = boolean[];

const BASS_PATTERNS: Record<string, Record<string, BoolPattern>> = {
  "4/4": {
    basic: [true, false, true, false, true, false, true, false],
    walking: [true, true, true, true, true, true, true, true],
    rock: [true, false, false, true, true, false, false, true],
    funk: [true, false, true, true, false, true, false, true],
    country: [true, false, true, false, true, true, false, true],
  },
  "3/4": {
    basic: [true, false, true, false, true, false],
    walking: [true, true, true, true, true, true],
    waltz: [true, false, false, true, false, false],
  },
  "2/4": {
    basic: [true, false, true, false],
    march: [true, true, true, true],
  },
  "6/8": {
    basic: [true, false, false, true, false, false],
    folk: [true, false, true, true, false, true],
  },
};

/** 贝斯:按节奏网格反复演奏根音(低一个八度) */
export class BassPattern implements PatternGenerator {
  readonly program = 33; // 电贝斯(手指)
  private readonly pattern: BoolPattern;
  private readonly octaveShift: number;

  constructor(ts: TimeSignature, rhythmStyle = "basic", octaveShift = -1) {
    const key = `${ts.numerator}/${ts.denominator}`;
    const styles = BASS_PATTERNS[key] ?? BASS_PATTERNS["4/4"];
    this.pattern = styles[rhythmStyle] ?? styles.basic;
    this.octaveShift = octaveShift;
  }

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    if (chord.notes.length === 0) return [];

    const measureTicks = beatsToTicks(win.beatsPerMeasure);
    const ticksPerUnit = Math.floor(measureTicks / this.pattern.length);
    const sliceStart = Math.round(win.fromRatio * this.pattern.length);
    const sliceEnd = Math.round(win.toRatio * this.pattern.length);
    const units = this.pattern.slice(sliceStart, sliceEnd);
    if (units.length === 0) return [];

    const root = clampMidi(Math.min(...chord.notes) + this.octaveShift * 12);

    const events: PatternNote[] = [];
    let tick = 0;
    for (const play of units) {
      if (play) {
        events.push({
          startBeat: win.startBeat + ticksToBeats(tick),
          durationBeats: ticksToBeats(ticksPerUnit),
          midi: root,
          velocity: CHORD_VELOCITY,
        });
      }
      tick += ticksPerUnit;
    }
    return events;
  }
}
