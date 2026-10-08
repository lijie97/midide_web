import test from "node:test";
import assert from "node:assert/strict";
import { MODE_INTERVALS, makeScale, deriveTriads, chordRow } from "../src/theory.ts";
import { HeldNotes } from "../src/held-notes.ts";

test("major has the requested six labels and a diminished seventh", () => {
  const tonality = { tonic: "C", mode: "ionian", tonicOctave: 3 };
  assert.deepEqual(chordRow(tonality).map(c => c.degreeLabel), ["I", "IIm", "IIIm", "IV", "V", "VIm"]);
  assert.deepEqual(deriveTriads(tonality).map(c => c.symbol), ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
});

test("natural minor derives different qualities and pitches", () => {
  const chords = deriveTriads({ tonic: "A", mode: "aeolian", tonicOctave: 3 });
  assert.deepEqual(chords.map(c => c.symbol), ["Am", "Bdim", "C", "Dm", "Em", "F", "G"]);
  assert.deepEqual(chords[6].notes, [67, 71, 74]);
});

test("Dorian is not treated as major or natural minor", () => {
  assert.deepEqual(deriveTriads({ tonic: "D", mode: "dorian", tonicOctave: 3 }).map(c => c.symbol), ["Dm", "Em", "F", "G", "Am", "Bdim", "C"]);
});

test("tonic transposition preserves modal qualities for all modes", () => {
  for (const mode of Object.keys(MODE_INTERVALS)) {
    const c = deriveTriads({ tonic: "C", mode, tonicOctave: 3 });
    const d = deriveTriads({ tonic: "D", mode, tonicOctave: 3 });
    assert.deepEqual(c.map(x => x.quality), d.map(x => x.quality));
    for (let i = 0; i < 7; i++) assert.deepEqual(d[i].notes, c[i].notes.map(n => n + 2));
  }
});

test("flat keys and theoretical sharps use correct letter spelling", () => {
  assert.deepEqual(makeScale({ tonic: "Bb", mode: "ionian", tonicOctave: 3 }).map(n => n.name), ["Bb", "C", "D", "Eb", "F", "G", "A"]);
  assert.deepEqual(makeScale({ tonic: "F#", mode: "ionian", tonicOctave: 3 }).map(n => n.name), ["F#", "G#", "A#", "B", "C#", "D#", "E#"]);
  assert.deepEqual(makeScale({ tonic: "Cb", mode: "ionian", tonicOctave: 4 }).map(n => n.name), ["Cb", "Db", "Eb", "Fb", "Gb", "Ab", "Bb"]);
});

test("invalid scale configuration or out-of-range voicing is rejected", () => {
  assert.throws(() => makeScale({ tonic: "H", mode: "ionian", tonicOctave: 3 }), RangeError);
  assert.throws(() => makeScale({ tonic: "C", mode: "unknown", tonicOctave: 3 }), RangeError);
  assert.throws(() => deriveTriads({ tonic: "C", mode: "ionian", tonicOctave: 9 }), RangeError);
});

function recordingSink() {
  const events = [];
  return { events, sink: {
    noteOn: (...args) => events.push(["on", ...args]),
    noteOff: (...args) => events.push(["off", ...args]),
    allNotesOff: () => events.push(["panic"]),
  }};
}

test("releasing a chord does not cut off the same note held by a key", () => {
  const { events, sink } = recordingSink(); const held = new HeldNotes(sink);
  held.set("chord:1", [60, 64, 67]); held.set("touch:1", [60]);
  held.release("chord:1");
  assert.deepEqual(held.heldPitches, [60]);
  assert.deepEqual(events.filter(e => e[0] === "off"), [["off", 0, 64], ["off", 0, 67]]);
  held.release("touch:1"); assert.deepEqual(events.at(-1), ["off", 0, 60]);
});

test("finger glissando changes only the old and new pitches", () => {
  const { events, sink } = recordingSink(); const held = new HeldNotes(sink);
  held.set("touch:7", [60]); held.set("touch:7", [62]); held.set("touch:7", [62]);
  assert.deepEqual(events, [["on", 0, 60, 100], ["off", 0, 60], ["on", 0, 62, 100]]);
});

test("cancel and repeated releases leave no stuck notes", () => {
  const { events, sink } = recordingSink(); const held = new HeldNotes(sink);
  held.set("touch:1", [60, 60]); held.set("touch:2", [64]); held.panic();
  held.release("touch:1"); held.release("touch:1");
  assert.deepEqual(held.heldPitches, []); assert.deepEqual(events.at(-1), ["panic"]);
  held.set("touch:3", [60]); assert.deepEqual(events.at(-1), ["on", 0, 60, 100]);
});

test("an invalid update leaves existing note ownership intact", () => {
  const { events, sink } = recordingSink(); const held = new HeldNotes(sink);
  held.set("touch:1", [60]);
  assert.throws(() => held.set("touch:1", [200]), RangeError);
  assert.deepEqual(held.heldPitches, [60]); assert.equal(events.length, 1);
  held.release("touch:1"); assert.deepEqual(events.at(-1), ["off", 0, 60]);
});
