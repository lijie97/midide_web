import { MAJOR_INTERVALS, NOTE2MIDI } from "./constants";
import { parseChordSymbol } from "./chords";

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const LETTER_PC: Record<(typeof LETTERS)[number], number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"] as const;

/** 和弦品质后缀。级数一律大写，小三用 m，如 VIm、IIm7。 */
const QUALITY_SUFFIX: Record<string, string> = {
  "": "",
  m: "m",
  min: "m",
  maj7: "maj7",
  M7: "maj7",
  m7: "m7",
  min7: "m7",
  "7": "7",
  dim: "°",
  o: "°",
  "°": "°",
  dim7: "°7",
  o7: "°7",
  "°7": "°7",
  m7b5: "m7b5",
  "ø": "ø7",
  aug: "+",
  "+": "+",
  sus4: "sus4",
  sus2: "sus2",
  "6": "6",
  m6: "m6",
  "9": "9",
  m9: "m9",
  min9: "m9",
  maj9: "maj9",
  M9: "maj9",
  "11": "11",
  "13": "13",
  "7#9": "7#9",
  "7(9#)": "7#9",
  "7(9)": "9",
  add9: "add9",
  madd9: "madd9",
  add11: "add11",
  madd11: "madd11",
  add13: "add13",
  madd13: "madd13",
};

interface SpelledDegree {
  letter: (typeof LETTERS)[number];
  /** -2..+2，相对该音名字母的变音 */
  acc: number;
}

function normalizeKey(key: string): string | null {
  const s = key.trim();
  if (!s) return "C";
  const head = s[0]!.toUpperCase();
  const name = s.length > 1 && (s[1] === "#" || s[1] === "b") ? head + s[1] : head;
  return name in NOTE2MIDI ? name : null;
}

/** 大调七个音级的音名拼写，用于和和弦根音比较升降。 */
function spellMajorScale(key: string): SpelledDegree[] | null {
  const name = normalizeKey(key);
  if (!name) return null;
  const tonicLetter = name[0] as (typeof LETTERS)[number];
  const tonicAcc = name[1] === "#" ? 1 : name[1] === "b" ? -1 : 0;
  const tonicIdx = LETTERS.indexOf(tonicLetter);
  const tonicPc = (LETTER_PC[tonicLetter] + tonicAcc + 12) % 12;

  return MAJOR_INTERVALS.map((interval, degree) => {
    const letter = LETTERS[(tonicIdx + degree) % 7]!;
    const targetPc = (tonicPc + interval) % 12;
    let acc = (targetPc - LETTER_PC[letter] + 12) % 12;
    if (acc > 6) acc -= 12;
    return { letter, acc };
  });
}

function accidentalPrefix(delta: number): string | null {
  if (delta === 0) return "";
  if (delta === 1) return "#";
  if (delta === -1) return "b";
  if (delta === 2) return "##";
  if (delta === -2) return "bb";
  return null;
}

function qualitySuffix(qualRaw: string): string {
  return Object.prototype.hasOwnProperty.call(QUALITY_SUFFIX, qualRaw) ? QUALITY_SUFFIX[qualRaw]! : qualRaw;
}

/**
 * 音名和弦 → 相对调号的罗马数字级数。
 * C 大调 Cmaj7 → Imaj7，G7 → V7，Dm → IIm，Am → VIm，Bb → bVII。
 * 无和弦或无法解析时返回 null。
 */
export function romanChordName(symbol: string, key: string): string | null {
  const parsed = parseChordSymbol(symbol);
  if (!parsed || !parsed.root || parsed.notes.length === 0) return null;

  const scale = spellMajorScale(key);
  if (!scale) return null;

  const letter = parsed.root[0]!.toUpperCase() as (typeof LETTERS)[number];
  const degree = scale.findIndex((step) => step.letter === letter);
  if (degree < 0) return null;

  const chordAcc = parsed.root[1] === "#" ? 1 : parsed.root[1] === "b" ? -1 : 0;
  const prefix = accidentalPrefix(chordAcc - scale[degree]!.acc);
  if (prefix === null) return null;

  return prefix + ROMAN[degree]! + qualitySuffix(parsed.quality);
}
