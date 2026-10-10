import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { fft } from "../src/fft";
import { ChromaExtractor } from "../src/chroma";
import { buildTemplates, rankChords } from "../src/chords";
import { readWav, writeWav } from "../src/wav";
import { allTestChords, layout, renderAdditive, renderSoundFont } from "../src/testAudio";
import { evaluate } from "../src/evaluate";

const RATE = 24000;

describe("fft", () => {
  it("正弦波的能量集中在对应频点", () => {
    const n = 1024, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * 37 * i) / n);
    fft(re, im);
    const mags = [...re.slice(0, n / 2)].map((r, k) => Math.hypot(r, im[k]));
    expect(mags.indexOf(Math.max(...mags))).toBe(37);
  });
});

describe("chroma 与模板匹配", () => {
  it("A4 正弦波落在音级 A", () => {
    const ex = new ChromaExtractor({ sampleRate: RATE });
    const s = new Float32Array(ex.frameSize).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE));
    const { chroma } = ex.compute(s);
    expect(chroma.indexOf(1)).toBe(9);
  });

  it("理想音级向量能匹配到对应和弦，和弦名与 @midide/core 一致", () => {
    const templates = buildTemplates();
    const vec = (pcs: number[]) => { const v = new Float64Array(12); for (const p of pcs) v[p] = 1; return v; };
    expect(rankChords(vec([9, 0, 4]), null, templates)[0].name).toBe("Am");
    expect(rankChords(vec([7, 11, 2, 5]), null, templates)[0].name).toBe("G7");
    expect(rankChords(vec([3, 7, 10]), null, templates, { spelling: "sharps" })[0].name).toBe("D#");
    expect(rankChords(vec([0, 4, 7, 11]), null, templates)[0].name).toBe("Cmaj7");
  });
});

describe("WAV", () => {
  it("写出后读回样本一致", () => {
    const samples = Float32Array.from({ length: 100 }, (_, i) => Math.sin(i / 5) * 0.5);
    const back = readWav(writeWav({ sampleRate: RATE, samples }));
    expect(back.sampleRate).toBe(RATE);
    expect([...back.samples]).toEqual([...samples]);
  });
});

describe("已知和弦的识别准确率", () => {
  const segments = layout(allTestChords(), 1.5, 0.25);

  it("加法合成：132 个和弦（11 种品质 × 12 个根音）音级集合全部正确", () => {
    const report = evaluate(renderAdditive(segments, RATE), segments, { sampleRate: RATE });
    expect(report.samePitchClasses).toBe(report.total);
  });

  const sf = resolve(__dirname, "../../web/public/soundfont.sf3");
  it.skipIf(!existsSync(sf))("GeneralUser GS 钢琴：音级集合正确率不低于 90%", async () => {
    const bytes = readFileSync(sf);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const report = evaluate(await renderSoundFont(segments, RATE, buffer, 0), segments, { sampleRate: RATE });
    expect(report.samePitchClasses / report.total).toBeGreaterThanOrEqual(0.9);
  }, 60000);
});
