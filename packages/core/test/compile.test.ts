import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";

const header = "#KEY=C\n#TEMPO=120\n#TIME=4/4\n#UNIT=q\n";

function melodyOf(src: string) {
  return compile(src).tracks.find((t) => t.kind === "melody")!;
}

describe("compile - 旋律", () => {
  it("度数映射到调内音高(C 调)", () => {
    const t = melodyOf(header + "1 2 3 4 | 5 6 7 1' |");
    expect(t.events.map((e) => e.midi)).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
    expect(t.events.map((e) => e.startBeat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(t.events[7].pitchName).toBe("C5");
  });

  it("G 调首调", () => {
    const t = melodyOf("#KEY=G\n1 2 3 |");
    expect(t.events.map((e) => e.midi)).toEqual([67, 69, 71]);
  });

  it("升降号与八度", () => {
    const t = melodyOf(header + "#1 b7 5, 5' |");
    expect(t.events.map((e) => e.midi)).toEqual([61, 70, 55, 79]);
  });

  it("连音线合并同音", () => {
    const t = melodyOf(header + "1h^ 1h |");
    expect(t.events).toHaveLength(1);
    expect(t.events[0].durationBeats).toBe(4);
    expect(t.events[0].sourceText).toBe("1h^ 1h");
  });

  it("连音线不合并不同音", () => {
    const t = melodyOf(header + "1h^ 2h |");
    expect(t.events).toHaveLength(2);
  });

  it("TRANSPOSE 全局移调", () => {
    const t = melodyOf(header + "#TRANSPOSE=2\n1 2 3 4 |");
    expect(t.events.map((e) => e.midi)).toEqual([62, 64, 66, 67]);
  });

  it("三连音 /3 填满一拍", () => {
    const ir = compile(header + "1/3 2/3 3/3 4 5 6 |");
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    const t = melodyOf(header + "1/3 2/3 3/3 4 5 6 |");
    expect(t.events).toHaveLength(6);
    expect(t.events[0].durationBeats).toBeCloseTo(1 / 3, 6);
    expect(t.events[3].startBeat).toBeCloseTo(1, 6);
    expect(ir.measures[0].actualBeats).toBeCloseTo(4, 6);
  });
});

describe("compile - 小节核算", () => {
  it("超拍报错并带位置", () => {
    const ir = compile(header + "1 2 3 4 5 |");
    const errors = ir.diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain("第 1 小节超拍");
    expect(errors[0].span?.line).toBe(5);
  });

  it("不足自动补齐", () => {
    const ir = compile(header + "1 2 | 3 4 5 6 |");
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    const t = ir.tracks.find((x) => x.kind === "melody")!;
    // 第二小节从第 4 拍开始
    expect(t.events[2].startBeat).toBe(4);
    expect(ir.measures[0].actualBeats).toBe(2);
    expect(ir.totalBeats).toBe(8);
  });

  it("3/4 拍", () => {
    const ir = compile("#TIME=3/4\n1 2 3 | 1 2 3 |");
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(ir.measures).toHaveLength(2);
    expect(ir.totalBeats).toBe(6);
  });
});

describe("compile - 和弦与伴奏", () => {
  it("block 和弦持续到下一个和弦", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 1 2 G 3 4 |");
    const chords = ir.tracks.find((t) => t.patternName === "block")!;
    // C 和 G 各 3 个音
    expect(chords.events).toHaveLength(6);
    const cNotes = chords.events.filter((e) => e.startBeat === 0);
    expect(cNotes.map((e) => e.midi)).toEqual([48, 52, 55]);
    expect(cNotes[0].durationBeats).toBe(2);
    const gNotes = chords.events.filter((e) => e.startBeat === 2);
    expect(gNotes.map((e) => e.midi)).toEqual([55, 59, 62]);
  });

  it("和弦最长响到小节结束", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 1 2 3 4 | 1 2 3 4 | G 1 2 3 4 |");
    const chords = ir.tracks.find((t) => t.patternName === "block")!;
    const cNotes = chords.events.filter((e) => e.startBeat === 0);
    expect(cNotes[0].durationBeats).toBe(4); // 不跨小节
  });

  it("O 和弦静默", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 1 2 O 3 4 |");
    const chords = ir.tracks.find((t) => t.patternName === "block")!;
    expect(chords.events).toHaveLength(3);
    expect(chords.events[0].durationBeats).toBe(2);
  });

  it("和弦事件带源码定位", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nAm7 1 2 3 4 |");
    const chords = ir.tracks.find((t) => t.patternName === "block")!;
    expect(chords.events[0].sourceText).toBe("Am7");
    expect(chords.events[0].origin).toMatchObject({ line: 6, colStart: 0, colEnd: 3 });
  });

  it("行内 <CHORD_PATTERN:> 切换", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 1 2 3 4 | <CHORD_PATTERN:arpeggio> G 1 2 3 4 |");
    const block = ir.tracks.find((t) => t.patternName === "block")!;
    const arp = ir.tracks.find((t) => t.patternName === "arpeggio")!;
    expect(block.events.every((e) => e.measureIndex === 1)).toBe(true);
    expect(arp.events.every((e) => e.measureIndex === 2)).toBe(true);
    // 分解和弦:3 个音依次排开
    expect(arp.events.map((e) => e.startBeat)).toEqual([4, 4 + 4 / 3, 4 + 8 / 3]);
  });

  it("多模式并行 + 通道分配", () => {
    const ir = compile(header + "#CHORD_PATTERN=block,bass,drum\nC 1 2 3 4 |");
    const block = ir.tracks.find((t) => t.patternName === "block")!;
    const bass = ir.tracks.find((t) => t.patternName === "bass")!;
    const drum = ir.tracks.find((t) => t.patternName === "drum")!;
    expect(bass.channel).toBe(1);
    expect(drum.channel).toBe(9);
    expect(block.channel).not.toBe(9);
    expect(block.channel).not.toBe(bass.channel);
    // 贝斯:根音低八度,basic 型每小节 4 次
    expect(bass.events.map((e) => e.midi)).toEqual([36, 36, 36, 36]);
    expect(bass.program).toBe(33);
    // 鼓:每小节都有事件
    expect(drum.events.length).toBeGreaterThan(0);
    expect(drum.events.every((e) => e.measureIndex === 1)).toBe(true);
  });

  it("鼓在无和弦小节也演奏", () => {
    const ir = compile(header + "#CHORD_PATTERN=drum\n1 2 3 4 | 1 2 3 4 |");
    const drum = ir.tracks.find((t) => t.patternName === "drum")!;
    const measures = new Set(drum.events.map((e) => e.measureIndex));
    expect(measures).toEqual(new Set([1, 2]));
  });

  it("未知模式回退 block 并告警", () => {
    const ir = compile(header + "#CHORD_PATTERN=nonexistent\nC 1 2 3 4 |");
    expect(ir.diagnostics.some((d) => d.message.includes("未知伴奏模式"))).toBe(true);
    const t = ir.tracks.find((x) => x.patternName === "nonexistent")!;
    expect(t.events).toHaveLength(3);
  });
});

describe("compile - 节拍器", () => {
  it("生成强弱拍", () => {
    const ir = compile(header + "1 2 3 4 | 1 2 3 4 |", { metronome: true });
    const metro = ir.tracks.find((t) => t.kind === "metronome")!;
    expect(metro.events).toHaveLength(8);
    expect(metro.events[0].velocity).toBe(90);
    expect(metro.events[1].velocity).toBe(60);
    expect(metro.events[4].velocity).toBe(90);
    expect(metro.channel).toBe(9);
  });
});

describe("compile - KTV 时间轴", () => {
  it("导出和弦时长到下一和弦(可跨小节)与 O", () => {
    const ir = compile(header + "C 0w | O 0w | G 0h Am 0h |");
    expect(ir.chords.map((c) => c.symbol)).toEqual(["C", "O", "G", "Am"]);
    expect(ir.chords[0].startBeat).toBe(0);
    expect(ir.chords[0].durationBeats).toBe(4); // 到 O
    expect(ir.chords[1].symbol).toBe("O");
    expect(ir.chords[1].durationBeats).toBe(4); // 到 G
    expect(ir.chords[2].startBeat).toBe(8);
    expect(ir.chords[2].durationBeats).toBe(2);
    expect(ir.chords[3].startBeat).toBe(10);
    expect(ir.chords[3].durationBeats).toBe(2);
  });

  it("; 注释按原版 -w:显示上一落点→本落点,末条到曲尾", () => {
    const ir = compile(
      header +
        `C 0h G 0h | Am 0h D 0h |
; lyric one
Em 0w |
; lyric two
F 0w |
`,
    );
    expect(ir.annotations).toHaveLength(2);
    // lyric one 写在 beat 8:覆盖 [0, 8)
    expect(ir.annotations[0].text).toBe("lyric one");
    expect(ir.annotations[0].startBeat).toBe(0);
    expect(ir.annotations[0].measureIndex).toBe(1);
    expect(ir.annotations[0].durationBeats).toBe(8);
    // lyric two 为末条:从上一落点 8 显示到曲尾 16
    expect(ir.annotations[1].text).toBe("lyric two");
    expect(ir.annotations[1].startBeat).toBe(8);
    expect(ir.annotations[1].durationBeats).toBe(8);
    expect(ir.annotations[1].origin?.line).toBeGreaterThan(0);
  });

  it("; 前奏写在 8 小节后 → 前 8 小节都显示前奏", () => {
    const ir = compile(
      header +
        `C 0w | C 0w | C 0w | C 0w |
C 0w | C 0w | C 0w | C 0w |
; 前奏
C 0w |
; A1
C 0w |
`,
    );
    expect(ir.annotations[0].text).toBe("前奏");
    expect(ir.annotations[0].startBeat).toBe(0);
    expect(ir.annotations[0].durationBeats).toBe(32); // 8 小节
    expect(ir.annotations[1].text).toBe("A1");
    expect(ir.annotations[1].startBeat).toBe(32);
  });
});

describe("compile - lint 诊断", () => {
  const warningsOf = (src: string) =>
    compile(src).diagnostics.filter((d) => d.severity === "warning");
  const infosOf = (src: string) => compile(src).diagnostics.filter((d) => d.severity === "info");

  it("欠拍(有节奏内容)→ warning 并带小节线位置", () => {
    const ws = warningsOf(header + "1 2 | 3 4 5 6 |");
    expect(ws).toHaveLength(1);
    expect(ws[0].message).toContain("第 1 小节欠拍");
    expect(ws[0].message).toContain("实际 2 拍");
    expect(ws[0].span?.line).toBe(5);
  });

  it("整小节和弦(只有和弦无节奏)是惯用法,不提示", () => {
    const ir = compile(header + "C | G |");
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.totalBeats).toBe(8);
  });

  it("完全空小节 → info", () => {
    const infos = infosOf(header + "1 2 3 4 | | 1 2 3 4 |");
    expect(infos).toHaveLength(1);
    expect(infos[0].message).toContain("第 2 小节为空");
  });

  it("曲尾未写完的欠拍降级为 info", () => {
    const ir = compile(header + "1 2 3 4 | 1 2");
    expect(ir.diagnostics.filter((d) => d.severity === "warning")).toHaveLength(0);
    const infos = ir.diagnostics.filter((d) => d.severity === "info");
    expect(infos).toHaveLength(1);
    expect(infos[0].message).toContain("第 2 小节欠拍");
  });

  it("连音线两端音高不同 → warning", () => {
    const ws = warningsOf(header + "1^ 2 3 4 |");
    expect(ws).toHaveLength(1);
    expect(ws[0].message).toContain("连音线两端音高不同");
    expect(ws[0].span?.line).toBe(5);
    expect(ws[0].span?.colStart).toBe(0);
  });

  it("跨小节线的 ^ 按原版重新起音,不告警", () => {
    const ir = compile(header + "1 2 3 4^ | 4 3 2 1 |");
    expect(ir.diagnostics).toHaveLength(0);
  });

  it("未知伴奏模式 → warning 带位置和 did-you-mean", () => {
    const ir = compile(header + "#CHORD_PATTERN=blok\nC 1 2 3 4 |");
    const ws = ir.diagnostics.filter((d) => d.severity === "warning");
    expect(ws).toHaveLength(1);
    expect(ws[0].message).toContain('未知伴奏模式 "blok"');
    expect(ws[0].message).toContain('是否想写 "block"');
    expect(ws[0].span?.line).toBe(5);
  });

  it("<CHORD_PATTERN:...> 中的未知模式也定位到切换记号", () => {
    const ir = compile(header + "C 1 2 3 4 |\n<CHORD_PATTERN:folk_gitar> G 1 2 3 4 |");
    const ws = ir.diagnostics.filter((d) => d.severity === "warning");
    expect(ws).toHaveLength(1);
    expect(ws[0].message).toContain('是否想写 "folk_guitar"');
    expect(ws[0].span?.line).toBe(6);
  });

  it("音高超出 MIDI 音域 → error", () => {
    const ir = compile(header + "1'''''' 2 3 4 |");
    const errors = ir.diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain("音高超出 MIDI 音域");
    expect(errors[0].span?.line).toBe(5);
  });

  it("#TRANSPOSE 非整数 → error", () => {
    const ir = compile("#KEY=C\n#TRANSPOSE=abc\n1 2 3 4 |");
    const errors = ir.diagnostics.filter((d) => d.severity === "error");
    expect(errors.some((e) => e.message.includes("#TRANSPOSE 必须是整数"))).toBe(true);
  });

  it("#TRANSPOSE 移出音域 → warning 截断提示", () => {
    const ir = compile("#KEY=C\n#TRANSPOSE=80\n1' 2 3 4 |");
    const ws = ir.diagnostics.filter((d) => d.severity === "warning");
    expect(ws.some((w) => w.message.includes("超出 MIDI 音域") && w.message.includes("已截断"))).toBe(
      true,
    );
  });
});
