import { describe, expect, it } from "vitest";
import { detectChordFromMidiNotes } from "../src/chordDetection";

describe("detectChordFromMidiNotes", () => {
  it("C major triad", () => {
    const c = detectChordFromMidiNotes([60, 64, 67]);
    expect(c?.name).toBe("C");
  });

  it("Am7 with bass root preference", () => {
    const c = detectChordFromMidiNotes([57, 60, 64, 67]); // A C E G
    expect(c?.name).toBe("Am7");
  });

  it("Cmaj7", () => {
    const c = detectChordFromMidiNotes([60, 64, 67, 71]);
    expect(c?.name).toBe("Cmaj7");
  });

  it("G7", () => {
    const c = detectChordFromMidiNotes([55, 59, 62, 65]);
    expect(c?.name).toBe("G7");
  });

  it("needs at least 3 notes", () => {
    expect(detectChordFromMidiNotes([60, 64])).toBeNull();
  });

  it("respects flat preference", () => {
    const c = detectChordFromMidiNotes([58, 62, 65], false); // Bb D F
    expect(c?.name).toBe("Bb");
  });

  it("add9 via cross-octave", () => {
    const c = detectChordFromMidiNotes([60, 64, 67, 74]); // C E G D'
    expect(c?.name).toBe("Cadd9");
  });
});
