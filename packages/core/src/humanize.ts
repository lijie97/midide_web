import { DRUM_CHANNEL } from "./constants";
import { isDrumTrack, varyDrumTrack } from "./drumVariation";
import { Dice } from "./seededRandom";
import type { NoteEventIR, ScoreIR, ScoreMeta, TrackIR } from "./types";

/**
 * 自然化演奏:在不改变乐谱的前提下,给播放/导出的音符加入人的演奏习惯。
 * - 摇摆(#SWING):把成对的八分/十六分音符改成前长后短
 * - 时值微偏:同一次扫弦/同一和弦整体移动;鼓组共用一条缓慢漂移,像同一个鼓手
 * - 力度:按小节内位置分强弱,踩镲/叮叮镲正拍重、反拍轻
 * - 扫弦速度:下扫略慢、上扫略快,每次略有不同
 * - 换和弦前的空隙:伴奏在换和弦前稍早松开
 * - 鼓的变化与过门(单独的强度,见 drumVariation.ts)
 * 所有随机量由种子和音符自身位置决定,同一份乐谱每次播放、导出结果一致;
 * 改动某处只影响附近的音符。
 */

export interface SwingSpec {
  /** 成对音符中单个音符的拍长:八分 = 0.5,十六分 = 0.25 */
  unitBeats: number;
  /** 前一个音占一对的比例,0.5 = 不摇摆,0.67 ≈ 三连音摇摆 */
  ratio: number;
}

export interface HumanizeSettings {
  /** 0–100 */
  amount: number;
  swing: SwingSpec | null;
  seed: number;
  /** 鼓的变化与过门 0–100;缺省为 0 */
  drumVariation?: number;
}

export const HUMANIZE_LEVELS = { off: 0, light: 30, medium: 55, strong: 85 } as const;
export type HumanizeLevel = keyof typeof HUMANIZE_LEVELS;

/** `off|light|medium|strong` 或 0–100;无法识别返回 null */
export function parseHumanizeValue(value: string | undefined): number | null {
  if (value === undefined) return null;
  const v = value.trim().toLowerCase();
  if (v in HUMANIZE_LEVELS) return HUMANIZE_LEVELS[v as HumanizeLevel];
  const n = Number(v);
  return v !== "" && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/** `off`、`8`、`16`、`8:62`(前一个音占 62%);无法识别返回 undefined */
export function parseSwingValue(value: string | undefined): SwingSpec | null | undefined {
  if (value === undefined) return null;
  const v = value.trim().toLowerCase();
  if (v === "off" || v === "0" || v === "") return null;
  const m = /^(8|16)(?:\s*:\s*(\d+(?:\.\d+)?))?$/.exec(v);
  if (!m) return undefined;
  const ratio = m[2] === undefined ? 0.62 : Number(m[2]) / 100;
  if (ratio < 0.5 || ratio > 0.8) return undefined;
  return { unitBeats: m[1] === "8" ? 0.5 : 0.25, ratio };
}

const clamp100 = (v: number) => Math.min(100, Math.max(0, v));

/** 文件头 #HUMANIZE / #DRUM_VARIATION / #SWING / #SEED 覆盖全局设置 */
export function humanizeSettingsFor(
  meta: ScoreMeta,
  globalAmount: number,
  globalDrumVariation = globalAmount,
): HumanizeSettings {
  const fileAmount = parseHumanizeValue(meta.raw["HUMANIZE"]);
  const fileDrums = parseHumanizeValue(meta.raw["DRUM_VARIATION"]);
  const seed = Number.parseInt(meta.raw["SEED"] ?? "", 10);
  return {
    amount: fileAmount ?? clamp100(globalAmount),
    swing: parseSwingValue(meta.raw["SWING"]) ?? null,
    seed: Number.isFinite(seed) ? seed : 1,
    drumVariation: fileDrums ?? clamp100(globalDrumVariation),
  };
}

// ── 主流程 ────────────────────────────────────────────

const EPS = 1e-6;
const MIN_BEATS = 1 / 64;
const HAT_NOTES = new Set([42, 44, 46, 51, 53, 54]);

function swingBeat(beat: number, swing: SwingSpec | null): number {
  if (!swing) return beat;
  const period = swing.unitBeats * 2;
  const base = Math.floor(beat / period + EPS) * period;
  const x = beat - base;
  if (x <= EPS) return beat;
  const split = swing.ratio * period;
  const mapped = x <= swing.unitBeats ? (x / swing.unitBeats) * split : split + ((x - swing.unitBeats) / swing.unitBeats) * (period - split);
  return base + mapped;
}

function key4(beat: number): string {
  return beat.toFixed(4);
}

export function humanize(ir: ScoreIR, settings: HumanizeSettings): ScoreIR {
  const a = Math.min(100, Math.max(0, settings.amount)) / 100;
  const swing = settings.swing;
  const drums = clamp100(settings.drumVariation ?? 0) / 100;
  if (a === 0 && !swing && drums === 0) return ir;

  const dice = new Dice(settings.seed);
  const varied = drums > 0 ? ir.tracks.map((t) => (isDrumTrack(t) ? varyDrumTrack(ir, t, drums, dice) : t)) : ir.tracks;
  if (a === 0 && !swing) return { ...ir, tracks: varied };
  const msToBeats = (ms: number) => (ms / 1000) * (ir.meta.tempo / 60);
  const measureStart = new Map(ir.measures.map((m) => [m.index, m.startBeat]));
  const chordChanges = ir.chords.map((c) => swingBeat(c.startBeat, swing)).filter((b) => b > EPS);
  const changeGap = Math.min(0.12, msToBeats(45 * a));

  const humanizeTrack = (track: TrackIR): TrackIR => {
    if (track.kind === "metronome") return track;
    const isDrum = track.channel === DRUM_CHANNEL;
    const isMelody = track.kind === "melody";
    const driftKey = isDrum ? "kit" : track.id;

    const events: NoteEventIR[] = track.events.map((ev) => {
      const onset = ev.strum?.onsetBeat ?? ev.startBeat;
      const groupKey = `${track.id}@${key4(onset)}`;

      // 1) 摇摆:按原始网格位置映射
      const swOnset = swingBeat(onset, swing);
      let start = swingBeat(ev.startBeat, swing);
      let end = swingBeat(ev.startBeat + ev.durationBeats, swing);

      // 2) 扫弦速度:下扫慢、上扫快,每次略有不同
      if (ev.strum && ev.strum.direction !== "mute") {
        const offset = ev.startBeat - onset;
        const dirFactor = ev.strum.direction === "down" ? 1 + 0.4 * a : 1 - 0.2 * a;
        const factor = dirFactor * (1 + 0.3 * a * dice.bell(`${groupKey}:speed`));
        start = swOnset + offset * factor;
        end = Math.max(end, start + MIN_BEATS);
      }

      // 3) 换和弦前稍早松开(伴奏)
      if (!isDrum && !isMelody && changeGap > 0) {
        for (const cb of chordChanges) {
          if (end > cb - changeGap && end <= cb + EPS && start < cb - 2 * changeGap) {
            end = cb - changeGap * (0.6 + 0.4 * dice.unit(`${groupKey}:gap`));
            break;
          }
        }
      }

      // 4) 时值微偏:同组共用,叠加缓慢漂移
      const jitterMs = (isDrum ? 5 : isMelody ? 12 : 9) * a * dice.bell(isDrum ? `${track.id}@${key4(ev.startBeat)}:${ev.midi}` : groupKey);
      const driftMs = 8 * a * dice.drift(`drift:${driftKey}`, ev.startBeat);
      const shift = msToBeats(jitterMs + driftMs);
      start = Math.max(0, start + shift);
      end = Math.max(start + MIN_BEATS, end + shift);

      // 5) 力度
      const relOnset = onset - (measureStart.get(ev.measureIndex) ?? 0);
      const isDownbeat = Math.abs(relOnset) < EPS;
      const isBeat = Math.abs(relOnset - Math.round(relOnset)) < EPS;
      const isEighth = Math.abs(relOnset * 2 - Math.round(relOnset * 2)) < EPS;
      let dv = isDownbeat ? 6 : isBeat ? 2 : isEighth ? -3 : -5;
      if (isDrum && HAT_NOTES.has(ev.midi)) dv = isBeat ? 4 : -12;
      dv += 6 * dice.bell(`${groupKey}:vel`);
      if (ev.strum) {
        // 扫过的弦越靠后越轻
        dv -= Math.min(6, (ev.startBeat - onset) * 40) + 2 * dice.bell(`${groupKey}:${ev.midi}:v`);
      }
      if (isMelody && ev.durationBeats >= 1) dv += 3;
      const velocity = Math.round(Math.min(127, Math.max(1, ev.velocity + dv * a)));

      return { ...ev, startBeat: start, durationBeats: end - start, velocity };
    });
    events.sort((x, y) => x.startBeat - y.startBeat || x.midi - y.midi);
    return { ...track, events };
  };

  return { ...ir, tracks: varied.map(humanizeTrack) };
}
