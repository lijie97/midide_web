import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { encodeMidi } from "../src/midi/encoder";
import { readSmf } from "./smf-reader";

const header = "#TITLE=测试\n#KEY=C\n#TEMPO=120\n#TIME=4/4\n#UNIT=q\n";

describe("encodeMidi", () => {
  it("头部/速度/拍号/轨道名", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 1 2 3 4 |");
    const smf = readSmf(encodeMidi(ir));
    expect(smf.format).toBe(1);
    expect(smf.division).toBe(480);
    expect(smf.tempoBpm).toBe(120);
    expect(smf.timeSignature).toEqual([4, 4]);
    expect(smf.trackNames).toEqual(["测试", "Melody", "Chords_block"]);
  });

  it("音符时序正确(480 tpb)", () => {
    const ir = compile(header + "1 2h 3 |");
    const smf = readSmf(encodeMidi(ir));
    const melody = smf.notes.filter((n) => n.track === 1);
    expect(melody).toEqual([
      expect.objectContaining({ note: 60, onTick: 0, offTick: 480 }),
      expect.objectContaining({ note: 62, onTick: 480, offTick: 480 + 960 }),
      expect.objectContaining({ note: 64, onTick: 1440, offTick: 1920 }),
    ]);
  });

  it("和弦轨走独立通道并带音色", () => {
    const ir = compile(header + "#CHORD_PATTERN=block,drum\nC 1 2 3 4 |");
    const smf = readSmf(encodeMidi(ir));
    const chordNotes = smf.notes.filter((n) => n.track === 2);
    expect(chordNotes.map((n) => n.note).sort((a, b) => a - b)).toEqual([48, 52, 55]);
    expect(chordNotes.every((n) => n.channel !== 0 && n.channel !== 9)).toBe(true);
    const drumNotes = smf.notes.filter((n) => n.track === 3);
    expect(drumNotes.every((n) => n.channel === 9)).toBe(true);
  });

  it("拍范围导出:裁剪并平移", () => {
    const ir = compile(header + "1 2 3 4 | 5 6 7 1' |");
    const smf = readSmf(encodeMidi(ir, { fromBeat: 4, toBeat: 8 }));
    const melody = smf.notes.filter((n) => n.track === 1);
    expect(melody).toHaveLength(4);
    expect(melody[0]).toMatchObject({ note: 67, onTick: 0 });
  });

  it("omitTrackIds 跳过指定轨", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 1 2 3 4 |");
    const chordId = ir.tracks.find((t) => t.patternName === "block")!.id;
    const smf = readSmf(encodeMidi(ir, { omitTrackIds: [chordId] }));
    expect(smf.trackNames).toEqual(["测试", "Melody"]);
    expect(smf.notes.every((n) => n.track === 1)).toBe(true);
  });
});
