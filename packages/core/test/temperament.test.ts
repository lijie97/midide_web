import { describe, expect, it } from "vitest";
import {
  a4Cents,
  centsFromEqual,
  keyToPitchClass,
  playbackCents,
  scaleOffsets,
  temperedHz,
} from "../src/temperament";

describe("temperament", () => {
  it("十二平均律全 0", () => {
    expect(scaleOffsets("equal").every((c) => c === 0)).toBe(true);
    expect(centsFromEqual("equal", 64, 0)).toBe(0);
  });

  it("五限纯律:主音大三度 5/4、五度 3/2", () => {
    const e = centsFromEqual("just5", 64, 0);
    const g = centsFromEqual("just5", 67, 0);
    expect(e).toBeCloseTo(1200 * Math.log2(5 / 4) - 400, 6);
    expect(g).toBeCloseTo(1200 * Math.log2(3 / 2) - 700, 6);
  });

  it("纯律随主音旋转:G 大三度(B)与 C 大三度同偏移", () => {
    const gTonic = keyToPitchClass("G");
    expect(centsFromEqual("just5", 71, gTonic)).toBeCloseTo(centsFromEqual("just5", 64, 0), 8);
  });

  it("五度相生:纯五度约 +1.96 音分", () => {
    expect(centsFromEqual("pythagorean", 67, 0)).toBeCloseTo(1200 * Math.log2(1.5) - 700, 6);
  });

  it("七限小七为 7/4", () => {
    expect(centsFromEqual("just7", 70, 0)).toBeCloseTo(1200 * Math.log2(7 / 4) - 1000, 6);
  });

  it("好律不随主音旋转", () => {
    const c = scaleOffsets("werckmeister3", 0);
    const g = scaleOffsets("werckmeister3", 7);
    expect(c).toEqual(g);
    expect(c[0]).toBeCloseTo(0, 6);
  });

  it("A4=432 相对 440 约 -31.8 音分", () => {
    expect(a4Cents(432)).toBeCloseTo(1200 * Math.log2(432 / 440), 8);
    expect(playbackCents("equal", 69, 0, 432)).toBeCloseTo(a4Cents(432), 8);
    expect(temperedHz(69, "equal", 0, 432)).toBeCloseTo(432, 6);
  });

  it("keyToPitchClass 识别升降号", () => {
    expect(keyToPitchClass("C")).toBe(0);
    expect(keyToPitchClass("G")).toBe(7);
    expect(keyToPitchClass("F#")).toBe(6);
    expect(keyToPitchClass("Bb")).toBe(10);
  });
});
