import { create } from "zustand";
import { compile, encodeMidi, type ScoreIR, type SourceSpan } from "@midide/core";
import { playback, type SynthStatus } from "../audio/playback";
import { storage } from "../storage/localStorage";
import { SAMPLES } from "../storage/samples";
import type { ScoreFile } from "../storage/types";

export type PlayState = "stopped" | "playing" | "paused";
export type PanelKind = "roll" | "ir" | "live" | "recorder";

export function spanKey(span: SourceSpan): string {
  return `${span.line}:${span.colStart}:${span.colEnd}`;
}

interface IdeState {
  files: ScoreFile[];
  activeId: string | null;
  source: string;
  ir: ScoreIR;

  panel: PanelKind;
  metronome: boolean;
  /** 播放小节范围(1 起始,空串表示不限) */
  rangeFrom: string;
  rangeTo: string;
  /**
   * 半阅读模式(单一开关):
   * - w/h/e 与度数合成简谱读法(1w→1 - - -)
   * - ' /, 隐藏,改以简谱上下点显示
   */
  halfReadingMode: boolean;
  /** 瀑布图关掉的轨 id — 显示与播放同时静音 */
  mutedTrackIds: string[];

  playState: PlayState;
  /** 播放指针的绝对拍位置 */
  playheadBeat: number;
  synthStatus: SynthStatus;
  synthMessage: string;

  /** 编辑器光标/瀑布点击选中的源码 span key,用于双向高亮 */
  selectedKey: string | null;

  init(): Promise<void>;
  setSource(text: string): void;
  selectFile(id: string): void;
  createFile(name?: string, content?: string): void;
  deleteFile(id: string): void;
  renameFile(id: string, name: string): void;

  setPanel(panel: PanelKind): void;
  setMetronome(on: boolean): void;
  setRange(from: string, to: string): void;
  setSelectedKey(key: string | null): void;
  setHalfReadingMode(on: boolean): void;
  toggleMutedTrack(id: string): void;

  play(): Promise<void>;
  /** 从指定拍播放到当前范围终点(编辑器「从此行播放」) */
  playFromBeat(fromBeat: number): Promise<void>;
  pause(): void;
  stop(): void;
  seekBeat(beat: number): void;

  /** 当前播放窗口的起始拍(小节范围播放时非 0) */
  playOffsetBeat: number;
}

function compileWith(source: string, metronome: boolean): ScoreIR {
  return compile(source, { metronome });
}

function newId(): string {
  return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let rafId = 0;

export const useIde = create<IdeState>((set, get) => {
  const persistActive = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { files, activeId } = get();
      const file = files.find((f) => f.id === activeId);
      if (file) void storage.save(file);
    }, 400);
  };

  const beatsPerSecond = () => get().ir.meta.tempo / 60;

  /** 由小节范围换算出播放窗口 [fromBeat, toBeat] */
  const playWindow = (): { fromBeat: number; toBeat: number } => {
    const { ir, rangeFrom, rangeTo } = get();
    const from = Number(rangeFrom);
    const to = Number(rangeTo);
    let fromBeat = 0;
    let toBeat = ir.totalBeats;
    if (rangeFrom && Number.isInteger(from) && from >= 1 && from <= ir.measures.length) {
      fromBeat = ir.measures[from - 1].startBeat;
    }
    if (rangeTo && Number.isInteger(to) && to >= 1 && to <= ir.measures.length) {
      const m = ir.measures[to - 1];
      toBeat = m.startBeat + m.beats;
    }
    if (toBeat <= fromBeat) toBeat = ir.totalBeats;
    return { fromBeat, toBeat };
  };

  const tickLoop = () => {
    const { playState, playOffsetBeat } = get();
    if (playState !== "playing") return;
    const beat = playOffsetBeat + playback.timeSeconds * beatsPerSecond();
    set({ playheadBeat: beat });
    if (playback.finished) {
      set({ playState: "stopped" });
      return;
    }
    rafId = requestAnimationFrame(tickLoop);
  };

  return {
    files: [],
    activeId: null,
    source: "",
    ir: compileWith("", false),

    panel: "roll",
    metronome: false,
    rangeFrom: "",
    rangeTo: "",
    halfReadingMode: true,
    mutedTrackIds: [],

    playState: "stopped",
    playheadBeat: 0,
    playOffsetBeat: 0,
    synthStatus: "idle",
    synthMessage: "",
    selectedKey: null,

    async init() {
      let files = await storage.list();
      if (files.length === 0) {
        files = SAMPLES.map((s) => ({ id: newId(), name: s.name, content: s.content, updatedAt: Date.now() }));
        for (const f of files) await storage.save(f);
      }
      const active = files[0];
      set({
        files,
        activeId: active.id,
        source: active.content,
        ir: compileWith(active.content, get().metronome),
      });
    },

    setSource(text) {
      const { files, activeId, metronome } = get();
      set({
        source: text,
        ir: compileWith(text, metronome),
        files: files.map((f) => (f.id === activeId ? { ...f, content: text, updatedAt: Date.now() } : f)),
      });
      persistActive();
    },

    selectFile(id) {
      const file = get().files.find((f) => f.id === id);
      if (!file) return;
      get().stop();
      set({
        activeId: id,
        source: file.content,
        ir: compileWith(file.content, get().metronome),
        selectedKey: null,
        playheadBeat: 0,
        mutedTrackIds: [],
      });
    },

    createFile(name, content) {
      const file: ScoreFile = {
        id: newId(),
        name: name ?? `未命名-${get().files.length + 1}.midide`,
        content: content ?? "#TITLE=新乐谱\n#KEY=C\n#TEMPO=120\n#TIME=4/4\n#UNIT=q\n#CHORD_PATTERN=block\n\nC 1 2 3 4 | G 5 4 3 2 | C 1w ||\n",
        updatedAt: Date.now(),
      };
      void storage.save(file);
      set({ files: [...get().files, file] });
      get().selectFile(file.id);
    },

    deleteFile(id) {
      const files = get().files.filter((f) => f.id !== id);
      void storage.remove(id);
      set({ files });
      if (get().activeId === id) {
        if (files.length > 0) get().selectFile(files[0].id);
        else set({ activeId: null, source: "", ir: compileWith("", false) });
      }
    },

    renameFile(id, name) {
      const files = get().files.map((f) => (f.id === id ? { ...f, name, updatedAt: Date.now() } : f));
      set({ files });
      const file = files.find((f) => f.id === id);
      if (file) void storage.save(file);
    },

    setPanel(panel) {
      set({ panel });
    },

    setMetronome(on) {
      set({ metronome: on, ir: compileWith(get().source, on) });
    },

    setRange(from, to) {
      set({ rangeFrom: from, rangeTo: to });
    },

    setSelectedKey(key) {
      set({ selectedKey: key });
    },

    setHalfReadingMode(on) {
      set({ halfReadingMode: on });
    },

    toggleMutedTrack(id) {
      const muted = new Set(get().mutedTrackIds);
      if (muted.has(id)) muted.delete(id);
      else muted.add(id);
      set({ mutedTrackIds: [...muted] });
      const { playState, playheadBeat } = get();
      // 播放中改静音:从当前指针重载 MIDI
      if (playState === "playing" || playState === "paused") {
        void get().playFromBeat(playheadBeat);
      }
    },

    async play() {
      const state = get();
      if (state.playState === "paused") {
        playback.resume();
        set({ playState: "playing" });
        rafId = requestAnimationFrame(tickLoop);
        return;
      }
      const { fromBeat } = playWindow();
      // 进度条已拖动时从指针起播,否则从播放窗口起点
      const start = state.playheadBeat > fromBeat + 1e-3 ? state.playheadBeat : fromBeat;
      await get().playFromBeat(start);
    },

    async playFromBeat(fromBeat: number) {
      const state = get();
      // error 级诊断 = 无法生成:阻断播放(warning 放行,效果可能非预期)
      if (state.ir.diagnostics.some((d) => d.severity === "error")) return;
      const { toBeat } = playWindow();
      const start = Math.max(0, Math.min(fromBeat, state.ir.totalBeats));
      const end = Math.max(start + 1e-6, toBeat);
      const bytes = encodeMidi(state.ir, {
        fromBeat: start,
        toBeat: end,
        omitTrackIds: state.mutedTrackIds,
      });
      set({ synthStatus: "loading", synthMessage: "加载音色库…" });
      try {
        await playback.playMidi(bytes);
      } catch {
        set({ synthStatus: "error", synthMessage: playback.errorMessage });
        return;
      }
      set({
        synthStatus: "ready",
        synthMessage: "",
        playState: "playing",
        playOffsetBeat: start,
        playheadBeat: start,
      });
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(tickLoop);
    },

    pause() {
      if (get().playState !== "playing") return;
      playback.pause();
      cancelAnimationFrame(rafId);
      set({ playState: "paused" });
    },

    stop() {
      playback.stop();
      cancelAnimationFrame(rafId);
      set({ playState: "stopped", playheadBeat: get().playOffsetBeat });
    },

    seekBeat(beat) {
      const { playState, playOffsetBeat, playheadBeat, ir } = get();
      const clamped = Math.max(0, Math.min(beat, Math.max(0, ir.totalBeats)));
      // 忽略极小抖动,避免进度条误触发把指针拽回
      if (Math.abs(clamped - playheadBeat) < 1e-3) return;
      if (playState === "stopped") {
        set({ playheadBeat: clamped });
        return;
      }
      const seconds = (clamped - playOffsetBeat) / beatsPerSecond();
      if (seconds >= 0) {
        playback.seekSeconds(seconds);
        set({ playheadBeat: clamped });
      } else {
        void get().playFromBeat(clamped);
      }
    },
  };
});
