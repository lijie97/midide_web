import { create } from "zustand";
import {
  HUMANIZE_LEVELS,
  humanize,
  humanizeSettingsFor,
  isTemperamentId,
  keyToPitchClass,
  playbackCents,
  temperamentInfo,
  type ScoreIR,
  type TemperamentId,
} from "@midide/core";
import { playback } from "../audio/playback";

const STORAGE_KEY = "midide.settings";

export const A4_PRESETS = [415, 430, 432, 440, 442, 444] as const;

/** 试听/实时键会用到的 GM 音色 */
export const TUNING_PROGRAMS = [0, 24, 25, 26, 32, 33, 48];

export type TonicMode = "score" | "fixed";

export interface AppSettings {
  temperament: TemperamentId;
  a4Hz: number;
  tonicMode: TonicMode;
  fixedTonic: string;
  /** 自然化演奏强度 0–100;文件头 #HUMANIZE= 优先 */
  humanize: number;
  /** 鼓的变化与过门强度 0–100;文件头 #DRUM_VARIATION= 优先 */
  drumVariation: number;
}

const DEFAULTS: AppSettings = {
  temperament: "equal",
  a4Hz: 440,
  tonicMode: "score",
  fixedTonic: "C",
  humanize: HUMANIZE_LEVELS.light,
  drumVariation: HUMANIZE_LEVELS.medium,
};

function clampA4(hz: number): number {
  if (!Number.isFinite(hz)) return 440;
  return Math.min(480, Math.max(380, hz));
}

function clampHumanize(v: number, fallback = DEFAULTS.humanize): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.min(100, Math.max(0, Math.round(v)));
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      temperament: parsed.temperament && isTemperamentId(parsed.temperament) ? parsed.temperament : DEFAULTS.temperament,
      a4Hz: clampA4(Number(parsed.a4Hz ?? DEFAULTS.a4Hz)),
      tonicMode: parsed.tonicMode === "fixed" ? "fixed" : "score",
      fixedTonic: typeof parsed.fixedTonic === "string" && parsed.fixedTonic ? parsed.fixedTonic : "C",
      humanize: clampHumanize(Number(parsed.humanize ?? DEFAULTS.humanize)),
      drumVariation: clampHumanize(Number(parsed.drumVariation ?? DEFAULTS.drumVariation), DEFAULTS.drumVariation),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function persist(s: AppSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

interface SettingsState extends AppSettings {
  setTemperament(id: TemperamentId): void;
  setA4Hz(hz: number): void;
  setTonicMode(mode: TonicMode): void;
  setFixedTonic(key: string): void;
  setHumanize(amount: number): void;
  setDrumVariation(amount: number): void;
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...loadSettings(),

  setTemperament(id) {
    const next = { ...slice(get()), temperament: id };
    set(next);
    persist(next);
  },
  setA4Hz(hz) {
    const next = { ...slice(get()), a4Hz: clampA4(hz) };
    set(next);
    persist(next);
  },
  setTonicMode(mode) {
    const next = { ...slice(get()), tonicMode: mode };
    set(next);
    persist(next);
  },
  setFixedTonic(key) {
    const next = { ...slice(get()), fixedTonic: key };
    set(next);
    persist(next);
  },
  setHumanize(amount) {
    const next = { ...slice(get()), humanize: clampHumanize(amount) };
    set(next);
    persist(next);
  },
  setDrumVariation(amount) {
    const next = { ...slice(get()), drumVariation: clampHumanize(amount, DEFAULTS.drumVariation) };
    set(next);
    persist(next);
  },
}));

function slice(s: SettingsState): AppSettings {
  return {
    temperament: s.temperament,
    a4Hz: s.a4Hz,
    tonicMode: s.tonicMode,
    fixedTonic: s.fixedTonic,
    humanize: s.humanize,
    drumVariation: s.drumVariation,
  };
}

/** 播放与导出用的演奏版 IR:套用自然化设置(乐谱显示仍用原 IR) */
export function performanceIr(ir: ScoreIR): ScoreIR {
  const { humanize: amount, drumVariation } = useSettings.getState();
  return humanize(ir, humanizeSettingsFor(ir.meta, amount, drumVariation));
}

export function resolveTonicKey(settings: AppSettings, scoreKey: string): string {
  if (!temperamentInfo(settings.temperament).keyed) return scoreKey;
  return settings.tonicMode === "fixed" ? settings.fixedTonic : scoreKey;
}

export function centsFnFor(
  settings: AppSettings,
  scoreKey: string,
): ((midi: number) => number) | null {
  const tonicPc = keyToPitchClass(resolveTonicKey(settings, scoreKey));
  if (settings.temperament === "equal" && Math.abs(settings.a4Hz - 440) < 0.05) return null;
  return (midi) => playbackCents(settings.temperament, midi, tonicPc, settings.a4Hz);
}

export function syncPlaybackTuning(scoreKey: string, extraPrograms: Iterable<number> = []): void {
  if (playback.status !== "ready") return;
  const settings = useSettings.getState();
  playback.applyKeyTuning(centsFnFor(settings, scoreKey), [...TUNING_PROGRAMS, ...extraPrograms]);
}

export function isCustomTuning(settings: Pick<AppSettings, "temperament" | "a4Hz">): boolean {
  return settings.temperament !== "equal" || Math.abs(settings.a4Hz - 440) >= 0.05;
}
