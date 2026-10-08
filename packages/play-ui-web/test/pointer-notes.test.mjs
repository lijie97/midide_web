import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PointerNotes } from '../src/pointer-notes.ts';

function setup() {
  const calls = [];
  const input = new PointerNotes({
    noteOn: (channel, midi, velocity) => calls.push(['on', channel, midi, velocity]),
    noteOff: (channel, midi) => calls.push(['off', channel, midi]),
    allNotesOff: () => calls.push(['panic']),
  });
  return { input, calls };
}

test('a chord and two fingers share a pitch until its last owner releases', () => {
  const { input, calls } = setup();
  input.down(1, [48, 52, 55]);
  input.down(2, [52]);
  input.down(3, [52]);
  input.up(1);
  assert.deepEqual(input.pitches, [52]);
  assert.deepEqual(calls.filter(call => call[0] === 'off'), [['off', 0, 48], ['off', 0, 55]]);
  input.up(2);
  assert.deepEqual(input.pitches, [52]);
  input.up(3);
  assert.deepEqual(calls.filter(call => call[0] === 'on' && call[2] === 52), [['on', 0, 52, 100]]);
  assert.deepEqual(calls.at(-1), ['off', 0, 52]);
});

test('glissando, moving outside, and re-entry preserve other fingers', () => {
  const { input, calls } = setup();
  input.down(7, [60]);
  input.down(8, [61]);
  input.move(7, [61]);
  assert.deepEqual(input.pitches, [61]);
  input.move(7, []);
  assert.deepEqual(input.pitches, [61]);
  assert.equal(input.has(7), true);
  input.move(7, [64]);
  assert.deepEqual(input.pitches, [61, 64]);
  input.up(7);
  input.up(8);
  assert.deepEqual(input.pitches, []);
  assert.deepEqual(calls.filter(call => call[0] === 'on').map(call => call[2]), [60, 61, 64]);
});

test('cancel or lifecycle panic clears pointers and ignores subsequent captured moves', () => {
  const { input, calls } = setup();
  input.down(1, [48, 52, 55]);
  input.down(2, [60]);
  input.key('piano:0:60', [60]);
  input.panic();
  input.move(1, [61]);
  input.up(2);
  input.keyUp('piano:0:60');
  assert.deepEqual(input.pitches, []);
  assert.deepEqual(input.pointerIds, []);
  assert.deepEqual(calls.at(-1), ['panic']);
});

test('keyboard activation and touch ownership overlap safely', () => {
  const { input, calls } = setup();
  input.key('piano:0:60', [60]);
  input.down(1, [60]);
  input.keyUp('piano:0:60');
  assert.deepEqual(input.pitches, [60]);
  input.up(1);
  assert.deepEqual(calls, [['on', 0, 60, 100], ['off', 0, 60]]);
});

test('invalid down is atomic and unknown pointer moves never start notes', () => {
  const { input, calls } = setup();
  assert.throws(() => input.down(1, [60, 128]), RangeError);
  assert.equal(input.has(1), false);
  input.move(1, [60]);
  assert.deepEqual(calls, []);
});
