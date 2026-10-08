export * from "./types";
export * from "./constants";
export { compile } from "./compile";
export { lex, tokenBeats, NOTE_RE, REST_RE, CHORD_RE, PATTERN_SWITCH_RE } from "./lexer";
export type { ScoreToken, NoteToken, RestToken, ChordToken, BarlineToken, MetaToken, CommentToken, PatternSwitchToken } from "./lexer";
export { parseChordSymbol, chordNoteAt, isKnownQuality } from "./chords";
export type { ParsedChord } from "./chords";
export {
  detectChordFromMidiNotes,
  detectChordFromPitchClasses,
  preferSharpsForKey,
  KEY_ACCIDENTAL_PREFERENCE,
  NOTE_NAMES_SHARP,
  NOTE_NAMES_FLAT,
  CHORD_PATTERNS,
} from "./chordDetection";
export type { DetectedChord, ChordPattern } from "./chordDetection";
export { midiToPitchName, clampMidi } from "./pitch";
export { MODE_INTERVALS, assertMidi, makeScale, deriveTriads, chordRow } from "./diatonic";
export type { Mode, TriadQuality, Tonality, ScaleNote, DiatonicTriad } from "./diatonic";
export { encodeMidi } from "./midi/encoder";
export type { EncodeOptions } from "./midi/encoder";
export { createPattern, knownPatternNames } from "./patterns";
export type { PatternGenerator, PatternNote, PatternWindow } from "./patterns";
export { GuitarChord, tryGuitarChord } from "./guitarChord";
