import { NOTE2MIDI, PITCH_NAMES } from "./constants";

/** 相对十二平均律的音分偏移,用于把 MIDI 音高改写成目标律制 */
export type TemperamentId =
  | "equal"
  | "just5"
  | "just7"
  | "pythagorean"
  | "meantone"
  | "werckmeister3"
  | "kirnberger3"
  | "vallotti";

export interface TemperamentInfo {
  id: TemperamentId;
  /** 是否以主音为 1/1(纯律/五度相生/中庸律).好律固定以 C 为历史锚点 */
  keyed: boolean;
}

export const TEMPERAMENTS: readonly TemperamentInfo[] = [
  { id: "equal", keyed: false },
  { id: "just5", keyed: true },
  { id: "just7", keyed: true },
  { id: "pythagorean", keyed: true },
  { id: "meantone", keyed: true },
  { id: "werckmeister3", keyed: false },
  { id: "kirnberger3", keyed: false },
  { id: "vallotti", keyed: false },
] as const;

export const TEMPERAMENT_IDS: readonly TemperamentId[] = TEMPERAMENTS.map((t) => t.id);

const PYTH_FIFTH = 1200 * Math.log2(1.5);
const SYNTONIC = 1200 * Math.log2(81 / 80);
const PYTH_COMMA = 12 * PYTH_FIFTH - 7 * 1200;

/** 五度链起点:C G D A E B F# C# G# D# A# F */
const FIFTH_WALK = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

function ratioCents(num: number, den: number): number {
  return 1200 * Math.log2(num / den);
}

function wrapOctave(cents: number): number {
  let c = cents % 1200;
  if (c < 0) c += 1200;
  return c;
}

/** 从五度尺寸生成 C=0 的 12 音音分偏移 */
function offsetsFromFifthSizes(fifthCents: (fromPc: number) => number): number[] {
  const abs = new Array<number>(12).fill(Number.NaN);
  abs[0] = 0;
  for (const from of FIFTH_WALK) {
    const to = (from + 7) % 12;
    abs[to] = wrapOctave(abs[from] + fifthCents(from));
  }
  return abs.map((c, pc) => c - pc * 100);
}

function rotateOffsets(offsets: readonly number[], tonicPc: number): number[] {
  const t = ((tonicPc % 12) + 12) % 12;
  return Array.from({ length: 12 }, (_, pc) => offsets[(pc - t + 12) % 12]!);
}

/** 五限纯律(相对主音的半音级) */
const JUST5_ABS = [
  ratioCents(1, 1),
  ratioCents(16, 15),
  ratioCents(9, 8),
  ratioCents(6, 5),
  ratioCents(5, 4),
  ratioCents(4, 3),
  ratioCents(45, 32),
  ratioCents(3, 2),
  ratioCents(8, 5),
  ratioCents(5, 3),
  ratioCents(16, 9),
  ratioCents(15, 8),
];

/** 七限:三全音 7/5、小七 7/4,其余同五限 */
const JUST7_ABS = [
  JUST5_ABS[0]!,
  JUST5_ABS[1]!,
  JUST5_ABS[2]!,
  JUST5_ABS[3]!,
  JUST5_ABS[4]!,
  JUST5_ABS[5]!,
  ratioCents(7, 5),
  JUST5_ABS[7]!,
  JUST5_ABS[8]!,
  JUST5_ABS[9]!,
  ratioCents(7, 4),
  JUST5_ABS[11]!,
];

function justOffsets(abs: readonly number[]): number[] {
  return abs.map((c, pc) => c - pc * 100);
}

const JUST5 = justOffsets(JUST5_ABS);
const JUST7 = justOffsets(JUST7_ABS);

const PYTHAGOREAN = offsetsFromFifthSizes(() => PYTH_FIFTH);
const MEANTONE = offsetsFromFifthSizes(() => PYTH_FIFTH - SYNTONIC / 4);

/** 韦克迈斯特 III:C-G / G-D / D-A / B-F# 各窄 1/4 毕氏逗号 */
const WERCKMEISTER3 = offsetsFromFifthSizes((from) => {
  const narrow = from === 0 || from === 7 || from === 2 || from === 11;
  return narrow ? PYTH_FIFTH - PYTH_COMMA / 4 : PYTH_FIFTH;
});

/** 基恩伯格 III:C-G / G-D / D-A 各窄 1/4 同音逗号 */
const KIRNBERGER3 = offsetsFromFifthSizes((from) => {
  const narrow = from === 0 || from === 7 || from === 2;
  return narrow ? PYTH_FIFTH - SYNTONIC / 4 : PYTH_FIFTH;
});

/** 瓦洛蒂:F-C-G-D-A-E-B 六度五度各窄 1/6 毕氏逗号 */
const VALLOTTI = offsetsFromFifthSizes((from) => {
  const narrow = from === 5 || from === 0 || from === 7 || from === 2 || from === 9 || from === 4;
  return narrow ? PYTH_FIFTH - PYTH_COMMA / 6 : PYTH_FIFTH;
});

const TABLES: Record<TemperamentId, readonly number[]> = {
  equal: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  just5: JUST5,
  just7: JUST7,
  pythagorean: PYTHAGOREAN,
  meantone: MEANTONE,
  werckmeister3: WERCKMEISTER3,
  kirnberger3: KIRNBERGER3,
  vallotti: VALLOTTI,
};

export function temperamentInfo(id: TemperamentId): TemperamentInfo {
  return TEMPERAMENTS.find((t) => t.id === id) ?? TEMPERAMENTS[0]!;
}

export function isTemperamentId(value: string): value is TemperamentId {
  return (TEMPERAMENT_IDS as readonly string[]).includes(value);
}

/** 调名 → 音级 0=C … 11=B */
export function keyToPitchClass(key: string): number {
  const s = key.trim();
  if (!s) return 0;
  const head = s[0]!.toUpperCase();
  const name = s.length > 1 && (s[1] === "#" || s[1] === "b") ? head + s[1] : head;
  const midi = NOTE2MIDI[name];
  return midi !== undefined ? ((midi % 12) + 12) % 12 : 0;
}

/**
 * 12 个音级相对十二平均律的音分。
 * keyed 律制按 tonicPc 旋转;好律保持 C 锚点。
 */
export function scaleOffsets(id: TemperamentId, tonicPc = 0): number[] {
  const table = TABLES[id] ?? TABLES.equal;
  if (!temperamentInfo(id).keyed) return [...table];
  return rotateOffsets(table, tonicPc);
}

/** 单个 MIDI 音相对十二平均律的音分(不含 A4 整体平移) */
export function centsFromEqual(id: TemperamentId, midi: number, tonicPc = 0): number {
  if (id === "equal") return 0;
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return scaleOffsets(id, tonicPc)[pc] ?? 0;
}

/** A4 相对 440 Hz 的音分 */
export function a4Cents(a4Hz: number): number {
  if (!(a4Hz > 0)) return 0;
  return 1200 * Math.log2(a4Hz / 440);
}

/** 播放用总音分:律制 + A4 */
export function playbackCents(id: TemperamentId, midi: number, tonicPc: number, a4Hz: number): number {
  return centsFromEqual(id, midi, tonicPc) + a4Cents(a4Hz);
}

export function temperedHz(midi: number, id: TemperamentId, tonicPc: number, a4Hz: number): number {
  const et = 440 * 2 ** ((midi - 69) / 12);
  return et * 2 ** (playbackCents(id, midi, tonicPc, a4Hz) / 1200);
}

export function pitchClassName(pc: number): string {
  return PITCH_NAMES[((pc % 12) + 12) % 12] ?? "C";
}
