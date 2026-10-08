import test from 'node:test';
import assert from 'node:assert/strict';
import { SamplePeakLimiter } from '../src/peak-limiter.mjs';

function render(limiter, input) {
  const output = input.map(channel => new Float32Array(channel.length));
  limiter.process(input, output); return output;
}
test('an isolated transient is limited on its first sample, with no added delay', () => {
  const result = render(new SamplePeakLimiter(48000), [Float32Array.of(0, 100, 0), Float32Array.of(0, -50, 0)]);
  assert.equal(result[0][0], 0); assert.ok(Math.abs(result[0][1] - 0.98) < 2e-7);
  assert.ok(Math.abs(result[1][1] + 0.49) < 1e-7); assert.equal(result[0][2], 0);
});

test('128 coherent voices plus large randomized transients never exceed sample ceiling', () => {
  for (const rate of [44100, 48000, 96000]) {
    const limiter = new SamplePeakLimiter(rate); let seed = 123;
    for (let block = 0; block < 200; block++) {
      const left = new Float32Array(128), right = new Float32Array(128);
      for (let n = 0; n < left.length; n++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        left[n] = 128 * Math.sin((block * 128 + n) / rate * 440 * Math.PI * 2) + (seed / 2**32 - 0.5) * 100;
        right[n] = left[n] * -0.25;
      }
      const output = render(limiter, [left, right]);
      for (let n = 0; n < left.length; n++) {
        assert.ok(Math.abs(output[0][n]) <= 0.98);
        assert.ok(Math.abs(output[1][n]) <= 0.98);
        assert.ok(Math.abs(output[1][n] + output[0][n] * 0.25) < 1e-7);
      }
    }
  }
});

test('quiet signals pass unchanged; gain recovers continuously across render blocks', () => {
  const limiter = new SamplePeakLimiter(48000);
  const quiet = Float32Array.of(0.1, -0.2, 0.3);
  assert.deepEqual(render(limiter, [quiet])[0], quiet);
  render(limiter, [Float32Array.of(10)]); const startingGain = limiter.gain;
  let previous = startingGain;
  for (let i = 0; i < 10; i++) {
    const result = render(limiter, [new Float32Array(128).fill(0.1)])[0];
    for (const sample of result) { assert.ok(sample >= previous * 0.1 - 1e-8); previous = sample / 0.1; }
  }
  assert.ok(limiter.gain > startingGain); assert.ok(limiter.gain < 1);
});

test('missing channels and corrupt nonfinite inputs produce finite silence', () => {
  const limiter = new SamplePeakLimiter(48000);
  const output = [new Float32Array(4), new Float32Array(4)];
  limiter.process([Float32Array.of(NaN, Infinity, -Infinity, 0.4)], output);
  assert.deepEqual([...output[0]], [0, 0, 0, Math.fround(0.4)]);
  assert.deepEqual([...output[1]], [0, 0, 0, 0]);
  limiter.process([], output); assert.deepEqual([...output[0]], [0, 0, 0, 0]);
});
