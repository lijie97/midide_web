import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import {
  degreeToMidi,
  makeEarQuestion,
  midiToMotifNote,
  motifToken,
  parseAnswerTokens,
  parseMotifToken,
  questionToMidide,
  relativeContour,
  sameMotif,
} from "../src/earTraining";

describe("earTraining", () => {
  it("解析简谱 token", () => {
    expect(parseMotifToken("1")).toEqual({ degree: 1, accidental: "", octaveShift: 0 });
    expect(parseMotifToken("#4")).toEqual({ degree: 4, accidental: "#", octaveShift: 0 });
    expect(parseMotifToken("1'")).toEqual({ degree: 1, accidental: "", octaveShift: 1 });
    expect(parseMotifToken("7,")).toEqual({ degree: 7, accidental: "", octaveShift: -1 });
  });

  it("C 调度数 ↔ MIDI", () => {
    expect(degreeToMidi({ degree: 1, accidental: "", octaveShift: 0 }, "C")).toBe(60);
    expect(degreeToMidi({ degree: 3, accidental: "", octaveShift: 0 }, "C")).toBe(64);
    expect(degreeToMidi({ degree: 1, accidental: "", octaveShift: 1 }, "C")).toBe(72);
    expect(midiToMotifNote(67, "C")).toEqual({ degree: 5, accidental: "", octaveShift: 0 });
  });

  it("判分忽略整体八度平移", () => {
    const a = parseAnswerTokens("1 3 5");
    const b = parseAnswerTokens("1' 3' 5'");
    expect(sameMotif(a, b)).toBe(true);
    expect(sameMotif(a, parseAnswerTokens("1 3 5'"))).toBe(false);
    expect(relativeContour(b)).toEqual(["1", "3", "5"]);
  });

  it("高级随机调,题目可编译", () => {
    let i = 0;
    const rng = () => {
      i += 1;
      return (i * 0.17) % 1;
    };
    const q = makeEarQuestion({ level: "advanced", rng });
    expect(q.key.length).toBeGreaterThan(0);
    expect(q.notes.length).toBeGreaterThanOrEqual(3);
    expect(q.tokens.map((t) => motifToken(parseMotifToken(t)!))).toEqual(q.tokens);
    const ir = compile(questionToMidide(q));
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const melody = ir.tracks.find((t) => t.kind === "melody")!;
    expect(melody.events.map((e) => e.midi)).toEqual(q.midis);
  });

  it("初级固定调,动机落在调内", () => {
    const q = makeEarQuestion({ level: "beginner", key: "G", rng: () => 0.1 });
    expect(q.key).toBe("G");
    expect(q.notes.every((n) => n.degree >= 1 && n.degree <= 7)).toBe(true);
  });

  it("中级/高进阶动机多数含跳进,不是纯级进", () => {
    const leapRatio = (level: "beginner" | "intermediate" | "advanced") => {
      const seen = new Set<string>();
      for (let i = 0; i < 80; i++) {
        const q = makeEarQuestion({ level, key: "C", rng: () => (i * 0.137 + 0.02) % 1 });
        seen.add(q.tokens.join(" "));
      }
      const leaps = [...seen].filter((pat) => {
        const notes = parseAnswerTokens(pat);
        const pos = (n: (typeof notes)[0]) => n.degree - 1 + n.octaveShift * 7;
        return notes.some((n, i) => i > 0 && Math.abs(pos(n) - pos(notes[i - 1]!)) >= 2);
      });
      return leaps.length / seen.size;
    };
    expect(leapRatio("beginner")).toBeGreaterThan(0.55);
    expect(leapRatio("intermediate")).toBeGreaterThan(0.85);
    expect(leapRatio("advanced")).toBeGreaterThan(0.9);
  });
});
