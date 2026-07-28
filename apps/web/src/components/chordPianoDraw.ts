import { parseChordSymbol } from "@midide/core";

/** 硬编码色,canvas 像素,避开 Dark Reader */
const C = {
  panelBg: "#0b0d13",
  panelStroke: "#ffffff",
  white: "#e8eaf0",
  whiteStroke: "#9aa3b5",
  black: "#1a1d28",
  blackStroke: "#000000",
  dot: "#ff2d2d",
  dotRing: "#ffffff",
} as const;

const BLACK_PC = new Set([1, 3, 6, 8, 10]);

/** 白键固定像素宽;窗口随音域白键数撑开 */
export const PIANO_WHITE_KEY_W = 11;
export const PIANO_WIDGET_H = 24;
const PANEL_PAD = 2;
/** 转位时,越界侧再多留的半音数 */
const VOICING_EXTRA = 2;

/** 固定八度(C–B) / 原始转位(实按音居中) */
export type PianoFingeringMode = "fixed" | "voicing";

/** 钢琴预览抽象:两种模式都归一成「音域 + 点亮 + 边缘渐隐」 */
export interface PianoFingeringView {
  rangeStart: number;
  rangeEnd: number;
  /** 精确 MIDI 点亮(转位模式) */
  litMidi: Set<number>;
  /** 音级点亮(固定模式) */
  litPcs: Set<number>;
  matchPitchClass: boolean;
  /** 左缘渐隐(转位对齐 C–C 后一般为 false) */
  fadeLeft: boolean;
  /** 右缘渐隐 */
  fadeRight: boolean;
}

export function chordLitPitchClasses(symbol: string): Set<number> {
  return resolvePianoFingering(symbol, "fixed").litPcs;
}

/** 把和弦符号解析成可绘制的钢琴预览模型 */
export function resolvePianoFingering(
  symbol: string,
  mode: PianoFingeringMode,
): PianoFingeringView {
  const emptyFixed: PianoFingeringView = {
    rangeStart: 60,
    rangeEnd: 71,
    litMidi: new Set(),
    litPcs: new Set(),
    matchPitchClass: true,
    fadeLeft: false,
    fadeRight: false,
  };

  if (!symbol || symbol.toUpperCase() === "O") return emptyFixed;
  const parsed = parseChordSymbol(symbol);
  if (!parsed || parsed.notes.length === 0) return emptyFixed;

  if (mode === "fixed") {
    return {
      rangeStart: 60,
      rangeEnd: 71,
      litMidi: new Set(),
      litPcs: new Set(parsed.notes.map((m) => ((m % 12) + 12) % 12)),
      matchPitchClass: true,
      fadeLeft: false,
      fadeRight: false,
    };
  }

  // 原始转位 vs 固定:
  // - 固定:死窗口 C–B,按音级亮
  // - 转位:保留实按音高;先选一节完整 C–B 做认键锚点,
  //   窗口再向左右只伸出「多出来的那几个音」(Am7 左多 A, G 右多 CD),
  //   伸出去的那侧做透明渐隐
  const notes = [...parsed.notes].sort((a, b) => a - b);
  const minN = notes[0];
  const maxN = notes[notes.length - 1];
  const cLow = Math.floor(minN / 12) * 12;
  const cHigh = Math.floor(maxN / 12) * 12;

  let anchorC = cLow;
  let bestHit = -1;
  for (let c = cLow; c <= cHigh; c += 12) {
    const b = c + 11;
    let hit = 0;
    for (const n of notes) if (n >= c && n <= b) hit++;
    if (hit > bestHit) {
      bestHit = hit;
      anchorC = c;
    }
  }
  const anchorB = anchorC + 11;

  let start = Math.min(minN, anchorC);
  let end = Math.max(maxN, anchorB);
  // 越界那侧再多俩半音,呼吸感;键宽固定,窗口跟着撑开
  if (start < anchorC) start -= VOICING_EXTRA;
  if (end > anchorB) end += VOICING_EXTRA;

  const pc = (m: number) => ((m % 12) + 12) % 12;

  return {
    rangeStart: start,
    rangeEnd: end,
    litMidi: new Set(notes),
    litPcs: new Set(),
    matchPitchClass: false,
    fadeLeft: pc(start) !== 0,
    fadeRight: pc(end) !== 11,
  };
}

function countWhiteKeys(rangeStart: number, rangeEnd: number): number {
  let n = 0;
  for (let m = rangeStart; m <= rangeEnd; m++) {
    if (!BLACK_PC.has(((m % 12) + 12) % 12)) n++;
  }
  return n;
}

/** 按固定白键宽计算徽章尺寸(音域越宽窗口越宽) */
export function pianoWidgetSize(view: PianoFingeringView): { w: number; h: number } {
  const whites = Math.max(1, countWhiteKeys(view.rangeStart, view.rangeEnd));
  return {
    w: PANEL_PAD * 2 + whites * PIANO_WHITE_KEY_W,
    h: PIANO_WIDGET_H,
  };
}

function isLit(view: PianoFingeringView, midi: number): boolean {
  if (view.matchPitchClass) return view.litPcs.has(((midi % 12) + 12) % 12);
  return view.litMidi.has(midi);
}

/**
 * 小钢琴徽章。白键宽固定,w/h 由 pianoWidgetSize(view) 决定。
 * fixed: C4–B4;voicing: 锚一节 C–B,越界侧多伸并渐隐。
 */
export function drawChordPianoWidget(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  view: PianoFingeringView,
) {
  const { w, h } = pianoWidgetSize(view);
  const r = 3;
  const pad = PANEL_PAD;

  ctx.save();
  ctx.fillStyle = C.panelBg;
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.strokeStyle = C.panelStroke;
  ctx.lineWidth = 1.25;
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.stroke();

  const innerX = x + pad;
  const innerY = y + pad;
  const innerH = h - pad * 2;
  if (innerH < 4) {
    ctx.restore();
    return;
  }

  const start = view.rangeStart;
  const end = view.rangeEnd;
  const whites: number[] = [];
  for (let m = start; m <= end; m++) {
    if (!BLACK_PC.has(((m % 12) + 12) % 12)) whites.push(m);
  }
  if (whites.length === 0) {
    ctx.restore();
    return;
  }

  const whiteW = PIANO_WHITE_KEY_W;
  const innerW = whites.length * whiteW;

  // 键面画到复用离屏,再做左右透明渐隐后贴回
  const ow = Math.max(1, Math.ceil(innerW));
  const oh = Math.max(1, Math.ceil(innerH));
  const { canvas: off, ctx: octx } = getOffscreen(ow, oh);
  octx.clearRect(0, 0, ow, oh);

  for (let i = 0; i < whites.length; i++) {
    const kx = i * whiteW;
    octx.fillStyle = C.white;
    octx.strokeStyle = C.whiteStroke;
    octx.lineWidth = 1;
    roundRectPath(octx, kx + 0.5, 0.5, whiteW - 1, innerH - 1, 1.5);
    octx.fill();
    octx.stroke();
  }

  const blackH = innerH * 0.55;
  const blackW = whiteW * 0.55;
  for (let m = start; m <= end; m++) {
    if (!BLACK_PC.has(((m % 12) + 12) % 12)) continue;
    const prevWhiteIdx = whites.findIndex((ww) => ww > m) - 1;
    if (prevWhiteIdx < 0) continue;
    const kx = (prevWhiteIdx + 1) * whiteW - blackW / 2;
    octx.fillStyle = C.black;
    octx.strokeStyle = C.blackStroke;
    octx.lineWidth = 1;
    roundRectPath(octx, kx, 0, blackW, blackH, 1.5);
    octx.fill();
    octx.stroke();
  }

  for (let i = 0; i < whites.length; i++) {
    const m = whites[i];
    if (!isLit(view, m)) continue;
    const cx = i * whiteW + whiteW / 2;
    const cy = innerH * 0.72;
    drawRedDot(octx, cx, cy, Math.max(2.5, whiteW * 0.28));
  }
  for (let m = start; m <= end; m++) {
    if (!BLACK_PC.has(((m % 12) + 12) % 12) || !isLit(view, m)) continue;
    const prevWhiteIdx = whites.findIndex((ww) => ww > m) - 1;
    if (prevWhiteIdx < 0) continue;
    const kx = (prevWhiteIdx + 1) * whiteW - blackW / 2;
    drawRedDot(octx, kx + blackW / 2, blackH * 0.55, Math.max(2.2, blackW * 0.35));
  }

  if (view.fadeLeft || view.fadeRight) {
    octx.save();
    octx.globalCompositeOperation = "destination-out";
    const fadeW = Math.max(whiteW * 1.6, innerW * 0.18);
    if (view.fadeLeft) {
      const g = octx.createLinearGradient(0, 0, fadeW, 0);
      g.addColorStop(0, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      octx.fillStyle = g;
      octx.fillRect(0, 0, fadeW, innerH);
    }
    if (view.fadeRight) {
      const g = octx.createLinearGradient(innerW - fadeW, 0, innerW, 0);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,1)");
      octx.fillStyle = g;
      octx.fillRect(innerW - fadeW, 0, fadeW, innerH);
    }
    octx.restore();
  }

  ctx.drawImage(off, 0, 0, ow, oh, innerX, innerY, innerW, innerH);
  ctx.restore();
}

let _off: HTMLCanvasElement | null = null;
let _offCtx: CanvasRenderingContext2D | null = null;

function getOffscreen(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  if (!_off) _off = document.createElement("canvas");
  if (_off.width < w) _off.width = w;
  if (_off.height < h) _off.height = h;
  if (!_offCtx) _offCtx = _off.getContext("2d");
  if (!_offCtx) throw new Error("2d context unavailable");
  return { canvas: _off, ctx: _offCtx };
}

function drawRedDot(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 0.8, 0, Math.PI * 2);
  ctx.fillStyle = C.dotRing;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = C.dot;
  ctx.fill();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}
