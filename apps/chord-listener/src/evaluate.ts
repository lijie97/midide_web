import { parseChordSymbol } from "@midide/core";
import { ChordTracker, type ChordUpdate, type TrackerOptions } from "./tracker";
import type { TestSegment } from "./testAudio";

export interface SegmentResult {
  expected: string;
  detected: string | null;
  /** 和弦名完全一致。 */
  exact: boolean;
  /** 音级集合一致（增三和弦、减七和弦的根音本身有歧义，也算正确）。 */
  samePitchClasses: boolean;
}

export interface EvaluationReport {
  total: number;
  exact: number;
  samePitchClasses: number;
  results: SegmentResult[];
}

const pcsKey = (pcs: Iterable<number>) => [...new Set([...pcs].map(n => ((n % 12) + 12) % 12))].sort((a, b) => a - b).join(",");

/** 逐帧运行识别，取每个和弦段后半段出现最多的结果，与期望和弦比较。 */
export function evaluate(samples: Float32Array, segments: TestSegment[], options: TrackerOptions): EvaluationReport {
  const tracker = new ChordTracker(options);
  const frames: ChordUpdate[] = [];
  tracker.onFrame = u => frames.push(u);
  tracker.push(samples);
  const results = segments.map(seg => {
    const from = seg.start + (seg.end - seg.start) * 0.5;
    const counts = new Map<string, { n: number; pcs: number[] }>();
    for (const f of frames) {
      if (f.time < from || f.time > seg.end) continue;
      const key = f.chord?.name ?? "";
      const entry = counts.get(key) ?? { n: 0, pcs: f.chord?.pitchClasses ?? [] };
      entry.n++;
      counts.set(key, entry);
    }
    const [detected, entry] = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)[0] ?? ["", { n: 0, pcs: [] }];
    const expectedPcs = pcsKey(parseChordSymbol(seg.symbol)!.notes);
    return {
      expected: seg.symbol,
      detected: detected || null,
      exact: detected === seg.symbol,
      samePitchClasses: detected !== "" && pcsKey(entry.pcs) === expectedPcs,
    };
  });
  return {
    total: results.length,
    exact: results.filter(r => r.exact).length,
    samePitchClasses: results.filter(r => r.samePitchClasses).length,
    results,
  };
}
