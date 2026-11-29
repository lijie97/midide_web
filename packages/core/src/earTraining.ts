import { MAJOR_INTERVALS, NOTE2MIDI } from "./constants";

export type EarLevel = "beginner" | "intermediate" | "advanced";

export const EAR_LEVELS: readonly EarLevel[] = ["beginner", "intermediate", "advanced"];

export const EAR_KEYS = ["C", "G", "D", "A", "E", "F", "Bb", "Eb", "Ab"] as const;

export interface MotifNote {
  degree: number;
  accidental: "" | "#" | "b";
  octaveShift: number;
  beats: number;
}

export interface EarQuestion {
  key: string;
  level: EarLevel;
  notes: MotifNote[];
  midis: number[];
  /** 简谱 token,如 "1" "#4" "1'" */
  tokens: string[];
}

/** 级进只留少数热身;其余是跳进后再级进回填,避免全是 123 */
const BEGINNER: string[] = [
  "1 2 3",
  "3 2 1",
  "1 3 5",
  "5 3 1",
  "1 5 3",
  "1 5 1",
  "3 1 5",
  "5 1 3",
  "1 4 3",
  "1 6 5",
  "3 5 1",
  "2 5 1",
  "5 2 1",
  "1 3 1",
];

const INTERMEDIATE: string[] = [
  "1 5 4 3",
  "1 3 5 1",
  "5 1 3 5",
  "1 6 5 3",
  "1 5 3 1",
  "1 4 3 1",
  "5 2 3 1",
  "1 3 2 5",
  "6 5 3 1",
  "3 6 5 1",
  "1 5 6 3",
  "2 5 1 3",
  "1 7 5 3",
  "3 1 2 5",
  "5 3 6 1",
  "1 4 6 5",
];

const ADVANCED: string[] = [
  "1 5 1' 5",
  "1 6 2 5",
  "5 1 6 3",
  "1 4 6 5",
  "3 1 5 2",
  "1 #4 5 1",
  "7 1' 5 3",
  "1 5 2 6",
  "6 1 5 3 1",
  "1 3 7 5",
  "5 1' 6 5",
  "2 6 5 1",
  "1 5 7 1'",
  "4 1 5 3",
  "1 6 4 2",
  "3 7 5 1",
  "1 2 5 1'",
  "5 1 4 2 1",
  "1 7, 1 5",
  "6 4 1 5",
];

const BANKS: Record<EarLevel, string[]> = {
  beginner: BEGINNER,
  intermediate: INTERMEDIATE,
  advanced: ADVANCED,
};

const TOKEN_RE = /^(#|b)?([1-7])('+|,+)?$/;

export function parseMotifToken(raw: string): Omit<MotifNote, "beats"> | null {
  const m = TOKEN_RE.exec(raw.trim());
  if (!m) return null;
  const accidental = (m[1] ?? "") as "" | "#" | "b";
  const degree = Number(m[2]);
  const marks = m[3] ?? "";
  const octaveShift = marks.startsWith("'") ? marks.length : marks.startsWith(",") ? -marks.length : 0;
  return { degree, accidental, octaveShift };
}

export function motifToken(note: Omit<MotifNote, "beats">): string {
  const oct = note.octaveShift > 0 ? "'".repeat(note.octaveShift) : ",".repeat(-note.octaveShift);
  return `${note.accidental}${note.degree}${oct}`;
}

export function degreeToMidi(note: Omit<MotifNote, "beats">, key: string): number {
  const root = NOTE2MIDI[normalizeKey(key)] ?? 60;
  const acc = note.accidental === "#" ? 1 : note.accidental === "b" ? -1 : 0;
  return root + MAJOR_INTERVALS[note.degree - 1]! + acc + 12 * note.octaveShift;
}

export function midiToMotifNote(midi: number, key: string): Omit<MotifNote, "beats"> | null {
  const root = NOTE2MIDI[normalizeKey(key)] ?? 60;
  const rel = midi - root;
  const octaveShift = Math.floor(rel / 12);
  const pc = rel - octaveShift * 12;
  let degree = MAJOR_INTERVALS.indexOf(pc);
  let accidental: "" | "#" | "b" = "";
  if (degree < 0) {
    degree = MAJOR_INTERVALS.indexOf(pc - 1);
    accidental = "#";
  }
  if (degree < 0) return null;
  return { degree: degree + 1, accidental, octaveShift };
}

function normalizeKey(key: string): string {
  const s = key.trim();
  if (!s) return "C";
  const head = s[0]!.toUpperCase();
  return s.length > 1 && (s[1] === "#" || s[1] === "b") ? head + s[1] : head;
}

function rhythmsFor(len: number, rng: () => number): number[] {
  if (len <= 3) return rng() < 0.5 ? [1, 1, 2] : [0.5, 0.5, 2];
  if (len === 4) {
    const picks = [
      [1, 1, 1, 1],
      [0.5, 0.5, 1, 2],
      [1, 0.5, 0.5, 2],
    ];
    return picks[Math.floor(rng() * picks.length)]!;
  }
  const picks = [
    [0.5, 0.5, 0.5, 0.5, 2],
    [1, 0.5, 0.5, 1, 1],
    [0.5, 0.5, 1, 1, 1],
  ];
  return picks[Math.floor(rng() * picks.length)]!;
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

/** 把度数序列规范成相对首音八度,便于判分 */
export function relativeContour(notes: readonly Omit<MotifNote, "beats">[]): string[] {
  if (notes.length === 0) return [];
  const shift = notes[0]!.octaveShift;
  return notes.map((n) => motifToken({ ...n, octaveShift: n.octaveShift - shift }));
}

export function sameMotif(
  expected: readonly Omit<MotifNote, "beats">[],
  got: readonly Omit<MotifNote, "beats">[],
): boolean {
  if (expected.length !== got.length) return false;
  const a = relativeContour(expected);
  const b = relativeContour(got);
  return a.every((tok, i) => tok === b[i]);
}

export function parseAnswerTokens(text: string): Omit<MotifNote, "beats">[] {
  return text
    .trim()
    .split(/[\s,]+/)
    .map(parseMotifToken)
    .filter((n): n is Omit<MotifNote, "beats"> => n != null);
}

export interface MakeQuestionOptions {
  level: EarLevel;
  /** 初级/中级用;高级忽略(随机调) */
  key?: string;
  rng?: () => number;
}

export function makeEarQuestion(opts: MakeQuestionOptions): EarQuestion {
  const rng = opts.rng ?? Math.random;
  const level = opts.level;
  const key = level === "advanced" ? pick(EAR_KEYS, rng) : normalizeKey(opts.key ?? "C");
  const pattern = pick(BANKS[level], rng);
  const tokens = pattern.split(/\s+/);
  const beats = rhythmsFor(tokens.length, rng);
  const notes: MotifNote[] = tokens.map((tok, i) => {
    const parsed = parseMotifToken(tok);
    if (!parsed) throw new Error(`bad motif token: ${tok}`);
    return { ...parsed, beats: beats[i] ?? 1 };
  });
  return {
    key,
    level,
    notes,
    midis: notes.map((n) => degreeToMidi(n, key)),
    tokens: notes.map(motifToken),
  };
}

export function questionToMidide(q: EarQuestion, opts?: { withTonic?: boolean; tempo?: number }): string {
  const tempo = opts?.tempo ?? 88;
  const body = q.notes.map((n) => `${motifToken(n)}${beatLetter(n.beats)}`).join(" ");
  const lead = opts?.withTonic ? `1h 0e ${body}` : body;
  return `#TITLE=ear\n#KEY=${q.key}\n#TEMPO=${tempo}\n#TIME=4/4\n#UNIT=q\n#CHORD_PATTERN=\n\n${lead} ||\n`;
}

export function tonicMidide(key: string, tempo = 88): string {
  return `#TITLE=tonic\n#KEY=${key}\n#TEMPO=${tempo}\n#TIME=4/4\n#UNIT=q\n#CHORD_PATTERN=\n\n1h ||\n`;
}

function beatLetter(beats: number): string {
  if (beats >= 2) return "h";
  if (beats >= 1) return "q";
  return "e";
}

export function isEarLevel(value: string): value is EarLevel {
  return (EAR_LEVELS as readonly string[]).includes(value);
}
