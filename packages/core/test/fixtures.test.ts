import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";

function loadFixture(name: string): string {
  return readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf-8");
}

describe("sample fixtures", () => {
  it("demo.midide compiles without errors", () => {
    const ir = compile(loadFixture("demo.midide"));
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.measures).toHaveLength(4);

    const melody = ir.tracks.find((t) => t.kind === "melody")!;
    // 4+3+4+1(tie merge) = 12
    expect(melody.events).toHaveLength(12);

    // first two bars: rhythmic+bass+drum; last two: block+drum
    const rhythmic = ir.tracks.find((t) => t.patternName === "rhythmic")!;
    const block = ir.tracks.find((t) => t.patternName === "block")!;
    const drum = ir.tracks.find((t) => t.patternName === "drum")!;
    expect(new Set(rhythmic.events.map((e) => e.measureIndex))).toEqual(new Set([1, 2]));
    expect(new Set(block.events.map((e) => e.measureIndex))).toEqual(new Set([3, 4]));
    expect(new Set(drum.events.map((e) => e.measureIndex))).toEqual(new Set([1, 2, 3, 4]));
  });

  it("demo IR snapshot", () => {
    const ir = compile(loadFixture("demo.midide"));
    const summary = ir.tracks.map((t) => ({
      id: t.id,
      channel: t.channel,
      program: t.program,
      eventCount: t.events.length,
      events: t.events.map(
        (e) =>
          `${e.measureIndex}|${round(e.startBeat)}+${round(e.durationBeats)} ${e.pitchName} v${e.velocity}`,
      ),
    }));
    expect(summary).toMatchSnapshot();
  });
});

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
