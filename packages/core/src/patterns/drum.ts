import type { ParsedChord } from "../chords";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";
import { ticksToBeats, windowTicks } from "./types";
import type { TimeSignature } from "../types";

const DRUM_NOTES: Record<string, number> = {
  kick: 36,
  snare: 38,
  closed_hihat: 42,
  open_hihat: 46,
  crash: 49,
  ride: 51,
  high_tom: 48,
  mid_tom: 47,
  low_tom: 45,
  side_stick: 37,
  clap: 39,
  cowbell: 56,
  tambourine: 54,
  pedal_hihat: 44,
};

type DrumGrid = Record<string, boolean[]>;

const DRUM_PATTERNS: Record<string, Record<string, DrumGrid>> = {
  "4/4": {
    basic: {
      kick: [true, false, false, false, true, false, false, false],
      snare: [false, false, true, false, false, false, true, false],
      closed_hihat: [true, true, false, true, true, true, false, true],
    },
    rock: {
      kick: [true, false, false, true, true, false, false, false],
      snare: [false, false, true, false, false, false, true, false],
      closed_hihat: [true, false, true, false, true, false, true, false],
      crash: [true, false, false, false, false, false, false, false],
    },
    pop: {
      kick: [true, false, false, false, true, false, true, false],
      snare: [false, false, true, false, false, false, true, false],
      closed_hihat: [true, true, true, true, true, true, true, true],
      open_hihat: [false, false, false, true, false, false, false, true],
    },
    funk: {
      kick: [true, false, true, false, false, true, false, false],
      snare: [false, true, false, true, false, false, true, false],
      closed_hihat: [true, false, true, false, true, false, true, true],
      open_hihat: [false, false, false, false, false, false, false, true],
    },
    ballad: {
      kick: [true, false, false, false, false, false, true, false],
      snare: [false, false, false, false, true, false, false, false],
      closed_hihat: [true, false, true, false, true, false, true, false],
      ride: [false, true, false, true, false, true, false, true],
    },
    shuffle: {
      kick: [true, false, false, true, false, false, true, false],
      snare: [false, false, true, false, false, false, true, false],
      ride: [true, false, true, true, false, true, true, false],
      pedal_hihat: [false, false, false, false, true, false, false, false],
    },
    latin: {
      kick: [true, false, true, false, true, false, false, true],
      snare: [false, false, false, true, false, false, true, false],
      closed_hihat: [true, true, false, true, true, true, false, true],
      cowbell: [true, false, true, false, false, true, false, false],
    },
    metal: {
      kick: [true, false, true, false, true, false, true, false],
      snare: [false, false, true, false, false, false, true, false],
      ride: [true, true, true, true, true, true, true, true],
      crash: [true, false, false, false, false, false, false, false],
    },
    // 雷鬼 one drop:底鼓和军鼓边击都落在第 3 拍
    reggae: {
      kick: [false, false, false, false, true, false, false, false],
      side_stick: [false, false, false, false, true, false, false, false],
      closed_hihat: [true, true, true, true, true, true, true, true],
    },
    // 波萨诺瓦:16 分网格,边击打 3-2 克拉维
    bossa: {
      kick: grid16("x..xx..xx..xx..x"),
      side_stick: grid16("x..x..x...x..x.."),
      closed_hihat: grid16("x.x.x.x.x.x.x.x."),
    },
    // 箱鼓(cajon)式:低音在 1、3,高音拍在 2、4,外加轻装饰
    cajon: {
      kick: grid16("x.....x.x......."),
      snare: grid16("....x.......x..."),
      side_stick: grid16("..x.......x...x."),
    },
  },
  "3/4": {
    basic: {
      kick: [true, false, false, false, false, false],
      snare: [false, false, true, false, true, false],
      closed_hihat: [true, true, true, true, true, true],
    },
    waltz: {
      kick: [true, false, false, false, false, false],
      snare: [false, false, false, true, false, true],
      ride: [true, false, true, false, true, false],
    },
    jazz_waltz: {
      kick: [true, false, false, false, false, false],
      snare: [false, false, false, false, true, false],
      ride: [true, false, true, true, false, true],
      pedal_hihat: [false, false, true, false, false, true],
    },
  },
  "2/4": {
    basic: {
      kick: [true, false, true, false],
      snare: [false, true, false, true],
      closed_hihat: [true, true, true, true],
    },
    march: {
      kick: [true, false, true, false],
      snare: [true, true, true, true],
      crash: [true, false, false, false],
    },
  },
  "6/8": {
    basic: {
      kick: [true, false, false, true, false, false],
      snare: [false, false, true, false, false, true],
      closed_hihat: [true, true, true, true, true, true],
    },
    irish: {
      kick: [true, false, false, true, false, false],
      snare: [false, false, true, false, false, true],
      tambourine: [true, true, false, true, true, false],
    },
    ballad: {
      kick: [true, false, false, false, false, false],
      snare: [false, false, false, true, false, false],
      closed_hihat: [true, true, true, true, true, true],
    },
  },
};

function grid16(text: string): boolean[] {
  return text.split("").map((c) => c === "x");
}

const DRUM_VELOCITIES: Record<string, Record<string, number>> = {
  kick: { soft: 80, medium: 100, hard: 120 },
  snare: { soft: 70, medium: 90, hard: 110 },
  closed_hihat: { soft: 50, medium: 70, hard: 90 },
  open_hihat: { soft: 60, medium: 80, hard: 100 },
  crash: { soft: 90, medium: 110, hard: 127 },
  ride: { soft: 60, medium: 80, hard: 100 },
  high_tom: { soft: 70, medium: 90, hard: 110 },
  mid_tom: { soft: 70, medium: 90, hard: 110 },
  low_tom: { soft: 70, medium: 90, hard: 110 },
  cowbell: { soft: 70, medium: 90, hard: 110 },
  tambourine: { soft: 60, medium: 80, hard: 100 },
  side_stick: { soft: 60, medium: 80, hard: 100 },
  clap: { soft: 70, medium: 90, hard: 110 },
  pedal_hihat: { soft: 45, medium: 60, hard: 75 },
};

/** 架子鼓:每小节演奏一次固定节奏网格,忽略和弦音 */
export class DrumPattern implements PatternGenerator {
  readonly isDrum = true;
  private readonly grid: DrumGrid;
  private readonly intensity: string;

  constructor(ts: TimeSignature, rhythmStyle = "basic", intensity = "medium") {
    const key = `${ts.numerator}/${ts.denominator}`;
    const styles = DRUM_PATTERNS[key] ?? DRUM_PATTERNS["4/4"];
    this.grid = styles[rhythmStyle] ?? styles.basic;
    this.intensity = intensity;
  }

  private velocityOf(drumType: string): number {
    return DRUM_VELOCITIES[drumType]?.[this.intensity] ?? 90;
  }

  generate(_chord: ParsedChord, win: PatternWindow): PatternNote[] {
    const { actualDuration } = windowTicks(win);
    const maxLen = Math.max(...Object.values(this.grid).map((p) => p.length));
    const startIdx = Math.floor(win.fromRatio * maxLen);
    const endIdx = Math.floor(win.toRatio * maxLen);
    const unitCount = endIdx - startIdx;
    if (unitCount <= 0 || startIdx >= maxLen) return [];

    const unit = Math.floor(actualDuration / unitCount);
    const lastUnit = actualDuration - unit * (unitCount - 1);

    const events: PatternNote[] = [];
    let tick = 0;
    for (let i = 0; i < unitCount; i++) {
      const gridIdx = startIdx + i;
      const dur = i === unitCount - 1 ? lastUnit : unit;
      for (const [drumType, pattern] of Object.entries(this.grid)) {
        if (gridIdx < pattern.length && pattern[gridIdx] && drumType in DRUM_NOTES) {
          events.push({
            startBeat: win.startBeat + ticksToBeats(tick),
            durationBeats: ticksToBeats(dur),
            midi: DRUM_NOTES[drumType],
            velocity: this.velocityOf(drumType),
          });
        }
      }
      tick += dur;
    }
    return events;
  }
}
