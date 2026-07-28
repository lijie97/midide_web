import { PITCH_NAMES } from "./constants";

/** MIDI 音高 → 人类可读音名(C4 = 60) */
export function midiToPitchName(midi: number): string {
  const name = PITCH_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

export function clampMidi(midi: number): number {
  return Math.max(0, Math.min(127, midi));
}
