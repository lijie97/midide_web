import { TICKS_PER_BEAT } from "../constants";
import type { ScoreIR, TrackIR } from "../types";

export interface EncodeOptions {
  /** 只导出该拍范围(用于小节范围播放),事件会平移到 0 */
  fromBeat?: number;
  toBeat?: number;
  /** 跳过这些轨 id(瀑布图静音/隐藏时同步静音播放) */
  omitTrackIds?: Iterable<string>;
}

/** Score IR → 标准 MIDI 文件(SMF format 1, 480 tpb) */
export function encodeMidi(ir: ScoreIR, options: EncodeOptions = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const omit = options.omitTrackIds ? new Set(options.omitTrackIds) : null;

  // ── 指挥轨:曲名/速度/拍号 ──
  const conductor: MidiEvent[] = [
    { tick: 0, data: metaEvent(0x03, textBytes(ir.meta.title ?? "midide")) },
    { tick: 0, data: metaEvent(0x51, tempoBytes(ir.meta.tempo)) },
    {
      tick: 0,
      data: metaEvent(0x58, new Uint8Array([
        ir.meta.timeSignature.numerator,
        Math.log2(ir.meta.timeSignature.denominator),
        24,
        8,
      ])),
    },
  ];
  chunks.push(trackChunk(conductor));

  for (const track of ir.tracks) {
    if (omit?.has(track.id)) continue;
    chunks.push(trackChunk(trackEvents(track, options)));
  }

  const header = new Uint8Array(14);
  const dv = new DataView(header.buffer);
  header.set([0x4d, 0x54, 0x68, 0x64]); // MThd
  dv.setUint32(4, 6);
  dv.setUint16(8, 1); // format 1
  dv.setUint16(10, chunks.length);
  dv.setUint16(12, TICKS_PER_BEAT);

  return concat([header, ...chunks]);
}

interface MidiEvent {
  tick: number;
  /** 事件字节(不含 delta time) */
  data: Uint8Array;
  /** 排序优先级:同 tick 时小的在前 */
  order?: number;
}

function trackEvents(track: TrackIR, options: EncodeOptions): MidiEvent[] {
  const events: MidiEvent[] = [
    { tick: 0, data: metaEvent(0x03, textBytes(track.name)), order: -2 },
  ];
  if (track.program !== undefined) {
    events.push({
      tick: 0,
      data: new Uint8Array([0xc0 | track.channel, track.program]),
      order: -1,
    });
  }

  const fromBeat = options.fromBeat ?? 0;
  const toBeat = options.toBeat ?? Infinity;

  for (const ev of track.events) {
    const evEnd = ev.startBeat + ev.durationBeats;
    if (evEnd <= fromBeat || ev.startBeat >= toBeat) continue;

    const startBeat = Math.max(ev.startBeat, fromBeat) - fromBeat;
    const endBeat = Math.min(evEnd, toBeat) - fromBeat;

    const onTick = Math.round(startBeat * TICKS_PER_BEAT);
    const offTick = Math.max(onTick + 1, Math.round(endBeat * TICKS_PER_BEAT));
    const velocity = Math.max(1, Math.min(127, Math.round(ev.velocity)));
    const note = Math.max(0, Math.min(127, ev.midi));

    events.push({ tick: onTick, data: new Uint8Array([0x90 | track.channel, note, velocity]), order: 1 });
    events.push({ tick: offTick, data: new Uint8Array([0x80 | track.channel, note, 0]), order: 0 });
  }

  events.sort((a, b) => a.tick - b.tick || (a.order ?? 0) - (b.order ?? 0));
  return events;
}

function trackChunk(events: MidiEvent[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let lastTick = 0;
  for (const ev of events) {
    parts.push(varint(ev.tick - lastTick));
    parts.push(ev.data);
    lastTick = ev.tick;
  }
  parts.push(varint(0));
  parts.push(new Uint8Array([0xff, 0x2f, 0x00])); // end of track

  const body = concat(parts);
  const chunk = new Uint8Array(8 + body.length);
  chunk.set([0x4d, 0x54, 0x72, 0x6b]); // MTrk
  new DataView(chunk.buffer).setUint32(4, body.length);
  chunk.set(body, 8);
  return chunk;
}

function metaEvent(type: number, payload: Uint8Array): Uint8Array {
  return concat([new Uint8Array([0xff, type]), varint(payload.length), payload]);
}

function tempoBytes(bpm: number): Uint8Array {
  const usPerBeat = Math.round(60_000_000 / bpm);
  return new Uint8Array([(usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff]);
}

function textBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function varint(value: number): Uint8Array {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return new Uint8Array(bytes);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
