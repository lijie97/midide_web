import { test } from "vitest";
import assert from "node:assert/strict";
import { HeldNotes } from "../src/held-notes.ts";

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
