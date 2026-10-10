/**
 * 生成已知和弦的测试音频，用于在听不到扬声器的环境里检查识别准确率。
 * - renderAdditive：加法合成的类钢琴音（带衰减泛音与轻微非谐性），不依赖音源文件。
 * - renderSoundFont：用 spessasynth_core 和仓库的 GeneralUser GS 音源离线渲染真实乐器。
 */
import { SoundBankLoader, SpessaSynthProcessor } from "spessasynth_core";
import { parseChordSymbol } from "@midide/core";

export interface TestChord {
  /** 期望的和弦名（与 @midide/core 命名一致）。 */
  symbol: string;
  /** 实际演奏的 MIDI 音高（可包含转位、重复音和低音）。 */
  notes: number[];
}

export interface TestSegment extends TestChord {
  start: number;
  end: number;
}

const QUALITIES = ["", "m", "7", "m7", "maj7", "dim", "aug", "sus4", "sus2", "m7b5", "dim7"];
const ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** 用 @midide/core 的 parseChordSymbol 生成组成音，并做几种常见排列：原位、转位、加低音。 */
export function chordVoicings(symbol: string): number[][] {
  const parsed = parseChordSymbol(symbol);
  if (!parsed || parsed.notes.length === 0) throw new Error(`无法解析和弦 ${symbol}`);
  const close = parsed.notes.map(n => n + 12); // C4 附近的原位
  const inversion = [...close.slice(1), close[0] + 12];
  const withBass = [close[0] - 12, ...close];
  return [close, inversion, withBass];
}

export function allTestChords(): TestChord[] {
  const out: TestChord[] = [];
  let i = 0;
  for (const quality of QUALITIES) {
    for (const root of ROOTS) {
      const symbol = root + quality;
      const voicings = chordVoicings(symbol);
      out.push({ symbol, notes: voicings[i++ % voicings.length] });
    }
  }
  return out;
}

export function layout(chords: TestChord[], seconds: number, gap: number): TestSegment[] {
  return chords.map((c, i) => ({ ...c, start: i * (seconds + gap), end: i * (seconds + gap) + seconds }));
}

const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

export function renderAdditive(segments: TestSegment[], sampleRate: number, tail = 0.5): Float32Array {
  const total = Math.ceil(((segments.at(-1)?.end ?? 0) + tail) * sampleRate);
  const out = new Float32Array(total);
  for (const seg of segments) {
    const start = Math.floor(seg.start * sampleRate);
    const length = Math.floor((seg.end - seg.start) * sampleRate);
    for (const note of seg.notes) {
      const f0 = midiHz(note);
      for (let h = 1; h <= 8; h++) {
        const f = f0 * h * Math.sqrt(1 + 0.0004 * h * h); // 钢琴弦的轻微非谐性
        if (f > sampleRate / 2) break;
        const amp = 0.18 / h ** 1.3;
        const decay = 1.2 + 0.6 * h;
        for (let i = 0; i < length; i++) {
          const t = i / sampleRate;
          const release = i > length - 400 ? (length - i) / 400 : 1;
          out[start + i] += amp * Math.exp(-decay * t * 0.5) * release * Math.sin(2 * Math.PI * f * t);
        }
      }
    }
  }
  return out;
}

export async function renderSoundFont(segments: TestSegment[], sampleRate: number, soundFont: ArrayBuffer, program = 0, tail = 1): Promise<Float32Array> {
  const synth = new SpessaSynthProcessor(sampleRate);
  await synth.processorInitialized;
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(soundFont), "main");
  synth.programChange(0, program);
  const total = Math.ceil(((segments.at(-1)?.end ?? 0) + tail) * sampleRate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  type Event = { at: number; on: boolean; note: number };
  const events: Event[] = [];
  for (const seg of segments) for (const note of seg.notes) {
    events.push({ at: Math.floor(seg.start * sampleRate), on: true, note });
    events.push({ at: Math.floor(seg.end * sampleRate), on: false, note });
  }
  events.sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on));
  const block = 128;
  let e = 0;
  for (let pos = 0; pos < total; pos += block) {
    while (e < events.length && events[e].at <= pos) {
      const ev = events[e++];
      if (ev.on) synth.noteOn(0, ev.note, 90); else synth.noteOff(0, ev.note);
    }
    synth.process(left, right, pos, Math.min(block, total - pos));
  }
  const mono = new Float32Array(total);
  for (let i = 0; i < total; i++) mono[i] = (left[i] + right[i]) / 2;
  return mono;
}
