import { Sequencer, WorkletSynthesizer } from "spessasynth_lib";
import workletUrl from "spessasynth_lib/dist/spessasynth_processor.min.js?url";

export type SynthStatus = "idle" | "loading" | "ready" | "error";

/** Pin matches scripts/fetch-soundfont.mjs (avoid @master drift). */
const PINNED_SF =
  "https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@6f7505087eba09bdbf345c97f5cf573fc547412e/soundfonts/GeneralUserGS.sf3";

const SOUNDFONT_URLS = [
  // Prefer same-origin file (Pages build / `pnpm fetch-sf` place it here)
  `${import.meta.env.BASE_URL}soundfont.sf3`,
  PINNED_SF,
];

/**
 * 浏览器端 SoundFont 播放引擎(spessasynth AudioWorklet)。
 * IR → MIDI bytes → sequencer 播放;UI 通过 currentTime 同步瀑布指针。
 */
export class PlaybackEngine {
  status: SynthStatus = "idle";
  errorMessage = "";

  private ctx: AudioContext | null = null;
  private synth: WorkletSynthesizer | null = null;
  private seq: Sequencer | null = null;
  private readyPromise: Promise<void> | null = null;

  // 自维护播放时钟:spessasynth 的 currentTime 会在 songChange 后带上
  // AudioContext 年龄偏移(absoluteStartTime 被归零),不可靠。
  // 这里以 ctx.currentTime 为锚点自己推算歌曲位置。
  private baseCtxTime = 0;
  private basePosSeconds = 0;
  private clockRunning = false;

  async ensureReady(): Promise<void> {
    if (this.status === "ready" && this.synth && this.ctx) {
      if (this.ctx.state === "suspended") await this.ctx.resume();
      return;
    }
    if (this.readyPromise) {
      await this.readyPromise;
      if (this.ctx?.state === "suspended") await this.ctx.resume();
      return;
    }
    this.status = "loading";
    this.readyPromise = this.init().then(
      () => {
        this.status = "ready";
      },
      (err) => {
        this.status = "error";
        this.errorMessage = err instanceof Error ? err.message : String(err);
        this.readyPromise = null;
        throw err;
      },
    );
    await this.readyPromise;
    if (this.ctx?.state === "suspended") await this.ctx.resume();
  }

  private async init(): Promise<void> {
    // interactive → 请求更小音频缓冲，降低按键延迟
    const ctx = new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    await ctx.audioWorklet.addModule(workletUrl);
    // eventsEnabled 必须开:sequencer 的 songChange/sync 消息靠它回传,
    // 关掉会导致 isLoading 永远为 true、currentTime 恒 0(进度条卡死)
    const synth = new WorkletSynthesizer(ctx, { eventsEnabled: true });
    synth.connect(ctx.destination);

    let sfBuffer: ArrayBuffer | null = null;
    let lastError = "";
    for (const url of SOUNDFONT_URLS) {
      try {
        const resp = await fetch(url);
        if (!resp.ok) {
          lastError = `${url} → HTTP ${resp.status}`;
          continue;
        }
        sfBuffer = await resp.arrayBuffer();
        break;
      } catch (e) {
        lastError = `${url} → ${e instanceof Error ? e.message : e}`;
      }
    }
    if (!sfBuffer) {
      throw new Error(`无法加载音色库(将 GM SoundFont 放到 apps/web/public/soundfont.sf3)。${lastError}`);
    }

    await synth.soundBankManager.addSoundBank(sfBuffer, "main");
    await synth.isReady;

    // 关掉混响/合唱等效果链，显著降低实时 MIDI 延迟与 CPU
    synth.setSystemParameter("effectsEnabled", false);
    synth.setSystemParameter("reverbGain", 0);
    synth.setSystemParameter("chorusGain", 0);
    synth.setSystemParameter("delayGain", 0);

    this.ctx = ctx;
    this.synth = synth;
    this.seq = new Sequencer(synth, { skipToFirstNoteOn: false });
    this.seq.loopCount = 0;
  }

  /** 在用户手势里调用：预热音色并 resume AudioContext，避免首键卡顿。 */
  async warmUp(): Promise<void> {
    await this.ensureReady();
  }

  /** 加载 MIDI 并从头播放 */
  async playMidi(bytes: Uint8Array, afterLoad?: () => void): Promise<void> {
    await this.ensureReady();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    this.seq!.loadNewSongList([{ binary: buffer, fileName: "score.mid" }]);
    this.seq!.loopCount = 0;
    afterLoad?.();
    this.seq!.play();
    this.basePosSeconds = 0;
    this.baseCtxTime = this.ctx!.currentTime;
    this.clockRunning = true;
  }

  pause(): void {
    this.basePosSeconds = this.timeSeconds;
    this.clockRunning = false;
    this.seq?.pause();
  }

  resume(): void {
    void this.ctx?.resume();
    this.seq?.play();
    this.baseCtxTime = this.ctx?.currentTime ?? 0;
    this.clockRunning = true;
  }

  stop(): void {
    if (!this.seq) return;
    this.seq.pause();
    this.seq.currentTime = 0;
    this.synth?.stopAll(true);
    this.basePosSeconds = 0;
    this.clockRunning = false;
  }

  seekSeconds(seconds: number): void {
    if (!this.seq) return;
    const target = Math.max(0, seconds);
    this.seq.currentTime = target;
    this.basePosSeconds = target;
    this.baseCtxTime = this.ctx?.currentTime ?? 0;
  }

  /** 当前播放时间(秒),用于驱动可视化 */
  get timeSeconds(): number {
    if (!this.ctx) return 0;
    if (!this.clockRunning) return this.basePosSeconds;
    return this.basePosSeconds + (this.ctx.currentTime - this.baseCtxTime);
  }

  get finished(): boolean {
    return this.seq?.isFinished ?? false;
  }

  get paused(): boolean {
    return this.seq?.paused ?? true;
  }

  /**
   * Live MIDI monitor — 同步热路径，禁止 await。
   * 调用前请先 warmUp()/ensureReady()。
   */
  liveNoteOn(channel: number, note: number, velocity: number): void {
    const synth = this.synth;
    const ctx = this.ctx;
    if (!synth || !ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    synth.noteOn(channel & 0x0f, note & 0x7f, velocity & 0x7f);
  }

  liveNoteOff(channel: number, note: number): void {
    this.synth?.noteOff(channel & 0x0f, note & 0x7f);
  }

  liveAllNotesOff(): void {
    this.synth?.stopAll(false);
  }

  private tunedPrograms = new Set<number>();

  /**
   * MIDI Tuning Standard:按 program 重写 128 键。
   * centsForMidi === null 时恢复十二平均律。
   */
  applyKeyTuning(centsForMidi: ((midi: number) => number) | null, programs: Iterable<number>): void {
    const synth = this.synth;
    if (!synth) return;
    const list = [...new Set(programs)].filter((p) => p >= 0 && p <= 127);
    if (!centsForMidi) {
      for (const p of this.tunedPrograms) this.sendTunings(p, identityTunings());
      this.tunedPrograms.clear();
      return;
    }
    const all = new Set([...list, ...this.tunedPrograms]);
    for (const p of all) {
      this.sendTunings(p, tuningsFromCents(centsForMidi));
      this.tunedPrograms.add(p);
    }
  }

  private sendTunings(program: number, tunings: { sourceKey: number; targetPitch: number }[]): void {
    const synth = this.synth;
    if (!synth) return;
    const chunk = 64;
    for (let i = 0; i < tunings.length; i += chunk) {
      synth.tuneKeys(program, tunings.slice(i, i + chunk));
    }
  }
}

function identityTunings(): { sourceKey: number; targetPitch: number }[] {
  return Array.from({ length: 128 }, (_, m) => ({ sourceKey: m, targetPitch: -1 }));
}

function tuningsFromCents(centsForMidi: (midi: number) => number): { sourceKey: number; targetPitch: number }[] {
  return Array.from({ length: 128 }, (_, m) => {
    const cents = centsForMidi(m);
    return {
      sourceKey: m,
      targetPitch: Math.abs(cents) < 0.02 ? -1 : m + cents / 100,
    };
  });
}

export const playback = new PlaybackEngine();
