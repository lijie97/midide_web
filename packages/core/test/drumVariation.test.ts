import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { isSectionLabel, planDrumBars, varyDrumTrack } from "../src/drumVariation";
import { humanize } from "../src/humanize";
import { Dice } from "../src/seededRandom";
import type { NoteEventIR, ScoreIR } from "../src/types";

const header = "#KEY=C\n#TEMPO=100\n#TIME=4/4\n#UNIT=q\n#CHORD_PATTERN=pop_drum\n";
const bars = (n: number, chord = "C") => Array.from({ length: n }, () => `${chord} 0w |`).join(" ");

const KICK = 36;
const SNARE = 38;
const CLOSED_HAT = 42;
const CRASH = 49;
const TOMS = [41, 43, 45, 47, 48, 50];

function drums(ir: ScoreIR) {
  return ir.tracks.find((t) => t.patternName === "pop_drum")!;
}

function bar(events: NoteEventIR[], index: number) {
  return events.filter((e) => e.measureIndex === index);
}

describe("按段落和乐句规划小节角色", () => {
  it("两个 8 小节段落:第 4 小节小变化,段落末过门,段落开头吊镲,最后一小节收尾", () => {
    const ir = compile(header + "; 主歌\n" + bars(8) + "\n; 副歌\n" + bars(8, "G"));
    const plans = planDrumBars(ir, drums(ir));
    const role = (m: number) => plans.find((p) => p.measureIndex === m)!.role;
    expect(role(4)).toBe("turn");
    expect(role(8)).toBe("sectionFill");
    expect(role(12)).toBe("turn");
    expect(role(16)).toBe("ending");
    const crashes = plans.filter((p) => p.crashOnEntry).map((p) => p.measureIndex);
    expect(crashes).toEqual([1, 9]);
    expect(plans.find((p) => p.measureIndex === 9)!.sectionIndex).toBe(1);
  });

  it("没有段落注释时,每 8 小节一个过门,过门后回到吊镲", () => {
    const ir = compile(header + bars(17));
    const plans = planDrumBars(ir, drums(ir));
    const role = (m: number) => plans.find((p) => p.measureIndex === m)!.role;
    expect(role(8)).toBe("phraseFill");
    expect(role(16)).toBe("phraseFill");
    expect(plans.find((p) => p.measureIndex === 9)!.crashOnEntry).toBe(true);
  });

  it("歌词注释不算段落分界,段落名注释才算", () => {
    for (const s of ["主歌", "副歌2", "[Chorus]", "Verse 1", "B段", "A'", "【间奏】", "Pre-Chorus", "尾段"]) {
      expect(isSectionLabel(s), s).toBe(true);
    }
    for (const s of ["彷似些有钱人 从不理会贫穷的心", "这里慢一点", "让DJ可播另一种声音"]) {
      expect(isSectionLabel(s), s).toBe(false);
    }
    const ir = compile(header + "; 主歌\n" + bars(4) + "\n; 第一句歌词\n" + bars(4) + "\n; 副歌\n" + bars(8, "G"));
    const plans = planDrumBars(ir, drums(ir));
    expect(plans.filter((p) => p.role === "sectionFill").map((p) => p.measureIndex)).toEqual([8]);
  });

  it("2/4 两小节算一个单位:第 8 小节小变化,第 16 小节过门", () => {
    const ir = compile(header.replace("4/4", "2/4") + Array.from({ length: 17 }, () => "C 0h |").join(" "));
    const plans = planDrumBars(ir, drums(ir));
    const roles = plans.filter((p) => p.role !== "groove").map((p) => `${p.measureIndex}:${p.role}`);
    expect(roles).toEqual(["8:turn", "16:phraseFill", "17:ending"]);
  });

  it("鼓模式中途停止:停止前一小节是段落过门", () => {
    const ir = compile(header + bars(4) + "\n<CHORD_PATTERN:block> " + bars(4));
    const plans = planDrumBars(ir, drums(ir));
    expect(plans.map((p) => p.measureIndex)).toEqual([1, 2, 3, 4]);
    expect(plans[3].role).toBe("sectionFill");
  });
});

describe("鼓的变化", () => {
  const ir = compile(header + "; 主歌\n" + bars(8) + "\n; 副歌\n" + bars(8, "G"));
  const track = drums(ir);
  const vary = (amount: number, seed = 1) => varyDrumTrack(ir, track, amount, new Dice(seed)).events;

  it("强度 0 时不改动", () => {
    expect(varyDrumTrack(ir, track, 0, new Dice(1))).toBe(track);
  });

  it("同一种子结果一致", () => {
    expect(vary(0.6)).toEqual(vary(0.6));
  });

  it("段落末的过门:后两拍是军鼓/通鼓,不再有踩镲", () => {
    const ev = bar(vary(0.6), 8);
    const fill = ev.filter((e) => e.startBeat >= 7 * 4 + 2 - 1e-6);
    expect(fill.length).toBeGreaterThanOrEqual(4);
    expect(fill.every((e) => [KICK, SNARE, ...TOMS].includes(e.midi))).toBe(true);
    // 过门前半小节的律动保留
    expect(ev.some((e) => e.midi === CLOSED_HAT && e.startBeat < 7 * 4 + 2)).toBe(true);
  });

  it("过门力度渐强", () => {
    const fill = bar(vary(0.6), 8)
      .filter((e) => e.startBeat >= 7 * 4 + 2 - 1e-6 && e.midi !== KICK)
      .sort((a, b) => a.startBeat - b.startBeat);
    expect(fill[fill.length - 1].velocity).toBeGreaterThan(fill[0].velocity);
  });

  it("新段落第一拍吊镲 + 底鼓,替换踩镲", () => {
    const first = bar(vary(0.5), 9).filter((e) => Math.abs(e.startBeat - 32) < 1e-6);
    expect(first.map((e) => e.midi)).toContain(CRASH);
    expect(first.map((e) => e.midi)).toContain(KICK);
    expect(first.map((e) => e.midi)).not.toContain(CLOSED_HAT);
  });

  it("最后一小节只留第一拍的吊镲和底鼓", () => {
    const last = bar(vary(0.5), 16);
    expect(last.every((e) => Math.abs(e.startBeat - 60) < 1e-6)).toBe(true);
    expect(last.map((e) => e.midi)).toEqual(expect.arrayContaining([KICK, CRASH]));
  });

  it("重复:同一段落里乐句相同位置的小节装饰一致", () => {
    const longIr = compile(header + bars(17));
    const ev = varyDrumTrack(longIr, drums(longIr), 1, new Dice(3)).events;
    const shape = (m: number) =>
      bar(ev, m)
        .map((e) => `${(e.startBeat - (m - 1) * 4).toFixed(2)}:${e.midi}:${e.velocity}`)
        .sort()
        .join(",");
    expect(shape(2)).toBe(shape(6));
    expect(shape(3)).toBe(shape(7));
  });

  it("强度越大,装饰越多", () => {
    const longIr = compile(header + bars(32));
    const count = (a: number) => varyDrumTrack(longIr, drums(longIr), a, new Dice(5)).events.length;
    expect(count(1)).toBeGreaterThan(count(0.2));
  });

  it("6/8 过门用八分音符", () => {
    const ir68 = compile("#KEY=C\n#TEMPO=90\n#TIME=6/8\n#UNIT=e\n#CHORD_PATTERN=drum\n" + Array.from({ length: 8 }, () => "C 0h. |").join(" "));
    const t = ir68.tracks.find((x) => x.patternName === "drum")!;
    const ev = varyDrumTrack(ir68, t, 0.6, new Dice(1)).events;
    const fill = bar(ev, 8).filter((e) => TOMS.includes(e.midi) || e.midi === SNARE);
    for (const e of fill) expect(((e.startBeat - 21) * 2) % 1).toBeCloseTo(0);
  });

  it("humanize 只在 drumVariation > 0 时加花,其他轨不受影响", () => {
    const full = compile(header.replace("pop_drum", "pop_drum,block") + bars(8));
    const plain = humanize(full, { amount: 0, swing: null, seed: 1 });
    expect(plain).toBe(full);
    const withDrums = humanize(full, { amount: 0, swing: null, seed: 1, drumVariation: 60 });
    expect(drums(withDrums).events).not.toEqual(drums(full).events);
    expect(withDrums.tracks.find((t) => t.patternName === "block")).toBe(full.tracks.find((t) => t.patternName === "block"));
  });
});
