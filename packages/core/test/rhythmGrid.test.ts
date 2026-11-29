import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { knownPatternNames, createPattern, parseRhythmGrid, GUITAR_PRESETS } from "../src/patterns";
import type { NoteEventIR } from "../src/types";

const header = "#KEY=C\n#TEMPO=100\n#TIME=4/4\n#UNIT=q\n";

/** 按起音点分组:同一次扫弦/捏弦算一组 */
function onsets(events: NoteEventIR[]): number[] {
  const set = new Set(events.map((e) => +(e.strum?.onsetBeat ?? e.startBeat).toFixed(4)));
  return [...set].sort((a, b) => a - b);
}

function track(src: string, name: string): NoteEventIR[] {
  const ir = compile(src);
  return ir.tracks.find((t) => t.patternName === name)!.events;
}

describe("节奏网格解析", () => {
  it("D-DU-UDU 每格一个记号,- 为延音", () => {
    const r = parseRhythmGrid("D-DU-UDU");
    if ("error" in r) throw new Error(r.error);
    const cells = r.grid.measures[0];
    expect(cells).toHaveLength(8);
    expect(cells[1]).toBe("hold");
    expect(cells[3]).toMatchObject({ direction: "up", targets: ["all"] });
  });

  it("空白可选,B' 与 + 组合,> 重音,| 分小节", () => {
    const r = parseRhythmGrid(">B+1 3 B' 2 | 0 d u .");
    if ("error" in r) throw new Error(r.error);
    expect(r.grid.measures).toHaveLength(2);
    const [first, , third] = r.grid.measures[0];
    expect(first).toMatchObject({ targets: ["bass", 1], accent: true });
    expect(third).toMatchObject({ targets: ["altBass"] });
    expect(r.grid.measures[1][0]).toBe("rest");
  });

  it("非法记号给出错误", () => {
    expect(parseRhythmGrid("D-Q")).toEqual({ error: expect.stringContaining("Q") });
    expect(parseRhythmGrid("+D")).toHaveProperty("error");
    expect(parseRhythmGrid("")).toHaveProperty("error");
  });

  it("所有内置吉他预设都能解析,并能在常见拍号下创建", () => {
    for (const name of Object.keys(GUITAR_PRESETS)) {
      for (const [n, d] of [[4, 4], [3, 4], [2, 4], [6, 8], [5, 4], [12, 8]]) {
        expect(createPattern(name, { numerator: n, denominator: d })).not.toBeNull();
      }
    }
  });
});

describe("扫弦按小节位置对齐", () => {
  it("classic_folk_guitar:D-DU-UDU 的起音点", () => {
    const ev = track(header + "#CHORD_PATTERN=classic_folk_guitar\nC 0w |", "classic_folk_guitar");
    expect(onsets(ev)).toEqual([0, 1, 1.5, 2.5, 3, 3.5]);
  });

  it("换和弦落在延音格时补一下扫弦", () => {
    // 第 2 拍后半(1.5)是 U,第 2 拍(1)是 D;换在 0.5(延音格)要补扫
    const ev = track(header + "#CHORD_PATTERN=classic_folk_guitar\nC 1e G 1e 1h. |", "classic_folk_guitar");
    const g = ev.filter((e) => e.sourceText === "G");
    expect(Math.min(...g.map((e) => e.startBeat))).toBeCloseTo(0.5);
    expect(g.find((e) => Math.abs(e.strum!.onsetBeat - 0.5) < 1e-6)!.strum!.direction).toBe("down");
  });

  it("切音 X 极短,方向为 mute", () => {
    const ev = track(header + "#CHORD_PATTERN=slap_guitar\nC 0w |", "slap_guitar");
    const muted = ev.filter((e) => e.strum?.direction === "mute");
    expect(muted.length).toBeGreaterThan(0);
    for (const e of muted) expect(e.durationBeats).toBeLessThanOrEqual(1 / 16 + 1e-9);
  });

  it("雷鬼只在反拍出声", () => {
    const ev = track(header + "#CHORD_PATTERN=reggae_guitar\nC 0w |", "reggae_guitar");
    expect(onsets(ev)).toEqual([1, 3]);
  });
});

describe("分解和弦在换和弦时从低音重新开始", () => {
  it("小节中间换和弦,新和弦第一个音在其根音弦", () => {
    const ev = track(header + "#CHORD_PATTERN=guitar_arpeggio\nC 1h G 1h |", "guitar_arpeggio");
    const g = ev.filter((e) => e.sourceText === "G").sort((a, b) => a.startBeat - b.startBeat);
    expect(g[0].startBeat).toBe(2);
    expect(g[0].guitar).toEqual({ string: 6, fret: 3 });
  });

  it("travis 捏弦:低音和 1 弦同时发声,交替低音换弦", () => {
    const ev = track(header + "#CHORD_PATTERN=travis_guitar\nC 0w |", "travis_guitar");
    const first = ev.filter((e) => e.startBeat === 0).map((e) => e.guitar!.string).sort();
    expect(first).toEqual([1, 5]);
    const bassAt = (beat: number) => ev.find((e) => e.startBeat === beat && e.guitar!.string >= 4)!.guitar!.string;
    expect(bassAt(0)).toBe(5);
    expect(bassAt(1)).toBe(4);
  });

  it("同一根弦再次拨响时前一个音被止住", () => {
    const ev = track(header + "#CHORD_PATTERN=guitar_arpeggio\nC 0w |", "guitar_arpeggio");
    const byString = new Map<number, NoteEventIR[]>();
    for (const e of ev) byString.set(e.guitar!.string, [...(byString.get(e.guitar!.string) ?? []), e]);
    for (const list of byString.values()) {
      list.sort((a, b) => a.startBeat - b.startBeat);
      for (let i = 1; i < list.length; i++) {
        expect(list[i - 1].startBeat + list[i - 1].durationBeats).toBeLessThanOrEqual(list[i].startBeat + 1e-9);
      }
    }
  });
});

describe("文件内自定义节奏型", () => {
  it("#STRUM 定义后可在 #CHORD_PATTERN 中使用", () => {
    const src = "#STRUM=mine: D--U D--U\n" + header + "#CHORD_PATTERN=mine\nC 0w |";
    const ir = compile(src);
    expect(ir.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    const ev = ir.tracks.find((t) => t.patternName === "mine")!.events;
    expect(onsets(ev)).toEqual([0, 1.5, 2, 3.5]);
  });

  it("#PICK 支持 @音色,换和弦从第一格开始", () => {
    const src = header + "#PICK=walk: B 3 2 1 @steel\n#CHORD_PATTERN=walk\nC 1h G 1h |";
    const ir = compile(src);
    const t = ir.tracks.find((x) => x.patternName === "walk")!;
    expect(t.program).toBe(25);
    const g = t.events.filter((e) => e.sourceText === "G").sort((a, b) => a.startBeat - b.startBeat);
    expect(g.map((e) => e.guitar!.string)).toEqual([6, 3]);
  });

  it("多小节节奏型按小节轮换", () => {
    const src = header + "#STRUM=two: D--- | D-U-\n#CHORD_PATTERN=two\nC 0w | C 0w | C 0w |";
    const ev = track(src, "two");
    expect(onsets(ev)).toEqual([0, 4, 6, 8]);
  });

  it("写错时报错并定位到定义行,不影响其余编译", () => {
    const ir = compile(header + "#STRUM=bad D-U\n#STRUM=bad2: D-Q\nC 1 2 3 4 |");
    const errs = ir.diagnostics.filter((d) => d.severity === "error");
    expect(errs).toHaveLength(2);
    expect(errs[0].span?.line).toBe(5);
    expect(errs[1].message).toContain("Q");
  });

  it("未知自定义名给出相近建议", () => {
    const ir = compile(header + "#STRUM=my_strum: DU\n#CHORD_PATTERN=my_strun\nC 0w |");
    expect(ir.diagnostics.some((d) => d.message.includes('"my_strum"'))).toBe(true);
  });

  it("文件中间写的 #STRUM 不报“仅文件头生效”", () => {
    const ir = compile(header + "C 0w |\n#STRUM=late: D-U-\n<CHORD_PATTERN:late> G 0w |");
    expect(ir.diagnostics.filter((d) => d.message.includes("仅文件头"))).toEqual([]);
    expect(ir.tracks.find((t) => t.patternName === "late")!.events.length).toBeGreaterThan(0);
  });
});

describe("新增贝斯与鼓", () => {
  it("root_fifth_bass 弹根音与五度", () => {
    const ev = track(header + "#CHORD_PATTERN=root_fifth_bass\nC 0w |", "root_fifth_bass");
    expect(ev.map((e) => e.midi)).toEqual([36, 43]);
  });

  it("新模式都已注册", () => {
    const names = knownPatternNames();
    for (const n of [
      "classic_folk_guitar", "slap_guitar", "funk_guitar", "reggae_guitar", "bossa_guitar", "shuffle_guitar",
      "boom_chick_guitar", "six_eight_guitar", "travis_guitar", "pima_guitar", "ballad_arpeggio_guitar",
      "six_eight_arpeggio_guitar", "root_fifth_bass", "reggae_bass", "bossa_bass", "shuffle_bass",
      "reggae_drum", "bossa_drum", "cajon_drum", "six_eight_drum",
    ]) {
      expect(names).toContain(n);
    }
  });

  it("新鼓型每小节都有事件", () => {
    for (const n of ["reggae_drum", "bossa_drum", "cajon_drum"]) {
      const ev = track(header + `#CHORD_PATTERN=${n}\nC 0w | 0w |`, n);
      expect(new Set(ev.map((e) => e.measureIndex))).toEqual(new Set([1, 2]));
    }
  });
});
