/** MIDI notes → chord symbol detection (ported from midi_parser/chord_detection.py). */

export const NOTE_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
export const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

/** Key → prefer sharps (true) or flats (false). */
export const KEY_ACCIDENTAL_PREFERENCE: Record<string, boolean> = {
  C: true,
  "C#": true,
  Db: false,
  D: true,
  "D#": true,
  Eb: false,
  E: true,
  F: false,
  "F#": true,
  Gb: false,
  G: true,
  "G#": true,
  Ab: false,
  A: true,
  "A#": true,
  Bb: false,
  B: true,
};

export interface ChordPattern {
  quality: string;
  suffix: string;
  intervals: ReadonlySet<number>;
}

function pat(quality: string, suffix: string, intervals: number[]): ChordPattern {
  return { quality, suffix, intervals: new Set(intervals) };
}

export const CHORD_PATTERNS: readonly ChordPattern[] = [
  pat("dominant_thirteenth", "13", [0, 2, 4, 5, 7, 9, 10]),
  pat("dominant_eleventh", "11", [0, 2, 4, 5, 7, 10]),
  pat("major_ninth", "maj9", [0, 4, 7, 11, 14]),
  pat("minor_ninth", "m9", [0, 3, 7, 10, 14]),
  pat("dominant_ninth", "9", [0, 2, 4, 7, 10]),
  pat("major_seventh", "maj7", [0, 4, 7, 11]),
  pat("minor_seventh", "m7", [0, 3, 7, 10]),
  pat("dominant_seventh", "7", [0, 4, 7, 10]),
  pat("half_diminished", "m7b5", [0, 3, 6, 10]),
  pat("diminished_seventh", "dim7", [0, 3, 6, 9]),
  pat("add_thirteenth", "add13", [0, 4, 7, 9, 14]),
  pat("minor_add_thirteenth", "madd13", [0, 3, 7, 9, 14]),
  pat("major_sixth", "6", [0, 4, 7, 9]),
  pat("minor_sixth", "m6", [0, 3, 7, 9]),
  pat("add_ninth", "add9", [0, 4, 7, 14]),
  pat("minor_add_ninth", "madd9", [0, 3, 7, 14]),
  pat("add_eleventh", "add11", [0, 4, 5, 7]),
  pat("minor_add_eleventh", "madd11", [0, 3, 5, 7]),
  pat("add_eleventh_high", "add11", [0, 4, 7, 17]),
  pat("minor_add_eleventh_high", "madd11", [0, 3, 7, 17]),
  pat("augmented", "aug", [0, 4, 8]),
  pat("diminished", "dim", [0, 3, 6]),
  pat("suspended_fourth", "sus4", [0, 5, 7]),
  pat("suspended_second", "sus2", [0, 2, 7]),
  pat("major", "", [0, 4, 7]),
  pat("minor", "m", [0, 3, 7]),
];

export interface DetectedChord {
  rootPc: number;
  pattern: ChordPattern;
  pitchClasses: ReadonlySet<number>;
  preferSharps: boolean;
  name: string;
  rootName: string;
}

function noteNames(preferSharps: boolean): readonly string[] {
  return preferSharps ? NOTE_NAMES_SHARP : NOTE_NAMES_FLAT;
}

function makeDetected(
  rootPc: number,
  pattern: ChordPattern,
  pitchClasses: ReadonlySet<number>,
  preferSharps: boolean,
): DetectedChord {
  const names = noteNames(preferSharps);
  return {
    rootPc,
    pattern,
    pitchClasses,
    preferSharps,
    name: `${names[rootPc]}${pattern.suffix}`,
    rootName: names[rootPc],
  };
}

function uniquePitchClasses(notes: Iterable<number>): Set<number> {
  const pcs = new Set<number>();
  for (const n of notes) pcs.add(((n % 12) + 12) % 12);
  return pcs;
}

function isSubset(needle: ReadonlySet<number>, haystack: ReadonlySet<number>): boolean {
  for (const v of needle) if (!haystack.has(v)) return false;
  return true;
}

/** Intervals from root, including cross-octave up to 2 octaves. */
function computeIntervalsFromRoot(notes: Iterable<number>, rootNote: number): Set<number> {
  const intervals = new Set<number>();
  const rootPc = ((rootNote % 12) + 12) % 12;

  for (const note of notes) {
    const pc = ((note % 12) + 12) % 12;
    intervals.add((pc - rootPc + 12) % 12);
    if (note > rootNote) {
      const octaveInterval = note - rootNote;
      if (octaveInterval <= 24) intervals.add(octaveInterval);
    }
  }
  return intervals;
}

export function detectChordFromPitchClasses(
  pitchClasses: Iterable<number>,
  preferSharps = true,
): DetectedChord | null {
  const pcs = uniquePitchClasses(pitchClasses);
  if (pcs.size < 3) return null;

  let bestMatch: DetectedChord | null = null;
  let bestSize = -1;
  let bestPatternIndex = CHORD_PATTERNS.length;

  const sortedPcs = [...pcs].sort((a, b) => a - b);
  for (const rootPc of sortedPcs) {
    const normalized = new Set([...pcs].map((pc) => (pc - rootPc + 12) % 12));
    for (let idx = 0; idx < CHORD_PATTERNS.length; idx++) {
      const pattern = CHORD_PATTERNS[idx];
      if (!isSubset(pattern.intervals, normalized)) continue;
      const size = pattern.intervals.size;
      if (size > bestSize || (size === bestSize && idx < bestPatternIndex)) {
        bestMatch = makeDetected(rootPc, pattern, pcs, preferSharps);
        bestSize = size;
        bestPatternIndex = idx;
      }
    }
  }
  return bestMatch;
}

/**
 * Detect a chord from held MIDI notes (0–127).
 * Prefers bass-as-root, then richer patterns, then earlier pattern index.
 */
export function detectChordFromMidiNotes(
  notes: Iterable<number>,
  preferSharps = true,
): DetectedChord | null {
  const notesList = [...new Set(notes)].sort((a, b) => a - b);
  if (notesList.length < 3) return null;

  const pcs = uniquePitchClasses(notesList);
  let bestMatch: DetectedChord | null = null;
  let bestSize = -1;
  let bestPatternIndex = CHORD_PATTERNS.length;
  let bestIsBassRoot = false;

  const bassNote = notesList[0];
  const rootCandidates = [bassNote, ...notesList.filter((n) => n !== bassNote)];

  for (const rootNote of rootCandidates) {
    const rootPc = ((rootNote % 12) + 12) % 12;
    if (!pcs.has(rootPc)) continue;

    const isBassRoot = rootNote === bassNote;
    const intervals = computeIntervalsFromRoot(notesList, rootNote);

    for (let idx = 0; idx < CHORD_PATTERNS.length; idx++) {
      const pattern = CHORD_PATTERNS[idx];
      if (!isSubset(pattern.intervals, intervals)) continue;

      const size = pattern.intervals.size;
      let shouldUpdate = false;
      if (isBassRoot && !bestIsBassRoot) {
        shouldUpdate = true;
      } else if (isBassRoot === bestIsBassRoot) {
        if (size > bestSize) shouldUpdate = true;
        else if (size === bestSize && idx < bestPatternIndex) shouldUpdate = true;
      }

      if (shouldUpdate) {
        bestMatch = makeDetected(rootPc, pattern, pcs, preferSharps);
        bestSize = size;
        bestPatternIndex = idx;
        bestIsBassRoot = isBassRoot;
      }
    }
  }

  return bestMatch;
}

export function preferSharpsForKey(key: string): boolean {
  return KEY_ACCIDENTAL_PREFERENCE[key] ?? true;
}
