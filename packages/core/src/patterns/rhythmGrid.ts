import { CHORD_VELOCITY, TICKS_PER_BEAT } from "../constants";
import type { ParsedChord } from "../chords";
import { findAlternativeString, tryGuitarChord, type GuitarChord } from "../guitarChord";
import type { GuitarPosition, StrumDirection, StrumInfo, TimeSignature } from "../types";
import type { PatternGenerator, PatternNote, PatternWindow } from "./types";

/**
 * 节奏网格:把一小节等分成若干格,每格是一次击弦、延音或休止。
 *
 * 记号(空白可省略,`|` 分隔多小节循环):
 *   D 下扫全部弦   U 上扫全部弦   d 下扫高音三弦(轻)   u 上扫高音三弦(轻)
 *   b 下扫低音三弦   X 切音(制音扫弦)
 *   B 低音(和弦最低发声弦)   B' 交替低音   1–6 指定弦
 *   + 同时弹(如 B+1、B+d)   > 重音(写在击弦记号前)
 *   - 或 . 延音(上一下继续响)   0 休止(制音)
 */
export type GridTarget = "all" | "treble" | "low" | "bass" | "altBass" | number;

export interface GridHit {
  targets: GridTarget[];
  /** pick = 拨弦(不带扫弦方向) */
  direction: StrumDirection | "pick";
  accent: boolean;
  light: boolean;
}

export type GridCell = GridHit | "hold" | "rest";

export interface RhythmGrid {
  /** 每项是一小节的格子;多小节时按小节序号循环 */
  measures: GridCell[][];
}

const TOKEN_RE = /\s+|\||>|\+|B'|[-.0]|[DUdubXxB1-6]|./g;

function atom(tok: string): GridHit | null {
  switch (tok) {
    case "D":
      return { targets: ["all"], direction: "down", accent: false, light: false };
    case "U":
      return { targets: ["all"], direction: "up", accent: false, light: false };
    case "d":
      return { targets: ["treble"], direction: "down", accent: false, light: true };
    case "u":
      return { targets: ["treble"], direction: "up", accent: false, light: true };
    case "b":
      return { targets: ["low"], direction: "down", accent: false, light: false };
    case "X":
    case "x":
      return { targets: ["all"], direction: "mute", accent: false, light: false };
    case "B":
      return { targets: ["bass"], direction: "pick", accent: false, light: false };
    case "B'":
      return { targets: ["altBass"], direction: "pick", accent: false, light: false };
    default:
      return /^[1-6]$/.test(tok)
        ? { targets: [Number(tok)], direction: "pick", accent: false, light: false }
        : null;
  }
}

function combine(a: GridHit, b: GridHit): GridHit {
  return {
    targets: [...a.targets, ...b.targets.filter((t) => !a.targets.includes(t))],
    direction: a.direction !== "pick" ? a.direction : b.direction,
    accent: a.accent || b.accent,
    light: a.light && b.light,
  };
}

export function parseRhythmGrid(text: string): { grid: RhythmGrid } | { error: string } {
  const measures: GridCell[][] = [[]];
  let accent = false;
  let joinNext = false;
  for (const m of text.matchAll(TOKEN_RE)) {
    const tok = m[0];
    if (/^\s+$/.test(tok)) continue;
    const cells = measures[measures.length - 1];
    if (tok === "|") {
      if (cells.length === 0) return { error: "节奏型里有空小节" };
      measures.push([]);
      continue;
    }
    if (tok === ">") {
      accent = true;
      continue;
    }
    if (tok === "+") {
      const prev = cells[cells.length - 1];
      if (!prev || typeof prev === "string") return { error: '"+" 前面需要一个击弦记号' };
      joinNext = true;
      continue;
    }
    if (tok === "-" || tok === ".") {
      cells.push("hold");
      continue;
    }
    if (tok === "0") {
      cells.push("rest");
      continue;
    }
    const hit = atom(tok);
    if (!hit) return { error: `节奏型里有无法识别的记号 "${tok}"` };
    hit.accent = accent;
    accent = false;
    if (joinNext) {
      cells[cells.length - 1] = combine(cells[cells.length - 1] as GridHit, hit);
      joinNext = false;
    } else {
      cells.push(hit);
    }
  }
  if (joinNext) return { error: '"+" 后面缺少击弦记号' };
  if (measures[measures.length - 1].length === 0) {
    if (measures.length === 1) return { error: "节奏型为空" };
    measures.pop();
  }
  return { grid: { measures } };
}

/** 解析内置节奏型;写错属于程序缺陷,直接抛错 */
export function mustParseGrid(text: string): RhythmGrid {
  const r = parseRhythmGrid(text);
  if ("error" in r) throw new Error(`${r.error}: ${text}`);
  return r.grid;
}

// ── 目标弦解析 ─────────────────────────────────────────

interface Tone {
  midi: number;
  guitar?: GuitarPosition;
}

const ALT_BASS_CANDIDATES: Record<number, number[]> = { 6: [4, 5], 5: [4, 6], 4: [3, 5], 3: [2, 4] };

function stringTone(gc: GuitarChord, s: number | null): Tone | null {
  if (s === null) return null;
  const midi = gc.pluck(s);
  const fret = gc.fretOn(s);
  return midi !== null && fret !== null ? { midi, guitar: { string: s, fret } } : null;
}

function guitarTones(gc: GuitarChord, target: GridTarget): Tone[] {
  const bass = gc.bassString() ?? 5;
  const pick = (strings: number[]) =>
    strings.map((s) => stringTone(gc, findAlternativeString(gc, s))).filter((t): t is Tone => t !== null);
  switch (target) {
    case "all":
      return pick([6, 5, 4, 3, 2, 1].filter((s) => s <= bass));
    case "treble":
      return pick([3, 2, 1]);
    case "low":
      return pick([bass, bass - 1, bass - 2].filter((s) => s >= 1));
    case "bass":
      return pick([bass]);
    case "altBass": {
      const alt = (ALT_BASS_CANDIDATES[bass] ?? [bass]).find((s) => gc.pluck(s) !== null);
      return alt !== undefined ? pick([alt]) : pick([bass]);
    }
    default:
      return pick([target]);
  }
}

/** 没有吉他指法时(罕见和弦),按和弦音高近似 */
function plainTones(notes: number[], target: GridTarget): Tone[] {
  const sorted = [...notes].sort((a, b) => a - b);
  const top = sorted.length - 1;
  switch (target) {
    case "all":
      return sorted.map((midi) => ({ midi }));
    case "treble":
      return sorted.slice(-3).map((midi) => ({ midi }));
    case "low":
      return sorted.slice(0, 2).map((midi) => ({ midi }));
    case "bass":
      return [{ midi: sorted[0] }];
    case "altBass":
      return [{ midi: sorted[Math.min(2, top)] - (sorted.length > 2 ? 12 : 0) }];
    default: {
      const idx = Math.max(Math.min(1, top), top - ((target as number) - 1));
      return [{ midi: sorted[idx] }];
    }
  }
}

function resolveTones(gc: GuitarChord | null, chord: ParsedChord, hit: GridHit): Tone[] {
  const out: Tone[] = [];
  for (const t of hit.targets) {
    for (const tone of gc ? guitarTones(gc, t) : plainTones(chord.notes, t)) {
      const dup = out.some((o) => (o.guitar && tone.guitar ? o.guitar.string === tone.guitar.string : o.midi === tone.midi));
      if (!dup) out.push(tone);
    }
  }
  // 低音在前,扫弦方向在生成时再决定顺序
  return out.sort((a, b) => a.midi - b.midi);
}

// ── 生成器 ─────────────────────────────────────────────

export type GridMode = "strum" | "pick";

export interface GridGuitarOptions {
  /** strum:格子对齐小节;pick:每次换和弦从第一格重新开始 */
  mode: GridMode;
  program: number;
  /** 扫弦时相邻两弦的间隔(拍) */
  strumBeats?: number;
  /** 扫弦延音占到下一击的比例,<1 留出换手空隙 */
  sustainRatio?: number;
}

const EPS = 1e-6;
const MUTE_BEATS = 1 / 16;
const SUBSTITUTE_STRUM: GridHit = { targets: ["all"], direction: "down", accent: false, light: false };
const SUBSTITUTE_PICK: GridHit = { targets: ["bass"], direction: "pick", accent: false, light: false };

function velocityOf(hit: GridHit, onBeat: boolean, measureStart: boolean): number {
  let v = CHORD_VELOCITY;
  if (hit.direction === "up") v -= 8;
  if (hit.direction === "mute") v -= 6;
  if (hit.light) v -= 6;
  if (!onBeat) v -= 3;
  if (measureStart) v += 4;
  if (hit.accent) v += 14;
  return Math.max(1, Math.min(127, v));
}

interface Step {
  at: number;
  cell: GridCell;
  cellIndex: number;
}

export class GridGuitarPattern implements PatternGenerator {
  readonly program: number;
  private readonly strumBeats: number;
  private readonly sustainRatio: number;

  constructor(
    private readonly grid: RhythmGrid,
    private readonly options: GridGuitarOptions,
  ) {
    this.program = options.program;
    this.strumBeats = Math.min(options.strumBeats ?? 0.02, 1 / 16);
    this.sustainRatio = Math.min(1, Math.max(0.15, options.sustainRatio ?? 0.55));
  }

  private steps(win: PatternWindow): { steps: Step[]; cellBeats: number } {
    const measures = this.grid.measures;
    const cells = measures[(Math.max(1, win.measureIndex ?? 1) - 1) % measures.length];
    const cellBeats = win.beatsPerMeasure / cells.length;
    const steps: Step[] = [];

    if (this.options.mode === "pick") {
      for (let r = 0; ; r++) {
        const at = win.startBeat + r * cellBeats;
        if (at >= win.endBeat - EPS) break;
        steps.push({ at, cell: cells[r % cells.length], cellIndex: r % cells.length });
      }
      if (steps.length > 0 && typeof steps[0].cell === "string") steps[0].cell = SUBSTITUTE_PICK;
      return { steps, cellBeats };
    }

    for (let k = 0; k < cells.length; k++) {
      const at = win.measureStartBeat + k * cellBeats;
      if (at >= win.startBeat - EPS && at < win.endBeat - EPS) steps.push({ at, cell: cells[k], cellIndex: k });
    }
    // 换和弦落在延音格或格子中间:补一下扫弦,让新和弦立刻响起
    const first = steps[0];
    if (!first || first.at > win.startBeat + EPS) {
      steps.unshift({ at: win.startBeat, cell: SUBSTITUTE_STRUM, cellIndex: -1 });
    } else if (first.cell === "hold") {
      first.cell = SUBSTITUTE_STRUM;
    }
    return { steps, cellBeats };
  }

  generate(chord: ParsedChord, win: PatternWindow): PatternNote[] {
    if (chord.notes.length === 0) return [];
    const gc = tryGuitarChord(chord.symbol);
    const { steps } = this.steps(win);
    const events: PatternNote[] = [];
    const lastOnString = new Map<string, PatternNote>();

    for (let i = 0; i < steps.length; i++) {
      const { at, cell } = steps[i];
      if (typeof cell === "string") continue;
      let nextAt = win.endBeat;
      for (let j = i + 1; j < steps.length; j++) {
        if (steps[j].cell !== "hold") {
          nextAt = steps[j].at;
          break;
        }
      }
      const tones = resolveTones(gc, chord, cell);
      if (tones.length === 0) continue;

      const rel = at - win.measureStartBeat;
      const onBeat = Math.abs(rel - Math.round(rel)) < EPS;
      const velocity = velocityOf(cell, onBeat, Math.abs(rel) < EPS);
      const isStrum = cell.direction !== "pick";
      const ordered = cell.direction === "up" ? [...tones].reverse() : tones;
      const strum: StrumInfo | undefined = isStrum
        ? { direction: cell.direction as StrumDirection, onsetBeat: at }
        : undefined;

      let end: number;
      if (cell.direction === "mute") end = at + MUTE_BEATS;
      else if (isStrum) end = at + Math.max(1 / TICKS_PER_BEAT, (nextAt - at) * this.sustainRatio);
      else end = win.endBeat;

      ordered.forEach((tone, j) => {
        const start = isStrum ? at + j * this.strumBeats : at;
        const note: PatternNote = {
          startBeat: start,
          durationBeats: Math.max(1 / TICKS_PER_BEAT, end - start),
          midi: tone.midi,
          velocity,
          ...(tone.guitar && { guitar: tone.guitar }),
          ...(strum && { strum }),
        };
        // 同一根弦再次发声时,前一个音被止住
        const key = tone.guitar ? `s${tone.guitar.string}` : `m${tone.midi}`;
        const prev = lastOnString.get(key);
        if (prev && prev.startBeat + prev.durationBeats > start) {
          prev.durationBeats = Math.max(1 / TICKS_PER_BEAT, start - prev.startBeat);
        }
        lastOnString.set(key, note);
        events.push(note);
      });
    }
    return events;
  }
}

// ── 预设 ──────────────────────────────────────────────

export const GUITAR_PROGRAMS: Record<string, number> = {
  nylon: 24,
  steel: 25,
  jazz: 26,
  clean: 27,
  muted: 28,
  overdrive: 29,
};

export interface GuitarPreset {
  mode: GridMode;
  /** 键为拍号 "4/4";缺省拍号按 fallback 生成 */
  grids: Record<string, string>;
  /** 与文件拍号无关、固定使用的拍号(如华尔兹固定 3/4) */
  fixedTime?: string;
  program: number;
  strumBeats?: number;
  sustainRatio?: number;
}

export const GUITAR_PRESETS: Record<string, GuitarPreset> = {
  adv_guitar: {
    mode: "strum",
    grids: { "4/4": "DUDUDUDU", "3/4": "DUuDUu", "6/8": "DubUdU", "2/4": "DUDU" },
    program: GUITAR_PROGRAMS.steel,
  },
  folk_guitar: {
    mode: "strum",
    grids: { "4/4": "DuDUDuDU", "3/4": "DubDub", "6/8": "Duubuu", "2/4": "DUDU" },
    program: GUITAR_PROGRAMS.steel,
    strumBeats: 0.015,
    sustainRatio: 0.5,
  },
  classic_folk_guitar: {
    mode: "strum",
    grids: { "4/4": "D-DU-UDU", "3/4": "D-DUDU", "6/8": "D-uD-u", "2/4": "D-DU" },
    program: GUITAR_PROGRAMS.steel,
    strumBeats: 0.015,
    sustainRatio: 0.6,
  },
  rock_guitar: {
    mode: "strum",
    grids: { "4/4": ">DuDbUDXu", "3/4": ">DuDbUX", "2/4": ">DuXu" },
    program: GUITAR_PROGRAMS.jazz,
    sustainRatio: 0.5,
  },
  ballad_guitar: {
    mode: "strum",
    grids: { "4/4": "D-u-b-u-", "3/4": "D-u-u-", "6/8": "D--b--", "2/4": "D-u-" },
    program: GUITAR_PROGRAMS.steel,
    strumBeats: 0.025,
    sustainRatio: 0.7,
  },
  country_guitar: {
    mode: "strum",
    grids: { "4/4": "buDUbuDU", "3/4": "buDUDU", "2/4": "buDU" },
    program: GUITAR_PROGRAMS.steel,
  },
  boom_chick_guitar: {
    mode: "strum",
    grids: { "4/4": "B-d-B'-d-", "3/4": "B-d-d-", "2/4": "B-d-", "6/8": "B-dB'-d" },
    program: GUITAR_PROGRAMS.steel,
    sustainRatio: 0.7,
  },
  waltz_guitar: {
    mode: "strum",
    grids: { "3/4": "B-d-d-" },
    fixedTime: "3/4",
    program: GUITAR_PROGRAMS.nylon,
    sustainRatio: 0.6,
  },
  slap_guitar: {
    mode: "strum",
    grids: { "4/4": "D-DUX-DUD-DUX-DU", "3/4": "D-DUX-DUX-DU", "2/4": "D-DUX-DU" },
    program: GUITAR_PROGRAMS.steel,
    strumBeats: 0.012,
    sustainRatio: 0.6,
  },
  funk_guitar: {
    mode: "strum",
    grids: { "4/4": "d-XU-UXud-XU-UXu", "2/4": "d-XU-UXu" },
    program: GUITAR_PROGRAMS.clean,
    strumBeats: 0.01,
    sustainRatio: 0.35,
  },
  reggae_guitar: {
    mode: "strum",
    grids: { "4/4": "00d000d0", "3/4": "00d0d0", "2/4": "00d0" },
    program: GUITAR_PROGRAMS.clean,
    strumBeats: 0.008,
    sustainRatio: 0.3,
  },
  shuffle_guitar: {
    mode: "strum",
    grids: { "4/4": "D-uD-uD-uD-u", "3/4": "D-uD-uD-u", "2/4": "D-uD-u" },
    program: GUITAR_PROGRAMS.steel,
    sustainRatio: 0.6,
  },
  bossa_guitar: {
    mode: "strum",
    grids: { "4/4": "B+d--dB'-d-B--dB'-d-", "2/4": "B+d--dB'-d-" },
    program: GUITAR_PROGRAMS.nylon,
    strumBeats: 0.008,
    sustainRatio: 0.6,
  },
  six_eight_guitar: {
    mode: "strum",
    grids: { "6/8": "D-uDuu", "12/8": "D-uDuuD-uDuu" },
    fixedTime: "6/8",
    program: GUITAR_PROGRAMS.steel,
    sustainRatio: 0.6,
  },

  guitar_arpeggio: {
    mode: "pick",
    grids: {
      "4/4": "B 3 2 1 3 2 3 2",
      "3/4": "B 3 2 3 1 3",
      "2/4": "B 3 2 3",
      "6/8": "B 3 2 3 1 3",
      "6/4": "B 3 2 1 3 2 3 1 B 3 2 3",
    },
    program: GUITAR_PROGRAMS.steel,
  },
  travis_guitar: {
    mode: "pick",
    grids: { "4/4": "B+1 3 B' 2 B 1 B' 2", "3/4": "B+1 3 B' 2 B' 1", "2/4": "B+1 3 B' 2" },
    program: GUITAR_PROGRAMS.steel,
  },
  pima_guitar: {
    mode: "pick",
    grids: { "4/4": "B 3 2 1 B' 3 2 1", "3/4": "B 3 2 1 2 3", "6/8": "B 3 2 1 2 3", "2/4": "B 3 2 1" },
    program: GUITAR_PROGRAMS.nylon,
  },
  ballad_arpeggio_guitar: {
    mode: "pick",
    grids: {
      "4/4": "B 3 2 3 1 3 2 3 B' 3 2 3 1 3 2 3",
      "3/4": "B 3 2 3 1 3 2 3 1 3 2 3",
      "2/4": "B 3 2 3 1 3 2 3",
    },
    program: GUITAR_PROGRAMS.steel,
  },
  six_eight_arpeggio_guitar: {
    mode: "pick",
    grids: { "6/8": "B 3 2 1 2 3", "12/8": "B 3 2 1 2 3 B' 3 2 1 2 3" },
    fixedTime: "6/8",
    program: GUITAR_PROGRAMS.steel,
  },
};

/** 预设里没有对应拍号时的通用节奏型 */
function fallbackGrid(mode: GridMode, ts: TimeSignature): string {
  const compound = ts.denominator === 8 && ts.numerator % 3 === 0;
  if (mode === "pick") {
    if (compound) return Array.from({ length: ts.numerator / 3 }, (_, g) => (g % 2 ? "B' 3 2" : "B 3 2")).join(" ");
    const base = ["B", "3", "2", "1", "3", "2", "3", "2"];
    return Array.from({ length: ts.numerator * 2 }, (_, i) => base[i % base.length]).join(" ");
  }
  if (compound) return "Duu".repeat(ts.numerator / 3);
  return "DU".repeat(ts.numerator);
}

export function createGuitarPreset(name: string, ts: TimeSignature): GridGuitarPattern | null {
  const preset = GUITAR_PRESETS[name];
  if (!preset) return null;
  const key = `${ts.numerator}/${ts.denominator}`;
  const text = preset.grids[key] ?? (preset.fixedTime ? preset.grids[preset.fixedTime] : null) ?? fallbackGrid(preset.mode, ts);
  return new GridGuitarPattern(mustParseGrid(text), {
    mode: preset.mode,
    program: preset.program,
    strumBeats: preset.strumBeats,
    sustainRatio: preset.sustainRatio,
  });
}

// ── 文件内自定义节奏型 ────────────────────────────────

export interface CustomPatternDef {
  name: string;
  mode: GridMode;
  grid: RhythmGrid;
  program: number;
}

const CUSTOM_RE = /^([A-Za-z_][\w-]*)\s*:\s*(.*?)\s*((?:@\w+\s*)*)$/;

/**
 * 解析 `#STRUM=名称: 节奏` / `#PICK=名称: 节奏`。
 * 节奏后可加 `@nylon` `@steel` `@jazz` `@clean` `@muted` `@overdrive` 指定音色。
 */
export function parseCustomPattern(kind: "STRUM" | "PICK", value: string): CustomPatternDef | { error: string } {
  const m = CUSTOM_RE.exec(value.trim());
  if (!m) {
    const example = kind === "STRUM" ? "my_strum: D-DU-UDU" : "my_pick: B 3 2 1 B' 3 2 1";
    return { error: `#${kind} 格式应为 "名称: 节奏",例如 #${kind}=${example}` };
  }
  const [, name, body, opts] = m;
  const parsed = parseRhythmGrid(body);
  if ("error" in parsed) return { error: `#${kind}=${name}: ${parsed.error}` };
  let program = GUITAR_PROGRAMS[kind === "PICK" ? "nylon" : "steel"];
  for (const opt of opts.split(/\s+/).filter(Boolean)) {
    const p = GUITAR_PROGRAMS[opt.slice(1).toLowerCase()];
    if (p === undefined) {
      return { error: `#${kind}=${name}: 未知音色 ${opt},可选 ${Object.keys(GUITAR_PROGRAMS).map((k) => "@" + k).join(" ")}` };
    }
    program = p;
  }
  return { name: name.toLowerCase(), mode: kind === "PICK" ? "pick" : "strum", grid: parsed.grid, program };
}

export function createCustomPattern(def: CustomPatternDef): GridGuitarPattern {
  return new GridGuitarPattern(def.grid, {
    mode: def.mode,
    program: def.program,
    strumBeats: 0.015,
    sustainRatio: 0.6,
  });
}
