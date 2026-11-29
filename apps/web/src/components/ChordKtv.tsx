import { useEffect, useRef, useState } from "react";
import { romanChordName, type AnnotationIR, type ChordEventIR, type ScoreIR } from "@midide/core";
import { jumpToSpan } from "../editor/editorBus";
import { spanKey, useIde } from "../state/store";
import { useT } from "../i18n/context";
import {
  drawChordPianoWidget,
  pianoWidgetSize,
  resolvePianoFingering,
  type PianoFingeringMode,
} from "./chordPianoDraw";

const PX_PER_BEAT = 52;
const CHORD_AREA_RATIO = 0.42;
const CHORD_AREA_MIN = 150;

interface ChordHit {
  chord: ChordEventIR;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function ChordKtv() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hitsRef = useRef<ChordHit[]>([]);
  const layoutRef = useRef({ chordW: 0, cssH: 0 });
  const playheadRef = useRef(0);
  const irRef = useRef<ScoreIR | null>(null);
  const selectedKeyRef = useRef<string | null>(null);
  const tRef = useRef<(key: string, vars?: Record<string, string | number>) => string>(() => "");
  const pianoModeRef = useRef<PianoFingeringMode>("fixed");
  const rafRef = useRef(0);
  const [pianoMode, setPianoMode] = useState<PianoFingeringMode>("fixed");

  const ir = useIde((s) => s.ir);
  const playheadBeat = useIde((s) => s.playheadBeat);
  const selectedKey = useIde((s) => s.selectedKey);
  const seekBeat = useIde((s) => s.seekBeat);
  const setSelectedKey = useIde((s) => s.setSelectedKey);
  const { t } = useT();

  playheadRef.current = playheadBeat;
  irRef.current = ir;
  selectedKeyRef.current = selectedKey;
  tRef.current = t;
  pianoModeRef.current = pianoMode;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const draw = () => {
      const score = irRef.current;
      if (!score) return;
      const playhead = playheadRef.current;
      const tr = tRef.current;

      const cssW = wrap.clientWidth;
      const cssH = wrap.clientHeight;
      if (cssW < 8 || cssH < 8) return;

      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const chordW = Math.max(CHORD_AREA_MIN, Math.floor(cssW * CHORD_AREA_RATIO));
      layoutRef.current = { chordW, cssH };
      const annX = chordW;
      const annW = cssW - chordW;
      const centerY = cssH / 2;
      const beatY = (beat: number) => centerY - (beat - playhead) * PX_PER_BEAT;

      ctx.fillStyle = "#101219";
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.fillStyle = "#0c0e14";
      ctx.fillRect(0, 0, chordW, cssH);
      ctx.fillStyle = "#141722";
      ctx.fillRect(annX, 0, annW, cssH);

      ctx.strokeStyle = "#232838";
      ctx.beginPath();
      ctx.moveTo(chordW + 0.5, 0);
      ctx.lineTo(chordW + 0.5, cssH);
      ctx.stroke();

      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(10, centerY);
      ctx.lineTo(cssW - 10, centerY);
      ctx.stroke();
      ctx.lineWidth = 1;

      const beatsPerMeasure =
        (score.meta.timeSignature.numerator * 4) / score.meta.timeSignature.denominator;
      const measure = Math.floor(playhead / beatsPerMeasure) + 1;
      const beatInMeasure = playhead % beatsPerMeasure;

      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(10, 8, 168, 28);
      ctx.fillStyle = "#e8eaf0";
      ctx.font = "bold 13px 'Microsoft YaHei', sans-serif";
      ctx.fillText(tr("ktv.measureBeat", { m: measure, b: beatInMeasure.toFixed(1) }), 18, 27);

      const firstM = Math.max(1, Math.floor((playhead - cssH / PX_PER_BEAT) / beatsPerMeasure));
      const lastM = Math.ceil((playhead + cssH / PX_PER_BEAT) / beatsPerMeasure) + 1;
      for (let m = firstM; m <= lastM; m++) {
        const y = beatY((m - 1) * beatsPerMeasure);
        if (y < -20 || y > cssH + 20) continue;
        ctx.strokeStyle = "rgba(100,100,110,0.45)";
        ctx.beginPath();
        ctx.moveTo(24, y);
        ctx.lineTo(chordW - 24, y);
        ctx.stroke();
        ctx.fillStyle = "#7c89aa";
        ctx.font = "11px sans-serif";
        ctx.fillText(tr("ktv.measure", { m }), 8, y - 4);
      }

      let currentIdx = -1;
      for (let i = 0; i < score.chords.length; i++) {
        const c = score.chords[i];
        if (playhead + 1e-6 >= c.startBeat && playhead < c.startBeat + c.durationBeats) {
          currentIdx = i;
          break;
        }
      }
      if (
        currentIdx < 0 &&
        score.chords.length &&
        playhead >= score.chords[score.chords.length - 1].startBeat
      ) {
        currentIdx = score.chords.length - 1;
      }

      const hits: ChordHit[] = [];
      const margin = 16;
      const boxW = Math.max(40, chordW - margin * 2);

      for (let i = 0; i < score.chords.length; i++) {
        const c = score.chords[i];
        const startY = beatY(c.startBeat);
        const endY = beatY(c.startBeat + c.durationBeats);
        const top = Math.min(startY, endY);
        const bottom = Math.max(startY, endY);
        const height = Math.max(18, bottom - top);
        if (bottom < 0 || top > cssH) continue;

        const selected =
          !!c.origin && selectedKeyRef.current === spanKey(c.origin);
        const highlight = i === currentIdx || selected;
        const isRest = c.symbol.toUpperCase() === "O";
        const label = isRest ? "∅" : c.symbol;

        ctx.fillStyle = highlight ? "rgba(120,90,20,0.65)" : "rgba(40,40,50,0.55)";
        ctx.strokeStyle = selected
          ? "rgba(125,211,168,0.95)"
          : highlight
            ? "rgba(255,215,120,0.9)"
            : "rgba(90,90,100,0.5)";
        ctx.lineWidth = highlight ? 2.5 : 1;
        roundRect(ctx, margin, top, boxW, height, 8);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = 1;

        if (height > 56) {
          ctx.fillStyle = "#b0b0b0";
          ctx.font = "11px sans-serif";
          ctx.fillText(
            tr("ktv.chordInfo", { m: c.measureIndex, d: c.durationBeats.toFixed(1) }),
            margin + 8,
            top + 18,
          );
        }

        const fontSize = highlight ? 26 : 18;
        const roman = isRest ? null : romanChordName(c.symbol, score.meta.key);
        const romanSize = highlight ? 14 : 12;
        const romanLead = Math.round(fontSize * 0.92) + 2;
        const labelRight = margin + boxW - 12;
        let labelY = isRest ? top + height / 2 + fontSize * 0.35 : top + height / 2 - 6;

        ctx.font = `bold ${fontSize}px 'Segoe UI', 'Microsoft YaHei', sans-serif`;
        const tw = ctx.measureText(label).width;
        const labelX = labelRight - tw;

        if (roman && height >= 36) {
          // 小节信息在 top+18;级数贴在音名和弦正上方,避免两行叠在一起
          const minRomanY = height > 56 ? top + 30 : top + romanSize;
          if (labelY - romanLead < minRomanY) labelY = minRomanY + romanLead;
          if (labelY > bottom - 18) labelY = Math.max(top + height / 2 - 6, bottom - 18);
          const romanY = labelY - romanLead;
          if (romanY >= top + romanSize * 0.7) {
            ctx.font = `600 ${romanSize}px 'Segoe UI', 'Times New Roman', serif`;
            const rw = ctx.measureText(roman).width;
            ctx.fillStyle = highlight ? "#ffe3a0" : "#e2c27a";
            ctx.fillText(roman, labelRight - rw, romanY);
          }
        }

        ctx.fillStyle = highlight ? "#ffd378" : isRest ? "#888" : "#96c8ff";
        ctx.font = `bold ${fontSize}px 'Segoe UI', 'Microsoft YaHei', sans-serif`;
        ctx.fillText(label, labelX, labelY);

        // 和弦号下方偏右:小钢琴 + 红点(键宽固定,窗口随音域撑开)
        if (!isRest && height >= 36) {
          const view = resolvePianoFingering(c.symbol, pianoModeRef.current);
          const { w: pianoW, h: pianoH } = pianoWidgetSize(view);
          const pianoX = Math.max(margin + 6, Math.min(labelRight - pianoW, margin + boxW - pianoW - 6));
          let pianoY = labelY + 8;
          if (pianoY + pianoH > bottom - 3) pianoY = Math.max(top + 3, bottom - pianoH - 3);
          drawChordPianoWidget(ctx, pianoX, pianoY, view);
        }

        hits.push({ chord: c, x: margin, y: top, w: boxW, h: height });
      }
      hitsRef.current = hits;

      drawAnnotationsScrolling(ctx, score.annotations, playhead, annX, annW, cssH, tr);
    };

    const tick = () => {
      draw();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);

    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
    };
  }, []);

  const onPointer = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const score = irRef.current;
    if (!score) return;

    const hit = [...hitsRef.current]
      .reverse()
      .find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
    if (hit?.chord.origin) {
      setSelectedKey(spanKey(hit.chord.origin));
      jumpToSpan(hit.chord.origin);
    }

    const { cssH } = layoutRef.current;
    if (cssH > 0) {
      const centerY = cssH / 2;
      const beat = playheadRef.current + (centerY - y) / PX_PER_BEAT;
      seekBeat(Math.max(0, Math.min(score.totalBeats, beat)));
    }
  };

  return (
    <div className="chord-ktv">
      <div className="ktv-scroll" ref={wrapRef}>
        <div className="ktv-chrome">
          <div className="ktv-piano-modes" title={t("ktv.pianoModeHint")}>
            <button
              type="button"
              className={pianoMode === "fixed" ? "active" : ""}
              onClick={() => setPianoMode("fixed")}
            >
              {t("ktv.pianoModeFixed")}
            </button>
            <button
              type="button"
              className={pianoMode === "voicing" ? "active" : ""}
              onClick={() => setPianoMode("voicing")}
            >
              {t("ktv.pianoModeVoicing")}
            </button>
          </div>
          <div className="ktv-title">{t("panels.ktv")}</div>
        </div>
        <canvas ref={canvasRef} onClick={onPointer} data-darkreader-ignore />
      </div>
    </div>
  );
}

/** 右侧注释:固定高度气泡,只按时间切换(不跟左侧时值拉伸) */
const ANN_BUBBLE_H = 72;
const ANN_BUBBLE_GAP = 14;

function drawAnnotationsScrolling(
  ctx: CanvasRenderingContext2D,
  annotations: AnnotationIR[],
  playheadBeat: number,
  annX: number,
  annW: number,
  cssH: number,
  t: (key: string, vars?: Record<string, string | number>) => string,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(annX, 0, annW, cssH);
  ctx.clip();

  ctx.fillStyle = "#c8c8d0";
  ctx.font = "bold 13px 'Microsoft YaHei', sans-serif";
  ctx.fillText(t("ktv.annotations"), annX + 16, 22);

  if (annotations.length === 0) {
    ctx.fillStyle = "#5a6578";
    ctx.font = "13px sans-serif";
    ctx.fillText(t("ktv.noAnnotations"), annX + 16, 48);
    ctx.restore();
    return;
  }

  // 到点切换:落在 [start, start+duration) 内的那条
  let currentIdx = 0;
  for (let i = 0; i < annotations.length; i++) {
    const a = annotations[i];
    if (playheadBeat + 1e-6 >= a.startBeat && playheadBeat < a.startBeat + a.durationBeats) {
      currentIdx = i;
      break;
    }
    if (playheadBeat >= a.startBeat) currentIdx = i;
  }

  // 当前居中,上下各露一条(固定高度,拼贴滚动感靠切换)
  const indices: number[] = [];
  if (currentIdx > 0) indices.push(currentIdx - 1);
  indices.push(currentIdx);
  if (currentIdx + 1 < annotations.length) indices.push(currentIdx + 1);

  const bubbleW = Math.max(120, annW - 28);
  const x = annX + (annW - bubbleW) / 2;
  const centerY = cssH / 2;
  const curPos = indices.indexOf(currentIdx);

  for (let pos = 0; pos < indices.length; pos++) {
    const i = indices[pos];
    const ann = annotations[i];
    const isCurrent = i === currentIdx;
    const h = isCurrent ? ANN_BUBBLE_H + 10 : ANN_BUBBLE_H;
    const offset = pos - curPos;
    const top = centerY + offset * (ANN_BUBBLE_H + ANN_BUBBLE_GAP) - h / 2;
    if (top + h < 36 || top > cssH - 8) continue;

    ctx.fillStyle = isCurrent ? "rgba(255,210,90,0.92)" : "rgba(70,74,90,0.48)";
    ctx.strokeStyle = isCurrent ? "rgba(255,215,120,0.95)" : "rgba(90,90,100,0.4)";
    ctx.lineWidth = isCurrent ? 2 : 1;
    roundRect(ctx, x, top, bubbleW, h, 12);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1;

    const text = ann.text || t("ktv.emptyAnnotation");
    const fontSize = isCurrent ? 16 : 13;
    const lineHeight = isCurrent ? 22 : 18;
    ctx.fillStyle = isCurrent ? "#1c1c1c" : "#e6e6e6";
    ctx.font = `bold ${fontSize}px 'Microsoft YaHei', sans-serif`;

    const lines = wrapTextLines(ctx, text, bubbleW - 28, isCurrent ? 3 : 2);
    const blockH = lines.length * lineHeight;
    const textTop = top + (h - blockH) / 2 + fontSize * 0.85;
    const cx = x + bubbleW / 2;
    ctx.textAlign = "center";
    for (let li = 0; li < lines.length; li++) {
      ctx.fillText(lines[li], cx, textTop + li * lineHeight);
    }
    ctx.textAlign = "start";
  }

  ctx.restore();
}

function roundRect(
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

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const ch of text) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) {
        // 末行截断加省略
        const last = lines[lines.length - 1];
        let cut = last;
        while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxW) cut = cut.slice(0, -1);
        lines[lines.length - 1] = `${cut}…`;
        return lines;
      }
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}
