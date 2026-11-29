import { DRUM_CHANNEL } from "./constants";
import { midiToPitchName } from "./pitch";
import { Dice } from "./seededRandom";
import type { NoteEventIR, ScoreIR, TrackIR } from "./types";

/**
 * 鼓的变化与加花:让固定节奏型像真人鼓手一样“重复、变化、回归”。
 *
 * 先按段落和乐句给每个小节定一个角色:
 * - groove     基本律动;同一段落里,乐句中相同位置的小节加同样的轻音装饰,保持重复感
 * - turn       每 4 小节的最后一小节:小变化(开镲、底鼓抢拍、军鼓带入)
 * - phraseFill 每 8 小节的最后一小节:一拍的过门
 * - sectionFill 段落结束前的最后一小节:更长的过门
 * - ending     全曲最后一小节:吊镲收尾
 * 段落开头和过门之后的第一拍加吊镲,标出“回归”。
 *
 * 段落分界来自标段落名的 `;` 注释(歌词等其他注释不算),以及鼓模式开始/停止的位置。
 * 2/4 等短小节按两小节一个单位计数。
 */

export type DrumBarRole = "groove" | "turn" | "phraseFill" | "sectionFill" | "ending";

export interface DrumBarPlan {
  measureIndex: number;
  role: DrumBarRole;
  /** 第几个段落(从 0 开始) */
  sectionIndex: number;
  /** 在段落中的第几小节(从 0 开始) */
  phrasePos: number;
  /** 小节第一拍加吊镲 */
  crashOnEntry: boolean;
}

const KICK = 36;
const SIDE_STICK = 37;
const SNARE = 38;
const CLOSED_HAT = 42;
const PEDAL_HAT = 44;
const OPEN_HAT = 46;
const CRASH = 49;
const RIDE = 51;
const HIGH_TOM = 50;
const MID_TOM = 47;
const LOW_TOM = 43;
const FLOOR_TOM = 41;
const TIME_KEEPERS = new Set([CLOSED_HAT, PEDAL_HAT, OPEN_HAT, RIDE]);

const EPS = 1e-6;

export function isDrumTrack(track: TrackIR): boolean {
  return track.kind === "pattern" && track.channel === DRUM_CHANNEL;
}

const SECTION_WORDS = [
  "前奏", "引子", "开场", "主歌", "主旋律", "预副歌", "导歌", "副歌", "高潮", "桥段", "过渡", "间奏", "独奏",
  "尾奏", "尾段", "尾声", "结尾", "段落", "intro", "verse", "pre-chorus", "prechorus", "pre chorus", "chorus",
  "refrain", "hook", "bridge", "interlude", "solo", "breakdown", "drop", "build", "outro", "coda", "ending",
];
const SECTION_LETTER = /^[A-H][0-9']*\s*段?$/;

/** 单独一行的 `;` 注释是否在标段落名(主歌、副歌、Verse 2、[Chorus]、B段……),而不是歌词或备注 */
export function isSectionLabel(text: string): boolean {
  const t = text.trim().replace(/^[[【(（「<《]+|[\]】)）」>》:：]+$/g, "").trim();
  if (!t || t.length > 16) return false;
  if (SECTION_LETTER.test(t)) return true;
  const lower = t.toLowerCase();
  return SECTION_WORDS.some((w) => lower.startsWith(w));
}

/** 一个“乐句单位”含几个小节:2/4 等短小节两小节算一个单位,让变化和过门的间隔接近 4/4 的听感 */
function barsPerUnit(beats: number): number {
  return Math.max(1, Math.round(4 / Math.max(beats, 1)));
}

export function planDrumBars(ir: ScoreIR, track: TrackIR): DrumBarPlan[] {
  const active = new Set(track.events.map((e) => e.measureIndex));
  const sectionStarts = new Set<number>();
  for (const a of ir.annotations) {
    if (!isSectionLabel(a.text)) continue;
    const m = ir.measures.find((x) => Math.abs(x.startBeat - a.markBeat) < EPS);
    if (m && m.index > 1) sectionStarts.add(m.index);
  }
  const lastMeasure = ir.measures[ir.measures.length - 1]?.index ?? 0;
  const beatsOf = new Map(ir.measures.map((m) => [m.index, m.beats]));

  const plans: DrumBarPlan[] = [];
  let section = -1;
  let pos = 0;
  for (const m of ir.measures) {
    if (!active.has(m.index)) continue;
    const starts = !active.has(m.index - 1) || sectionStarts.has(m.index);
    if (starts) {
      section++;
      pos = 0;
    } else {
      pos++;
    }
    plans.push({ measureIndex: m.index, role: "groove", sectionIndex: section, phrasePos: pos, crashOnEntry: starts });
  }

  for (let i = 0; i < plans.length; i++) {
    const p = plans[i];
    const next = plans[i + 1];
    const unit = barsPerUnit(beatsOf.get(p.measureIndex) ?? 4);
    const unitEnds = (p.phrasePos + 1) % unit === 0;
    const units = Math.floor((p.phrasePos + 1) / unit);
    const sectionEnds = !next || next.measureIndex !== p.measureIndex + 1 || next.phrasePos === 0;
    if (p.measureIndex === lastMeasure) p.role = "ending";
    else if (sectionEnds && p.phrasePos >= 1) p.role = "sectionFill";
    else if (unitEnds && units % 8 === 0) p.role = "phraseFill";
    else if (unitEnds && units % 4 === 0) p.role = "turn";
    if (next && (p.role === "phraseFill" || p.role === "sectionFill")) next.crashOnEntry = true;
  }
  return plans;
}

// ── 小节内操作 ─────────────────────────────────────────

interface BarContext {
  start: number;
  beats: number;
  measureIndex: number;
  /** 过门与装饰使用的细分(拍) */
  step: number;
  /** 一拍(复拍子为附点四分) */
  pulse: number;
  /** 本轨的常用力度,装饰与过门按它缩放 */
  level: number;
  snareVoice: number;
}

function note(ctx: BarContext, at: number, midi: number, velocity: number, duration = ctx.step): NoteEventIR {
  return {
    startBeat: ctx.start + at,
    durationBeats: duration,
    midi,
    pitchName: midiToPitchName(midi),
    velocity: Math.round(Math.min(127, Math.max(1, velocity))),
    measureIndex: ctx.measureIndex,
  };
}

function hasHit(evs: NoteEventIR[], ctx: BarContext, at: number, midis: number[]): boolean {
  return evs.some((e) => Math.abs(e.startBeat - ctx.start - at) < EPS && midis.includes(e.midi));
}

/** 在反拍十六分位置加轻军鼓;按“段落 + 乐句内位置”取随机数,相同位置每个乐句都一样 */
function addGhostNotes(evs: NoteEventIR[], ctx: BarContext, a: number, dice: Dice, motifKey: string): NoteEventIR[] {
  if (ctx.step !== 0.25 || ctx.snareVoice !== SNARE) return evs;
  if (!evs.some((e) => e.midi === SNARE)) return evs;
  const out = [...evs];
  let added = 0;
  for (let at = 0.25; at < ctx.beats - EPS && added < 2; at += 0.25) {
    const frac = at % 1;
    if (Math.abs(frac - 0.25) > EPS && Math.abs(frac - 0.75) > EPS) continue;
    if (hasHit(out, ctx, at, [SNARE, KICK])) continue;
    if (dice.unit(`${motifKey}:ghost:${at}`) < a * 0.22) {
      out.push(note(ctx, at, SNARE, ctx.level * 0.3));
      added++;
    }
  }
  return out;
}

type TurnVariant = "openHat" | "kickPush" | "pickup";

/** 乐句第 4 小节的小变化 */
function applyTurn(evs: NoteEventIR[], ctx: BarContext, variant: TurnVariant): NoteEventIR[] {
  const last = ctx.beats - ctx.pulse / 2;
  const out = [...evs];
  if (variant === "openHat") {
    const hat = out.find((e) => Math.abs(e.startBeat - ctx.start - last) < EPS && TIME_KEEPERS.has(e.midi));
    if (hat) {
      hat.midi = OPEN_HAT;
      hat.pitchName = midiToPitchName(OPEN_HAT);
      hat.durationBeats = ctx.pulse / 2;
    } else {
      out.push(note(ctx, last, OPEN_HAT, ctx.level * 0.8, ctx.pulse / 2));
    }
  } else if (variant === "kickPush") {
    if (!hasHit(out, ctx, last, [KICK])) out.push(note(ctx, last, KICK, ctx.level * 0.85));
  } else {
    for (const [at, v] of [[ctx.beats - ctx.step * 2, 0.6], [ctx.beats - ctx.step, 0.8]]) {
      if (!hasHit(out, ctx, at, [ctx.snareVoice])) out.push(note(ctx, at, ctx.snareVoice, ctx.level * v));
    }
  }
  return out;
}

type FillVariant = "toms" | "roll" | "descend" | "sparse";

/** 生成从 fillStart 到小节末的过门,并清掉这段原有的律动(保留过门起点的底鼓) */
function applyFill(evs: NoteEventIR[], ctx: BarContext, lengthBeats: number, variant: FillVariant): NoteEventIR[] {
  const fillStart = Math.max(0, ctx.beats - lengthBeats);
  const kept = evs.filter((e) => {
    const at = e.startBeat - ctx.start;
    if (at < fillStart - EPS) return true;
    return e.midi === KICK && Math.abs(at - fillStart) < EPS;
  });

  const stride = variant === "sparse" ? ctx.step * 2 : ctx.step;
  const count = Math.max(1, Math.round((ctx.beats - fillStart) / stride));
  const toms = [HIGH_TOM, MID_TOM, LOW_TOM, FLOOR_TOM];
  const voiceAt = (i: number): number => {
    const t = i / count;
    switch (variant) {
      case "roll":
        return ctx.snareVoice === SNARE ? SNARE : toms[Math.min(3, Math.floor(t * 4))];
      case "descend":
        return toms[Math.min(3, Math.floor(t * 4))];
      case "sparse":
        return i < count / 2 ? SNARE : toms[i === count - 1 ? 3 : 1];
      default:
        return t < 0.5 ? SNARE : toms[Math.min(3, 1 + Math.floor((t - 0.5) * 6))];
    }
  };
  const fill: NoteEventIR[] = [];
  for (let i = 0; i < count; i++) {
    const at = fillStart + i * stride;
    const crescendo = 0.68 + 0.32 * (count === 1 ? 1 : i / (count - 1));
    fill.push(note(ctx, at, voiceAt(i), ctx.level * crescendo, stride));
  }
  return [...kept, ...fill];
}

function applyEntryCrash(evs: NoteEventIR[], ctx: BarContext): NoteEventIR[] {
  const out = evs.filter((e) => !(Math.abs(e.startBeat - ctx.start) < EPS && TIME_KEEPERS.has(e.midi)));
  if (!hasHit(out, ctx, 0, [CRASH])) out.push(note(ctx, 0, CRASH, ctx.level * 1.05, Math.min(2, ctx.beats)));
  if (!hasHit(out, ctx, 0, [KICK])) out.push(note(ctx, 0, KICK, ctx.level));
  return out;
}

function applyEnding(evs: NoteEventIR[], ctx: BarContext): NoteEventIR[] {
  const out = evs.filter((e) => Math.abs(e.startBeat - ctx.start) < EPS && !TIME_KEEPERS.has(e.midi));
  out.push(note(ctx, 0, CRASH, ctx.level * 1.1, ctx.beats));
  if (!hasHit(out, ctx, 0, [KICK])) out.push(note(ctx, 0, KICK, ctx.level));
  return out;
}

// ── 主流程 ────────────────────────────────────────────

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const s = [...values].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

/** 过门细分:复拍子用八分;三连音律动用三连音;快歌用八分;其余十六分 */
function fillStep(ir: ScoreIR, track: TrackIR): { step: number; pulse: number } {
  const ts = ir.meta.timeSignature;
  if (ts.denominator === 8 && ts.numerator % 3 === 0) return { step: 0.5, pulse: 1.5 };
  const starts = new Map(ir.measures.map((m) => [m.index, m.startBeat]));
  const triplet = track.events.some((e) => {
    const rel = e.startBeat - (starts.get(e.measureIndex) ?? 0);
    return Math.abs(rel * 3 - Math.round(rel * 3)) < EPS && Math.abs(rel * 4 - Math.round(rel * 4)) > EPS;
  });
  if (triplet) return { step: 1 / 3, pulse: 1 };
  return { step: ir.meta.tempo >= 150 ? 0.5 : 0.25, pulse: 1 };
}

/**
 * 给一条鼓轨加入变化与过门。amount 0–1:越大装饰越多、过门越长。
 * 结果只取决于种子和小节位置,同一份乐谱每次一致。
 */
export function varyDrumTrack(ir: ScoreIR, track: TrackIR, amount: number, dice: Dice): TrackIR {
  const a = Math.min(1, Math.max(0, amount));
  if (a <= 0 || track.events.length === 0) return track;

  const measures = new Map(ir.measures.map((m) => [m.index, m]));
  const byBar = new Map<number, NoteEventIR[]>();
  for (const e of track.events) {
    const list = byBar.get(e.measureIndex) ?? [];
    list.push({ ...e });
    byBar.set(e.measureIndex, list);
  }
  const { step, pulse } = fillStep(ir, track);
  const hasSnare = track.events.some((e) => e.midi === SNARE);
  const snareVoice = hasSnare ? SNARE : track.events.some((e) => e.midi === SIDE_STICK) ? SIDE_STICK : SNARE;
  const level = median(
    track.events.filter((e) => e.midi === KICK || e.midi === SNARE || e.midi === SIDE_STICK).map((e) => e.velocity),
    90,
  );

  const sectionFillBeats = (beats: number) => {
    const long = beats >= 4 ? 2 : beats >= 3 && pulse === 1 ? 2 : pulse;
    return a < 0.35 ? pulse : long;
  };
  const fillVariants: FillVariant[] =
    level < 80 || a < 0.4 ? ["sparse", "toms"] : step === 0.25 ? ["toms", "roll", "descend", "toms"] : ["toms", "descend"];

  const out: NoteEventIR[] = [];
  for (const plan of planDrumBars(ir, track)) {
    const bar = measures.get(plan.measureIndex)!;
    const ctx: BarContext = {
      start: bar.startBeat,
      beats: bar.beats,
      measureIndex: bar.index,
      step,
      pulse,
      level,
      snareVoice,
    };
    const sectionKey = `${track.id}:s${plan.sectionIndex}`;
    let evs = byBar.get(plan.measureIndex) ?? [];

    switch (plan.role) {
      case "groove":
        evs = addGhostNotes(evs, ctx, a, dice, `${sectionKey}:p${plan.phrasePos % (4 * barsPerUnit(bar.beats))}`);
        break;
      case "turn":
        if (dice.unit(`${sectionKey}:turn:${plan.phrasePos}`) < 0.3 + 0.6 * a) {
          const variant = dice.pick<TurnVariant>(`${sectionKey}:turnKind:${plan.phrasePos}`, ["openHat", "kickPush", "pickup"]);
          evs = applyTurn(evs, ctx, variant);
        }
        break;
      case "phraseFill":
        if (a >= 0.15) {
          evs = applyFill(evs, ctx, pulse, dice.pick(`${track.id}:fill:${bar.index}`, fillVariants));
        } else {
          evs = applyTurn(evs, ctx, "pickup");
        }
        break;
      case "sectionFill":
        evs = applyFill(evs, ctx, sectionFillBeats(bar.beats), dice.pick(`${track.id}:fill:${bar.index}`, fillVariants));
        break;
      case "ending":
        evs = applyEnding(evs, ctx);
        break;
    }
    if (plan.crashOnEntry && plan.role !== "ending") evs = applyEntryCrash(evs, ctx);
    out.push(...evs);
  }
  out.sort((x, y) => x.startBeat - y.startBeat || x.midi - y.midi);
  return { ...track, events: out };
}
