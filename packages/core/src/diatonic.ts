/**
 * 七种自然调式、按调式字母拼写的音阶与调内三和弦推导(I IIm IIIm IV V VIm …)。
 * 由离线演奏(@midide/play-core / @midide/play-ui-web)与 IDE 共用;品质由音程实际推导,
 * 而不是按大调套用。MIDI 约定与本包一致:C4 = 60,tonicOctave 4 即 C4。
 */
/** Seven diatonic modes; harmonic/melodic minor need their own explicit definitions later. */
export const MODE_INTERVALS = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
} as const;

export type Mode = keyof typeof MODE_INTERVALS;
export type TriadQuality = "major" | "minor" | "diminished" | "augmented";
export interface Tonality { tonic: string; mode: Mode; tonicOctave: number }
export interface ScaleNote { degree: number; name: string; midi: number; pitchClass: number }
export interface DiatonicTriad {
  degree: number;
  quality: TriadQuality;
  /** User's requested label style: I, IIm, ...; quality is actually derived. */
  degreeLabel: string;
  symbol: string;
  notes: readonly [number, number, number];
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const NATURAL_PITCHES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"];
const SUFFIX: Record<TriadQuality, string> = { major: "", minor: "m", diminished: "dim", augmented: "aug" };
const DEGREE_SUFFIX: Record<TriadQuality, string> = { major: "", minor: "m", diminished: "°", augmented: "+" };
const pc = (n: number) => ((n % 12) + 12) % 12;

export function assertMidi(note: number): void {
  if (!Number.isInteger(note) || note < 0 || note > 127) throw new RangeError("MIDI note must be an integer in 0..127");
}

function parseTonic(tonic: string): { letter: string; pitch: number } {
  const match = /^([A-G])([#b]{0,2})$/.exec(tonic);
  if (!match || (match[2].includes("#") && match[2].includes("b"))) throw new RangeError("Unsupported tonic spelling");
  const alteration = [...match[2]].reduce((n, c) => n + (c === "#" ? 1 : -1), 0);
  return { letter: match[1], pitch: NATURAL_PITCHES[match[1]] + alteration };
}

/** Preserve the diatonic letter sequence, so F# major has E#, Bb major has Eb. */
function spell(letter: string, targetPitch: number): string {
  const delta = ((pc(targetPitch) - NATURAL_PITCHES[letter] + 18) % 12) - 6;
  return letter + (delta >= 0 ? "#".repeat(delta) : "b".repeat(-delta));
}

export function makeScale(tonality: Tonality): ScaleNote[] {
  const root = parseTonic(tonality.tonic);
  const intervals = MODE_INTERVALS[tonality.mode];
  if (!intervals) throw new RangeError("Unsupported mode");
  if (!Number.isInteger(tonality.tonicOctave)) throw new RangeError("Octave must be an integer");
  const tonicMidi = 12 * (tonality.tonicOctave + 1) + root.pitch;
  const letterIndex = LETTERS.indexOf(root.letter);
  return intervals.map((interval, index) => {
    const midi = tonicMidi + interval;
    assertMidi(midi);
    return { degree: index + 1, name: spell(LETTERS[(letterIndex + index) % 7], midi), midi, pitchClass: pc(midi) };
  });
}

export function deriveTriads(tonality: Tonality): DiatonicTriad[] {
  const scale = makeScale(tonality);
  const pitchAt = (index: number) => scale[index % 7].midi + 12 * Math.floor(index / 7);
  return scale.map((root, i) => {
    const notes: [number, number, number] = [pitchAt(i), pitchAt(i + 2), pitchAt(i + 4)];
    notes.forEach(assertMidi);
    const third = notes[1] - notes[0];
    const fifth = notes[2] - notes[0];
    let quality: TriadQuality;
    if (third === 4 && fifth === 7) quality = "major";
    else if (third === 3 && fifth === 7) quality = "minor";
    else if (third === 3 && fifth === 6) quality = "diminished";
    else if (third === 4 && fifth === 8) quality = "augmented";
    else throw new RangeError("Scale produces a triad outside the supported qualities");
    return { degree: i + 1, quality, degreeLabel: ROMAN[i] + DEGREE_SUFFIX[quality], symbol: root.name + SUFFIX[quality], notes };
  });
}

/** MVP has the six requested scale degrees; the seventh can be exposed later. */
export function chordRow(tonality: Tonality): DiatonicTriad[] {
  return deriveTriads(tonality).slice(0, 6);
}
