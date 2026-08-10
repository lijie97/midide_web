import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { encodeMidi } from "../src/midi/encoder";
import { readSmf } from "./smf-reader";

/**
 * Self-consistency: encode → parse SMF should preserve tempo / time sig / note set
 * for the public demo fixture (no third-party song material).
 */
describe("MIDI encode round-trip", () => {
  it("demo.midide: SMF meta and note count stay coherent", () => {
    const source = readFileSync(new URL("fixtures/demo.midide", import.meta.url), "utf-8");
    const ir = compile(source);
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    const smf = readSmf(encodeMidi(ir));
    expect(smf.tempoBpm).toBe(ir.meta.tempo);
    expect(smf.timeSignature).toEqual([
      ir.meta.timeSignature.numerator,
      ir.meta.timeSignature.denominator,
    ]);

    const expectedNotes = ir.tracks.reduce((n, t) => n + t.events.length, 0);
    expect(smf.notes.length).toBe(expectedNotes);
    expect(smf.notes.length).toBeGreaterThan(0);
  });
});
