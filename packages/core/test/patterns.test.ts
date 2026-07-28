import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { createPattern, knownPatternNames } from "../src/patterns";
import { tryGuitarChord } from "../src/guitarChord";

const header = "#KEY=C\n#TEMPO=100\n#TIME=4/4\n#UNIT=q\n";

describe("GuitarChord", () => {
  it("开弦 C / Am", () => {
    const c = tryGuitarChord("C")!;
    expect(c.getPlayedNotes()).toEqual([43, 48, 52, 55, 60, 64]);
    expect(c.pluck(1)).toBe(64);
    expect(c.pluck(6)).toBe(43);

    const am = tryGuitarChord("Am")!;
    expect(am.pluck(6)).toBeNull();
    expect(am.getPlayedNotes().length).toBe(5);
  });

  it("movable shape Fmaj7", () => {
    const f = tryGuitarChord("Fmaj7")!;
    expect(f.getPlayedNotes().length).toBeGreaterThan(0);
  });
});

describe("pattern registry", () => {
  it("覆盖原版高频模式名", () => {
    const names = knownPatternNames();
    for (const n of [
      "folk_guitar", "guitar_arpeggio", "piano_bass", "walking_bass",
      "pop_drum", "funk_drum", "shuffle_drum", "latin_drum", "march_drum",
      "rock_guitar", "ballad_guitar", "adv_guitar", "waltz_guitar",
    ]) {
      expect(names).toContain(n);
      expect(createPattern(n, { numerator: 4, denominator: 4 })).not.toBeNull();
    }
  });

  it("folk_guitar + guitar_arpeggio + walking_bass 产生事件", () => {
    const ir = compile(
      header + "#CHORD_PATTERN=rhythmic,guitar_arpeggio,folk_guitar,walking_bass\nC 1 2 3 4 | G 5 6 7 1' |",
    );
    expect(ir.diagnostics.filter((d) => d.message.includes("未知伴奏模式"))).toHaveLength(0);
    for (const name of ["rhythmic", "guitar_arpeggio", "folk_guitar", "walking_bass"]) {
      const t = ir.tracks.find((x) => x.patternName === name)!;
      expect(t.events.length).toBeGreaterThan(0);
    }
    expect(ir.tracks.find((t) => t.patternName === "folk_guitar")!.program).toBe(25);
    expect(ir.tracks.find((t) => t.patternName === "guitar_arpeggio")!.program).toBe(25);
  });

  it("folk_guitar 延音短于单元,扫弦间留空隙", () => {
    const ir = compile(header + "#CHORD_PATTERN=folk_guitar\nC 0w |");
    const folk = ir.tracks.find((t) => t.patternName === "folk_guitar")!;
    // 4/4 folk 每小节 8 步 → 单元 0.5 拍; sustainRatio=0.5 → 延音 ≤ 0.25+ε
    expect(Math.max(...folk.events.map((e) => e.durationBeats))).toBeLessThan(0.35);
    // 同音高不应顶满粘成整拍
    const byPitch = new Map<number, { start: number; end: number }[]>();
    for (const e of folk.events) {
      const list = byPitch.get(e.midi) ?? [];
      list.push({ start: e.startBeat, end: e.startBeat + e.durationBeats });
      byPitch.set(e.midi, list);
    }
    let sawGap = false;
    for (const spans of byPitch.values()) {
      spans.sort((a, b) => a.start - b.start);
      for (let i = 1; i < spans.length; i++) {
        if (spans[i].start - spans[i - 1].end > 0.05) sawGap = true;
      }
    }
    expect(sawGap).toBe(true);
  });

  it("piano_bass 根音落在 C2–C3", () => {
    const ir = compile(header + "#CHORD_PATTERN=piano_bass\nC 0w |");
    const bass = ir.tracks.find((t) => t.patternName === "piano_bass")!;
    expect(bass.events.every((e) => e.midi >= 36 && e.midi <= 48)).toBe(true);
    expect(bass.program).toBe(0);
  });
});
