import { NOTE_NAMES_FLAT, NOTE_NAMES_SHARP, preferSharpsForKey } from "../chordDetection";
import { NOTE2MIDI } from "../constants";
import { tryGuitarChord } from "../guitarChord";
import { assignMelodyFingering, STANDARD_TUNING } from "../guitarFingering";
import type { GuitarPosition, MeasureIR, NoteEventIR, ScoreIR, TrackIR } from "../types";

export interface GuitarSheetOptions {
  /** 旋律简谱 */
  jianpu: boolean;
  /** 旋律六线谱 */
  melodyTab: boolean;
  /** 伴奏六线谱 */
  accompaniment: boolean;
  /** 伴奏取自哪个伴奏轨(patternName);缺省取第一个带弦位的轨 */
  accompanimentPattern?: string | null;
  /** 和弦指法图 */
  chordDiagrams: boolean;
  /** 扫弦方向箭头 */
  strumMarks: boolean;
  /** `;` 注释(段落/歌词)文字 */
  annotations: boolean;
  /** 轨道显示名 */
  labels?: { melody: string; accompaniment: string };
}

export const DEFAULT_GUITAR_SHEET_OPTIONS: GuitarSheetOptions = {
  jianpu: true,
  melodyTab: false,
  accompaniment: true,
  accompanimentPattern: null,
  chordDiagrams: true,
  strumMarks: true,
  annotations: true,
};

/** 谱面网格:每个四分音拍 12 格,可表示十六分音符与八分/十六分三连音 */
const GRID = 12;

interface DurationValue {
  units: number;
  /** alphaTex 时值:1 全音符、2 二分… */
  value: number;
  dotted?: boolean;
  triplet?: boolean;
}

const DURATIONS: DurationValue[] = [
  { units: 48, value: 1 },
  { units: 36, value: 2, dotted: true },
  { units: 24, value: 2 },
  { units: 18, value: 4, dotted: true },
  { units: 16, value: 2, triplet: true },
  { units: 12, value: 4 },
  { units: 9, value: 8, dotted: true },
  { units: 8, value: 4, triplet: true },
  { units: 6, value: 8 },
  { units: 4, value: 8, triplet: true },
  { units: 3, value: 16 },
  { units: 2, value: 16, triplet: true },
  { units: 1, value: 32, triplet: true },
];

const decomposeCache = new Map<number, DurationValue[]>();

/** 把格数拆成尽量少、尽量不用三连音的时值序列(长的在前) */
export function decomposeDuration(units: number): DurationValue[] {
  const hit = decomposeCache.get(units);
  if (hit) return hit;
  const cost = new Array<number>(units + 1).fill(Infinity);
  const pick = new Array<DurationValue | null>(units + 1).fill(null);
  cost[0] = 0;
  for (let u = 1; u <= units; u++) {
    for (const d of DURATIONS) {
      if (d.units > u) continue;
      const c = cost[u - d.units] + (d.triplet ? 3 : 1);
      if (c < cost[u]) {
        cost[u] = c;
        pick[u] = d;
      }
    }
  }
  const out: DurationValue[] = [];
  for (let u = units; u > 0; u -= pick[u]!.units) out.push(pick[u]!);
  out.sort((a, b) => b.units - a.units);
  decomposeCache.set(units, out);
  return out;
}

/** 一个音符在谱面上的写法:起音写法与延音写法 */
interface NoteToken {
  attack: string;
  tie: string;
}

interface VoiceItem {
  start: number;
  end: number;
  notes: NoteToken[];
  /** 是否从上一小节延续过来(整段都写延音) */
  continued?: boolean;
  props: string[];
}

interface Mark {
  at: number;
  props: string[];
}

function quote(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}

function formatBeat(notes: string[] | null, d: DurationValue, props: string[]): string {
  const body = notes === null ? "r" : notes.length === 1 ? notes[0] : `(${notes.join(" ")})`;
  const all = [...(d.dotted ? ["d"] : []), ...(d.triplet ? ["tu 3"] : []), ...props];
  return `${body}.${d.value}${all.length ? ` {${all.join(" ")}}` : ""}`;
}

/** 一小节的拍序列:音符项之间补休止,标记处切拍 */
function renderMeasure(rawItems: VoiceItem[], marks: Mark[], len: number): string {
  const items = rawItems
    .filter((it) => it.start < len && it.end > it.start)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < items.length; i++) {
    const nextStart = items[i + 1]?.start ?? len;
    items[i] = { ...items[i], end: Math.min(items[i].end, nextStart, len) };
  }
  const live = items.filter((it) => it.end > it.start);

  const points = new Set<number>([0, len]);
  for (const it of live) {
    points.add(it.start);
    points.add(it.end);
  }
  for (const m of marks) if (m.at >= 0 && m.at < len) points.add(m.at);
  const sorted = [...points].sort((a, b) => a - b);

  const beats: string[] = [];
  for (let k = 0; k + 1 < sorted.length; k++) {
    const p0 = sorted[k];
    const p1 = sorted[k + 1];
    const item = live.find((it) => it.start <= p0 && p0 < it.end);
    const markProps = marks.filter((m) => m.at === p0).flatMap((m) => m.props);
    const isAttack = item !== undefined && p0 === item.start && !item.continued;
    decomposeDuration(p1 - p0).forEach((d, i) => {
      const first = i === 0;
      const props = first ? [...(isAttack ? item!.props : []), ...markProps] : [];
      const notes = item ? item.notes.map((n) => (first && isAttack ? n.attack : n.tie)) : null;
      beats.push(formatBeat(notes, d, props));
    });
  }
  return beats.join(" ");
}

function measureBounds(m: MeasureIR): [number, number] {
  return [Math.round(m.startBeat * GRID), Math.round((m.startBeat + m.beats) * GRID)];
}

/** 把跨小节的项按小节切开,后续段标记为延续 */
function splitByMeasures(
  items: VoiceItem[],
  measures: MeasureIR[],
): Map<number, VoiceItem[]> {
  const byMeasure = new Map<number, VoiceItem[]>();
  for (const m of measures) byMeasure.set(m.index, []);
  for (const it of items) {
    for (const m of measures) {
      const [ms, me] = measureBounds(m);
      if (it.end <= ms || it.start >= me) continue;
      byMeasure.get(m.index)!.push({
        ...it,
        start: Math.max(it.start, ms) - ms,
        end: Math.min(it.end, me) - ms,
        continued: it.continued || it.start < ms,
      });
    }
  }
  return byMeasure;
}

function fretToken(p: GuitarPosition): NoteToken {
  return { attack: `${p.fret}.${p.string}`, tie: `-.${p.string}` };
}

function pitchName(midi: number, sharps: boolean): string {
  const names = sharps ? NOTE_NAMES_SHARP : NOTE_NAMES_FLAT;
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

const KEY_SIGNATURES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const VALID_KEYS = new Set([...KEY_SIGNATURES, "Gb", "C#", "Cb"]);

/** 实际发声的调(含 #TRANSPOSE),写成 alphaTab 认得的调号 */
function soundingKey(ir: ScoreIR): string {
  if (ir.meta.transpose === 0 && VALID_KEYS.has(ir.meta.key)) return ir.meta.key;
  const pc = (((NOTE2MIDI[ir.meta.key] ?? 60) + ir.meta.transpose) % 12 + 12) % 12;
  return KEY_SIGNATURES[pc];
}

/** 带吉他弦位的伴奏轨(可用作伴奏六线谱) */
export function guitarAccompanimentTracks(ir: ScoreIR): TrackIR[] {
  return ir.tracks.filter((t) => t.kind === "pattern" && t.events.some((e) => e.guitar));
}

function melodyItems(events: NoteEventIR[], asTab: boolean, sharps: boolean): VoiceItem[] {
  const sorted = [...events].sort((a, b) => a.startBeat - b.startBeat);
  const fingering = asTab ? assignMelodyFingering(sorted.map((e) => e.midi)) : [];
  return sorted.map((e, i) => {
    const name = pitchName(e.midi, sharps);
    return {
      start: Math.round(e.startBeat * GRID),
      end: Math.round((e.startBeat + e.durationBeats) * GRID),
      notes: [asTab ? fretToken(fingering[i]) : { attack: name, tie: `${name}{t}` }],
      props: [],
    };
  });
}

function accompanimentItems(track: TrackIR, strumMarks: boolean): VoiceItem[] {
  const groups = new Map<number, NoteEventIR[]>();
  for (const e of track.events) {
    if (!e.guitar) continue;
    const at = Math.round((e.strum?.onsetBeat ?? e.startBeat) * GRID);
    const list = groups.get(at) ?? [];
    list.push(e);
    groups.set(at, list);
  }
  const starts = [...groups.keys()].sort((a, b) => a - b);
  return starts.map((at, i) => {
    const evs = groups.get(at)!;
    const byString = new Map<number, GuitarPosition>();
    for (const e of evs) byString.set(e.guitar!.string, e.guitar!);
    const positions = [...byString.values()].sort((a, b) => a.string - b.string);
    const direction = evs[0].strum?.direction;
    const muted = direction === "mute";
    const notes = positions.map((p) => {
      const tok = fretToken(p);
      return muted ? { attack: `x.${p.string}`, tie: tok.tie } : tok;
    });
    const props: string[] = [];
    if (strumMarks && direction === "up") props.push("bu");
    else if (strumMarks && direction && positions.length > 1) props.push("bd");
    const lastEnd = Math.max(...evs.map((e) => Math.round((e.startBeat + e.durationBeats) * GRID)));
    return { start: at, end: starts[i + 1] ?? lastEnd, notes, props };
  });
}

/** 没有伴奏弦位的小节:按和弦整段写一个满把和弦 */
function chordChartItems(ir: ScoreIR, ms: number, me: number): VoiceItem[] {
  const items: VoiceItem[] = [];
  for (const c of ir.chords) {
    const start = Math.round(c.startBeat * GRID);
    const end = Math.round((c.startBeat + c.durationBeats) * GRID);
    if (end <= ms || start >= me) continue;
    const gc = tryGuitarChord(c.symbol);
    if (!gc) continue;
    const notes: NoteToken[] = [];
    for (let s = 1; s <= 6; s++) {
      const fret = gc.fretOn(s);
      if (fret !== null) notes.push(fretToken({ string: s, fret }));
    }
    items.push({
      start: Math.max(start, ms) - ms,
      end: Math.min(end, me) - ms,
      notes,
      props: [],
    });
  }
  return items;
}

function chordDefinitions(ir: ScoreIR): string[] {
  const seen = new Set<string>();
  const defs: string[] = [];
  for (const c of ir.chords) {
    if (seen.has(c.symbol)) continue;
    seen.add(c.symbol);
    const gc = tryGuitarChord(c.symbol);
    if (!gc) continue;
    const frets = [...gc.fingering].reverse();
    const pressed = frets.filter((f) => f > 0);
    const props: string[] = [];
    if (pressed.length && Math.max(...pressed) > 4) props.push(`firstfret ${Math.min(...pressed)}`);
    if (gc.barres.length) props.push(`barre (${gc.barres.join(" ")})`);
    defs.push(
      `\\chord (${quote(c.symbol)} ${frets.map((f) => (f < 0 ? "x" : String(f))).join(" ")})` +
        (props.length ? ` {${props.join(" ")}}` : ""),
    );
  }
  return defs;
}

const TUNING = `\\tuning (${STANDARD_TUNING.map((m) => pitchName(m, true)).join(" ")})`;

/**
 * 编译结果 → alphaTex。
 * 旋律轨:简谱 / 旋律六线谱;伴奏轨:扫弦/分解的弦位、扫弦方向、和弦图。
 * 和弦名与 `;` 注释作为拍属性挂在对应位置。
 */
export function scoreToAlphaTex(ir: ScoreIR, options: GuitarSheetOptions = DEFAULT_GUITAR_SHEET_OPTIONS): string {
  const labels = options.labels ?? { melody: "Melody", accompaniment: "Guitar" };
  const key = soundingKey(ir);
  const sharps = preferSharpsForKey(key);
  const ts = ir.meta.timeSignature;

  const melodyTrack = ir.tracks.find((t) => t.kind === "melody");
  const showMelody = (options.jianpu || options.melodyTab) && (melodyTrack?.events.length ?? 0) > 0;
  const showAccompaniment = options.accompaniment || !showMelody;

  const guitarTracks = guitarAccompanimentTracks(ir);
  const accTrack =
    guitarTracks.find((t) => t.patternName === options.accompanimentPattern) ?? guitarTracks[0] ?? null;

  const chordMarks: Mark[] = ir.chords
    .filter((c) => c.symbol.toUpperCase() !== "O")
    .map((c) => ({ at: Math.round(c.startBeat * GRID), props: [`ch ${quote(c.symbol)}`] }));
  const textMarks: Mark[] = options.annotations
    ? ir.annotations
        .filter((a) => a.text.trim())
        .map((a) => ({ at: Math.round(a.startBeat * GRID), props: [`txt ${quote(a.text.trim())}`] }))
    : [];

  const marksFor = (all: Mark[], ms: number, me: number): Mark[] =>
    all.filter((m) => m.at >= ms && m.at < me).map((m) => ({ ...m, at: m.at - ms }));

  const header: string[] = [];
  if (ir.meta.title) header.push(`\\title ${quote(ir.meta.title)}`);
  header.push(`\\tempo ${Math.round(ir.meta.tempo)}`);

  const bars = (byMeasure: (m: MeasureIR, ms: number, me: number) => string): string =>
    ir.measures
      .map((m) => {
        const [ms, me] = measureBounds(m);
        return byMeasure(m, ms, me);
      })
      .join(" |\n");

  const barHead = `\\ks ${key} \\ts (${ts.numerator} ${ts.denominator})`;
  const sections: string[] = [];

  // 和弦名和注释只挂在一条轨上,避免重复
  const chordsOnMelody = !showAccompaniment;

  if (showMelody) {
    const asTab = options.melodyTab;
    const staff = [options.jianpu ? "numbered" : "", asTab ? "tabs" : ""].filter(Boolean).join(" ");
    const items = splitByMeasures(melodyItems(melodyTrack!.events, asTab, sharps), ir.measures);
    const lines = [`\\track ${quote(labels.melody)}`, `\\staff {${staff}}`, asTab ? TUNING : "\\tuning piano"];
    if (chordsOnMelody && options.chordDiagrams) lines.push(...chordDefinitions(ir));
    const melodyMarks = [...textMarks, ...(chordsOnMelody ? chordMarks : [])];
    lines.push(
      barHead + " " + bars((m, ms, me) => renderMeasure(items.get(m.index)!, marksFor(melodyMarks, ms, me), me - ms)),
    );
    sections.push(lines.join("\n"));
  }

  if (showAccompaniment) {
    const accItems = accTrack ? splitByMeasures(accompanimentItems(accTrack, options.strumMarks), ir.measures) : null;
    const lines = [`\\track ${quote(labels.accompaniment)}`, "\\staff {tabs}", TUNING];
    if (options.chordDiagrams) lines.push(...chordDefinitions(ir));
    const accMarks = [...chordMarks, ...(showMelody ? [] : textMarks)];
    lines.push(
      barHead +
        " " +
        bars((m, ms, me) => {
          const fromTrack = accItems?.get(m.index) ?? [];
          const items = fromTrack.length ? fromTrack : chordChartItems(ir, ms, me);
          return renderMeasure(items, marksFor(accMarks, ms, me), me - ms);
        }),
    );
    sections.push(lines.join("\n"));
  }

  return `${header.join("\n")}\n.\n${sections.join("\n")}\n`;
}
