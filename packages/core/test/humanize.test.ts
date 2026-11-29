import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { humanize, humanizeSettingsFor, parseHumanizeValue, parseSwingValue } from "../src/humanize";
import type { ScoreIR } from "../src/types";

const header = "#KEY=C\n#TEMPO=100\n#TIME=4/4\n#UNIT=q\n";

function events(ir: ScoreIR, id: string) {
  return ir.tracks.find((t) => t.id === id)!.events;
}

describe("参数解析", () => {
  it("#HUMANIZE 支持档位和数值", () => {
    expect(parseHumanizeValue("off")).toBe(0);
    expect(parseHumanizeValue("Medium")).toBe(55);
    expect(parseHumanizeValue("40")).toBe(40);
    expect(parseHumanizeValue("120")).toBeNull();
    expect(parseHumanizeValue("abc")).toBeNull();
  });

  it("#SWING 支持 8 / 16 / 8:62 / off", () => {
    expect(parseSwingValue("8")).toEqual({ unitBeats: 0.5, ratio: 0.62 });
    expect(parseSwingValue("16:58")).toEqual({ unitBeats: 0.25, ratio: 0.58 });
    expect(parseSwingValue("off")).toBeNull();
    expect(parseSwingValue("8:95")).toBeUndefined();
    expect(parseSwingValue("4")).toBeUndefined();
  });

  it("文件头覆盖全局设置,写错时给出警告", () => {
    const ir = compile("#HUMANIZE=light\n#SWING=8:66\n#SEED=7\n" + header + "C 1 2 3 4 |");
    expect(humanizeSettingsFor(ir.meta, 90, 40)).toEqual({
      amount: 30,
      swing: { unitBeats: 0.5, ratio: 0.66 },
      seed: 7,
      drumVariation: 40,
    });
    expect(humanizeSettingsFor(compile("#DRUM_VARIATION=strong\n" + header + "1 |").meta, 0, 0).drumVariation).toBe(85);
    expect(humanizeSettingsFor(compile(header + "1 |").meta, 90).amount).toBe(90);
    const bad = compile("#HUMANIZE=lots\n#SWING=3\n" + header + "1 2 3 4 |");
    expect(bad.diagnostics.filter((d) => /#HUMANIZE|#SWING/.test(d.message))).toHaveLength(2);
  });
});

describe("humanize", () => {
  const src = header + "#CHORD_PATTERN=folk_guitar,bass,pop_drum\nC 1e 2e 3e 4e 5 6 | G 5 4 3 2 | Am 1w |";
  const ir = compile(src);

  it("强度为 0 且无摇摆时原样返回", () => {
    expect(humanize(ir, { amount: 0, swing: null, seed: 1 })).toBe(ir);
  });

  it("同样的种子结果一致,不同种子结果不同", () => {
    const a = humanize(ir, { amount: 60, swing: null, seed: 1 });
    const b = humanize(ir, { amount: 60, swing: null, seed: 1 });
    const c = humanize(ir, { amount: 60, swing: null, seed: 2 });
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it("不修改原 IR", () => {
    const before = JSON.stringify(ir);
    humanize(ir, { amount: 100, swing: { unitBeats: 0.5, ratio: 0.66 }, seed: 3 });
    expect(JSON.stringify(ir)).toBe(before);
  });

  it("时值偏移很小(100 强度下 ≤ 40ms),力度在合法范围", () => {
    const h = humanize(ir, { amount: 100, swing: null, seed: 5 });
    const beatsPerMs = 100 / 60 / 1000;
    for (const t of h.tracks) {
      const orig = ir.tracks.find((x) => x.id === t.id)!.events;
      const origStarts = orig.map((e) => e.startBeat).sort((x, y) => x - y);
      const newStarts = t.events.map((e) => e.startBeat).sort((x, y) => x - y);
      newStarts.forEach((s, i) => expect(Math.abs(s - origStarts[i])).toBeLessThan(40 * beatsPerMs + 0.03));
      for (const e of t.events) {
        expect(e.velocity).toBeGreaterThanOrEqual(1);
        expect(e.velocity).toBeLessThanOrEqual(127);
        expect(e.durationBeats).toBeGreaterThan(0);
      }
    }
  });

  it("同一次扫弦整体移动,弦序不变", () => {
    const h = humanize(ir, { amount: 100, swing: null, seed: 9 });
    const ev = events(h, "pattern:folk_guitar");
    const groups = new Map<number, typeof ev>();
    for (const e of ev) groups.set(e.strum!.onsetBeat, [...(groups.get(e.strum!.onsetBeat) ?? []), e]);
    const origGroups = new Map<number, typeof ev>();
    for (const e of events(ir, "pattern:folk_guitar")) {
      origGroups.set(e.strum!.onsetBeat, [...(origGroups.get(e.strum!.onsetBeat) ?? []), e]);
    }
    for (const [onset, list] of groups) {
      const orig = origGroups.get(onset)!;
      const order = (l: typeof ev) => [...l].sort((x, y) => x.startBeat - y.startBeat).map((e) => e.guitar!.string);
      expect(order(list)).toEqual(order(orig));
    }
  });

  it("踩镲正拍比反拍重", () => {
    const h = humanize(ir, { amount: 100, swing: null, seed: 4 });
    const hats = events(h, "pattern:pop_drum").filter((e) => e.midi === 42);
    const origHats = events(ir, "pattern:pop_drum").filter((e) => e.midi === 42);
    const avg = (onBeat: boolean) => {
      const sel = origHats
        .map((o, i) => ({ o, h: hats[i] }))
        .filter(({ o }) => Math.abs(o.startBeat - Math.round(o.startBeat)) < 1e-6 === onBeat);
      return sel.reduce((s, x) => s + x.h.velocity, 0) / sel.length;
    };
    expect(avg(true)).toBeGreaterThan(avg(false) + 5);
  });

  it("八分摇摆:反拍八分音符后移", () => {
    const h = humanize(compile(header + "1e 2e 3e 4e 5h |"), { amount: 0, swing: { unitBeats: 0.5, ratio: 2 / 3 }, seed: 1 });
    const starts = events(h, "melody").map((e) => e.startBeat);
    expect(starts[0]).toBeCloseTo(0);
    expect(starts[1]).toBeCloseTo(2 / 3);
    expect(starts[2]).toBeCloseTo(1);
    expect(starts[3]).toBeCloseTo(1 + 2 / 3);
    expect(starts[4]).toBeCloseTo(2);
  });

  it("伴奏在换和弦前提前松开", () => {
    const blockIr = compile(header + "#CHORD_PATTERN=block\nC 1 2 3 4 | G 1 2 3 4 |");
    const h = humanize(blockIr, { amount: 100, swing: null, seed: 1 });
    const c = events(h, "pattern:block").filter((e) => e.sourceText === "C");
    for (const e of c) expect(e.startBeat + e.durationBeats).toBeLessThan(4 - 0.02);
  });
});
