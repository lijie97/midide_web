import type { GuitarPosition } from "./types";

/** 标准调弦,下标 0 = 1 弦(高音 E) */
export const STANDARD_TUNING = [64, 59, 55, 50, 45, 40];

const MAX_MELODY_FRET = 15;

/** 某音高在标准调弦上所有可弹位置 */
export function guitarCandidates(midi: number, maxFret = MAX_MELODY_FRET): GuitarPosition[] {
  const out: GuitarPosition[] = [];
  for (let s = 1; s <= 6; s++) {
    const fret = midi - STANDARD_TUNING[s - 1];
    if (fret >= 0 && fret <= maxFret) out.push({ string: s, fret });
  }
  return out;
}

/** 超出指板音域的音按八度挪进来,用于谱面显示 */
function foldIntoRange(midi: number): number {
  let m = midi;
  while (m < STANDARD_TUNING[5]) m += 12;
  while (m > STANDARD_TUNING[0] + MAX_MELODY_FRET) m -= 12;
  return m;
}

/** 左手把位 = 食指所在品;一个把位覆盖 HAND_SPAN 个品 */
const HAND_SPAN = 4;
const MAX_HAND_POS = MAX_MELODY_FRET - HAND_SPAN + 1;

interface State {
  pos: GuitarPosition;
  hand: number;
}

function reachable(p: GuitarPosition, hand: number): boolean {
  return p.fret === 0 || (p.fret >= hand && p.fret < hand + HAND_SPAN);
}

function stateCost(s: State): number {
  // 高把位更难读、更难按
  return 0.1 * (s.hand - 1);
}

function transitionCost(a: State, b: State): number {
  const shift = Math.abs(a.hand - b.hand);
  return (shift > 0 ? 1.5 + 0.5 * shift : 0) + 0.15 * Math.abs(a.pos.string - b.pos.string);
}

/**
 * 单声部旋律 → 吉他弦位。
 * 状态 = (弦位, 左手把位),用 Viterbi 找总代价最小的路径:少换把、低把位、少跳弦。
 * 超出音域的音按八度移入后再排。
 */
export function assignMelodyFingering(midis: number[]): GuitarPosition[] {
  if (midis.length === 0) return [];
  const layers: State[][] = midis.map((m) => {
    const states: State[] = [];
    for (const pos of guitarCandidates(foldIntoRange(m))) {
      for (let hand = 1; hand <= MAX_HAND_POS; hand++) {
        if (reachable(pos, hand)) states.push({ pos, hand });
      }
    }
    return states;
  });

  let cost = layers[0].map(stateCost);
  const back: number[][] = [layers[0].map(() => -1)];
  for (let i = 1; i < layers.length; i++) {
    const next: number[] = [];
    const ptr: number[] = [];
    for (const cur of layers[i]) {
      let best = Infinity;
      let bestJ = 0;
      layers[i - 1].forEach((prev, j) => {
        const c = cost[j] + transitionCost(prev, cur);
        if (c < best) {
          best = c;
          bestJ = j;
        }
      });
      next.push(best + stateCost(cur));
      ptr.push(bestJ);
    }
    cost = next;
    back.push(ptr);
  }

  let k = cost.indexOf(Math.min(...cost));
  const path: GuitarPosition[] = new Array(layers.length);
  for (let i = layers.length - 1; i >= 0; i--) {
    path[i] = layers[i][k].pos;
    k = back[i][k];
  }
  return path;
}
