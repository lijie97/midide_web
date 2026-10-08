import test from 'node:test';
import assert from 'node:assert/strict';
import { WebAudioAdapter } from '../src/adapter.ts';
import { loadBundledSoundBankManifest, resolveBundledUri } from '../src/bank.ts';
import { createManagedSynth } from '../src/managed-synth.ts';

const bank = {
  id: 'test', version: '1', format: 'sf3', localUri: 'bundle:///test.sf3',
  licenseFileUri: 'bundle:///license.txt', byteLength: 4, sha256: 'a'.repeat(64),
};
function fixture(options = {}) {
  const contexts = [], synths = [], limiters = [], events = [];
  const fault = { stage: null };
  const dependencies = {
    createContext() {
      const context = {
        state: 'suspended', currentTime: 2, sampleRate: 48000, baseLatency: 0.004,
        outputLatency: 0.01, destination: {},
        resume() { events.push('resume'); this.state = 'running'; return Promise.resolve(); },
        async close() { events.push('close'); this.state = 'closed'; this.closes = (this.closes ?? 0) + 1; },
        audioWorklet: { async addModule(url) { if (fault.stage === 'module') throw Error('module failed'); events.push(url); } },
        createGain() {
          const node = { connect: () => events.push('gain-connect'), disconnect: () => events.push('gain-disconnect'),
            gain: { setValueAtTime: (...args) => events.push(['set', ...args]),
              cancelAndHoldAtTime: (...args) => events.push(['hold', ...args]),
              linearRampToValueAtTime: (...args) => events.push(['ramp', ...args]) } };
          return node;
        },
      };
      contexts.push(context); return context;
    },
    createSynth() {
      const synth = { isReady: Promise.resolve(), soundBankManager: { async addSoundBank() {
        if (fault.stage === 'bank') throw Error('bank failed'); events.push('bank');
      } }, setSystemParameter: (...args) => events.push(['setting', ...args]),
        connect: () => events.push('synth-connect'), noteOn: (...args) => events.push(['on', ...args]),
        noteOff: (...args) => events.push(['off', ...args]), stopAll: force => events.push(['panic', force]),
        destroy() { synth.destroys = (synth.destroys ?? 0) + 1; events.push('destroy'); } };
      synths.push(synth); return synth;
    },
    createLimiter() {
      const node = { connect: () => events.push('limiter-connect'), disconnect: () => events.push('limiter-disconnect'),
        port: { postMessage: value => events.push(['limiter', value]), close: () => events.push('port-close') } };
      limiters.push(node); return node;
    },
    synthWorkletUrl: '/synth.js', limiterWorkletUrl: '/limiter.mjs',
    async fetch(url, init) {
      events.push(['fetch', url, init.redirect]);
      if (fault.stage === 'fetch') throw Error('fetch failed');
      if (fault.stage === 'hang') return new Promise(() => {});
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(fault.stage === 'size' ? 3 : 4) };
    },
    digest: async () => (fault.stage === 'hash' ? 'b' : 'a').repeat(64),
  };
  const adapter = new WebAudioAdapter(dependencies, { baseUrl: 'http://localhost:8080/', ...options });
  return { adapter, contexts, synths, limiters, events, fault };
}

test('activate resumes synchronously before prepare; warm notes stay synchronous', async () => {
  const f = fixture(); const activation = f.adapter.activate();
  assert.deepEqual(f.events, ['resume']); // before awaiting the returned promise
  await activation; await f.adapter.prepare(bank);
  assert.equal(f.adapter.status, 'ready'); assert.equal(f.adapter.latencyInfo.sampleRate, 48000);
  assert.equal(f.adapter.latencyInfo.headroomGain, 1);
  assert.ok(f.events.some(e => Array.isArray(e) && e[0] === 'set' && e[1] === 0.8));
  const count = f.events.length;
  assert.equal(f.adapter.noteOn(0, 60, 100), undefined);
  f.adapter.noteOff(0, 60); f.adapter.noteOn(0, 60, 0); f.adapter.allNotesOff();
  assert.deepEqual(f.events.slice(count), [['on', 0, 60, 100], ['off', 0, 60], ['off', 0, 60], ['panic', true]]);
  assert.ok(f.events.some(e => JSON.stringify(e) === '["setting","effectsEnabled",false]'));
  assert.ok(f.events.some(e => JSON.stringify(e) === '["setting","voiceCap",128]'));
  f.adapter.setVolume(1);
  assert.deepEqual(f.events.slice(-2), [['hold', 2], ['ramp', 1, 2.02]]);
  assert.throws(() => f.adapter.setVolume(NaN), RangeError);
  assert.throws(() => f.adapter.noteOn(16, 60, 100), RangeError);
  await f.adapter.dispose();
});

test('preparation is singleflight and ready preparation does not allocate again', async () => {
  const f = fixture();
  const first = f.adapter.prepare(bank); assert.equal(first, f.adapter.prepare(bank));
  await assert.rejects(f.adapter.prepare({ ...bank, id: 'other' }), /Another/);
  await first; await f.adapter.prepare(bank);
  assert.equal(f.contexts.length, 1); assert.equal(f.synths.length, 1);
  await f.adapter.dispose();
});

test('notes while suspended or preparing do not enqueue latent attacks', async () => {
  const f = fixture(); f.adapter.noteOn(0, 60, 100);
  await f.adapter.prepare(bank); f.adapter.noteOn(0, 60, 100);
  assert.equal(f.events.filter(e => Array.isArray(e) && e[0] === 'on').length, 0);
  await f.adapter.activate(); f.adapter.noteOn(0, 60, 100);
  assert.deepEqual(f.events.at(-1), ['on', 0, 60, 100]);
  await f.adapter.dispose();
});

for (const stage of ['fetch', 'size', 'hash', 'module', 'bank']) {
  test(`${stage} failure closes resources and permits a clean retry`, async () => {
    const f = fixture(); f.fault.stage = stage;
    await f.adapter.activate(); await assert.rejects(f.adapter.prepare(bank));
    assert.equal(f.adapter.status, 'error'); assert.equal(f.contexts[0].closes, 1);
    if (stage === 'bank') {
      assert.equal(f.synths[0].destroys, 1); assert.ok(f.events.includes('port-close'));
    }
    f.fault.stage = null; await f.adapter.activate(); await f.adapter.prepare(bank);
    assert.equal(f.contexts.length, 2); assert.equal(f.adapter.status, 'ready');
    await f.adapter.dispose(); await f.adapter.dispose();
    assert.equal(f.contexts[1].closes, 1);
  });
}

test('dispose cancels an uncooperative fetch without leaking or reviving adapter', async () => {
  const f = fixture(); f.fault.stage = 'hang';
  const pending = f.adapter.prepare(bank); const rejection = assert.rejects(pending, /disposed/);
  const disposal = f.adapter.dispose(); assert.equal(disposal, f.adapter.dispose());
  await disposal; await rejection;
  assert.equal(f.adapter.status, 'disposed'); assert.equal(f.contexts[0].closes, 1);
  await assert.rejects(f.adapter.prepare(bank), /disposed/);
  await assert.rejects(f.adapter.activate(), /disposed/);
});

test('timeout bounds uncooperative initialization and permits retry', async () => {
  const f = fixture({ prepareTimeoutMs: 10 }); f.fault.stage = 'hang';
  await assert.rejects(f.adapter.prepare(bank), /timed out/);
  assert.equal(f.contexts[0].closes, 1);
  f.fault.stage = null; await f.adapter.prepare(bank); await f.adapter.dispose();
});

test('activate then dispose before prepare also closes its context', async () => {
  const f = fixture(); await f.adapter.activate(); await f.adapter.dispose();
  assert.equal(f.contexts[0].closes, 1);
});

test('render processor failure closes graph and permits new activation/preparation', async () => {
  const f = fixture(); await f.adapter.activate(); await f.adapter.prepare(bank);
  f.limiters[0].onprocessorerror();
  assert.equal(f.adapter.status, 'error'); assert.equal(f.contexts[0].closes, 1);
  assert.equal(f.synths[0].destroys, 1); assert.equal(f.limiters[0].onprocessorerror, null);
  await f.adapter.activate(); await f.adapter.prepare(bank); await f.adapter.dispose();
});

test('audit diagnostics count only accepted MIDI and report actual limiter telemetry', async () => {
  const f = fixture({ enableDiagnostics: true });
  f.adapter.noteOn(0, 60, 100); assert.equal(f.adapter.diagnostics.noteOnCount, 0);
  await f.adapter.activate(); await f.adapter.prepare(bank);
  f.adapter.noteOn(0, 60, 100); f.adapter.noteOn(0, 64, 110); f.adapter.noteOff(0, 60);
  assert.equal(f.adapter.diagnostics.noteOnCount, 2); assert.equal(f.adapter.diagnostics.noteOffCount, 1);
  assert.deepEqual(f.adapter.diagnostics.activeNotes, [{ channel: 0, midi: 64 }]);
  f.limiters[0].port.onmessage({ data: { type: 'levels', processedFrames: 4800, inputPeak: 1.2, outputPeak: 0.98 } });
  assert.equal(f.adapter.diagnostics.outputPeak, 0.98); assert.equal(f.adapter.diagnostics.processedFrames, 4800);
  f.adapter.allNotesOff(); assert.deepEqual(f.adapter.diagnostics.activeNotes, []);
  await f.adapter.dispose(); assert.equal(f.limiters[0].port.onmessage, null);
});

test('managed synth detaches and closes ports even if library constructor or destroy fails', () => {
  for (const fail of ['constructor', 'destroy', null]) {
    const events = [], port = { onmessage: () => {}, close: () => events.push('close') };
    const node = { port, disconnect: () => events.push('disconnect') };
    class FakeSynth {
      constructor(context, config) {
        config.audioNodeCreators.worklet(context, 'synth', {});
        if (fail === 'constructor') throw Error('constructor failed');
        this.isReady = Promise.resolve(); this.soundBankManager = {};
      }
      destroy() { if (fail === 'destroy') throw Error('destroy failed'); }
    }
    if (fail === 'constructor') assert.throws(() => createManagedSynth(FakeSynth, {}, () => {}, () => node));
    else {
      const managed = createManagedSynth(FakeSynth, {}, () => {}, () => node);
      if (fail === 'destroy') assert.throws(() => managed.destroy());
      else managed.destroy();
    }
    assert.equal(port.onmessage, null); assert.equal(node.onprocessorerror, null);
    assert.deepEqual(events, ['close', 'disconnect']);
  }
});

test('offline resolver rejects remote and unsafe schemes; manifest resolves relative assets', async () => {
  const baseUrl = 'http://localhost:8080/app/';
  assert.equal(resolveBundledUri('bundle:///soundfonts/a.sf3', baseUrl), 'http://localhost:8080/app/soundfonts/a.sf3');
  for (const uri of ['https://cdn.example/a.sf3', '//cdn.example/a.sf3', 'data:abc', 'file:///a.sf3']) {
    assert.throws(() => resolveBundledUri(uri, baseUrl), /local app origin/);
  }
  const loaded = await loadBundledSoundBankManifest('./manifest.json', { baseUrl,
    fetch: async (_url, init) => { assert.equal(init.redirect, 'error'); return {
      ok: true, json: async () => ({ schemaVersion: 1, defaultBank: { ...bank, localUri: './a.sf3' } }),
    }; },
  });
  assert.equal(loaded.localUri, 'http://localhost:8080/app/a.sf3');
  await assert.rejects(loadBundledSoundBankManifest('./manifest.json', { baseUrl,
    fetch: async () => ({ ok: true, json: async () => ({ schemaVersion: 1, defaultBank: { ...bank, byteLength: -1 } }) }),
  }), /Invalid/);
});

test('native token app directory is preserved by default bundle and manifest resolution', async () => {
  for (const baseUrl of ['http://127.0.0.1:18767/token/', 'http://127.0.0.1:18767/token/index.html']) {
    assert.equal(resolveBundledUri('bundle:///soundfonts/GeneralUserGS.sf3', baseUrl),
      'http://127.0.0.1:18767/token/soundfonts/GeneralUserGS.sf3');
    const loaded = await loadBundledSoundBankManifest(undefined, { baseUrl, fetch: async url => {
      assert.equal(url, 'http://127.0.0.1:18767/token/soundfont-manifest.json');
      return { ok: true, json: async () => ({ schemaVersion: 1, defaultBank: bank }) };
    } });
    assert.equal(loaded.localUri, 'http://127.0.0.1:18767/token/test.sf3');
    assert.equal(loaded.licenseFileUri, 'http://127.0.0.1:18767/token/license.txt');
  }
});
