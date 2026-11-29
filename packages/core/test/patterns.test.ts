import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { createPattern, knownPatternNames } from "../src/patterns";
import { tryGuitarChord } from "../src/guitarChord";

const header = "#KEY=C\n#TEMPO=100\n#TIME=4/4\n#UNIT=q\n";

describe("GuitarChord", () => {
  it("开弦 C / Am 取 chords-db 首选指法", () => {
    const c = tryGuitarChord("C")!;
    expect(c.fingering).toEqual([-1, 3, 2, 0, 1, 0]);
    expect(c.getPlayedNotes()).toEqual([48, 52, 55, 60, 64]);
    expect(c.pluck(1)).toBe(64);
    expect(c.pluck(6)).toBeNull();
    expect(c.fingers).toEqual([0, 3, 2, 0, 1, 0]);

    const am = tryGuitarChord("Am")!;
    expect(am.pluck(6)).toBeNull();
    expect(am.getPlayedNotes().length).toBe(5);
  });

  it("横按和弦带绝对品位的横按信息", () => {
    const f = tryGuitarChord("F")!;
    expect(f.fingering).toEqual([1, 3, 3, 2, 1, 1]);
    expect(f.barres).toEqual([1]);
  });

  it("升降号同音和弦查到同一组指法", () => {
    expect(tryGuitarChord("C#m")!.fingering).toEqual(tryGuitarChord("Dbm")!.fingering);
    expect(tryGuitarChord("Bb7")).not.toBeNull();
  });

  it("CM7 / Cmaj7 等价", () => {
    expect(tryGuitarChord("CM7")!.fingering).toEqual(tryGuitarChord("Cmaj7")!.fingering);
  });

  it("每弦品位与发声音高一致", () => {
    for (const sym of ["G", "Dm7", "Bm", "F#7", "Ebmaj7", "Asus4", "Bm7b5"]) {
      const gc = tryGuitarChord(sym)!;
      for (let s = 1; s <= 6; s++) {
        const fret = gc.fretOn(s);
        const open = [64, 59, 55, 50, 45, 40][s - 1];
        expect(gc.pluck(s)).toBe(fret === null ? null : open + fret);
      }
    }
  });

  it("根音弦:G 在 6 弦、C 在 5 弦、D 在 4 弦", () => {
    expect(tryGuitarChord("G")!.bassString()).toBe(6);
    expect(tryGuitarChord("C")!.bassString()).toBe(5);
    expect(tryGuitarChord("D")!.bassString()).toBe(4);
  });

  it("未知品质抛错,tryGuitarChord 返回 null", () => {
    expect(tryGuitarChord("Cadd9")).toBeNull();
  });
});

describe("吉他模式输出弦位与扫弦信息", () => {
  const strings = [64, 59, 55, 50, 45, 40];

  it("扫弦的每个音带弦号/品位,同一次扫弦共享方向与起点", () => {
    const ir = compile(header + "#CHORD_PATTERN=folk_guitar\nG 0w |");
    const ev = ir.tracks.find((t) => t.patternName === "folk_guitar")!.events;
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) {
      expect(e.guitar).toBeDefined();
      expect(e.strum).toBeDefined();
      expect(strings[e.guitar!.string - 1] + e.guitar!.fret).toBe(e.midi);
    }
    const groups = new Map<number, Set<string>>();
    for (const e of ev) {
      const set = groups.get(e.strum!.onsetBeat) ?? new Set();
      set.add(e.strum!.direction);
      groups.set(e.strum!.onsetBeat, set);
      expect(e.startBeat).toBeGreaterThanOrEqual(e.strum!.onsetBeat - 1e-9);
    }
    for (const dirs of groups.values()) expect(dirs.size).toBe(1);
    const allDirs = new Set(ev.map((e) => e.strum!.direction));
    expect(allDirs.has("down")).toBe(true);
    expect(allDirs.has("up")).toBe(true);
  });

  it("上扫按高音弦到低音弦的顺序发声", () => {
    const ir = compile(header + "#CHORD_PATTERN=adv_guitar\nC 0w |");
    const ev = ir.tracks.find((t) => t.patternName === "adv_guitar")!.events;
    const up = ev.filter((e) => e.strum!.direction === "up");
    const firstOnset = Math.min(...up.map((e) => e.strum!.onsetBeat));
    const group = up.filter((e) => e.strum!.onsetBeat === firstOnset).sort((a, b) => a.startBeat - b.startBeat);
    const order = group.map((e) => e.guitar!.string);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("分解和弦从和弦的根音弦起手", () => {
    const ir = compile(header + "#CHORD_PATTERN=guitar_arpeggio\nG 0w | D 0w |");
    const ev = ir.tracks.find((t) => t.patternName === "guitar_arpeggio")!.events;
    const first = (m: number) => ev.filter((e) => e.measureIndex === m).sort((a, b) => a.startBeat - b.startBeat)[0];
    expect(first(1).guitar).toEqual({ string: 6, fret: 3 });
    expect(first(2).guitar).toEqual({ string: 4, fret: 0 });
    for (const e of ev) expect(strings[e.guitar!.string - 1] + e.guitar!.fret).toBe(e.midi);
  });

  it("#TRANSPOSE 平移品位,移出指板的弦位被丢弃", () => {
    const up = compile(header + "#TRANSPOSE=2\n#CHORD_PATTERN=guitar_arpeggio\nG 0w |");
    for (const e of up.tracks.find((t) => t.patternName === "guitar_arpeggio")!.events) {
      expect(strings[e.guitar!.string - 1] + e.guitar!.fret).toBe(e.midi);
    }
    const down = compile(header + "#TRANSPOSE=-1\n#CHORD_PATTERN=guitar_arpeggio\nG 0w |");
    const ev = down.tracks.find((t) => t.patternName === "guitar_arpeggio")!.events;
    expect(ev.some((e) => e.guitar === undefined)).toBe(true);
    for (const e of ev.filter((x) => x.guitar)) {
      expect(strings[e.guitar!.string - 1] + e.guitar!.fret).toBe(e.midi);
    }
  });

  it("非吉他模式不带弦位", () => {
    const ir = compile(header + "#CHORD_PATTERN=block,bass\nC 0w |");
    for (const t of ir.tracks) for (const e of t.events) expect(e.guitar).toBeUndefined();
  });
});

describe("pattern registry", () => {
  it("覆盖常用伴奏模式名", () => {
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
