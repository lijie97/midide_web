import type { TimeSignature } from "../types";
import type { PatternGenerator } from "./types";
import { BlockChordPattern } from "./block";
import { ArpeggioChordPattern } from "./arpeggio";
import { GuitarStrumsPattern } from "./guitar";
import { RhythmicArpeggioPattern } from "./rhythmic";
import { BassPattern } from "./bass";
import { DrumPattern } from "./drum";
import { PianoBasicBassPattern } from "./pianoBass";
import { GuitarArpeggioChordPattern } from "./guitarArpeggio";
import { AdvancedGuitarBlockPattern } from "./advancedGuitar";

export * from "./types";
export {
  BlockChordPattern,
  ArpeggioChordPattern,
  GuitarStrumsPattern,
  RhythmicArpeggioPattern,
  BassPattern,
  DrumPattern,
  PianoBasicBassPattern,
  GuitarArpeggioChordPattern,
  AdvancedGuitarBlockPattern,
};

type PatternFactory = (ts: TimeSignature) => PatternGenerator;

/**
 * 模式注册表(对齐原版 chord_utils.get_chord_pattern)。
 * 名称含 "drum" 的模式自动走 GM 鼓通道。
 */
const REGISTRY: Record<string, PatternFactory> = {
  block: () => new BlockChordPattern(),
  arpeggio: () => new ArpeggioChordPattern(),
  guitar: () => new GuitarStrumsPattern(),
  rhythmic: (ts) => new RhythmicArpeggioPattern(ts),
  piano_bass: () => new PianoBasicBassPattern(),

  adv_guitar: (ts) => new AdvancedGuitarBlockPattern(ts, "basic"),
  // folk: 稍短延音 + 更紧扫弦,减轻粘连/layback
  folk_guitar: (ts) => new AdvancedGuitarBlockPattern(ts, "folk", "acoustic_steel", 0.015, 0.5),
  rock_guitar: (ts) => new AdvancedGuitarBlockPattern(ts, "rock", "electric_jazz", 0.02, 0.5),
  ballad_guitar: (ts) => new AdvancedGuitarBlockPattern(ts, "ballad", "acoustic_steel", 0.025, 0.7),
  country_guitar: (ts) => new AdvancedGuitarBlockPattern(ts, "country", "acoustic_steel", 0.02, 0.55),
  waltz_guitar: () =>
    new AdvancedGuitarBlockPattern({ numerator: 3, denominator: 4 }, "waltz", "acoustic_nylon", 0.02, 0.6),
  guitar_arpeggio: (ts) => new GuitarArpeggioChordPattern(ts),

  bass: (ts) => new BassPattern(ts, "basic"),
  walking_bass: (ts) => new BassPattern(ts, "walking"),
  rock_bass: (ts) => new BassPattern(ts, "rock"),
  funk_bass: (ts) => new BassPattern(ts, "funk"),
  country_bass: (ts) => new BassPattern(ts, "country"),
  waltz_bass: () => new BassPattern({ numerator: 3, denominator: 4 }, "waltz"),

  drum: (ts) => new DrumPattern(ts, "basic"),
  rock_drum: (ts) => new DrumPattern(ts, "rock", "hard"),
  pop_drum: (ts) => new DrumPattern(ts, "pop", "medium"),
  funk_drum: (ts) => new DrumPattern(ts, "funk", "medium"),
  ballad_drum: (ts) => new DrumPattern(ts, "ballad", "soft"),
  shuffle_drum: (ts) => new DrumPattern(ts, "shuffle", "medium"),
  latin_drum: (ts) => new DrumPattern(ts, "latin", "medium"),
  metal_drum: (ts) => new DrumPattern(ts, "metal", "hard"),
  waltz_drum: () => new DrumPattern({ numerator: 3, denominator: 4 }, "waltz", "soft"),
  jazz_waltz_drum: () => new DrumPattern({ numerator: 3, denominator: 4 }, "jazz_waltz", "medium"),
  march_drum: () => new DrumPattern({ numerator: 2, denominator: 4 }, "march", "hard"),
  irish_drum: () => new DrumPattern({ numerator: 6, denominator: 8 }, "irish", "medium"),
};

export function createPattern(name: string, ts: TimeSignature): PatternGenerator | null {
  const factory = REGISTRY[name.toLowerCase()];
  return factory ? factory(ts) : null;
}

export function knownPatternNames(): string[] {
  return Object.keys(REGISTRY);
}
