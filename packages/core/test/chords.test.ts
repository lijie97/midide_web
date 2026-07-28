import { describe, expect, it } from "vitest";
import { chordNoteAt, parseChordSymbol } from "../src/chords";

describe("parseChordSymbol", () => {
  it("大三和弦(根音低一个八度,C3=48)", () => {
    expect(parseChordSymbol("C")!.notes).toEqual([48, 52, 55]);
    expect(parseChordSymbol("F#")!.notes).toEqual([54, 58, 61]);
    expect(parseChordSymbol("Bb")!.notes).toEqual([58, 62, 65]);
  });

  it("小三/增/减/挂留", () => {
    expect(parseChordSymbol("Cm")!.notes).toEqual([48, 51, 55]);
    expect(parseChordSymbol("Caug")!.notes).toEqual([48, 52, 56]);
    expect(parseChordSymbol("Cdim")!.notes).toEqual([48, 51, 54]);
    expect(parseChordSymbol("Csus4")!.notes).toEqual([48, 53, 55]);
    expect(parseChordSymbol("Csus2")!.notes).toEqual([48, 50, 55]);
  });

  it("七和弦:区分 CM7 与 Cm7", () => {
    expect(parseChordSymbol("C7")!.notes).toEqual([48, 52, 55, 58]);
    expect(parseChordSymbol("Cm7")!.notes).toEqual([48, 51, 55, 58]);
    expect(parseChordSymbol("CM7")!.notes).toEqual([48, 52, 55, 59]);
    expect(parseChordSymbol("Cmaj7")!.notes).toEqual([48, 52, 55, 59]);
    expect(parseChordSymbol("Cm7b5")!.notes).toEqual([48, 51, 54, 58]);
    expect(parseChordSymbol("Cdim7")!.notes).toEqual([48, 51, 54, 57]);
  });

  it("六/九/十一/十三", () => {
    expect(parseChordSymbol("G6")!.notes).toEqual([55, 59, 62, 64]);
    expect(parseChordSymbol("C9")!.notes).toEqual([48, 52, 55, 58, 62]);
    expect(parseChordSymbol("Cm9")!.notes).toEqual([48, 51, 55, 58, 62]);
    expect(parseChordSymbol("C13")!.notes).toHaveLength(7);
  });

  it("O = 无和弦", () => {
    expect(parseChordSymbol("O")!.notes).toEqual([]);
  });

  it("未知品质回退大三和弦", () => {
    expect(parseChordSymbol("Cwhatever")!.notes).toEqual([48, 52, 55]);
  });
});

describe("chordNoteAt", () => {
  it("越界自动升八度", () => {
    const c = parseChordSymbol("C")!.notes;
    expect(chordNoteAt(c, 0)).toBe(48);
    expect(chordNoteAt(c, 2)).toBe(55);
    expect(chordNoteAt(c, 3)).toBe(60);
    expect(chordNoteAt(c, 4)).toBe(64);
  });
});
