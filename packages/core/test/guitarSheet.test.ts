import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { assignMelodyFingering, STANDARD_TUNING } from "../src/guitarFingering";
import { decomposeDuration, scoreToAlphaTex, DEFAULT_GUITAR_SHEET_OPTIONS } from "../src/sheet/alphaTex";

const header = "#TITLE=测试\n#KEY=C\n#TEMPO=90\n#TIME=4/4\n#UNIT=q\n";

describe("assignMelodyFingering", () => {
  it("每个位置都能发出原音高", () => {
    const midis = [60, 62, 64, 65, 67, 69, 71, 72, 76, 79];
    const path = assignMelodyFingering(midis);
    path.forEach((p, i) => expect(STANDARD_TUNING[p.string - 1] + p.fret).toBe(midis[i]));
  });

  it("音阶不在把位间大幅跳动", () => {
    const path = assignMelodyFingering([60, 62, 64, 65, 67, 69, 71, 72]);
    const fretted = path.filter((p) => p.fret > 0).map((p) => p.fret);
    expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(4);
  });

  it("超出音域的音按八度挪进指板", () => {
    const [low, high] = assignMelodyFingering([28, 96]);
    expect((STANDARD_TUNING[low.string - 1] + low.fret) % 12).toBe(28 % 12);
    expect((STANDARD_TUNING[high.string - 1] + high.fret) % 12).toBe(96 % 12);
  });
});

describe("decomposeDuration", () => {
  const total = (u: number) => decomposeDuration(u).reduce((s, d) => s + d.units, 0);

  it("常见时值一拍到位", () => {
    expect(decomposeDuration(12)).toEqual([{ units: 12, value: 4 }]);
    expect(decomposeDuration(18)).toEqual([{ units: 18, value: 4, dotted: true }]);
    expect(decomposeDuration(48)).toEqual([{ units: 48, value: 1 }]);
  });

  it("任意格数都能拆完且优先不用三连音", () => {
    for (let u = 1; u <= 96; u++) expect(total(u)).toBe(u);
    expect(decomposeDuration(30).some((d) => d.triplet)).toBe(false);
    expect(decomposeDuration(8)).toEqual([{ units: 8, value: 4, triplet: true }]);
  });
});

describe("scoreToAlphaTex", () => {
  it("简谱 + 伴奏六线谱 + 和弦图 + 扫弦方向", () => {
    const ir = compile(header + "#CHORD_PATTERN=folk_guitar\n; 主歌\nC 1 2 3 4 | G 5h 5 6 |");
    const tex = scoreToAlphaTex(ir, DEFAULT_GUITAR_SHEET_OPTIONS);
    expect(tex).toContain('\\title "测试"');
    expect(tex).toContain("\\tempo 90");
    expect(tex).toContain("\\staff {numbered}");
    expect(tex).toContain("\\staff {tabs}");
    expect(tex).toContain("\\tuning (E4 B3 G3 D3 A2 E2)");
    expect(tex).toContain('\\chord ("C" 0 1 0 2 3 x)');
    expect(tex).toContain('\\chord ("G" 3 0 0 0 2 3)');
    expect(tex).toContain('ch "C"');
    expect(tex).toContain('ch "G"');
    expect(tex).toMatch(/\{[^}]*\bbd\b/);
    expect(tex).toMatch(/\{[^}]*\bbu\b/);
    expect(tex).toContain("C4.4");
    expect(tex).toContain("G4.2");
  });

  it("每小节拍数之和等于拍号", () => {
    const ir = compile(header + "#CHORD_PATTERN=guitar_arpeggio\nC 1 2. 3e 4 | Am 5 6e 7e 1'e 2'e 3' | F 0w |");
    const tex = scoreToAlphaTex(ir, { ...DEFAULT_GUITAR_SHEET_OPTIONS, melodyTab: true });
    const beatUnits = (measure: string) => {
      let total = 0;
      for (const m of measure.matchAll(/(\([^)]*\)|[^\s(){}]+)(?: \{([^}]*)\})?/g)) {
        const dur = Number(m[1].slice(m[1].lastIndexOf(".") + 1));
        let u = 48 / dur;
        if (m[2]?.split(" ").includes("d")) u *= 1.5;
        if (m[2]?.includes("tu 3")) u *= 2 / 3;
        total += u;
      }
      return total;
    };
    const sections = tex.split("\\track").slice(1);
    expect(sections).toHaveLength(2);
    for (const section of sections) {
      const body = section.slice(section.indexOf("\\ts")).replace(/^\\ts \(\d+ \d+\)/, "");
      const measures = body.split("|");
      expect(measures).toHaveLength(3);
      for (const m of measures) expect(beatUnits(m.trim())).toBeCloseTo(48);
    }
  });

  it("没有伴奏弦位的小节退回整段和弦", () => {
    const ir = compile(header + "#CHORD_PATTERN=block\nC 0w | Am 0w |");
    const tex = scoreToAlphaTex(ir, DEFAULT_GUITAR_SHEET_OPTIONS);
    expect(tex).not.toContain("\\staff {numbered}");
    expect(tex).toContain('(0.1 1.2 0.3 2.4 3.5).1 {ch "C"}');
  });

  it("注释文字和闷音", () => {
    const ir = compile(header + "#CHORD_PATTERN=rock_guitar\n; 前奏\nC 0w |");
    const tex = scoreToAlphaTex(ir, DEFAULT_GUITAR_SHEET_OPTIONS);
    expect(tex).toContain('txt "前奏"');
    expect(tex).toMatch(/\bx\.\d/);
  });

  it("移调后调号跟随实际发声", () => {
    const ir = compile(header.replace("#KEY=C", "#KEY=C\n#TRANSPOSE=2") + "1 2 3 4 |");
    expect(scoreToAlphaTex(ir)).toContain("\\ks D ");
  });
});
