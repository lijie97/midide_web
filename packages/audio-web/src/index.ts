/// <reference lib="dom" />
import { WorkletSynthesizer } from 'spessasynth_lib';
import synthWorkletUrl from 'spessasynth_lib/dist/spessasynth_processor.min.js?url';
import limiterWorkletUrl from './peak-limiter.mjs?url';
import { WebAudioAdapter, type WebAudioAdapterOptions } from './adapter.ts';
import { createManagedSynth } from './managed-synth.ts';

export { WebAudioAdapter } from './adapter.ts';
export type { AudioStatus, WebAudioAdapterOptions } from './adapter.ts';
export { DEFAULT_BUNDLED_SOUND_BANK, loadBundledSoundBankManifest, resolveBundledUri } from './bank.ts';

export function createWebAudioAdapter(options: WebAudioAdapterOptions = {}): WebAudioAdapter {
  return new WebAudioAdapter({
    // Let the device choose its native sample rate; avoid forced 44.1k resampling.
    createContext: () => new AudioContext({ latencyHint: 'interactive' }),
    createSynth: (context, onError) => createManagedSynth(WorkletSynthesizer, context, onError),
    createLimiter: context => new AudioWorkletNode(context, 'midide-peak-limiter', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
      processorOptions: { diagnostics: options.enableDiagnostics === true },
    }),
    synthWorkletUrl, limiterWorkletUrl,
    fetch: globalThis.fetch.bind(globalThis),
    digest: async bytes => {
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    },
  }, options);
}
