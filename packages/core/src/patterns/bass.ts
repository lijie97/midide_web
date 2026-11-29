import { CHORD_VELOCITY } from "../constants";
import { clampMidi } from "../pitch";
import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { beatsToTicks, ticksToBeats } from "./types";
import type { TimeSignature } from "../types";

/** R = 根音,5 = 五度,8 = 高八度根音,0 = 不弹 */
type BassStep = "R" | "5" | "8" | 0;

function steps(text: string): BassStep[] {
  return text.split("").map((c) => (c === "R" || c === "5" || c === "8" ? c : 0));
}

const BASS_PATTERNS: Record<string, Record<string, BassStep[]>> = {
  "4/4": {
    basic: steps("R0R0R0R0"),
    walking: steps("RRRRRRRR"),
    rock: steps("R00RR00R"),
    funk: steps("R0RR0R0R"),
    country: steps("R0R0RR0R"),
    root_fifth: steps("R0005000"),
    reggae: steps("R00R50R0"),
    bossa: steps("R0055008"),
    shuffle: steps("R0R50585R058"),
  },
  "3/4": {
    basic: steps("R0R0R0"),
    walking: steps("RRRRRR"),
    waltz: steps("R00500"),
    root_fifth: steps("R05050"),
  },
  "2/4": {
    basic: steps("R0R0"),
    march: steps("RRRR"),
    root_fifth: steps("R050"),
  },
  "6/8": {
    basic: steps("R00R00"),
    folk: steps("R0RR0R"),
    root_fifth: steps("R00500"),
  },
};

/** 五度:优先取和弦里的五度音(减/增和弦也对),否则按纯五度 */
function fifthOf(chord: ParsedChord, root: number): number {
  const pcs = chord.notes.map((n) => (((n - chord.notes[0]) % 12) + 12) % 12);
  const interval = [7, 6, 8].find((i) => pcs.includes(i)) ?? 7;
  return root + interval;
}

/** 贝斯:按节奏网格弹根音/五度(低一个八度),每个音响到下一个音 */
export class BassPattern implements PatternGenerator {
  readonly program = 33; // 电贝斯(手指)
  private readonly pattern: BassStep[];
  private readonly octaveShift: number;

  constructor(ts: TimeSignature, rhythmStyle = "basic", octaveShift = -1) {
    const key = `${ts.numerator}/${ts.denominator}`;
    const styles = BASS_PATTERNS[key] ?? BASS_PATTERNS["4/4"];
    this.pattern = styles[rhythmStyle] ?? BASS_PATTERNS["4/4"][rhythmStyle] ?? styles.basic;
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
    // 换和弦落在空格上时,在和弦起点补一个根音
    if (units[0] === 0) units[0] = "R";

    const root = clampMidi(Math.min(...chord.notes) + this.octaveShift * 12);
    const pitchOf = (s: BassStep) => clampMidi(s === "5" ? fifthOf(chord, root) : s === "8" ? root + 12 : root);

    const events: PatternNote[] = [];
    for (let i = 0; i < units.length; i++) {
      const step = units[i];
      if (step === 0) continue;
      let span = 1;
      while (i + span < units.length && units[i + span] === 0) span++;
      events.push({
        startBeat: win.startBeat + ticksToBeats(i * ticksPerUnit),
        durationBeats: ticksToBeats(Math.round(span * ticksPerUnit * 0.92)),
        midi: pitchOf(step),
        velocity: i === 0 ? CHORD_VELOCITY + 4 : CHORD_VELOCITY,
      });
    }
    return events;
  }
}
