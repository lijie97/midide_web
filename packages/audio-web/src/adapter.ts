/// <reference lib="dom" />
import type { AudioAdapter, BundledSoundBank } from '@midide/audio-contract';
import { resolveBundledUri, validateSoundBank } from './bank.ts';

export type AudioStatus = 'idle' | 'preparing' | 'ready' | 'error' | 'disposed';
// Unity preserves the packaged bank's usable level; the limiter reserves peak headroom.
const HEADROOM = 1;
const VOLUME_RAMP_SECONDS = 0.02;

export type SynthSettings = {
  effectsEnabled: boolean; autoAllocateVoices: boolean; voiceCap: number;
  reverbGain: number; chorusGain: number; delayGain: number;
};
export interface SynthHandle {
  readonly isReady: Promise<unknown>;
  readonly soundBankManager: { addSoundBank(bytes: ArrayBuffer, id: string): Promise<void> };
  setSystemParameter<K extends keyof SynthSettings>(name: K, value: SynthSettings[K]): void;
  connect(node: AudioNode): unknown;
  noteOn(channel: number, midi: number, velocity: number): void;
  noteOff(channel: number, midi: number): void;
  stopAll(force: boolean): void;
  destroy(): void;
}
export interface WebAudioDependencies {
  createContext(): AudioContext;
  createSynth(context: AudioContext, onError: () => void): SynthHandle;
  createLimiter(context: AudioContext): AudioWorkletNode;
  synthWorkletUrl: string;
  limiterWorkletUrl: string;
  fetch: typeof fetch;
  digest(bytes: ArrayBuffer): Promise<string>;
}
export interface WebAudioAdapterOptions {
  /** Trusted app origin used by the native localhost shell or web preview. */
  baseUrl?: string;
  prepareTimeoutMs?: number;
  initialVolume?: number;
  /** Opt-in worklet telemetry and MIDI counters for local audits. */
  enableDiagnostics?: boolean;
  onPreparationStage?: (stage: string, contextState: string) => void;
}
interface Attempt {
  context: AudioContext;
  abort: AbortController;
  synth?: SynthHandle;
  limiter?: AudioWorkletNode;
  gain?: GainNode;
  cleaned: boolean;
}

function boundedMidi(value: number, max: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError(`Invalid ${name}`);
  return value;
}

/** Each awaited operation is cancellable even when a library promise never settles. */
function cancellable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export class WebAudioAdapter implements AudioAdapter {
  readonly kind = 'web-audio' as const;
  private currentStatus: AudioStatus = 'idle';
  private context: AudioContext | null = null;
  private attempt: Attempt | null = null;
  private pending: Promise<void> | null = null;
  private bankKey = '';
  private volume: number;
  private listeners = new Set<(status: AudioStatus) => void>();
  private disposal: Promise<void> | null = null;
  private readonly dependencies: WebAudioDependencies;
  private readonly options: WebAudioAdapterOptions;
  private metrics = { noteOnCount: 0, noteOffCount: 0, panicCount: 0,
    processedFrames: 0, inputPeak: 0, outputPeak: 0 };
  private activeNotes = new Set<string>();

  constructor(dependencies: WebAudioDependencies, options: WebAudioAdapterOptions = {}) {
    this.dependencies = dependencies;
    this.options = options;
    this.volume = this.validateVolume(options.initialVolume ?? 0.8);
    if (!(Number.isFinite(options.prepareTimeoutMs ?? 30000) && (options.prepareTimeoutMs ?? 30000) > 0)) {
      throw new RangeError('Invalid preparation timeout');
    }
  }

  get status(): AudioStatus { return this.currentStatus; }
  get diagnostics() {
    if (!this.options.enableDiagnostics) return null;
    return { ...this.metrics, contextState: this.context?.state ?? 'closed',
      activeNotes: [...this.activeNotes].map(key => {
        const [channel, midi] = key.split(':').map(Number);
        return { channel, midi };
      }),
    };
  }
  get latencyInfo() {
    const context = this.context;
    return context ? {
      sampleRate: context.sampleRate,
      baseLatencySeconds: context.baseLatency,
      outputLatencySeconds: Number.isFinite(context.outputLatency) ? context.outputLatency : null,
      limiterLookAheadSeconds: 0 as const,
      volumeRampSeconds: VOLUME_RAMP_SECONDS,
      limiterReleaseSeconds: 0.05,
      peakCeiling: 0.98,
      polyphonyVoiceCap: 128,
      headroomGain: HEADROOM,
    } : null;
  }

  subscribe(listener: (status: AudioStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changeStatus(status: AudioStatus): void {
    this.currentStatus = status;
    for (const listener of this.listeners) {
      // UI subscribers must not prevent engine cleanup or initialization.
      try { listener(status); } catch { /* isolate subscriber errors */ }
    }
  }

  private ensureContext(): AudioContext {
    if (this.status === 'disposed') throw new Error('Audio adapter is disposed');
    return this.context ??= this.dependencies.createContext();
  }

  /** resume() is called immediately within the originating user gesture. */
  activate(): Promise<void> {
    try {
      const context = this.ensureContext();
      return context.state === 'running' ? Promise.resolve() : context.resume();
    } catch (error) { return Promise.reject(error); }
  }

  prepare(bank: BundledSoundBank): Promise<void> {
    try {
      if (this.status === 'disposed') throw new Error('Audio adapter is disposed');
      validateSoundBank(bank);
      const key = JSON.stringify(bank);
      if (this.pending) {
        if (this.bankKey !== key) throw new Error('Another SoundFont is being prepared');
        return this.pending;
      }
      if (this.status === 'ready') {
        if (this.bankKey !== key) throw new Error('Dispose this adapter before switching its SoundFont');
        return Promise.resolve();
      }
      const context = this.ensureContext();
      const attempt: Attempt = { context, abort: new AbortController(), cleaned: false };
      this.attempt = attempt;
      this.bankKey = key;
      this.changeStatus('preparing');
      this.pending = this.initialize(attempt, bank).finally(() => { this.pending = null; });
      return this.pending;
    } catch (error) { return Promise.reject(error); }
  }

  private async initialize(attempt: Attempt, bank: BundledSoundBank): Promise<void> {
    const signal = attempt.abort.signal;
    let stage = 'fetch';
    const report = (next: string) => {
      stage = next;
      this.options.onPreparationStage?.(stage, attempt.context.state);
    };
    report(stage);
    const timeout = setTimeout(() => attempt.abort.abort(new Error(`SoundFont preparation timed out (${stage}; context ${attempt.context.state})`)),
      this.options.prepareTimeoutMs ?? 30000);
    const wait = <T>(promise: Promise<T>) => cancellable(promise, signal);
    try {
      const url = resolveBundledUri(bank.localUri, this.options.baseUrl);
      // Validate license origin as well; licenses remain available offline in the UI.
      resolveBundledUri(bank.licenseFileUri, this.options.baseUrl);
      const response = await wait(this.dependencies.fetch(url, {
        signal, redirect: 'error', credentials: 'same-origin',
      }));
      if (!response.ok) throw new Error(`Bundled SoundFont: HTTP ${response.status}`);
      const bytes = await wait(response.arrayBuffer());
      report('hash');
      if (bytes.byteLength !== bank.byteLength) throw new Error('Bundled SoundFont size mismatch');
      if ((await wait(this.dependencies.digest(bytes))).toLowerCase() !== bank.sha256.toLowerCase()) {
        throw new Error('Bundled SoundFont SHA256 mismatch');
      }
      report('synth-worklet-module');
      await wait(attempt.context.audioWorklet.addModule(this.dependencies.synthWorkletUrl));
      report('limiter-worklet-module');
      await wait(attempt.context.audioWorklet.addModule(this.dependencies.limiterWorkletUrl));
      // No allocations or effects configuration occur on the note hot path.
      attempt.limiter = this.dependencies.createLimiter(attempt.context);
      if (this.options.enableDiagnostics) {
        this.metrics = { noteOnCount: 0, noteOffCount: 0, panicCount: 0,
          processedFrames: 0, inputPeak: 0, outputPeak: 0 };
        attempt.limiter.port.onmessage = event => {
          const data = event.data;
          if (data?.type !== 'levels' || attempt.cleaned) return;
          if (![data.processedFrames, data.inputPeak, data.outputPeak].every(Number.isFinite)) return;
          this.metrics.processedFrames = data.processedFrames;
          this.metrics.inputPeak = Math.max(this.metrics.inputPeak, data.inputPeak);
          this.metrics.outputPeak = Math.max(this.metrics.outputPeak, data.outputPeak);
        };
      }
      const processorError = () => this.failProcessor(attempt);
      attempt.limiter.onprocessorerror = processorError;
      attempt.gain = attempt.context.createGain();
      attempt.gain.gain.setValueAtTime(this.volume * HEADROOM, attempt.context.currentTime);
      attempt.synth = this.dependencies.createSynth(attempt.context, processorError);
      attempt.synth.setSystemParameter('effectsEnabled', false);
      attempt.synth.setSystemParameter('reverbGain', 0);
      attempt.synth.setSystemParameter('chorusGain', 0);
      attempt.synth.setSystemParameter('delayGain', 0);
      attempt.synth.setSystemParameter('voiceCap', 128);
      attempt.synth.setSystemParameter('autoAllocateVoices', false);
      // Connect only to a final limiter; there is no unprotected destination branch.
      attempt.synth.connect(attempt.gain);
      attempt.gain.connect(attempt.limiter);
      attempt.limiter.connect(attempt.context.destination);
      report('synth-ready');
      await wait(attempt.synth.isReady);
      report('soundbank-load');
      await wait(attempt.synth.soundBankManager.addSoundBank(bytes, bank.id));
      if (signal.aborted) throw signal.reason;
      this.changeStatus('ready');
      report('ready');
    } catch (error) {
      attempt.abort.abort(error);
      await this.cleanup(attempt);
      if (this.status !== 'disposed') this.changeStatus('error');
      throw error;
    } finally { clearTimeout(timeout); }
  }

  private failProcessor(attempt: Attempt): void {
    if (attempt.cleaned) return;
    attempt.abort.abort(new Error('Audio worklet processor failed'));
    // During prepare the cancellation path cleans up; after ready do it here.
    if (this.status === 'ready') {
      this.changeStatus('error');
      void this.cleanup(attempt);
    }
  }

  noteOn(channel: number, midi: number, velocity: number): void {
    boundedMidi(channel, 15, 'MIDI channel'); boundedMidi(midi, 127, 'MIDI note');
    boundedMidi(velocity, 127, 'MIDI velocity');
    if (this.status !== 'ready' || this.context?.state !== 'running') return;
    if (velocity === 0) this.noteOff(channel, midi);
    else {
      this.attempt?.synth?.noteOn(channel, midi, velocity);
      if (this.options.enableDiagnostics) {
        this.metrics.noteOnCount++;
        this.activeNotes.add(`${channel}:${midi}`);
      }
    }
  }
  noteOff(channel: number, midi: number): void {
    boundedMidi(channel, 15, 'MIDI channel'); boundedMidi(midi, 127, 'MIDI note');
    if (this.status === 'ready') {
      this.attempt?.synth?.noteOff(channel, midi);
      if (this.options.enableDiagnostics) {
        this.metrics.noteOffCount++;
        this.activeNotes.delete(`${channel}:${midi}`);
      }
    }
  }
  allNotesOff(): void {
    if (this.status === 'ready') {
      this.attempt?.synth?.stopAll(true);
      if (this.options.enableDiagnostics) this.metrics.panicCount++;
    }
    this.activeNotes.clear();
  }

  private validateVolume(level: number): number {
    if (!Number.isFinite(level) || level < 0 || level > 1) throw new RangeError('Volume must be 0..1');
    return level;
  }
  setVolume(level: number): void {
    this.volume = this.validateVolume(level);
    const gain = this.attempt?.gain?.gain;
    const context = this.context;
    if (!gain || !context) return;
    // Cancel-and-hold avoids a jump when a second gesture interrupts an existing ramp.
    gain.cancelAndHoldAtTime(context.currentTime);
    gain.linearRampToValueAtTime(level * HEADROOM, context.currentTime + VOLUME_RAMP_SECONDS);
  }

  private async cleanup(attempt: Attempt): Promise<void> {
    if (attempt.cleaned) return;
    attempt.cleaned = true;
    this.activeNotes.clear();
    try { attempt.synth?.stopAll(true); } catch { /* cleanup continues */ }
    try { attempt.synth?.destroy(); } catch { /* context close is the final teardown */ }
    try { attempt.gain?.disconnect(); } catch { /* already disconnected */ }
    if (attempt.limiter) attempt.limiter.onprocessorerror = null;
    if (attempt.limiter) attempt.limiter.port.onmessage = null;
    try { attempt.limiter?.port.postMessage('dispose'); } catch { /* already closed */ }
    try { attempt.limiter?.disconnect(); } catch { /* already disconnected */ }
    try { attempt.limiter?.port.close(); } catch { /* already closed */ }
    if (this.attempt === attempt) this.attempt = null;
    if (this.context === attempt.context) this.context = null;
    try { if (attempt.context.state !== 'closed') await attempt.context.close(); } catch { /* best effort */ }
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal;
    this.changeStatus('disposed');
    this.listeners.clear();
    const attempt = this.attempt;
    attempt?.abort.abort(new Error('Audio adapter was disposed'));
    const context = this.context;
    this.disposal = (async () => {
      if (attempt) await this.cleanup(attempt);
      else if (context && context.state !== 'closed') {
        this.context = null;
        try { await context.close(); } catch { /* best effort */ }
      }
      await this.pending?.catch(() => {});
    })();
    return this.disposal;
  }
}
