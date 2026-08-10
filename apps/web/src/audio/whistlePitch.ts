/**
 * 口哨音高识别:麦克风 → FFT 峰值 + 抛物线插值。
 * 口哨接近纯正弦、几乎没有泛音,频谱最高峰就是基频,
 * 这比自相关便宜且不犯八度错;再用口哨频段过滤掉人声与环境噪。
 */

export const WHISTLE_MIN_HZ = 350;
export const WHISTLE_MAX_HZ = 5000;

export function freqToMidiFloat(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** 自然音名 C D E F G A B 的 pitch class (0=C … 11=B) */
export const NATURAL_PC = new Set([0, 2, 4, 5, 7, 9, 11]);

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function midiToNoteLabel(midi: number): string {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

export type PitchFrame = {
  freq: number;
  /** 连续 MIDI 音高(带小数,69 = A4) */
  midi: number;
  /** 距最近半音的偏差(音分,-50..+50) */
  cents: number;
  /** 峰值电平 dB(约 -100..0) */
  peakDb: number;
  /** 纯音度:峰值邻域能量 / 带内总能量(0..1),口哨≈1,白噪声≈0 */
  tonality: number;
};

export type SpectrumFrame = {
  spectrum: Float32Array;
  hzPerBin: number;
  sampleRate: number;
  binCount: number;
};

export class WhistleMic {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private spectrum: Float32Array<ArrayBuffer> | null = null;

  minHz = WHISTLE_MIN_HZ;
  maxHz = WHISTLE_MAX_HZ;
  /** 峰至少高出带内平均这么多 dB 才算有音(纯音口哨非常突出) */
  prominenceDb = 16;
  /** 峰值绝对门限,低于视为安静 */
  floorDb = -80;
  /**
   * 纯音度门限:峰值±3 bin 的能量占带内总能量的比例。
   * 口哨是纯音,能量全挤在峰附近(→1);白噪声/环境声摊在几百个 bin 上(→0.03)。
   * 这是挡住「没吹也在录」的主闸,dB 突出度挡不住宽带噪声里的随机尖峰。
   */
  minTonality = 0.35;

  get running(): boolean {
    return this.ctx != null;
  }

  async start(): Promise<void> {
    if (this.ctx) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(this.stream);
    const analyser = ctx.createAnalyser();
    // 2048 点 = 48kHz 下 ~43ms 窗口:时间分辨率优先,快速乐句(80bpm 八分音符)也能分段;
    // 频率 ~23Hz/bin,口哨频段(>350Hz)抛物线插值后仍在几音分内
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    src.connect(analyser);
    await ctx.resume();
    this.ctx = ctx;
    this.analyser = analyser;
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.analyser = null;
    const ctx = this.ctx;
    this.ctx = null;
    void ctx?.close().catch(() => undefined);
  }

  /** 读当前 FFT 频谱(dB);麦克风未开时返回 null */
  readSpectrum(): SpectrumFrame | null {
    const { analyser, ctx } = this;
    if (!analyser || !ctx) return null;
    const n = analyser.frequencyBinCount;
    if (!this.spectrum || this.spectrum.length !== n) this.spectrum = new Float32Array(n);
    analyser.getFloatFrequencyData(this.spectrum);
    return {
      spectrum: this.spectrum,
      hzPerBin: ctx.sampleRate / analyser.fftSize,
      sampleRate: ctx.sampleRate,
      binCount: n,
    };
  }

  /** 读当前帧;没听到口哨(太安静/峰不突出)返回 null */
  read(): PitchFrame | null {
    const spec = this.readSpectrum();
    if (!spec) return null;
    const { spectrum, hzPerBin } = spec;
    const n = spec.binCount;

    const lo = Math.max(1, Math.round(this.minHz / hzPerBin));
    const hi = Math.min(n - 2, Math.round(this.maxHz / hzPerBin));
    let peak = -1;
    let peakDb = -Infinity;
    let sum = 0;
    let totalPow = 0;
    for (let i = lo; i <= hi; i++) {
      const v = spectrum[i];
      sum += v;
      totalPow += 10 ** (v / 10);
      if (v > peakDb) {
        peakDb = v;
        peak = i;
      }
    }
    if (peak < 0) return null;
    const avg = sum / (hi - lo + 1);
    if (peakDb < this.floorDb || peakDb - avg < this.prominenceDb) return null;

    // 能量比例闸:峰值邻域(±3 bin,覆盖窗函数主瓣)的能量得占带内绝对多数
    let peakPow = 0;
    for (let i = Math.max(lo, peak - 3); i <= Math.min(hi, peak + 3); i++) {
      peakPow += 10 ** (spectrum[i] / 10);
    }
    const tonality = totalPow > 0 ? peakPow / totalPow : 0;
    if (tonality < this.minTonality) return null;

    // 抛物线插值:用峰两侧 bin 细化频率
    const a = spectrum[peak - 1];
    const b = spectrum[peak];
    const c = spectrum[peak + 1];
    const denom = a - 2 * b + c;
    const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    const freq = (peak + Math.max(-0.5, Math.min(0.5, shift))) * hzPerBin;
    const midi = freqToMidiFloat(freq);
    const cents = (midi - Math.round(midi)) * 100;
    return { freq, midi, cents, peakDb, tonality };
  }
}

/** 全局单例:之后旋律录制接口哨输入时复用同一个麦克风 */
export const whistleMic = new WhistleMic();
