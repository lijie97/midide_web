import { describe, expect, it } from "vitest";
import { romanChordName } from "../src/romanChord";

describe("romanChordName", () => {
  it("C 大调自然音级", () => {
    expect(romanChordName("C", "C")).toBe("I");
    expect(romanChordName("Dm", "C")).toBe("IIm");
    expect(romanChordName("Em", "C")).toBe("IIIm");
    expect(romanChordName("F", "C")).toBe("IV");
    expect(romanChordName("G", "C")).toBe("V");
    expect(romanChordName("Am", "C")).toBe("VIm");
    expect(romanChordName("Bdim", "C")).toBe("VII°");
  });

  it("保留七和弦品质", () => {
    expect(romanChordName("Cmaj7", "C")).toBe("Imaj7");
    expect(romanChordName("CM7", "C")).toBe("Imaj7");
    expect(romanChordName("G7", "C")).toBe("V7");
    expect(romanChordName("Am7", "C")).toBe("VIm7");
    expect(romanChordName("Fmaj7", "C")).toBe("IVmaj7");
    expect(romanChordName("Bm7b5", "C")).toBe("VIIm7b5");
    expect(romanChordName("Bdim7", "C")).toBe("VII°7");
  });

  it("变化音级按音名升降", () => {
    expect(romanChordName("Bb", "C")).toBe("bVII");
    expect(romanChordName("F#", "C")).toBe("#IV");
    expect(romanChordName("Eb", "C")).toBe("bIII");
    expect(romanChordName("D7", "C")).toBe("II7");
  });

  it("跟着调号走", () => {
    expect(romanChordName("G", "G")).toBe("I");
    expect(romanChordName("D7", "G")).toBe("V7");
    expect(romanChordName("F", "G")).toBe("bVII");
    expect(romanChordName("Bb", "Bb")).toBe("I");
    expect(romanChordName("Eb", "Bb")).toBe("IV");
    expect(romanChordName("F#m7", "A")).toBe("VIm7");
    expect(romanChordName("Cmaj7", "A")).toBe("bIIImaj7");
  });

  it("无和弦不标级数", () => {
    expect(romanChordName("O", "C")).toBeNull();
    expect(romanChordName("", "C")).toBeNull();
  });
});
