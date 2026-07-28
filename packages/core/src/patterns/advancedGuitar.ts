import { CHORD_VELOCITY, TICKS_PER_BEAT } from "../constants";
import type { ParsedChord } from "../chords";
import { findAlternativeString, tryGuitarChord, type GuitarChord } from "../guitarChord";
import type { TimeSignature } from "../types";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";

type StrumStep = [string, string, number]; // direction, type, velAdj

const RHYTHM_PATTERNS: Record<string, Record<string, StrumStep[]>> = {
  "4_4": {
    basic: [
      ["d", "f", 0], ["u", "f", -10], ["d", "f", 0], ["u", "f", -10],
      ["d", "f", 0], ["u", "f", -10], ["d", "f", 0], ["u", "f", -10],
    ],
    folk: [
      ["d", "f", 0], ["u", "h", -10], ["d", "f", -5], ["u", "f", -10],
      ["d", "f", 0], ["u", "h", -10], ["d", "f", -5], ["u", "f", -10],
    ],
    rock: [
      ["d", "f", 5], ["u", "h", -5], ["d", "f", 0], ["d", "b", -5],
      ["u", "f", -10], ["d", "f", 0], ["m", "f", -15], ["u", "h", -10],
    ],
    ballad: [
      ["d", "f", 0], ["-", "f", 0], ["u", "h", -15], ["-", "f", 0],
      ["d", "b", -5], ["-", "f", 0], ["u", "h", -15], ["-", "f", 0],
    ],
    country: [
      ["d", "b", 0], ["u", "h", -10], ["d", "f", -5], ["u", "f", -10],
      ["d", "b", 0], ["u", "h", -10], ["d", "f", -5], ["u", "f", -10],
    ],
  },
  "3_4": {
    basic: [
      ["d", "f", 0], ["u", "f", -10], ["u", "h", -5],
      ["d", "f", 0], ["u", "f", -10], ["u", "h", -5],
    ],
    waltz: [
      ["d", "f", 5], ["u", "h", -15], ["u", "h", -10],
      ["d", "f", 5], ["u", "h", -15], ["u", "h", -10],
    ],
    folk: [
      ["d", "f", 0], ["u", "h", -10], ["d", "b", -5],
      ["d", "f", 0], ["u", "h", -10], ["d", "b", -5],
    ],
  },
  "6_8": {
    basic: [
      ["d", "f", 0], ["u", "h", -10], ["d", "b", -5],
      ["u", "f", -5], ["d", "h", -10], ["u", "f", -5],
    ],
    folk: [
      ["d", "f", 0], ["u", "h", -5], ["u", "h", -10],
      ["d", "b", 0], ["u", "h", -5], ["u", "h", -10],
    ],
  },
  "2_4": {
    basic: [["d", "f", 0], ["u", "f", -10], ["d", "f", 0], ["u", "f", -10]],
    march: [["d", "f", 5], ["u", "h", -10], ["d", "b", 0], ["u", "h", -10]],
  },
};

const GUITAR_PROGRAMS: Record<string, number> = {
  acoustic_nylon: 24,
  acoustic_steel: 25,
  electric_jazz: 26,
  electric_clean: 27,
};

function notesForType(gc: GuitarChord | null, chordNotes: number[], strumType: string): number[] {
  if (gc) {
    let targets: number[];
    if (strumType === "b") targets = [6, 5, 4];
    else if (strumType === "h") targets = [3, 2, 1];
    else if (strumType === "r") targets = [6, 5];
    else targets = [6, 5, 4, 3, 2, 1];

    const out: number[] = [];
    for (const s of targets) {
      const alt = findAlternativeString(gc, s);
      if (alt !== null) {
        const n = gc.pluck(alt);
        if (n !== null && !out.includes(n)) out.push(n);
      }
    }
    return out;
  }

  const sorted = [...chordNotes].sort((a, b) => a - b);
  if (strumType === "b") return sorted.slice(0, Math.min(2, sorted.length));
  if (strumType === "h") return sorted.slice(-Math.min(3, sorted.length));
  if (strumType === "r") return sorted.length ? [sorted[0]] : [];
  if (strumType === "c") return sorted.slice(1);
  return sorted;
}

/** 改进吉他扫弦:按节奏型上下扫 + 真实指法 */
export class AdvancedGuitarBlockPattern implements PatternGenerator {
  readonly program: number;
  private readonly pattern: StrumStep[];
  private readonly strumBeats: number;
  /** 延音占单元比例; <1 留空隙,避免粘连/偏 layback */
  private readonly sustainRatio: number;

  constructor(
    ts: TimeSignature,
    rhythmStyle = "basic",
    guitarType = "acoustic_steel",
    strumBeats = 0.02,
    sustainRatio = 0.55,
  ) {
    const key = `${ts.numerator}_${ts.denominator}`;
    const styles = RHYTHM_PATTERNS[key] ?? RHYTHM_PATTERNS["4_4"];
    this.pattern = styles[rhythmStyle] ?? styles.basic;
    this.program = GUITAR_PROGRAMS[guitarType] ?? 25;
    this.strumBeats = strumBeats;
    this.sustainRatio = Math.min(1, Math.max(0.15, sustainRatio));
  }

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    if (chord.notes.length === 0) return [];
    const { actualDuration } = windowTicks(win);

    const startIdx = Math.floor(win.fromRatio * this.pattern.length);
    const endIdx = Math.floor(win.toRatio * this.pattern.length);
    const adjusted = this.pattern.slice(startIdx, endIdx);
    if (adjusted.length === 0) return [];

    const unit = Math.floor(actualDuration / adjusted.length);
    const last = actualDuration - unit * (adjusted.length - 1);
    const strumTicks = Math.min(Math.round(this.strumBeats * TICKS_PER_BEAT), TICKS_PER_BEAT / 16);
    const gc = tryGuitarChord(chord.symbol);

    const events: PatternNote[] = [];
    let tick = 0;

    for (let i = 0; i < adjusted.length; i++) {
      const [direction, strumType, velAdj] = adjusted[i];
      const thisUnit = i === adjusted.length - 1 ? last : unit;

      if (direction === "-") {
        tick += thisUnit;
        continue;
      }

      let notes = notesForType(gc, chord.notes, strumType);
      if (direction === "u") notes = [...notes].reverse();
      if (notes.length === 0) {
        tick += thisUnit;
        continue;
      }

      const isMuted = direction === "m";
      const vel = Math.max(1, Math.min(127, CHORD_VELOCITY + velAdj));
      // 各弦同时收尾(对齐原版 MIDI),并按 sustainRatio 提前结束,避免顶满拍子
      const endTick = isMuted
        ? tick + TICKS_PER_BEAT / 16
        : tick + Math.max(1, Math.round(thisUnit * this.sustainRatio));

      for (let j = 0; j < notes.length; j++) {
        const start = tick + Math.round(j * strumTicks);
        const dur = Math.max(1, endTick - start);
        events.push({
          startBeat: win.startBeat + ticksToBeats(start),
          durationBeats: ticksToBeats(dur),
          midi: notes[j],
          velocity: vel,
        });
      }
      tick += thisUnit;
    }
    return events;
  }
}
