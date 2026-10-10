import { fft } from "./fft";

export interface ChromaOptions {
  sampleRate: number;
  /** 每帧样本数（2 的幂）。24 kHz 下 8192 ≈ 0.34 s，频率分辨率 ≈ 2.9 Hz。 */
  frameSize?: number;
  /** 参与计算的频率范围（Hz）。 */
  minHz?: number;
  maxHz?: number;
}

export interface ChromaFrame {
  /** 12 个音级（0 = C）的能量，最大值归一化为 1；静音时全为 0。 */
  chroma: Float64Array;
  /** 低音区（minHz–bassMaxHz）的音级能量，用于判断转位与根音。 */
  bass: Float64Array;
  /** 帧的均方根电平（线性）。 */
  rms: number;
}

/**
 * 从一帧 PCM 计算音级能量（chromagram）。
 * 步骤：Hann 窗 → FFT → 只保留频谱局部峰值 → 按与最近半音的偏差加权，累加到 12 个音级。
 */
export class ChromaExtractor {
  readonly sampleRate: number;
  readonly frameSize: number;
  readonly minHz: number;
  readonly maxHz: number;
  readonly bassMaxHz = 260;
  private window: Float64Array;
  private re: Float64Array;
  private im: Float64Array;

  constructor(options: ChromaOptions) {
    this.sampleRate = options.sampleRate;
    this.frameSize = options.frameSize ?? 8192;
    this.minHz = options.minHz ?? 60;
    this.maxHz = options.maxHz ?? 2500;
    if (this.frameSize & (this.frameSize - 1)) throw new RangeError("frameSize 必须是 2 的幂");
    this.window = new Float64Array(this.frameSize);
    for (let i = 0; i < this.frameSize; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.frameSize - 1));
    this.re = new Float64Array(this.frameSize);
    this.im = new Float64Array(this.frameSize);
  }

  compute(samples: Float32Array | Float64Array): ChromaFrame {
    const n = this.frameSize;
    if (samples.length !== n) throw new RangeError(`需要 ${n} 个样本`);
    let sumSquares = 0;
    for (let i = 0; i < n; i++) {
      sumSquares += samples[i] * samples[i];
      this.re[i] = samples[i] * this.window[i];
      this.im[i] = 0;
    }
    const rms = Math.sqrt(sumSquares / n);
    fft(this.re, this.im);

    const half = n / 2;
    const mag = new Float64Array(half);
    for (let k = 0; k < half; k++) mag[k] = Math.hypot(this.re[k], this.im[k]);

    const chroma = new Float64Array(12);
    const bass = new Float64Array(12);
    const hzPerBin = this.sampleRate / n;
    const firstBin = Math.max(2, Math.floor(this.minHz / hzPerBin));
    const lastBin = Math.min(half - 2, Math.ceil(this.maxHz / hzPerBin));
    let peak = 0;
    for (let k = firstBin; k <= lastBin; k++) if (mag[k] > peak) peak = mag[k];
    if (peak === 0) return { chroma, bass, rms };
    const floor = peak * 0.01; // 低于最强峰 40 dB 的峰视为噪声

    for (let k = firstBin; k <= lastBin; k++) {
      const m = mag[k];
      if (m < floor || m < mag[k - 1] || m < mag[k + 1]) continue;
      // 抛物线插值得到更精确的峰值频率
      const a = mag[k - 1], b = m, c = mag[k + 1];
      const denom = a - 2 * b + c;
      const offset = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
      const hz = (k + offset) * hzPerBin;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const nearest = Math.round(midi);
      const cents = (midi - nearest) * 100;
      const weight = Math.cos((cents / 100) * Math.PI) ** 2; // 偏离半音越远权重越低
      const pc = ((nearest % 12) + 12) % 12;
      const energy = Math.sqrt(m) * weight; // 开方压缩，避免单个强音压过和弦其他音
      chroma[pc] += energy;
      if (hz <= this.bassMaxHz) bass[pc] += energy;
    }
    normalizeMax(chroma);
    normalizeMax(bass);
    return { chroma, bass, rms };
  }
}

export function normalizeMax(values: Float64Array): void {
  let max = 0;
  for (const v of values) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < values.length; i++) values[i] /= max;
}
