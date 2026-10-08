/// <reference lib="dom" />
import type { WorkletSynthesizer } from 'spessasynth_lib';
import type { SynthHandle, SynthSettings } from './adapter.ts';

/** The pinned library destroys its processor but does not close its MessagePort. */
export function createManagedSynth(
  Synth: typeof WorkletSynthesizer,
  context: AudioContext,
  onError: () => void,
  createNode: (context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode =
    (context, name, options) => new AudioWorkletNode(context, name, options),
): SynthHandle {
  let node: AudioWorkletNode | null = null;
  const closePort = () => {
    if (!node) return;
    node.onprocessorerror = null;
    node.port.onmessage = null;
    node.port.close();
    node.disconnect();
    node = null;
  };
  let synth: WorkletSynthesizer;
  try {
    synth = new Synth(context, { eventsEnabled: true, audioNodeCreators: {
      worklet: (ctx, name, options) => {
        node = createNode(ctx, name, options);
        node.onprocessorerror = onError;
        return node;
      },
    } });
  } catch (error) {
    try { closePort(); } catch { /* preserve the original construction failure */ }
    throw error;
  }
  return {
    isReady: synth.isReady,
    soundBankManager: synth.soundBankManager,
    setSystemParameter: (name, value) => synth.setSystemParameter<keyof SynthSettings>(name, value),
    connect: target => synth.connect(target),
    noteOn: (channel, midi, velocity) => synth.noteOn(channel, midi, velocity),
    noteOff: (channel, midi) => synth.noteOff(channel, midi),
    stopAll: force => synth.stopAll(force),
    destroy: () => { try { synth.destroy(); } finally { closePort(); } },
  };
}
