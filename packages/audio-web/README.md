# Offline Web Audio adapter

Import `createWebAudioAdapter`, `loadBundledSoundBankManifest` and
`DEFAULT_BUNDLED_SOUND_BANK` from `@midide/audio-web`. The manifest schema is
`{ "schemaVersion": 1, "defaultBank": BundledSoundBank }`.

Call `activate()` directly in the user gesture, before awaiting preparation.
It creates an interactive AudioContext at the device's natural sample rate and
calls `resume()` immediately. `prepare(bank)` loads and verifies the packaged
SoundFont asynchronously. Once ready and running, MIDI calls are synchronous;
notes submitted during preparation or suspension are ignored. Resume after an
interruption requires another user gesture. `allNotesOff()` kills voices.

The native shell must serve the compiled app and assets at the same localhost
HTTP origin. `bundle:///soundfonts/GeneralUserGS.sf3` resolves relative to the app
document directory: `/token/index.html` maps to `/token/soundfonts/GeneralUserGS.sf3`.
The default manifest URI is `./soundfont-manifest.json`. Resource fetches reject remote origins and
redirects; there is no CDN fallback. SHA256 and byte count are checked before the
bank reaches SpessaSynth. Engine/library versions are pinned by the application
lockfile (library 4.3.11, core 4.3.15).

The output graph is SpessaSynth -> master GainNode -> custom stereo AudioWorklet
sample peak limiter -> destination. Effects are disabled, voices capped at 128,
automatic voice allocation disabled, and master gain is unity at 100% user volume.
There is no extra fixed attenuation: packaged-bank browser measurements showed
low six-note peaks, so an additional -12 dB gain reduction wasted usable volume.
The limiter reserves output peak headroom and reduces gain when dense chords
reach its ceiling. User volume is 0..1 and ramps over 20 ms, interrupting old ramps with a hold.
The limiter has immediate linked-channel attack, 50 ms release, no lookahead,
and clamps each output sample to approximately 0.98 (Float32 precision).
It guarantees finite sample peaks below full scale, including coherent chords;
it does not establish intersample true-peak or downstream acoustic loudness.
Large transients may produce distortion because the limiter adds no lookahead.

`status`, `subscribe(status => ...)`, and `latencyInfo` expose engine readiness,
sample rate, reported base/output latency, and the gain/limiter configuration.
Browser/device latency measurements still require hardware testing; reported
context latency is not an end-to-end touch-to-speaker measurement.

For local browser audits pass `{ enableDiagnostics: true }` to the factory.
`adapter.diagnostics` then exposes accepted MIDI counts, active MIDI notes,
context state, processed audio frames, and maximum actual limiter input/output
sample peaks, reported by the render worklet at 10 Hz. Otherwise diagnostics
are `null` and the worklet sends no telemetry. Measurements reset on preparation.

Preparation is singleflight, bounded by a 30-second timeout, and retryable after
failure. `dispose()` cancels pending work, destroys synth resources, disconnects
nodes, closes the limiter port and context, and is idempotent. A disposed adapter
cannot be reused. Bank switching currently requires a fresh adapter.

Run `pnpm --filter @midide/audio-web test` (node --test) on Node 22.18+.
