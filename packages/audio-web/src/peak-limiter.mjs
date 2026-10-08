/** Linked stereo sample peak limiter. No lookahead or block buffering. */
export class SamplePeakLimiter {
  constructor(sampleRate, ceiling = 0.98, releaseSeconds = 0.05) {
    if (!(sampleRate > 0) || !(ceiling > 0 && ceiling < 1) || !(releaseSeconds > 0)) {
      throw new RangeError('Invalid limiter configuration');
    }
    // Choose a representable Float32 bound at or below the requested ceiling.
    this.ceiling = Math.fround(ceiling);
    if (this.ceiling > ceiling) this.ceiling = Math.fround(ceiling * (1 - 2 ** -23));
    this.release = Math.exp(-1 / (sampleRate * releaseSeconds));
    this.gain = 1;
    this.inputPeak = 0;
    this.outputPeak = 0;
  }

  /** No allocations in the render loop; channel gains are linked to preserve pan. */
  process(input, output) {
    const frames = output[0]?.length ?? 0;
    this.inputPeak = 0;
    this.outputPeak = 0;
    for (let frame = 0; frame < frames; frame++) {
      let peak = 0;
      for (let channel = 0; channel < output.length; channel++) {
        const value = input[channel]?.[frame] ?? 0;
        if (Number.isFinite(value)) peak = Math.max(peak, Math.abs(value));
      }
      const target = peak > this.ceiling ? this.ceiling / peak : 1;
      this.inputPeak = Math.max(this.inputPeak, peak);
      // Instant attack guarantees every sample; slow release avoids repeated pumping.
      this.gain = Math.min(target, 1 - (1 - this.gain) * this.release);
      for (let channel = 0; channel < output.length; channel++) {
        const value = input[channel]?.[frame] ?? 0;
        const limited = Number.isFinite(value) ? value * this.gain : 0;
        // Final clamp protects against FP overshoot, including Float32 conversion.
        output[channel][frame] = Math.max(-this.ceiling, Math.min(this.ceiling, limited));
        this.outputPeak = Math.max(this.outputPeak, Math.abs(output[channel][frame]));
      }
    }
  }
}

// This file is a standalone Vite ?url asset: no imported worklet dependencies.
if (typeof registerProcessor === 'function') {
  class MididePeakLimiterProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.limiter = new SamplePeakLimiter(sampleRate);
      this.alive = true;
      this.diagnostics = options.processorOptions?.diagnostics === true;
      this.frames = 0;
      this.nextReport = sampleRate / 10;
      this.inputPeak = 0;
      this.outputPeak = 0;
      this.port.onmessage = ({ data }) => { if (data === 'dispose') this.alive = false; };
    }
    process(inputs, outputs) {
      if (!this.alive) return false;
      this.limiter.process(inputs[0] ?? [], outputs[0] ?? []);
      if (this.diagnostics) {
        this.frames += outputs[0]?.[0]?.length ?? 0;
        this.inputPeak = Math.max(this.inputPeak, this.limiter.inputPeak);
        this.outputPeak = Math.max(this.outputPeak, this.limiter.outputPeak);
        if (this.frames >= this.nextReport) {
          this.port.postMessage({ type: 'levels', processedFrames: this.frames,
            inputPeak: this.inputPeak, outputPeak: this.outputPeak });
          this.nextReport = this.frames + sampleRate / 10;
        }
      }
      return true;
    }
  }
  registerProcessor('midide-peak-limiter', MididePeakLimiterProcessor);
}
