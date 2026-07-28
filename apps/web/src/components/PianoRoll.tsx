import { useEffect, useMemo, useRef, useState } from "react";
import type { NoteEventIR, TrackIR } from "@midide/core";
import { knownPatternNames, midiToPitchName } from "@midide/core";
import { applySourceEdits, jumpToSpan } from "../editor/editorBus";
import {
  activePatternsAtMeasure,
  addPatternToMeta,
  insertPatternSwitchAtMeasure,
  melodyNoteToRest,
  setMelodyNoteAt,
} from "../editor/sourceOps";
import { spanKey, useIde } from "../state/store";
import { useT } from "../i18n/context";

const GUTTER = 56;
const RULER = 26;
const ROW_H = 12;

export const TRACK_COLORS = [
  "#4fc3f7",
  "#ffb74d",
  "#aed581",
  "#f06292",
  "#ba68c8",
  "#4db6ac",
  "#fff176",
  "#90a4ae",
];

const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

interface NoteRect {
  x: number;
  y: number;
  w: number;
  h: number;
  event: NoteEventIR;
  track: TrackIR;
}

interface PatternMenuState {
  /** 相对 piano-roll-wrap 的定位 */
  x: number;
  y: number;
  measureIndex: number;
  selected: Set<string>;
}

interface NoteMenuState {
  x: number;
  y: number;
  span: { line: number; colStart: number; colEnd: number };
  label: string;
}

export function PianoRoll() {
  const ir = useIde((s) => s.ir);
  const playheadBeat = useIde((s) => s.playheadBeat);
  const playState = useIde((s) => s.playState);
  const selectedKey = useIde((s) => s.selectedKey);
  const seekBeat = useIde((s) => s.seekBeat);
  const setSelectedKey = useIde((s) => s.setSelectedKey);
  const mutedTrackIds = useIde((s) => s.mutedTrackIds);
  const toggleMutedTrack = useIde((s) => s.toggleMutedTrack);
  const { t: tr } = useT();

  const keysCanvasRef = useRef<HTMLCanvasElement>(null);
  const notesCanvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const rectsRef = useRef<NoteRect[]>([]);
  const [pxPerBeat, setPxPerBeat] = useState(36);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [patternMenu, setPatternMenu] = useState<PatternMenuState | null>(null);
  const [noteMenu, setNoteMenu] = useState<NoteMenuState | null>(null);

  useEffect(() => {
    if (!addMenuOpen && !patternMenu && !noteMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setAddMenuOpen(false);
      setPatternMenu(null);
      setNoteMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addMenuOpen, patternMenu, noteMenu]);

  const muted = useMemo(() => new Set(mutedTrackIds), [mutedTrackIds]);
  const visibleTracks = useMemo(
    () => ir.tracks.filter((t) => t.kind !== "metronome" && !muted.has(t.id)),
    [ir, muted],
  );

  const { minPitch, maxPitch } = useMemo(() => {
    let min = 127;
    let max = 0;
    for (const t of visibleTracks) {
      for (const e of t.events) {
        if (e.midi < min) min = e.midi;
        if (e.midi > max) max = e.midi;
      }
    }
    if (min > max) {
      min = 48;
      max = 84;
    }
    min = Math.max(0, min - (min % 12 === 0 ? 0 : min % 12));
    max = Math.min(127, max + (11 - (max % 12)));
    return { minPitch: min, maxPitch: max };
  }, [visibleTracks]);

  const activePitches = useMemo(() => {
    const set = new Set<number>();
    const eps = 1e-4;
    for (const t of visibleTracks) {
      for (const e of t.events) {
        if (
          playState !== "stopped" &&
          playheadBeat >= e.startBeat - eps &&
          playheadBeat < e.startBeat + e.durationBeats
        ) {
          set.add(e.midi);
        }
        if (e.origin && selectedKey === spanKey(e.origin)) set.add(e.midi);
      }
    }
    return set;
  }, [visibleTracks, playheadBeat, playState, selectedKey]);

  const notesWidth = Math.max(8, ir.totalBeats) * pxPerBeat + 40;
  const contentHeight = RULER + (maxPitch - minPitch + 1) * ROW_H + 8;
  const pitchY = (midi: number) => RULER + (maxPitch - midi) * ROW_H;

  // 瀑布 / 音符区
  useEffect(() => {
    const canvas = notesCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = notesWidth * dpr;
    canvas.height = contentHeight * dpr;
    canvas.style.width = `${notesWidth}px`;
    canvas.style.height = `${contentHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const beatX = (beat: number) => beat * pxPerBeat;

    ctx.fillStyle = "#101219";
    ctx.fillRect(0, 0, notesWidth, contentHeight);

    for (let p = minPitch; p <= maxPitch; p++) {
      const y = pitchY(p);
      if (BLACK_KEYS.has(p % 12)) {
        ctx.fillStyle = "#0b0d13";
        ctx.fillRect(0, y, notesWidth, ROW_H);
      }
      if (p % 12 === 0) {
        ctx.strokeStyle = "#232838";
        ctx.beginPath();
        ctx.moveTo(0, y + ROW_H);
        ctx.lineTo(notesWidth, y + ROW_H);
        ctx.stroke();
      }
    }

    // 标尺底
    ctx.fillStyle = "#161927";
    ctx.fillRect(0, 0, notesWidth, RULER);

    ctx.font = "10px monospace";
    for (let b = 0; b <= Math.ceil(ir.totalBeats); b++) {
      const x = beatX(b);
      ctx.strokeStyle = "#ffffff10";
      ctx.beginPath();
      ctx.moveTo(x, RULER);
      ctx.lineTo(x, contentHeight);
      ctx.stroke();
    }
    for (const m of ir.measures) {
      const x = beatX(m.startBeat);
      ctx.strokeStyle = "#3a4258";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, contentHeight);
      ctx.stroke();
      ctx.fillStyle = "#7c89aa";
      ctx.fillText(String(m.index), x + 4, 16);
    }

    ctx.strokeStyle = "#232838";
    ctx.beginPath();
    ctx.moveTo(0, RULER);
    ctx.lineTo(notesWidth, RULER);
    ctx.stroke();

    const rects: NoteRect[] = [];
    for (const track of visibleTracks) {
      const trackIdx = ir.tracks.indexOf(track);
      const color = TRACK_COLORS[trackIdx % TRACK_COLORS.length];
      for (const ev of track.events) {
        const x = beatX(ev.startBeat);
        const w = Math.max(3, ev.durationBeats * pxPerBeat - 1);
        const y = pitchY(ev.midi) + 1;
        const h = ROW_H - 2;
        const isSelected = ev.origin && selectedKey === spanKey(ev.origin);

        ctx.fillStyle = color;
        ctx.globalAlpha = track.kind === "melody" ? 0.95 : 0.75;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
        if (isSelected) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
          ctx.lineWidth = 1;
        }
        rects.push({ x, y, w, h, event: ev, track });
      }
    }
    rectsRef.current = rects;

    if (playheadBeat > 0 || playState !== "stopped") {
      const x = beatX(playheadBeat);
      ctx.strokeStyle = "#ff5370";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, contentHeight);
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }, [
    ir,
    visibleTracks,
    pxPerBeat,
    selectedKey,
    playheadBeat,
    playState,
    minPitch,
    maxPitch,
    notesWidth,
    contentHeight,
  ]);

  // 左侧钢琴(与瀑布纵轴对齐,横滚时 sticky 冻结)
  useEffect(() => {
    const canvas = keysCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = GUTTER * dpr;
    canvas.height = contentHeight * dpr;
    canvas.style.width = `${GUTTER}px`;
    canvas.style.height = `${contentHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawPianoKeyboard(ctx, minPitch, maxPitch, pitchY, activePitches);

    ctx.fillStyle = "#161927";
    ctx.fillRect(0, 0, GUTTER, RULER);
    ctx.strokeStyle = "#232838";
    ctx.beginPath();
    ctx.moveTo(GUTTER - 0.5, 0);
    ctx.lineTo(GUTTER - 0.5, contentHeight);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, RULER);
    ctx.lineTo(GUTTER, RULER);
    ctx.stroke();
  }, [minPitch, maxPitch, contentHeight, activePitches]);

  useEffect(() => {
    if (playState !== "playing") return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const x = GUTTER + playheadBeat * pxPerBeat;
    if (x < scroller.scrollLeft + GUTTER || x > scroller.scrollLeft + scroller.clientWidth - 80) {
      scroller.scrollLeft = Math.max(0, x - scroller.clientWidth * 0.3);
    }
  }, [playheadBeat, playState, pxPerBeat]);

  const onNotesClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (y <= RULER) {
      seekBeat(Math.max(0, x / pxPerBeat));
      return;
    }

    const hit = [...rectsRef.current]
      .reverse()
      .find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (hit?.event.origin) {
      setSelectedKey(spanKey(hit.event.origin));
      jumpToSpan(hit.event.origin);
      return;
    }

    // Ctrl+左键才画音符(休止→音符,已有音符→改音高);普通左键保持 seek
    const beat = Math.max(0, x / pxPerBeat);
    if (e.ctrlKey || e.metaKey) {
      const midi = maxPitch - Math.floor((y - RULER) / ROW_H);
      if (midi >= minPitch && midi <= maxPitch) {
        const edit = setMelodyNoteAt(useIde.getState().source, beat, midi);
        if (edit) {
          applySourceEdits([edit]);
          return;
        }
      }
    }
    seekBeat(beat);
  };

  const onNotesContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const wrapRect0 = wrapRef.current?.getBoundingClientRect();

    // 命中旋律音符:弹删除菜单(补 0),不打开伴奏菜单
    const hit = [...rectsRef.current]
      .reverse()
      .find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (hit && hit.track.kind === "melody" && hit.event.origin) {
      setNoteMenu({
        x: wrapRect0 ? e.clientX - wrapRect0.left : e.clientX,
        y: wrapRect0 ? e.clientY - wrapRect0.top : e.clientY,
        span: hit.event.origin,
        label: `${hit.event.pitchName} · ${hit.event.sourceText}`,
      });
      return;
    }

    const beat = Math.max(0, x / pxPerBeat);
    const measure =
      ir.measures.find((m) => beat >= m.startBeat && beat < m.startBeat + m.beats) ??
      ir.measures[ir.measures.length - 1];
    if (!measure) return;

    const wrapRect = wrapRef.current?.getBoundingClientRect();
    const active = activePatternsAtMeasure(useIde.getState().source, measure.index);
    setPatternMenu({
      x: wrapRect ? e.clientX - wrapRect.left : e.clientX,
      y: wrapRect ? e.clientY - wrapRect.top : e.clientY,
      measureIndex: measure.index,
      selected: new Set(active),
    });
  };

  const deleteNote = () => {
    if (!noteMenu) return;
    const edits = melodyNoteToRest(useIde.getState().source, noteMenu.span);
    if (edits.length > 0) applySourceEdits(edits);
    setNoteMenu(null);
  };

  const applyPatternSwitch = () => {
    if (!patternMenu) return;
    const edit = insertPatternSwitchAtMeasure(
      useIde.getState().source,
      patternMenu.measureIndex,
      [...patternMenu.selected],
    );
    if (edit) applySourceEdits([edit]);
    setPatternMenu(null);
  };

  const addPattern = (name: string) => {
    const edit = addPatternToMeta(useIde.getState().source, name);
    if (edit) applySourceEdits([edit]);
    setAddMenuOpen(false);
  };

  const activePatternNames = useMemo(() => {
    const set = new Set<string>();
    for (const t of ir.tracks) if (t.patternName) set.add(t.patternName);
    return set;
  }, [ir]);

  return (
    <div className="piano-roll-wrap" ref={wrapRef}>
      <div className="roll-toolbar">
        <div className="track-legend">
          {ir.tracks
            .filter((t) => t.kind !== "metronome")
            .map((t) => {
              const idx = ir.tracks.indexOf(t);
              const off = muted.has(t.id);
              return (
                <button
                  key={t.id}
                  className={`legend-chip${off ? " off" : ""}`}
                  style={{ borderColor: TRACK_COLORS[idx % TRACK_COLORS.length] }}
                  onClick={() => toggleMutedTrack(t.id)}
                  title={off ? tr("roll.show") : tr("roll.hide")}
                >
                  <span className="dot" style={{ background: TRACK_COLORS[idx % TRACK_COLORS.length] }} />
                  {t.name}
                  <span className="count">{t.events.length}</span>
                </button>
              );
            })}
          <div className="legend-add">
            <button
              className="legend-chip add"
              onClick={() => setAddMenuOpen((v) => !v)}
              title={tr("roll.addPattern")}
            >
              ＋
            </button>
            {addMenuOpen && (
              <div className="pattern-menu dropdown">
                {knownPatternNames()
                  .filter((n) => !activePatternNames.has(n))
                  .map((n) => (
                    <button key={n} className="pattern-item" onClick={() => addPattern(n)}>
                      {n}
                    </button>
                  ))}
              </div>
            )}
          </div>
        </div>
        <div className="zoom-controls">
          <button onClick={() => setPxPerBeat((z) => Math.max(12, z - 8))}>−</button>
          <span>{tr("roll.pxPerBeat", { n: pxPerBeat })}</span>
          <button onClick={() => setPxPerBeat((z) => Math.min(120, z + 8))}>+</button>
        </div>
      </div>
      <div className="roll-scroll" ref={scrollRef}>
        <div className="roll-content" style={{ width: GUTTER + notesWidth, height: contentHeight }}>
          <div className="roll-keys-col">
            <canvas ref={keysCanvasRef} />
          </div>
          <canvas ref={notesCanvasRef} onClick={onNotesClick} onContextMenu={onNotesContextMenu} />
        </div>
      </div>
      {(addMenuOpen || patternMenu || noteMenu) && (
        <div
          className="menu-backdrop"
          onClick={() => {
            setAddMenuOpen(false);
            setPatternMenu(null);
            setNoteMenu(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setAddMenuOpen(false);
            setPatternMenu(null);
            setNoteMenu(null);
          }}
        />
      )}
      {noteMenu && (
        <div className="pattern-menu context" style={{ left: noteMenu.x, top: noteMenu.y }}>
          <div className="pattern-menu-title">{noteMenu.label}</div>
          <button className="pattern-item danger" onClick={deleteNote}>
            {tr("roll.deleteNote")}
          </button>
        </div>
      )}
      {patternMenu && (
        <div
          className="pattern-menu context"
          style={{ left: patternMenu.x, top: patternMenu.y }}
        >
          <div className="pattern-menu-title">
            {tr("roll.switchAt", { m: patternMenu.measureIndex })}
          </div>
          <div className="pattern-menu-list">
            {knownPatternNames().map((n) => (
              <label key={n} className="pattern-check">
                <input
                  type="checkbox"
                  checked={patternMenu.selected.has(n)}
                  onChange={(e) => {
                    const next = new Set(patternMenu.selected);
                    if (e.target.checked) next.add(n);
                    else next.delete(n);
                    setPatternMenu({ ...patternMenu, selected: next });
                  }}
                />
                {n}
              </label>
            ))}
          </div>
          <div className="pattern-menu-actions">
            <button onClick={() => setPatternMenu(null)}>{tr("roll.cancel")}</button>
            <button
              className="primary"
              disabled={patternMenu.selected.size === 0}
              onClick={applyPatternSwitch}
            >
              {tr("roll.apply")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function drawPianoKeyboard(
  ctx: CanvasRenderingContext2D,
  minPitch: number,
  maxPitch: number,
  pitchY: (midi: number) => number,
  active: Set<number>,
) {
  const blackW = GUTTER * 0.58;
  const keyTop = RULER;
  const keyBottom = pitchY(minPitch) + ROW_H;
  const whiteX = blackW; // 黑键末端以右 = 白键露出区(琴键前端)

  // 白键底
  ctx.fillStyle = "#e8eaf0";
  ctx.fillRect(0, keyTop, GUTTER - 1, keyBottom - keyTop);

  // 点亮白键:本行 + 邻接黑键行白区的半格(真琴黑键压在两白键缝上)
  for (let p = maxPitch; p >= minPitch; p--) {
    if (BLACK_KEYS.has(p % 12) || !active.has(p)) continue;
    const y = pitchY(p);
    ctx.fillStyle = "#82aaff";
    ctx.fillRect(0, y, GUTTER - 1, ROW_H);
    if (p + 1 <= maxPitch && BLACK_KEYS.has((p + 1) % 12)) {
      const by = pitchY(p + 1);
      ctx.fillRect(whiteX, by + ROW_H / 2, GUTTER - 1 - whiteX, ROW_H / 2);
    }
    if (p - 1 >= minPitch && BLACK_KEYS.has((p - 1) % 12)) {
      const by = pitchY(p - 1);
      ctx.fillRect(whiteX, by, GUTTER - 1 - whiteX, ROW_H / 2);
    }
  }

  // 白键缝:只画在「两白键交界」
  // - E|F、B|C: 全程一条线
  // - 夹黑键的(C|D 等): 只在黑键前方白区画中缝,黑键行上下边不画线
  ctx.strokeStyle = "#9aa3b5";
  ctx.lineWidth = 1;
  for (let p = minPitch; p < maxPitch; p++) {
    const lower = p;
    const upper = p + 1;
    const lowerBlack = BLACK_KEYS.has(lower % 12);
    const upperBlack = BLACK_KEYS.has(upper % 12);
    if (lowerBlack || upperBlack) continue; // E-F / B-C 以外的行界不是白键缝
    const y = pitchY(lower); // 两白键交界
    ctx.beginPath();
    ctx.moveTo(0.5, y + 0.5);
    ctx.lineTo(GUTTER - 1.5, y + 0.5);
    ctx.stroke();
  }
  for (let p = maxPitch; p >= minPitch; p--) {
    if (!BLACK_KEYS.has(p % 12)) continue;
    const mid = pitchY(p) + ROW_H / 2;
    ctx.beginPath();
    ctx.moveTo(whiteX, mid + 0.5);
    ctx.lineTo(GUTTER - 1.5, mid + 0.5);
    ctx.stroke();
  }

  // 外框
  ctx.strokeRect(0.5, keyTop + 0.5, GUTTER - 2, keyBottom - keyTop - 1);

  // 黑键叠在左侧
  for (let p = maxPitch; p >= minPitch; p--) {
    if (!BLACK_KEYS.has(p % 12)) continue;
    const y = pitchY(p);
    const lit = active.has(p);
    ctx.fillStyle = lit ? "#5c7cfa" : "#2a2e3a";
    ctx.fillRect(0, y, blackW, ROW_H);
    ctx.strokeStyle = lit ? "#82aaff" : "#0b0d13";
    ctx.strokeRect(0.5, y + 0.5, blackW - 1, ROW_H - 1);
  }

  // C 音名(写在白键前端,避开黑键)
  for (let p = maxPitch; p >= minPitch; p--) {
    if (p % 12 !== 0) continue;
    const y = pitchY(p);
    const lit = active.has(p);
    ctx.fillStyle = lit ? "#0b0d13" : "#3a4258";
    ctx.font = "9px monospace";
    ctx.fillText(midiToPitchName(p), whiteX + 3, y + ROW_H - 2);
  }
}
