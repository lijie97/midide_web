import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ScoreIR, SourceSpan } from "@midide/core";
import { useMidiInput } from "../midi/useMidiInput";
import { webMidi, type MidiLiveEvent } from "../midi/webMidi";
import { midiToNoteLabel, whistleMic } from "../audio/whistlePitch";
import { newChordProjectSource } from "../midi/exportMidide";
import { ensureAudioNonBlocking, playMetronomeClick } from "../midi/metronomeClick";
import { playback } from "../audio/playback";
import { downloadBlob } from "../utils/download";
import { useIde } from "../state/store";
import { applySourceEdits, jumpToSpan } from "../editor/editorBus";
import {
  appendEmptyMeasuresRow,
  clearAllChords,
  clearChordAtBeat,
  setChordAtBeat,
  snapMidiToKey,
  writeMelodyMeasure,
  type RecordedNote,
} from "../editor/sourceOps";
import { useT } from "../i18n/context";
import { MidiConnectBar } from "./MidiConnectBar";

type Mode = "metronome" | "free";
type TrackTarget = "chord" | "melody";
type MelodySource = "midi" | "whistle";

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "B", "F#", "F", "Bb", "Eb", "Ab", "Db", "Gb"];
const DEFAULT_ROWS = 8;
const EPS = 1e-3;

/**
 * 录制会话偏好。谱面数据不在这里:grid 直连当前 .midide 文本,
 * 每次写格都是一次可撤销的文本编辑,调号/速度/拍号从 IR 元数据实时读取。
 */
type Session = {
  mode: Mode;
  freeHoldSec: number;
  barsPerRow: number;
  /** 每次捕获推进几格(镜像 python 版 write_cells) */
  advanceCells: number;
};

type CellInfo = {
  symbol: string;
  /** 和弦记号正好落在此拍(可编辑/可跳转);false = 延续中的和弦(淡显) */
  isStart: boolean;
  origin?: SourceSpan;
};

function beatsPerBarOf(ir: ScoreIR): number {
  const ts = ir.meta.timeSignature;
  return Math.max(1, Math.round((ts.numerator * 4) / ts.denominator));
}

function cellCountOf(ir: ScoreIR): number {
  return Math.max(beatsPerBarOf(ir), Math.ceil(ir.totalBeats - EPS));
}

/**
 * 该拍是否已被同名和弦覆盖到可省写的程度:
 * 仅当同名和弦在「同一小节内」延续时省写;跨到新小节要重新写记号,
 * 否则延续淡显只画到小节末,后面的小节看起来就像没录上。
 */
function sameChordCoversBeat(ir: ScoreIR, beat: number, symbol: string): boolean {
  const bpb = beatsPerBarOf(ir);
  for (const c of ir.chords) {
    if (c.startBeat - EPS <= beat && beat < c.startBeat + c.durationBeats - EPS) {
      return (
        c.symbol === symbol &&
        Math.floor(c.startBeat / bpb + EPS) === Math.floor(beat / bpb + EPS)
      );
    }
  }
  return false;
}

type Props = {
  /** False when another panel tab is shown (component stays mounted). */
  active?: boolean;
};

export function ChordRecorder({ active = true }: Props) {
  const { t } = useT();
  const createFile = useIde((s) => s.createFile);
  const ir = useIde((s) => s.ir);
  const activeId = useIde((s) => s.activeId);
  const fileName = useIde((s) => s.files.find((f) => f.id === s.activeId)?.name ?? "");
  const {
    status,
    ports,
    selectedId,
    noteState,
    error,
    browser,
    bridgeHello,
    bridgeConnected,
    connect,
    selectPort,
    setKey,
  } = useMidiInput();

  const [session, setSession] = useState<Session | null>(null);
  const [track, setTrack] = useState<TrackTarget>("chord");
  const [selected, setSelected] = useState(0);
  const [editing, setEditing] = useState<{ idx: number; value: string } | null>(null);
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [waitingFirst, setWaitingFirst] = useState(false);
  const [beatInBar, setBeatInBar] = useState(0);
  const [statusText, setStatusText] = useState("");
  const [draft, setDraft] = useState({
    title: "未命名",
    key: "C",
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    barsPerRow: 4,
    mode: "free" as Mode,
    freeHoldSec: 0.5,
  });

  const recordingRef = useRef(false);
  const pausedRef = useRef(false);
  const waitingRef = useRef(false);
  const selectedRef = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  const trackRef = useRef<TrackTarget>("chord");
  const freeStable = useRef<{ name: string | null; since: number; written: boolean }>({
    name: null,
    since: 0,
    written: false,
  });
  const liveChordRef = useRef<string | null>(null);
  /** 节拍器节拍钟:t0 为第 0 拍时刻,暂停时冻结 */
  const metroClock = useRef({
    t0: 0,
    lastFrame: 0,
    lastBeat: -1,
    startCell: 0,
    lastChord: null as string | null,
  });
  const metroRaf = useRef(0);
  const freeRaf = useRef(0);

  useEffect(() => {
    recordingRef.current = recording;
    pausedRef.current = paused;
    waitingRef.current = waitingFirst;
    selectedRef.current = selected;
    sessionRef.current = session;
    trackRef.current = track;
  }, [recording, paused, waitingFirst, selected, session, track]);

  // 拍格布局与内容全部从 IR 推导:文本是唯一事实,手改左边、grid 跟着变
  const beatsPerBar = beatsPerBarOf(ir);
  const totalCells = cellCountOf(ir);
  const cells = useMemo<CellInfo[]>(() => {
    const arr: CellInfo[] = Array.from({ length: totalCells }, () => ({
      symbol: "",
      isStart: false,
    }));
    const bpb = beatsPerBarOf(ir);
    for (const c of ir.chords) {
      // 延续淡显只画到本小节末,否则一个和弦会铺满整张表
      const measureEnd = (Math.floor(c.startBeat / bpb + EPS) + 1) * bpb;
      const end = Math.min(totalCells, Math.ceil(c.startBeat + c.durationBeats - EPS), measureEnd);
      for (let b = Math.max(0, Math.floor(c.startBeat + EPS)); b < end; b++) {
        arr[b] = { symbol: c.symbol, isStart: false, origin: c.origin };
      }
      const start = Math.round(c.startBeat);
      if (Math.abs(c.startBeat - start) < EPS && start >= 0 && start < totalCells) {
        arr[start] = { symbol: c.symbol, isStart: true, origin: c.origin };
      }
    }
    return arr;
  }, [ir, totalCells]);

  // 文件被删/换到更短的文件时收敛选中格
  useEffect(() => {
    if (selected >= totalCells) {
      setSelected(Math.max(0, totalCells - 1));
    }
  }, [selected, totalCells]);

  // 会话中跟随当前文件的调号做和弦识别
  const irKey = ir.meta.key;
  useEffect(() => {
    if (session) setKey(irKey);
  }, [session, irKey, setKey]);

  const stopMetronome = useCallback(() => {
    cancelAnimationFrame(metroRaf.current);
    cancelAnimationFrame(freeRaf.current);
  }, []);

  /** 保证第 idx 格存在:不够就按行扩空小节 */
  const ensureCell = useCallback((idx: number) => {
    let total = cellCountOf(useIde.getState().ir);
    while (idx >= total) {
      applySourceEdits([
        appendEmptyMeasuresRow(useIde.getState().source, sessionRef.current?.barsPerRow ?? 4),
      ]);
      const grown = cellCountOf(useIde.getState().ir);
      if (grown <= total) break; // 扩不动就别死循环
      total = grown;
    }
  }, []);

  /** 写格 = 文本编辑:替换/插入该拍的和弦记号;同和弦延续则省写(文本自然合并) */
  const writeCell = useCallback(
    (beat: number, chord: string) => {
      if (!chord.trim()) return;
      if (recordingRef.current) ensureCell(beat);
      const st = useIde.getState();
      if (sameChordCoversBeat(st.ir, beat, chord.trim())) return;
      const edit = setChordAtBeat(st.source, beat, chord);
      if (edit) applySourceEdits([edit]);
      else setStatusText(t("recorder.writeFailed", { beat: beat + 1 }));
    },
    [ensureCell, t],
  );

  const advance = useCallback(
    (n = 1) => {
      let next = selectedRef.current + Math.max(1, n);
      if (recordingRef.current) {
        ensureCell(next);
      }
      next = Math.min(next, cellCountOf(useIde.getState().ir) - 1);
      selectedRef.current = next;
      setSelected(next);
    },
    [ensureCell],
  );

  /**
   * 节拍器模式:与旋律录制同思路的吸附写入。
   * rAF 里跑一个节拍钟,和弦「起音」时刻就近吸附到整拍格(可早弹/晚弹半拍内),
   * 按住即延续(文本 sustain 语义),换和弦才写下一笔;每拍推进 advanceCells 格。
   */
  const startMetronomeLoop = useCallback(async () => {
    await ensureAudioNonBlocking();
    const meta = useIde.getState().ir.meta;
    const intervalMs = 60_000 / meta.tempo;
    const bpb = Math.max(
      1,
      Math.round((meta.timeSignature.numerator * 4) / meta.timeSignature.denominator),
    );
    const now0 = performance.now();
    metroClock.current = {
      t0: now0,
      lastFrame: now0,
      lastBeat: -1,
      startCell: selectedRef.current,
      lastChord: null,
    };

    const loop = () => {
      if (!recordingRef.current || sessionRef.current?.mode !== "metronome") return;
      metroRaf.current = requestAnimationFrame(loop);
      const mc = metroClock.current;
      const now = performance.now();
      const dt = now - mc.lastFrame;
      mc.lastFrame = now;
      if (pausedRef.current) {
        mc.t0 += dt; // 暂停时冻结节拍钟
        return;
      }
      const n = Math.max(1, sessionRef.current?.advanceCells ?? 1);
      const beatPos = (now - mc.t0) / intervalMs;
      const beatIdx = Math.floor(beatPos + 1e-6);
      if (beatIdx > mc.lastBeat) {
        mc.lastBeat = beatIdx;
        const cell = mc.startCell + beatIdx * n;
        ensureCell(cell + n); // 提前扩格,晚一拍的吸附写入也有落点
        selectedRef.current = cell;
        setSelected(cell);
        setBeatInBar((cell % bpb) + 1);
        playMetronomeClick(cell % bpb === 0, false);
      }
      // 吸附写入:和弦起音就近吸到整拍,早弹/晚弹都落到想要的格
      const chord = liveChordRef.current;
      if (chord && chord !== mc.lastChord) {
        const snapped = Math.max(0, Math.round(beatPos));
        writeCell(mc.startCell + snapped * n, chord);
      }
      mc.lastChord = chord;
    };
    metroRaf.current = requestAnimationFrame(loop);
  }, [ensureCell, writeCell]);

  const startFreeLoop = useCallback(() => {
    const loop = () => {
      if (!recordingRef.current) return;
      freeRaf.current = requestAnimationFrame(loop);
      if (pausedRef.current || waitingRef.current) return;

      const sess = sessionRef.current;
      if (!sess) return;
      const now = performance.now();
      const chordName = liveChordRef.current;

      if (chordName !== freeStable.current.name) {
        // 换和弦:上一个够时长但还没写过就补写(与 python 原版一致)
        const prev = freeStable.current;
        if (prev.name && !prev.written && (now - prev.since) / 1000 >= sess.freeHoldSec) {
          writeCell(selectedRef.current, prev.name);
          advance(sess.advanceCells);
        }
        freeStable.current = { name: chordName, since: now, written: false };
        return;
      }

      if (
        chordName &&
        !freeStable.current.written &&
        (now - freeStable.current.since) / 1000 >= sess.freeHoldSec
      ) {
        writeCell(selectedRef.current, chordName);
        advance(sess.advanceCells);
        // 按住不重复前进:换和弦(或松手再按)才写下一格
        freeStable.current.written = true;
      }
    };
    freeRaf.current = requestAnimationFrame(loop);
  }, [advance, writeCell]);

  // ── 旋律录制:播放引擎当时钟,音头吸附网格、时值自动填满到下一音,逐小节落盘 ──

  const melodyDone = useRef<RecordedNote[]>([]);
  /** 还按着的音:midi → 起始拍(跨小节落盘后顺延) */
  const melodyActive = useRef<Map<number, number>>(new Map());
  /** 下一个待落盘的小节(ir.measures 下标) */
  const melodyNextFlush = useRef(0);
  const melodyUnsub = useRef<(() => void) | null>(null);
  const melodyRaf = useRef(0);
  const prevMetronome = useRef<boolean | null>(null);
  /** 吸附网格(拍):0=智能 1=四分 0.5=八分 0.25=十六分 */
  const [melodyGrid, setMelodyGrid] = useState(0);
  const melodyGridRef = useRef(0);
  /** 松键到下一音之间小于这个空隙(拍)就当连奏,不写碎休止符 */
  const GAP_FILL = 0.3;

  const currentPlayBeat = () => {
    const st = useIde.getState();
    return st.playOffsetBeat + playback.timeSeconds * (st.ir.meta.tempo / 60);
  };
  /** 智能吸附:四分/八分/十六分线按吸力加权就近选,粗线吸力更强 */
  const smartSnap = (b: number) => {
    let best = Math.round(b);
    let bestScore = Math.abs(b - best); // 整拍权重 1
    for (const [g, w] of [
      [0.5, 1.35],
      [0.25, 1.8],
    ] as const) {
      const p = Math.round(b / g) * g;
      const s = Math.abs(b - p) * w;
      if (s < bestScore - 1e-9) {
        bestScore = s;
        best = p;
      }
    }
    return best;
  };
  const snapGrid = (b: number) => {
    const g = melodyGridRef.current;
    return g > 0 ? Math.round(b / g) * g : smartSnap(b);
  };

  const flushMelodyMeasure = (mi: number) => {
    const st = useIde.getState();
    const m = st.ir.measures[mi];
    if (!m) return;
    const mEnd = m.startBeat + m.beats;
    const segs = melodyDone.current.filter((n) => n.startBeat < mEnd - EPS);
    // 还按着的音:本小节部分先落盘,起点顺延到小节末(跨小节长音走连音线)
    for (const [midi, on] of melodyActive.current) {
      if (on < mEnd - EPS) {
        segs.push({ midi, startBeat: on, durationBeats: mEnd - on });
        melodyActive.current.set(midi, mEnd);
      }
    }
    segs.sort((a, b) => a.startBeat - b.startBeat);

    // 量化:时值取整到网格,松键小空隙填满到下一音的音头(避免 1,e. 0s 碎片)
    const g = melodyGridRef.current || 0.25;
    const q = (x: number) => (melodyGridRef.current > 0 ? Math.round(x / g) * g : smartSnap(x));
    const out: RecordedNote[] = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const nextOn = i + 1 < segs.length ? segs[i + 1].startBeat : mEnd;
      if (nextOn <= s.startBeat + EPS && i + 1 < segs.length) continue; // 同一音头被后音顶替
      const rawEnd = s.startBeat + s.durationBeats;
      let end = Math.max(q(rawEnd), s.startBeat + g);
      if (nextOn - rawEnd < GAP_FILL) end = nextOn;
      end = Math.min(end, nextOn, mEnd);
      if (end - s.startBeat > EPS) {
        out.push({ midi: s.midi, startBeat: s.startBeat, durationBeats: end - s.startBeat });
      }
    }

    // 没弹的小节不动(保留已有内容,支持只重录某几段)
    if (out.length > 0) {
      const edit = writeMelodyMeasure(st.source, m.index, out);
      if (edit) applySourceEdits([edit]);
    }
    melodyDone.current = melodyDone.current.filter((n) => n.startBeat >= mEnd - EPS);
  };

  const finishMelodyNote = (midi: number, on: number, off: number) => {
    if (off - on > EPS) melodyDone.current.push({ midi, startBeat: on, durationBeats: off - on });
  };

  /** 音头吸附网格;松开时刻保留原值,由落盘时的空隙填充统一处理(MIDI 与口哨共用) */
  const melodyNoteOn = (midi: number, rawBeat = currentPlayBeat()) => {
    const beat = snapGrid(Math.max(0, rawBeat));
    // 单声部:新起音截断所有还按着的音
    for (const [m, on] of melodyActive.current) finishMelodyNote(m, on, beat);
    melodyActive.current.clear();
    melodyActive.current.set(midi, beat);
  };

  const melodyNoteOff = (midi: number, offBeat = currentPlayBeat()) => {
    const on = melodyActive.current.get(midi);
    if (on != null) {
      melodyActive.current.delete(midi);
      finishMelodyNote(midi, on, offBeat);
    }
  };

  const onMelodyLive = (ev: MidiLiveEvent) => {
    if (!recordingRef.current) return;
    if (ev.type === "on") melodyNoteOn(ev.note);
    else melodyNoteOff(ev.note);
  };

  // ── 口哨输入:麦克风音高 → 音符事件(与调音器同一套检测,加时间维度的分段) ──

  const [melodySource, setMelodySource] = useState<MelodySource>("midi");
  const melodySourceRef = useRef<MelodySource>("midi");
  /** 口哨落谱时移几个八度(口哨常在 C6 附近,旋律谱常写 C4-C5) */
  const [whistleOct, setWhistleOct] = useState(-1);
  const whistleOctRef = useRef(-1);
  /** 吸附到当前调大调音级,偏半音也落成 1–7 */
  const [whistleSnapKey, setWhistleSnapKey] = useState(true);
  const whistleSnapKeyRef = useRef(true);
  const [whistleNote, setWhistleNote] = useState("");
  const whistleUiPush = useRef(0);
  /** 起音要稳定这么久才算音符(躲开滑音/换气的杂音) */
  const WHISTLE_ON_MS = 45;
  /**
   * 静默超过这么久算松开。FFT 窗口 ~43ms 本身就是消抖:
   * 能读到 null 帧说明真的停了,所以阈值可以很小。
   */
  const WHISTLE_OFF_MS = 25;
  /** FFT 窗口带来的固定检测延迟(秒),回写音头时间时扣掉(音要填满半个窗才够突出) */
  const WHISTLE_FFT_LAG_S = 0.03;
  /** 同音高时电平骤降这么多 dB 再回升 = 吐音重复(1 1 这种同音相连全靠它分开) */
  const WHISTLE_DIP_DB = 10;
  const whistleSeg = useRef({
    /** 正在响的音(未移八度,用来和当前音高比较) */
    activeRaw: null as number | null,
    /** 正在响的音落谱值(已移八度,on/off 要配对) */
    activeOut: 0,
    cand: null as number | null,
    candSince: 0,
    silenceSince: 0,
    /** 当前音的电平包络(慢衰减跟随峰值) */
    level: -Infinity,
    dipped: false,
    dipSince: 0,
  });

  const readWhistleFrame = (now: number) => {
    const f = whistleMic.read();
    const s = whistleSeg.current;
    /** 把「x 毫秒前」换算回拍:确认有延迟,音头/松开时间要回溯 */
    const beatAgo = (ms: number) =>
      currentPlayBeat() - (ms / 1000) * (useIde.getState().ir.meta.tempo / 60);
    if (f) {
      s.silenceSince = 0;
      const key = useIde.getState().ir.meta.key || "C";
      const r = whistleSnapKeyRef.current ? snapMidiToKey(f.midi, key) : Math.round(f.midi);
      // 半音容差:颤音/滑向目标音不换音;真变音要稳定 WHISTLE_ON_MS 才确认
      if (s.activeRaw == null || Math.abs(f.midi - s.activeRaw) > 0.6) {
        if (s.cand !== r) {
          s.cand = r;
          s.candSince = now;
        } else if (now - s.candSince >= WHISTLE_ON_MS) {
          // 吸附后仍落同一音就不重触发(音准在两音之间晃时常见)
          if (r !== s.activeRaw) {
            const onBeat = beatAgo(now - s.candSince + WHISTLE_FFT_LAG_S * 1000);
            if (s.activeRaw != null) melodyNoteOff(s.activeOut, onBeat);
            s.activeRaw = r;
            s.activeOut = r + whistleOctRef.current * 12;
            s.level = f.peakDb;
            s.dipped = false;
            melodyNoteOn(s.activeOut, onBeat);
          }
          s.cand = null;
        }
      } else {
        s.cand = null;
        // 同音延续:跟踪电平包络,骤降又回升 = 吐音重新起音(纯静默检测抓不到短断口)
        if (!s.dipped && f.peakDb < s.level - WHISTLE_DIP_DB) {
          s.dipped = true;
          s.dipSince = now;
        } else if (s.dipped && f.peakDb > s.level - WHISTLE_DIP_DB / 2) {
          const onBeat = beatAgo(WHISTLE_FFT_LAG_S * 1000);
          melodyNoteOff(s.activeOut, beatAgo(now - s.dipSince));
          melodyNoteOn(s.activeOut, onBeat);
          s.dipped = false;
          s.level = f.peakDb;
        }
        if (!s.dipped) s.level = Math.max(f.peakDb, s.level - 0.5);
      }
    } else {
      s.cand = null;
      if (s.activeRaw != null) {
        if (s.silenceSince === 0) s.silenceSince = now;
        else if (now - s.silenceSince >= WHISTLE_OFF_MS) {
          melodyNoteOff(s.activeOut, beatAgo(now - s.silenceSince));
          s.activeRaw = null;
          s.dipped = false;
        }
      }
    }
    if (now - whistleUiPush.current > 100) {
      whistleUiPush.current = now;
      setWhistleNote(
        s.activeRaw != null ? midiToNoteLabel(s.activeRaw + whistleOctRef.current * 12) : "",
      );
    }
  };

  const stopMelodyRecording = () => {
    melodyUnsub.current?.();
    melodyUnsub.current = null;
    cancelAnimationFrame(melodyRaf.current);
    if (melodySourceRef.current === "whistle") {
      whistleMic.stop();
      whistleSeg.current = {
        activeRaw: null,
        activeOut: 0,
        cand: null,
        candSince: 0,
        silenceSince: 0,
        level: -Infinity,
        dipped: false,
        dipSince: 0,
      };
      setWhistleNote("");
    }
    const st = useIde.getState();
    const beat = currentPlayBeat();
    for (const [midi, on] of melodyActive.current) {
      if (beat - on > EPS) {
        melodyDone.current.push({ midi, startBeat: on, durationBeats: beat - on });
      }
    }
    melodyActive.current.clear();
    while (melodyNextFlush.current < st.ir.measures.length && melodyDone.current.length > 0) {
      flushMelodyMeasure(melodyNextFlush.current);
      melodyNextFlush.current += 1;
    }
    if (useIde.getState().playState !== "stopped") useIde.getState().stop();
    if (prevMetronome.current === false) useIde.getState().setMetronome(false);
    prevMetronome.current = null;
    setRecording(false);
    recordingRef.current = false;
    setBeatInBar(0);
    setStatusText(t("recorder.stopped"));
  };

  const melodyTick = () => {
    if (!recordingRef.current) return;
    const st = useIde.getState();
    if (st.playState === "stopped") {
      // 播放到头(或被外部停掉):收尾
      stopMelodyRecording();
      return;
    }
    if (melodySourceRef.current === "whistle") readWhistleFrame(performance.now());
    const beat = currentPlayBeat();
    // 留 0.3 拍余量,让压线的抬手也算进上一小节
    const measures = st.ir.measures;
    while (melodyNextFlush.current < measures.length) {
      const m = measures[melodyNextFlush.current];
      if (m.startBeat + m.beats <= beat - 0.3) {
        flushMelodyMeasure(melodyNextFlush.current);
        melodyNextFlush.current += 1;
      } else break;
    }
    // grid 高亮跟随播放位置
    const cell = Math.max(0, Math.min(cellCountOf(st.ir) - 1, Math.floor(beat)));
    if (cell !== selectedRef.current) {
      selectedRef.current = cell;
      setSelected(cell);
    }
    melodyRaf.current = requestAnimationFrame(melodyTick);
  };

  const startMelodyRecording = async () => {
    const st = useIde.getState();
    if (st.ir.diagnostics.some((d) => d.severity === "error")) {
      setStatusText(t("recorder.melodyBlocked"));
      return;
    }
    // 从选中格所在小节起播
    const mi = Math.max(
      0,
      st.ir.measures.findIndex((m) => selectedRef.current < m.startBeat + m.beats),
    );
    const fromBeat = st.ir.measures[mi]?.startBeat ?? 0;

    // 口哨输入:先把麦克风开起来,开不了就不启动录制
    if (melodySourceRef.current === "whistle") {
      try {
        await whistleMic.start();
      } catch (e) {
        setStatusText(
          t("recorder.micFail", { msg: e instanceof Error ? e.message : String(e) }),
        );
        return;
      }
      whistleSeg.current = {
        activeRaw: null,
        activeOut: 0,
        cand: null,
        candSince: 0,
        silenceSince: 0,
        level: -Infinity,
        dipped: false,
        dipSince: 0,
      };
    }

    melodyDone.current = [];
    melodyActive.current = new Map();
    melodyNextFlush.current = mi;
    prevMetronome.current = st.metronome;
    if (!st.metronome) st.setMetronome(true);

    await useIde.getState().playFromBeat(fromBeat);
    if (useIde.getState().playState !== "playing") {
      if (melodySourceRef.current === "whistle") whistleMic.stop();
      if (prevMetronome.current === false) useIde.getState().setMetronome(false);
      prevMetronome.current = null;
      setStatusText(t("recorder.melodyBlocked"));
      return;
    }
    setRecording(true);
    recordingRef.current = true;
    setPaused(false);
    setWaitingFirst(false);
    waitingRef.current = false;
    if (melodySourceRef.current === "midi") {
      melodyUnsub.current = webMidi.subscribeLive(onMelodyLive);
    }
    melodyRaf.current = requestAnimationFrame(melodyTick);
    setStatusText(
      melodySourceRef.current === "whistle"
        ? t("recorder.melodyRecordingWhistle")
        : t("recorder.melodyRecording"),
    );
  };

  // 首音触发录制启动;实时和弦名写给 rAF 循环(自由/节拍器都从 liveChordRef 取)
  useEffect(() => {
    liveChordRef.current = noteState.chord?.name ?? null;
    if (trackRef.current === "melody") return; // 旋律走 subscribeLive,不用和弦识别
    if (!recording || paused) return;
    const sess = sessionRef.current;

    if (waitingRef.current && noteState.notes.length > 0) {
      setWaitingFirst(false);
      waitingRef.current = false;
      setStatusText(t("recorder.recording"));
      if (sess?.mode === "metronome") void startMetronomeLoop();
      else startFreeLoop();
    }
  }, [noteState, recording, paused, startMetronomeLoop, startFreeLoop, t]);

  /** 会话内改偏好(按住秒数/推进格数录制中也能调,循环从 ref 实时读) */
  const updateSession = (patch: Partial<Session>) => {
    setSession((s) => {
      if (!s) return s;
      const next = { ...s, ...patch };
      sessionRef.current = next;
      return next;
    });
  };

  const beginSession = (opts: { createNew: boolean }) => {
    stopMetronome();
    if (opts.createNew) {
      const title = draft.title.trim() || "未命名";
      const text = newChordProjectSource(
        {
          title,
          key: draft.key,
          tempo: draft.tempo,
          beatsPerBar: draft.beatsPerBar,
          beatUnit: draft.beatUnit,
          barsPerRow: draft.barsPerRow,
        },
        DEFAULT_ROWS,
      );
      createFile(`${title}.midide`, text);
    }
    const sess: Session = {
      mode: draft.mode,
      freeHoldSec: draft.freeHoldSec,
      barsPerRow: draft.barsPerRow,
      advanceCells: 1,
    };
    setSession(sess);
    sessionRef.current = sess;
    setSelected(0);
    selectedRef.current = 0;
    setEditing(null);
    setRecording(false);
    setPaused(false);
    setWaitingFirst(false);
    setBeatInBar(0);
    setKey(useIde.getState().ir.meta.key || draft.key);
    setStatusText(t("recorder.ready"));
  };

  const startRecording = async () => {
    if (!session) return;
    if (track === "melody") {
      await startMelodyRecording();
      return;
    }
    await ensureAudioNonBlocking();
    setRecording(true);
    setPaused(false);
    setWaitingFirst(true);
    waitingRef.current = true;
    recordingRef.current = true;
    freeStable.current = { name: null, since: 0, written: false };
    setStatusText(t("recorder.waitFirst"));
  };

  const stopRecording = () => {
    if (trackRef.current === "melody" && recordingRef.current) {
      stopMelodyRecording();
      return;
    }
    stopMetronome();
    setRecording(false);
    setPaused(false);
    setWaitingFirst(false);
    setBeatInBar(0);
    setStatusText(t("recorder.stopped"));
  };

  // Leaving the tab: pause chord capture / stop the melody take (playback keeps its own clock).
  useEffect(() => {
    if (active || !recordingRef.current) return;
    if (trackRef.current === "melody") {
      stopRecording();
    } else if (!pausedRef.current) {
      setPaused(true);
      setStatusText(t("recorder.pausedByTab"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, t]);

  const togglePause = () => {
    setPaused((p) => !p);
  };

  const clearCurrent = () => {
    const st = useIde.getState();
    const edit = clearChordAtBeat(st.source, selected);
    if (edit) applySourceEdits([edit]);
  };

  const clearAll = () => {
    if (!confirm(t("recorder.clearAllConfirm"))) return;
    applySourceEdits(clearAllChords(useIde.getState().source));
  };

  const addRow = () => {
    if (!session) return;
    applySourceEdits([appendEmptyMeasuresRow(useIde.getState().source, session.barsPerRow)]);
  };

  const exportFile = () => {
    downloadBlob(
      useIde.getState().source,
      fileName || "score.midide",
      "text/plain;charset=utf-8",
    );
    setStatusText(t("recorder.exported"));
  };

  const commitEdit = () => {
    if (!editing) return;
    const st = useIde.getState();
    const v = editing.value.trim();
    const edit = v ? setChordAtBeat(st.source, editing.idx, v) : clearChordAtBeat(st.source, editing.idx);
    if (edit) applySourceEdits([edit]);
    else if (v) setStatusText(t("recorder.writeFailed", { beat: editing.idx + 1 }));
    setEditing(null);
  };

  const onCellClick = (idx: number, info: CellInfo) => {
    if (recording) return;
    setSelected(idx);
    if (info.isStart && info.origin) jumpToSpan(info.origin);
  };

  const liveChord = noteState.chord?.name ?? "—";

  return (
    <div className="chord-recorder">
      <MidiConnectBar
        status={status}
        ports={ports}
        selectedId={selectedId}
        error={error}
        browser={browser}
        bridgeConnected={bridgeConnected}
        bridgeHello={bridgeHello}
        onConnect={() => void connect()}
        onSelectPort={(id) => void selectPort(id)}
      />

      {!session || !activeId ? (
        <div className="recorder-setup">
          <h3>{t("recorder.newProject")}</h3>
          <div className="recorder-form">
            <label>
              {t("recorder.title")}
              <input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              {t("midi.key")}
              <select
                value={draft.key}
                onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              >
                {KEY_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("recorder.tempo")}
              <input
                type="number"
                min={40}
                max={240}
                value={draft.tempo}
                onChange={(e) => setDraft({ ...draft, tempo: Number(e.target.value) || 120 })}
              />
            </label>
            <label>
              {t("recorder.timeSig")}
              <select
                value={draft.beatsPerBar}
                onChange={(e) =>
                  setDraft({ ...draft, beatsPerBar: Number(e.target.value) || 4 })
                }
              >
                {[2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}/4
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("recorder.mode")}
              <select
                value={draft.mode}
                onChange={(e) => setDraft({ ...draft, mode: e.target.value as Mode })}
              >
                <option value="free">{t("recorder.modeFree")}</option>
                <option value="metronome">{t("recorder.modeMetro")}</option>
              </select>
            </label>
            {draft.mode === "free" && (
              <label>
                {t("recorder.holdSec")}
                <input
                  type="number"
                  min={0.15}
                  max={2}
                  step={0.05}
                  value={draft.freeHoldSec}
                  onChange={(e) =>
                    setDraft({ ...draft, freeHoldSec: Number(e.target.value) || 0.5 })
                  }
                />
              </label>
            )}
          </div>
          <div className="recorder-setup-actions">
            <button className="primary-btn" type="button" onClick={() => beginSession({ createNew: true })}>
              {t("recorder.create")}
            </button>
            <button
              className="ghost-btn"
              type="button"
              disabled={!activeId}
              onClick={() => beginSession({ createNew: false })}
              title={t("recorder.useCurrentHint")}
            >
              {t("recorder.useCurrent")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="recorder-info">
            <strong>{fileName}</strong>
            <span>
              {ir.meta.key} · {ir.meta.tempo} BPM · {ir.meta.timeSignature.numerator}/
              {ir.meta.timeSignature.denominator} ·{" "}
              {session.mode === "free" ? t("recorder.modeFree") : t("recorder.modeMetro")}
            </span>
            <span className="recorder-sync-note">{t("recorder.syncNote")}</span>
            <button
              className="ghost-btn"
              type="button"
              onClick={() => {
                stopRecording();
                setSession(null);
              }}
            >
              {t("recorder.newProject")}
            </button>
          </div>

          <div className="recorder-controls">
            <div className="recorder-track-toggle">
              <button
                type="button"
                className={track === "chord" ? "active" : ""}
                disabled={recording}
                onClick={() => setTrack("chord")}
              >
                {t("recorder.trackChord")}
              </button>
              <button
                type="button"
                className={track === "melody" ? "active" : ""}
                disabled={recording}
                onClick={() => setTrack("melody")}
                title={t("recorder.melodyHint")}
              >
                {t("recorder.trackMelody")}
              </button>
            </div>
            {!recording ? (
              <button className="primary-btn" type="button" onClick={() => void startRecording()}>
                {t("recorder.record")}
              </button>
            ) : (
              <>
                {track === "chord" && (
                  <button className="ghost-btn" type="button" onClick={togglePause}>
                    {paused ? t("recorder.resume") : t("recorder.pause")}
                  </button>
                )}
                <button className="danger-btn" type="button" onClick={stopRecording}>
                  {t("recorder.stop")}
                </button>
              </>
            )}
            <button className="ghost-btn" type="button" onClick={clearCurrent} disabled={recording}>
              {t("recorder.clearCell")}
            </button>
            <button className="ghost-btn" type="button" onClick={clearAll} disabled={recording}>
              {t("recorder.clearAll")}
            </button>
            <button className="ghost-btn" type="button" onClick={addRow}>
              {t("recorder.addRow")}
            </button>
            <button className="ghost-btn" type="button" onClick={exportFile}>
              {t("recorder.export")}
            </button>
          </div>

          <div className="recorder-live">
            <span className="recorder-live-chord">
              {track === "melody" && melodySource === "whistle" ? whistleNote || "—" : liveChord}
            </span>
            {track === "chord" && (
              <>
                <label className="recorder-quantize">
                  {t("recorder.mode")}
                  <select
                    value={session.mode}
                    disabled={recording}
                    onChange={(e) => updateSession({ mode: e.target.value as Mode })}
                  >
                    <option value="free">{t("recorder.modeFree")}</option>
                    <option value="metronome">{t("recorder.modeMetro")}</option>
                  </select>
                </label>
                {session.mode === "free" && (
                  <label className="recorder-quantize">
                    {t("recorder.holdSec")}
                    <input
                      type="number"
                      min={0.15}
                      max={2}
                      step={0.05}
                      value={session.freeHoldSec}
                      onChange={(e) =>
                        updateSession({ freeHoldSec: Number(e.target.value) || 0.5 })
                      }
                    />
                  </label>
                )}
                <label className="recorder-quantize" title={t("recorder.stepCellsHint")}>
                  {t("recorder.stepCells")}
                  <input
                    type="number"
                    min={1}
                    max={8}
                    step={1}
                    value={session.advanceCells}
                    onChange={(e) =>
                      updateSession({
                        advanceCells: Math.max(1, Math.min(8, Math.round(Number(e.target.value) || 1))),
                      })
                    }
                  />
                </label>
              </>
            )}
            {track === "chord" && session.mode === "metronome" && (
              <span className="recorder-beat">
                {beatInBar > 0 ? t("recorder.beat", { b: beatInBar }) : "♩"}
              </span>
            )}
            {track === "melody" && (
              <>
                <label className="recorder-quantize">
                  {t("recorder.input")}
                  <select
                    value={melodySource}
                    disabled={recording}
                    onChange={(e) => {
                      const v = e.target.value as MelodySource;
                      setMelodySource(v);
                      melodySourceRef.current = v;
                    }}
                  >
                    <option value="midi">MIDI</option>
                    <option value="whistle">{t("recorder.inputWhistle")}</option>
                  </select>
                </label>
                {melodySource === "whistle" && (
                  <>
                    <label className="recorder-quantize" title={t("recorder.octaveShiftHint")}>
                      {t("recorder.octaveShift")}
                      <select
                        value={whistleOct}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setWhistleOct(v);
                          whistleOctRef.current = v;
                        }}
                      >
                        {[1, 0, -1, -2].map((o) => (
                          <option key={o} value={o}>
                            {o > 0 ? `+${o}` : o}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label
                      className="recorder-quantize"
                      title={t("recorder.snapKeyHint", { key: ir.meta.key || "C" })}
                    >
                      <input
                        type="checkbox"
                        checked={whistleSnapKey}
                        onChange={(e) => {
                          setWhistleSnapKey(e.target.checked);
                          whistleSnapKeyRef.current = e.target.checked;
                        }}
                      />
                      {t("recorder.snapKey")}
                    </label>
                  </>
                )}
                <label className="recorder-quantize">
                  {t("recorder.quantize")}
                  <select
                    value={melodyGrid}
                    disabled={recording}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setMelodyGrid(v);
                      melodyGridRef.current = v;
                    }}
                  >
                    <option value={0}>{t("recorder.quantizeAuto")}</option>
                    <option value={1}>1/4</option>
                    <option value={0.5}>1/8</option>
                    <option value={0.25}>1/16</option>
                  </select>
                </label>
                <span className="recorder-melody-hint">
                  {melodySource === "whistle" ? t("recorder.whistleHint") : t("recorder.melodyHint")}
                </span>
              </>
            )}
          </div>

          <div className="recorder-grid">
            {Array.from({
              length: Math.ceil(cells.length / (session.barsPerRow * beatsPerBar)),
            }).map((_, row) => {
              const cols = session.barsPerRow * beatsPerBar;
              const start = row * cols;
              return (
                <div className="recorder-row" key={row}>
                  {cells.slice(start, start + cols).map((info, i) => {
                    const idx = start + i;
                    const isBarStart = i % beatsPerBar === 0;
                    if (editing?.idx === idx) {
                      return (
                        <div key={idx} className="recorder-cell editing bar-start">
                          <input
                            autoFocus
                            value={editing.value}
                            onChange={(e) => setEditing({ idx, value: e.target.value })}
                            onBlur={commitEdit}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") commitEdit();
                              else if (e.key === "Escape") setEditing(null);
                            }}
                          />
                        </div>
                      );
                    }
                    return (
                      <button
                        key={idx}
                        type="button"
                        className={[
                          "recorder-cell",
                          isBarStart ? "bar-start" : "",
                          info.symbol && !info.isStart ? "sustain" : "",
                          idx === selected ? "selected" : "",
                          recording && idx === selected ? "recording" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        title={t("recorder.cellHint")}
                        onClick={() => onCellClick(idx, info)}
                        onDoubleClick={() => {
                          if (recording) return;
                          setSelected(idx);
                          setEditing({ idx, value: info.isStart ? info.symbol : "" });
                        }}
                      >
                        {info.symbol || "·"}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>

          <div className="recorder-status">{statusText}</div>
        </>
      )}
    </div>
  );
}
