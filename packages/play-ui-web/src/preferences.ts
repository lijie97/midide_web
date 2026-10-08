import { MODE_INTERVALS } from "@midide/play-core";
import type { Mode } from "@midide/play-core";

export const ROOT_OPTIONS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
export const PREFERENCES_KEY = "midide.play.preferences.v1";
export interface PlayPreferences {
  schemaVersion: 1;
  tonic: string;
  mode: Mode;
  octaves: [number, number];
  volume: number;
}
type ReadStorage = { getItem(key: string): string | null };
type WriteStorage = { setItem(key: string, value: string): void };
const defaults = (): PlayPreferences => ({ schemaVersion: 1, tonic: "C", mode: "ionian", octaves: [4, 3], volume: 0.7 });

function valid(value: unknown): value is PlayPreferences {
  if (!value || typeof value !== "object") return false;
  const prefs = value as Partial<PlayPreferences>;
  return prefs.schemaVersion === 1 && typeof prefs.tonic === "string" &&
    ROOT_OPTIONS.some(root => root === prefs.tonic) && typeof prefs.mode === "string" &&
    Object.hasOwn(MODE_INTERVALS, prefs.mode) && Array.isArray(prefs.octaves) &&
    prefs.octaves.length === 2 && prefs.octaves.every(octave => Number.isInteger(octave) && octave >= 1 && octave <= 6) &&
    typeof prefs.volume === "number" && Number.isFinite(prefs.volume) && prefs.volume >= 0 && prefs.volume <= 1;
}

/** Corrupt, old, unavailable or blocked storage never prevents instrument startup. */
export function readPlayPreferences(storage?: ReadStorage): PlayPreferences {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(PREFERENCES_KEY);
    if (!raw) return defaults();
    const prefs: unknown = JSON.parse(raw);
    if (!valid(prefs)) return defaults();
    return { schemaVersion: 1, tonic: prefs.tonic, mode: prefs.mode, octaves: [...prefs.octaves], volume: prefs.volume };
  } catch { return defaults(); }
}

export function writePlayPreferences(prefs: PlayPreferences, storage?: WriteStorage): boolean {
  if (!valid(prefs)) return false;
  try {
    (storage ?? globalThis.localStorage).setItem(PREFERENCES_KEY, JSON.stringify(prefs));
    return true;
  } catch { return false; }
}
