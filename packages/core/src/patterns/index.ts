import type { TimeSignature } from "../types";
import type { PatternGenerator } from "./types";
import { BlockChordPattern } from "./block";
import { ArpeggioChordPattern } from "./arpeggio";
import { GuitarStrumsPattern } from "./guitar";
import { RhythmicArpeggioPattern } from "./rhythmic";
import { BassPattern } from "./bass";
import { DrumPattern } from "./drum";
import { PianoBasicBassPattern } from "./pianoBass";
import {
  GUITAR_PRESETS,
  GridGuitarPattern,
  createCustomPattern,
  createGuitarPreset,
  type CustomPatternDef,
} from "./rhythmGrid";

export * from "./types";
export {
  BlockChordPattern,
  ArpeggioChordPattern,
  GuitarStrumsPattern,
  RhythmicArpeggioPattern,
  BassPattern,
  DrumPattern,
  PianoBasicBassPattern,
  GridGuitarPattern,
};
export { parseRhythmGrid, parseCustomPattern, GUITAR_PRESETS } from "./rhythmGrid";
export type { CustomPatternDef, RhythmGrid, GridCell, GridHit, GuitarPreset } from "./rhythmGrid";

type PatternFactory = (ts: TimeSignature) => PatternGenerator;

const WALTZ: TimeSignature = { numerator: 3, denominator: 4 };

/**
 * 伴奏模式注册表。
 * 名称含 "drum" 的模式自动走 GM 鼓通道。
 * 吉他扫弦/分解和弦统一由节奏网格预设生成(见 rhythmGrid.ts)。
 */
const REGISTRY: Record<string, PatternFactory> = {
  block: () => new BlockChordPattern(),
  arpeggio: () => new ArpeggioChordPattern(),
  guitar: () => new GuitarStrumsPattern(),
  rhythmic: (ts) => new RhythmicArpeggioPattern(ts),
  piano_bass: () => new PianoBasicBassPattern(),

  ...Object.fromEntries(
    Object.keys(GUITAR_PRESETS).map((name): [string, PatternFactory] => [name, (ts) => createGuitarPreset(name, ts)!]),
  ),

  bass: (ts) => new BassPattern(ts, "basic"),
  walking_bass: (ts) => new BassPattern(ts, "walking"),
  rock_bass: (ts) => new BassPattern(ts, "rock"),
  funk_bass: (ts) => new BassPattern(ts, "funk"),
  country_bass: (ts) => new BassPattern(ts, "country"),
  root_fifth_bass: (ts) => new BassPattern(ts, "root_fifth"),
  reggae_bass: (ts) => new BassPattern(ts, "reggae"),
  bossa_bass: (ts) => new BassPattern(ts, "bossa"),
  shuffle_bass: (ts) => new BassPattern(ts, "shuffle"),
  waltz_bass: () => new BassPattern(WALTZ, "waltz"),

  drum: (ts) => new DrumPattern(ts, "basic"),
  rock_drum: (ts) => new DrumPattern(ts, "rock", "hard"),
  pop_drum: (ts) => new DrumPattern(ts, "pop", "medium"),
  funk_drum: (ts) => new DrumPattern(ts, "funk", "medium"),
  ballad_drum: (ts) => new DrumPattern(ts, "ballad", "soft"),
  shuffle_drum: (ts) => new DrumPattern(ts, "shuffle", "medium"),
  latin_drum: (ts) => new DrumPattern(ts, "latin", "medium"),
  metal_drum: (ts) => new DrumPattern(ts, "metal", "hard"),
  reggae_drum: (ts) => new DrumPattern(ts, "reggae", "medium"),
  bossa_drum: (ts) => new DrumPattern(ts, "bossa", "soft"),
  cajon_drum: (ts) => new DrumPattern(ts, "cajon", "medium"),
  waltz_drum: () => new DrumPattern(WALTZ, "waltz", "soft"),
  jazz_waltz_drum: () => new DrumPattern(WALTZ, "jazz_waltz", "medium"),
  march_drum: () => new DrumPattern({ numerator: 2, denominator: 4 }, "march", "hard"),
  irish_drum: () => new DrumPattern({ numerator: 6, denominator: 8 }, "irish", "medium"),
  six_eight_drum: () => new DrumPattern({ numerator: 6, denominator: 8 }, "ballad", "soft"),
};

/**
 * 按名称创建伴奏模式。文件内 `#STRUM=` / `#PICK=` 定义的同名模式优先于内置模式。
 */
export function createPattern(
  name: string,
  ts: TimeSignature,
  custom?: ReadonlyMap<string, CustomPatternDef>,
): PatternGenerator | null {
  const key = name.toLowerCase();
  const def = custom?.get(key);
  if (def) return createCustomPattern(def);
  const factory = REGISTRY[key];
  return factory ? factory(ts) : null;
}

export function knownPatternNames(): string[] {
  return Object.keys(REGISTRY);
}
