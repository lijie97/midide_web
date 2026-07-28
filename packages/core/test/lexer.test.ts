import { describe, expect, it } from "vitest";
import { lex, tokenBeats } from "../src/lexer";

describe("lex", () => {
  it("解析元数据/注释/音符/休止/和弦/小节线", () => {
    const { tokens, diagnostics } = lex("#KEY=G\n; hello\nC 1 2#' 0h 3'e. | 1^ ||\n");
    expect(diagnostics).toEqual([]);
    expect(tokens.map((t) => t.type)).toEqual([
      "meta", "comment", "chord", "note", "note", "rest", "note", "barline", "note", "barline",
    ]);

    const sharp = tokens[4];
    expect(sharp).toMatchObject({ type: "note", degree: 2, accidental: "#", octaveShift: 1 });

    const dotted = tokens[6];
    expect(dotted).toMatchObject({ type: "note", degree: 3, duration: "e", dots: "." });

    const tied = tokens[8];
    expect(tied).toMatchObject({ type: "note", tie: true });

    const dbl = tokens[9];
    expect(dbl).toMatchObject({ type: "barline", double: true });
  });

  it("记录源码位置", () => {
    const { tokens } = lex("C 1 2");
    expect(tokens[1].span).toEqual({ line: 1, colStart: 2, colEnd: 3 });
    expect(tokens[2].span).toEqual({ line: 1, colStart: 4, colEnd: 5 });
  });

  it("识别 <CHORD_PATTERN:...> 切换", () => {
    const { tokens } = lex("<CHORD_PATTERN:block, drum>");
    expect(tokens[0]).toMatchObject({ type: "patternSwitch", patterns: ["block", "drum"] });
  });

  it("非法记号产生诊断", () => {
    const { diagnostics } = lex("1 2 xyz|abc");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("xyz|abc");
  });
});

describe("tokenBeats", () => {
  it("字母时值", () => {
    expect(tokenBeats("", "", 1)).toBe(1);
    expect(tokenBeats("w", "", 1)).toBe(4);
    expect(tokenBeats("h", "", 1)).toBe(2);
    expect(tokenBeats("e", "", 1)).toBe(0.5);
  });
  it("附点", () => {
    expect(tokenBeats("h", ".", 1)).toBe(3);
    expect(tokenBeats("h", "..", 1)).toBe(3.5);
  });
  it("分数时值 /n = 1/n 音符(2 的幂)", () => {
    expect(tokenBeats("/8", "", 1)).toBe(0.5);
    expect(tokenBeats("/4", "", 1)).toBe(1);
    expect(tokenBeats("/16", "", 1)).toBe(0.25);
  });
  it("连音 /3 = 四分音符÷3", () => {
    expect(tokenBeats("/3", "", 1)).toBeCloseTo(1 / 3, 6);
    expect(tokenBeats("/3", "", 1) * 3).toBeCloseTo(1, 6);
    expect(tokenBeats("/5", "", 1)).toBeCloseTo(0.2, 6);
    // 连音不受 UNIT 缩放
    expect(tokenBeats("/3", "", 0.5)).toBeCloseTo(1 / 3, 6);
  });
  it("UNIT 缩放", () => {
    expect(tokenBeats("", "", 0.5)).toBe(0.5);
    expect(tokenBeats("h", "", 0.5)).toBe(1);
    expect(tokenBeats("/8", "", 0.5)).toBe(0.25);
  });
});
