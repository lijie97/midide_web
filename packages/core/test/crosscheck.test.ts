import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compile";
import { encodeMidi } from "../src/midi/encoder";
import { readSmf, type SmfNote } from "./smf-reader";

/**
 * 对照验证:原版 Python(midi_parser/main.py)生成的 queen.python.mid
 * 与 Web 版编译器对同一乐谱的输出做事件级比较。
 */
describe("与原版 Python 输出对照", () => {
  it("queen.midide:和弦事件的音高/起止/力度一致", () => {
    const pyBytes = new Uint8Array(readFileSync(new URL("fixtures/queen.python.mid", import.meta.url)));
    const source = readFileSync(new URL("fixtures/queen.midide", import.meta.url), "utf-8");

    const py = readSmf(pyBytes);
    const web = readSmf(encodeMidi(compile(source)));

    expect(web.division).toBe(py.division);
    expect(web.tempoBpm).toBe(py.tempoBpm);
    expect(web.timeSignature).toEqual(py.timeSignature);

    // 全部音符事件(该谱只有 block 和弦轨有音符)。
    // 已知差异:原版最后一个和弦固定响满一整小节,会溢出到曲末之后;
    // Web 版截断到小节末尾。比较时将原版事件钳制到曲末。
    const ir = compile(source);
    const totalTicks = ir.totalBeats * 480;
    const key = (n: SmfNote) => `${n.onTick}|${Math.min(n.offTick, totalTicks)}|${n.note}|${n.velocity}`;
    const pyNotes = py.notes.map(key).sort();
    const webNotes = web.notes.map(key).sort();
    expect(webNotes).toEqual(pyNotes);
    expect(webNotes.length).toBe(167 * 1); // 46 个和弦记号共 167 个音
  });
});
