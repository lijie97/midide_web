import { ChromaExtractor } from "./chroma";
import { buildTemplates, rankChords, type ChordMatch, type MatchOptions } from "./chords";

export interface TrackerOptions extends MatchOptions {
  sampleRate: number;
  frameSize?: number;
  /** 两帧之间前进的样本数。 */
  hopSize?: number;
  /** 音级能量平滑的时间常数（秒）。 */
  smoothingSeconds?: number;
  /** 新和弦需要连续领先多久（秒）才更新显示。 */
  holdSeconds?: number;
  /** 低于该电平（dBFS）视为静音。 */
  silenceDb?: number;
  /** 最佳得分低于该值时输出“无和弦”。 */
  minScore?: number;
  /** 模板中泛音权重的递减系数（0 表示只用基音）。 */
  harmonicDecay?: number;
}

export interface ChordUpdate {
  /** 从输入开始计算的时间（秒）。 */
  time: number;
  /** 和弦名；静音或无法判断时为 null。 */
  chord: ChordMatch | null;
  /** 当前帧排名前几的候选（调试用）。 */
  candidates: ChordMatch[];
  levelDb: number;
}

/** 把连续 PCM 切成帧，计算并平滑音级能量，判断当前和弦；只有和弦变化时才回调。 */
export class ChordTracker {
  readonly sampleRate: number;
  readonly frameSize: number;
  readonly hopSize: number;
  private extractor: ChromaExtractor;
  private templates: ReturnType<typeof buildTemplates>;
  private buffer: Float32Array;
  private filled = 0;
  private processed = 0;
  private smoothed = new Float64Array(12);
  private smoothedBass = new Float64Array(12);
  private alpha: number;
  private holdFrames: number;
  private silenceRms: number;
  private minScore: number;
  private current: string | null = null;
  private pending: string | null = null;
  private pendingCount = 0;
  private options: TrackerOptions;
  /** 每帧回调（包括和弦未变化的帧）。 */
  onFrame?: (update: ChordUpdate) => void;
  /** 和弦变化时回调。 */
  onChange?: (update: ChordUpdate) => void;

  constructor(options: TrackerOptions) {
    this.options = options;
    this.templates = buildTemplates(options.harmonicDecay ?? 0.45);
    this.sampleRate = options.sampleRate;
    this.frameSize = options.frameSize ?? 8192;
    this.hopSize = options.hopSize ?? 2048;
    this.extractor = new ChromaExtractor({ sampleRate: this.sampleRate, frameSize: this.frameSize });
    this.buffer = new Float32Array(this.frameSize);
    const hopSeconds = this.hopSize / this.sampleRate;
    this.alpha = 1 - Math.exp(-hopSeconds / (options.smoothingSeconds ?? 0.4));
    this.holdFrames = Math.max(1, Math.round((options.holdSeconds ?? 0.5) / hopSeconds));
    this.silenceRms = 10 ** ((options.silenceDb ?? -70) / 20);
    this.minScore = options.minScore ?? 0.5;
  }

  get currentChord(): string | null { return this.current; }

  push(samples: Float32Array): void {
    let offset = 0;
    while (offset < samples.length) {
      const take = Math.min(this.frameSize - this.filled, samples.length - offset);
      this.buffer.set(samples.subarray(offset, offset + take), this.filled);
      this.filled += take;
      offset += take;
      if (this.filled === this.frameSize) {
        this.analyzeFrame();
        this.buffer.copyWithin(0, this.hopSize);
        this.filled = this.frameSize - this.hopSize;
      }
    }
  }

  private analyzeFrame(): void {
    const time = (this.processed + this.frameSize / 2) / this.sampleRate;
    this.processed += this.hopSize;
    const frame = this.extractor.compute(this.buffer);
    const levelDb = 20 * Math.log10(frame.rms + 1e-12);
    const silent = frame.rms < this.silenceRms;
    for (let i = 0; i < 12; i++) {
      const target = silent ? 0 : frame.chroma[i];
      const bassTarget = silent ? 0 : frame.bass[i];
      this.smoothed[i] += this.alpha * (target - this.smoothed[i]);
      this.smoothedBass[i] += this.alpha * (bassTarget - this.smoothedBass[i]);
    }
    const candidates = silent ? [] : rankChords(this.smoothed, this.smoothedBass, this.templates, this.options).slice(0, 3);
    const best = candidates[0] && candidates[0].score >= this.minScore ? candidates[0] : null;
    const name = best?.name ?? null;
    const update: ChordUpdate = { time, chord: best, candidates, levelDb };
    this.onFrame?.(update);
    if (name === this.current) { this.pending = null; this.pendingCount = 0; return; }
    if (name === this.pending) this.pendingCount++;
    else { this.pending = name; this.pendingCount = 1; }
    if (this.pendingCount >= this.holdFrames) {
      this.current = name;
      this.pending = null;
      this.pendingCount = 0;
      this.onChange?.(update);
    }
  }
}
