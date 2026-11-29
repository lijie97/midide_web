export * from "./types";
export * from "./constants";
export { compile } from "./compile";
export { lex, tokenBeats, NOTE_RE, REST_RE, CHORD_RE, PATTERN_SWITCH_RE } from "./lexer";
export type { ScoreToken, NoteToken, RestToken, ChordToken, BarlineToken, MetaToken, CommentToken, PatternSwitchToken } from "./lexer";
export { parseChordSymbol, chordNoteAt, isKnownQuality } from "./chords";
export type { ParsedChord } from "./chords";
export { romanChordName } from "./romanChord";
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
export { encodeMidi } from "./midi/encoder";
export type { EncodeOptions } from "./midi/encoder";
export {
  TEMPERAMENTS,
  TEMPERAMENT_IDS,
  temperamentInfo,
  isTemperamentId,
  keyToPitchClass,
  scaleOffsets,
  centsFromEqual,
  a4Cents,
  playbackCents,
  temperedHz,
  pitchClassName,
} from "./temperament";
export type { TemperamentId, TemperamentInfo } from "./temperament";
export {
  EAR_LEVELS,
  EAR_KEYS,
  parseMotifToken,
  motifToken,
  degreeToMidi,
  midiToMotifNote,
  relativeContour,
  sameMotif,
  parseAnswerTokens,
  makeEarQuestion,
  questionToMidide,
  tonicMidide,
  isEarLevel,
} from "./earTraining";
export type { EarLevel, MotifNote, EarQuestion, MakeQuestionOptions } from "./earTraining";
export { createPattern, knownPatternNames, parseRhythmGrid, parseCustomPattern, GUITAR_PRESETS } from "./patterns";
export {
  humanize,
  humanizeSettingsFor,
  parseHumanizeValue,
  parseSwingValue,
  HUMANIZE_LEVELS,
} from "./humanize";
export type { HumanizeSettings, HumanizeLevel, SwingSpec } from "./humanize";
export { isSectionLabel, planDrumBars, varyDrumTrack } from "./drumVariation";
export type { DrumBarPlan, DrumBarRole } from "./drumVariation";
export type { PatternGenerator, PatternNote, PatternWindow } from "./patterns";
export { GuitarChord, tryGuitarChord } from "./guitarChord";
export { GUITAR_CHORD_VOICINGS } from "./data/guitarChords";
export { assignMelodyFingering, guitarCandidates, STANDARD_TUNING } from "./guitarFingering";
export {
  scoreToAlphaTex,
  guitarAccompanimentTracks,
  decomposeDuration,
  DEFAULT_GUITAR_SHEET_OPTIONS,
} from "./sheet/alphaTex";
export type { GuitarSheetOptions } from "./sheet/alphaTex";
export type { GuitarVoicing } from "./data/guitarChords";
