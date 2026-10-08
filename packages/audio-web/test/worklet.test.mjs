import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function instantiate(diagnostics) {
  const messages = []; let Processor;
  class FakeAudioWorkletProcessor {
    constructor() { this.port = { onmessage: null, postMessage: message => messages.push(message) }; }
  }
  // Execute the actual asset code in an isolated worklet-like environment.
  const source = readFileSync(new URL('../src/peak-limiter.mjs', import.meta.url), 'utf8');
  runInNewContext(source.replace('export class SamplePeakLimiter', 'class SamplePeakLimiter'), {
    sampleRate: 48000, AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor(name, implementation) { assert.equal(name, 'midide-peak-limiter'); Processor = implementation; },
  });
  return { processor: new Processor({ processorOptions: { diagnostics } }), messages };
}

test('real worklet emits measured render peaks only when audit telemetry is enabled', () => {
  for (const enabled of [false, true]) {
    const { processor, messages } = instantiate(enabled);
    for (let block = 0; block < 100; block++) {
      const input = [new Float32Array(128).fill(8), new Float32Array(128).fill(-2)];
      const output = [new Float32Array(128), new Float32Array(128)];
      assert.equal(processor.process([input], [output]), true);
      assert.ok(output[0].every(value => value <= 0.98 && value > 0));
      assert.ok(output[1].every(value => value >= -0.98 && value < 0));
    }
    if (enabled) {
      assert.ok(messages.length > 0); assert.ok(messages.length <= 3);
      assert.equal(messages[0].inputPeak, 8);
      assert.ok(messages[0].outputPeak <= 0.98 && messages[0].outputPeak > 0.9799);
      assert.ok(messages[0].processedFrames >= 4800);
    } else assert.equal(messages.length, 0);
    processor.port.onmessage({ data: 'dispose' });
    assert.equal(processor.process([], []), false);
  }
});
