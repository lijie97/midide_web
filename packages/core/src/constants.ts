export const TICKS_PER_BEAT = 480;

/** 大调度数 → 半音 */
export const MAJOR_INTERVALS = [0, 2, 4, 5, 7, 9, 11];

/** 时值字母 → 四分音拍 */
export const DUR2BEAT: Record<string, number> = {
  w: 4,
  h: 2,
  q: 1,
  e: 0.5,
  s: 0.25,
  t: 0.125,
};

/** 音名 → MIDI(C4 = 60) */
export const NOTE2MIDI: Record<string, number> = {
  C: 60, "C#": 61, Db: 61,
  D: 62, "D#": 63, Eb: 63,
  E: 64,
  F: 65, "F#": 66, Gb: 66,
  G: 67, "G#": 68, Ab: 68,
  A: 69, "A#": 70, Bb: 70,
  B: 71,
};

export const PITCH_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const MELODY_VELOCITY = 64;
export const CHORD_VELOCITY = 50;

export const DRUM_CHANNEL = 9;
export const MAX_GUITAR_FRET = 24;
export const METRO_NOTE = 37;
