import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";

function loadFixture(name: string): string {
  return readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf-8");
}

describe("原仓库样本", () => {
  it("某夜后台(queen.midide)编译无错误", () => {
    const ir = compile(loadFixture("queen.midide"));
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.meta).toMatchObject({ title: "某夜后台", key: "G", tempo: 97 });
    expect(ir.measures).toHaveLength(39);
    expect(ir.totalBeats).toBe(39 * 4);

    const block = ir.tracks.find((t) => t.patternName === "block")!;
    // 46 个和弦记号,每个至少 3 个音
    expect(block.events.length).toBeGreaterThanOrEqual(46 * 3);
    // 旋律轨为空(全是休止)
    const melody = ir.tracks.find((t) => t.kind === "melody")!;
    expect(melody.events).toHaveLength(0);
  });

  it("某夜后台 IR 摘要快照", () => {
    const ir = compile(loadFixture("queen.midide"));
    const block = ir.tracks.find((t) => t.patternName === "block")!;
    const summary = {
      meta: ir.meta,
      measureCount: ir.measures.length,
      totalBeats: ir.totalBeats,
      blockEventCount: block.events.length,
      first8: block.events.slice(0, 8).map((e) => ({
        beat: e.startBeat,
        dur: e.durationBeats,
        pitch: e.pitchName,
        src: e.sourceText,
        line: e.origin?.line,
      })),
    };
    expect(summary).toMatchSnapshot();
  });

  it("旋律与伴奏演示(demo.midide)编译无错误", () => {
    const ir = compile(loadFixture("demo.midide"));
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.measures).toHaveLength(4);

    const melody = ir.tracks.find((t) => t.kind === "melody")!;
    // 4+3+4+1(连音合并) = 12
    expect(melody.events).toHaveLength(12);

    // 前两小节 rhythmic+bass+drum,后两小节 block+drum
    const rhythmic = ir.tracks.find((t) => t.patternName === "rhythmic")!;
    const block = ir.tracks.find((t) => t.patternName === "block")!;
    const drum = ir.tracks.find((t) => t.patternName === "drum")!;
    expect(new Set(rhythmic.events.map((e) => e.measureIndex))).toEqual(new Set([1, 2]));
    expect(new Set(block.events.map((e) => e.measureIndex))).toEqual(new Set([3, 4]));
    expect(new Set(drum.events.map((e) => e.measureIndex))).toEqual(new Set([1, 2, 3, 4]));
  });

  it("demo IR 快照", () => {
    const ir = compile(loadFixture("demo.midide"));
    const summary = ir.tracks.map((t) => ({
      id: t.id,
      channel: t.channel,
      program: t.program,
      eventCount: t.events.length,
      events: t.events.map((e) => `${e.measureIndex}|${round(e.startBeat)}+${round(e.durationBeats)} ${e.pitchName} v${e.velocity}`),
    }));
    expect(summary).toMatchSnapshot();
  });
});

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
