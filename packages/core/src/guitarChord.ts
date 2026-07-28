/**
 * 吉他指法 → MIDI 音高(移植自 midi_parser/parse_chord.py GuitarChord)。
 * 优先级:开弦查表 → Movable Shape 移调。
 */

const OPEN_STRINGS = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4 (6→1)

const NOTE_IDX: Record<string, number> = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4,
  F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};

type ShapeInfo = [number, string, number[]];

const MOVABLE_SHAPES: Record<string, Record<string, ShapeInfo>> = {
  maj: {
    E: [0, "F", [1, 3, 3, 2, 1, 1]],
    A: [1, "Bb", [-1, 1, 3, 3, 3, 1]],
  },
  min: {
    E: [0, "F", [1, 3, 3, 1, 1, 1]],
    A: [1, "Bb", [-1, 1, 3, 3, 2, 1]],
  },
  aug: {
    E: [0, "F", [1, 4, 4, 3, 2, 1]],
    A: [1, "Bb", [-1, 1, 4, 3, 3, 2]],
  },
  dim: {
    E: [0, "F", [1, 2, 3, 1, 2, 1]],
    A: [1, "Bb", [-1, 1, 2, 3, 2, 1]],
  },
  sus4: {
    E: [0, "F", [1, 3, 3, 3, 1, 1]],
    A: [1, "Bb", [-1, 1, 3, 3, 4, 1]],
  },
  sus2: {
    E: [0, "F", [1, 3, 3, 0, 1, 1]],
    A: [1, "Bb", [-1, 1, 3, 0, 3, 1]],
  },
  "7": {
    E: [0, "F", [1, 3, 1, 2, 1, 1]],
    A: [1, "Bb", [-1, 1, 3, 1, 2, 1]],
  },
  maj7: {
    E: [0, "F", [1, 3, 2, 2, 1, 0]],
    A: [1, "Bb", [-1, 1, 3, 2, 3, 1]],
  },
  min7: {
    E: [0, "F", [1, 3, 1, 1, 1, 1]],
    A: [1, "Bb", [-1, 1, 3, 1, 2, 1]],
  },
  dim7: {
    E: [0, "F", [1, 2, 3, 1, 2, 1]],
    A: [1, "Bb", [-1, 1, 2, 3, 2, 1]],
  },
  m7b5: {
    E: [0, "F", [1, 2, 1, 1, 2, 1]],
    A: [1, "Bb", [-1, 1, 2, 1, 2, 1]],
  },
  "6": {
    E: [0, "F", [1, 3, 3, 2, 3, 1]],
    A: [1, "Bb", [-1, 1, 3, 3, 3, 3]],
  },
  min6: {
    E: [0, "F", [1, 3, 3, 1, 3, 1]],
    A: [1, "Bb", [-1, 1, 3, 3, 2, 3]],
  },
  "9": {
    E: [0, "F", [1, 3, 1, 2, 1, 3]],
    A: [1, "Bb", [-1, 1, 0, 1, 1, 1]],
  },
  "11": {
    E: [0, "F", [1, 3, 1, 3, 1, 1]],
    A: [1, "Bb", [-1, 1, 1, 1, 1, 3]],
  },
  "13": {
    E: [0, "F", [1, 3, 1, 2, 3, 3]],
    A: [1, "Bb", [-1, 1, 0, 1, 1, 3]],
  },
  "7#9": {
    E: [0, "F", [1, 3, 1, 2, 4, 4]],
    A: [1, "Bb", [-1, 1, 3, 1, 4, 4]],
  },
  maj9: {
    E: [0, "F", [1, -1, 2, 2, 1, 3]],
    A: [1, "Bb", [-1, 1, 0, 2, 1, 3]],
  },
  "7b9": {
    E: [0, "F", [1, 2, 1, 2, 1, 2]],
    A: [1, "Bb", [-1, 1, 0, 1, 0, 1]],
  },
  m9: {
    E: [0, "F", [1, 3, 1, 1, 1, 3]],
    A: [1, "Bb", [-1, 1, 1, 1, 1, 3]],
  },
};

const OPEN_FINGERINGS: Record<string, number[]> = {
  C: [3, 3, 2, 0, 1, 0],
  D: [-1, -1, 0, 2, 3, 2],
  E: [0, 2, 2, 1, 0, 0],
  F: [1, 3, 3, 2, 1, 1],
  G: [3, 2, 0, 0, 3, 3],
  A: [-1, 0, 2, 2, 2, 0],
  B: [-1, 2, 4, 4, 4, 2],
  Am: [-1, 0, 2, 2, 1, 0],
  Dm: [-1, -1, 0, 2, 3, 1],
  Em: [0, 2, 2, 0, 0, 0],
  C7: [-1, 3, 2, 3, 1, 0],
  D7: [-1, -1, 0, 2, 1, 2],
  E7: [0, 2, 0, 1, 0, 0],
  F7: [1, 3, 1, 2, 1, 1],
  G7: [3, 2, 0, 0, 0, 1],
  A7: [-1, 0, 2, 0, 2, 0],
  Cmaj7: [-1, 3, 2, 0, 0, 0],
  Emaj7: [0, 2, 1, 1, 0, 0],
  Am7: [-1, 0, 2, 0, 1, 0],
  Dm7: [-1, -1, 0, 2, 1, 1],
  Em7: [0, 2, 0, 0, 0, 0],
  G13: [3, 0, 4, 0, 0, 0],
};

function classifyQuality(raw: string): string | null {
  if (raw === "M7") return "maj7";
  if (raw === "M9") return "maj9";
  const q = raw.trim().toLowerCase();
  if (q === "" || q === "maj") return "maj";
  if (q === "m" || q === "min") return "min";
  if (q === "aug" || q === "+") return "aug";
  if (q === "dim" || q === "o" || q === "°") return "dim";
  if (q === "sus4" || q === "sus") return "sus4";
  if (q === "sus2") return "sus2";
  if (q === "7") return "7";
  if (q === "m7" || q === "min7") return "min7";
  if (q === "maj7") return "maj7";
  if (q === "dim7" || q === "o7" || q === "°7") return "dim7";
  if (q === "m7b5" || q === "ø") return "m7b5";
  if (q === "6") return "6";
  if (q === "m6") return "min6";
  if (q === "9" || q === "7(9)") return "9";
  if (q === "11" || q === "7(11)") return "11";
  if (q === "13" || q === "7(13)") return "13";
  if (q === "7#9" || q === "7(9#)") return "7#9";
  if (q === "maj9") return "maj9";
  if (q === "7b9" || q === "7(9b)") return "7b9";
  if (q === "m9" || q === "min9") return "m9";
  return null;
}

function transposeShape(shape: ShapeInfo, targetRoot: string): number[] {
  const [, baseRoot, fingering] = shape;
  const m = /^([A-G][#b]?)/.exec(baseRoot);
  const baseNote = m?.[1] ?? "C";
  const shift = ((NOTE_IDX[targetRoot] ?? 0) - (NOTE_IDX[baseNote] ?? 0) + 12) % 12;
  return fingering.map((f) => (f >= 0 ? f + shift : f));
}

function smartTranspose(qualKey: string, targetRoot: string): number[] {
  const shapes = MOVABLE_SHAPES[qualKey];
  const candidates: [number, number[]][] = [];
  for (const shape of Object.values(shapes)) {
    const fingering = transposeShape(shape, targetRoot);
    const maxFret = Math.max(...fingering.filter((f) => f >= 0));
    candidates.push([maxFret, fingering]);
  }
  candidates.sort((a, b) => a[0] - b[0]);
  return candidates[0][1];
}

export class GuitarChord {
  readonly symbol: string;
  readonly fingering: number[];
  /** 每弦 MIDI(不弹为 null),索引 0=6 弦 */
  readonly stringNotes: (number | null)[];

  constructor(symbol: string) {
    this.symbol = symbol.trim();
    this.fingering = this.resolveFingering(this.symbol);
    this.stringNotes = this.fingering.map((fret, i) =>
      fret < 0 ? null : OPEN_STRINGS[i] + fret,
    );
  }

  private resolveFingering(symbol: string): number[] {
    if (symbol in OPEN_FINGERINGS) return OPEN_FINGERINGS[symbol];

    const m = /^([A-G])([#b]?)(.*)$/.exec(symbol);
    if (!m) throw new Error(`非法和弦符号: ${symbol}`);
    const root = m[1] + m[2];
    const qualKey = classifyQuality(m[3]);
    if (!qualKey || !(qualKey in MOVABLE_SHAPES)) {
      throw new Error(`暂不支持的和弦类型: ${symbol}`);
    }
    return smartTranspose(qualKey, root);
  }

  /** 实际发声的音符(排除闷弦) */
  getPlayedNotes(): number[] {
    return this.stringNotes.filter((n): n is number => n !== null);
  }

  /**
   * 弹奏指定弦号。
   * @param stringNumber 1–6(1=高音 E,6=低音 E)
   */
  pluck(stringNumber: number): number | null {
    if (stringNumber < 1 || stringNumber > 6) return null;
    return this.stringNotes[6 - stringNumber];
  }
}

/** 尝试构建 GuitarChord;失败返回 null(调用方回退到音程和弦) */
export function tryGuitarChord(symbol: string): GuitarChord | null {
  try {
    return new GuitarChord(symbol);
  } catch {
    return null;
  }
}

/**
 * 目标弦不发声时先往上(低音)再往下找替代弦。
 * 返回能发声的弦号,或 null。
 */
export function findAlternativeString(chord: GuitarChord, targetString: number): number | null {
  if (chord.pluck(targetString) !== null) return targetString;
  for (let s = targetString + 1; s <= 6; s++) {
    if (chord.pluck(s) !== null) return s;
  }
  for (let s = targetString - 1; s >= 1; s--) {
    if (chord.pluck(s) !== null) return s;
  }
  return null;
}
