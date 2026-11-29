function hash32(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 按“种子 + 键”取随机数:同样的键永远得到同样的结果,与调用顺序无关 */
export class Dice {
  constructor(private readonly seed: number) {}
  /** [0, 1) */
  unit(key: string): number {
    return hash32(`${this.seed}|${key}`) / 4294967296;
  }
  /** [-1, 1],靠近 0 的概率更大 */
  bell(key: string): number {
    return (this.unit(key + "a") + this.unit(key + "b") + this.unit(key + "c")) / 1.5 - 1;
  }
  /** 从列表里按键选一项 */
  pick<T>(key: string, items: readonly T[]): T {
    return items[Math.floor(this.unit(key) * items.length)];
  }
  /** 随拍子缓慢变化的 [-1, 1] 曲线,每 period 拍一个控制点 */
  drift(key: string, beat: number, period = 2): number {
    const x = beat / period;
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    const a = this.unit(`${key}#${i}`) * 2 - 1;
    const b = this.unit(`${key}#${i + 1}`) * 2 - 1;
    return a + (b - a) * s;
  }
}
