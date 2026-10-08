import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import type { AudioAdapter, BundledSoundBank } from "@midide/audio-contract";
import { chordRow, makeScale } from "@midide/play-core";
import type { Mode } from "@midide/play-core";
import { PointerNotes } from "./pointer-notes.ts";
import { ROOT_OPTIONS, readPlayPreferences, writePlayPreferences } from "./preferences.ts";
import "./styles.css";

export interface PlaySurfaceProps {
  audio: AudioAdapter;
  soundBank: BundledSoundBank;
  soundLabel?: string;
  title?: string;
  /** Optional host signal for asynchronous processor / native engine failure. */
  audioUnavailable?: boolean;
}

const MODES: [Mode, string, string][] = [
  ["ionian", "大调", "Ionian"], ["dorian", "多利亚", "Dorian"],
  ["phrygian", "弗里吉亚", "Phrygian"], ["lydian", "利底亚", "Lydian"],
  ["mixolydian", "混合利底亚", "Mixolydian"], ["aeolian", "自然小调", "Aeolian"],
  ["locrian", "洛克里亚", "Locrian"],
];
const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const WHITE = [0, 2, 4, 5, 7, 9, 11];
const BLACK = [{ pc: 1, after: 0 }, { pc: 3, after: 1 }, { pc: 6, after: 3 }, { pc: 8, after: 4 }, { pc: 10, after: 5 }];
const pretty = (name: string) => name.replaceAll("#", "♯").replaceAll("b", "♭");

/** DOM-only instrument. Both a browser and the native WebView bundle use this source. */
export function PlaySurface({ audio, soundBank, soundLabel = "离线钢琴", title = "midide", audioUnavailable = false }: PlaySurfaceProps) {
  const [initial] = useState(readPlayPreferences);
  const [tonic, setTonic] = useState(initial.tonic);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [octaves, setOctaves] = useState<[number, number]>(initial.octaves);
  const [volume, setVolume] = useState(initial.volume);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "paused" | "error">("idle");
  const [error, setError] = useState("");
  const [active, setActive] = useState<number[]>([]);
  const performance = useRef<HTMLDivElement>(null);
  const preparing = useRef(false);
  const alive = useRef(true);
  const prepared = useRef(false);
  const needsResume = useRef(false);
  const pointerNotes = useMemo(() => new PointerNotes(audio), [audio]);
  const tonality = useMemo(() => ({ tonic, mode, tonicOctave: 3 }), [tonic, mode]);
  const scale = useMemo(() => makeScale(tonality), [tonality]);
  const chords = useMemo(() => chordRow(tonality), [tonality]);
  const scaleByPitch = new Map(scale.map(note => [note.pitchClass, note]));
  const sync = useCallback(() => {
    const next = pointerNotes.pitches;
    setActive(previous => previous.length === next.length && previous.every((note, index) => note === next[index]) ? previous : next);
  }, [pointerNotes]);

  const panic = useCallback(() => {
    const region = performance.current;
    const ids = pointerNotes.pointerIds;
    pointerNotes.panic();
    for (const id of ids) {
      if (region?.hasPointerCapture(id)) region.releasePointerCapture(id);
    }
    setActive([]);
  }, [pointerNotes]);

  useEffect(() => {
    alive.current = true;
    prepared.current = false;
    setStatus("idle");
    return () => { alive.current = false; pointerNotes.panic(); };
  }, [pointerNotes, soundBank.id, soundBank.version]);
  useEffect(() => { audio.setVolume(volume); }, [audio, volume]);
  useEffect(() => {
    writePlayPreferences({ schemaVersion: 1, tonic, mode, octaves, volume });
  }, [tonic, mode, octaves, volume]);
  useEffect(() => {
    if (!audioUnavailable) return;
    panic();
    prepared.current = false;
    setStatus("error");
    setError(previous => previous || "音频引擎已中断，请重新准备声音");
  }, [audioUnavailable, panic]);
  useEffect(() => {
    const pause = () => {
      needsResume.current = true;
      panic();
      setStatus(previous => previous === "ready" ? "paused" : previous);
    };
    const hidden = () => { if (document.hidden) pause(); };
    const nativeLifecycle = (event: Event) => {
      if ((event as CustomEvent<{ type: string }>).detail?.type === "panic") pause();
    };
    window.addEventListener("blur", pause);
    window.addEventListener("pagehide", pause);
    window.addEventListener("midide-native-lifecycle", nativeLifecycle);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", pause);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("midide-native-lifecycle", nativeLifecycle);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [panic]);

  const prepare = async () => {
    if (preparing.current) return;
    preparing.current = true;
    needsResume.current = false;
    setStatus("loading");
    setError("");
    try {
      (window as Window & { ReactNativeWebView?: { postMessage(message: string): void } }).ReactNativeWebView?.postMessage(JSON.stringify({ type: "audio-start" }));
      // Call activate before any await: iOS/Web Audio requires the originating gesture.
      const activation = audio.activate();
      await Promise.all([activation, prepared.current ? Promise.resolve() : audio.prepare(soundBank)]);
      prepared.current = true;
      if (alive.current) setStatus(needsResume.current ? "paused" : "ready");
    } catch (cause) {
      prepared.current = false;
      if (alive.current) {
        setStatus("error");
        setError(cause instanceof Error ? cause.message : "无法准备声音，请重试");
      }
    } finally { preparing.current = false; }
  };

  const activate = () => {
    void audio.activate().catch(cause => {
      panic();
      setStatus("error");
      setError(cause instanceof Error ? cause.message : "声音已暂停，请重新准备");
    });
  };

  const hit = (x: number, y: number): number[] => {
    // Pointer capture changes event.target, so use visual hit testing on every move.
    // Black keys have the higher stacking order and therefore win overlap hits.
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-play-notes]");
    if (!element || !performance.current?.contains(element)) return [];
    return element.dataset.playNotes!.split(",").map(Number);
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (status !== "ready" || (event.pointerType === "mouse" && event.button !== 0)) return;
    const notes = hit(event.clientX, event.clientY);
    if (!notes.length) return;
    event.preventDefault();
    activate();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerNotes.down(event.pointerId, notes);
    sync();
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointerNotes.has(event.pointerId)) return;
    event.preventDefault();
    pointerNotes.move(event.pointerId, hit(event.clientX, event.clientY));
    sync();
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    pointerNotes.up(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    sync();
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, source: string, notes: readonly number[]) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (status !== "ready" || event.repeat) return;
    activate();
    pointerNotes.key(source, notes);
    sync();
  };
  const keyUp = (event: KeyboardEvent<HTMLButtonElement>, source: string) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    pointerNotes.keyUp(source);
    sync();
  };
  const renderKey = (midi: number, row: number, black: boolean, style?: CSSProperties) => {
    const note = scaleByPitch.get(midi % 12);
    const name = note?.name ?? NAMES[midi % 12];
    const playing = active.includes(midi);
    const source = `piano:${row}:${midi}`;
    return <button key={midi} type="button" className={`piano-key ${black ? "black" : "white"} ${note ? "in-scale" : ""} ${playing ? "is-playing" : ""}`}
      style={style} data-play-notes={midi} aria-label={`${pretty(name)}${Math.floor(midi / 12) - 1}${note ? `，音阶第${note.degree}级` : ""}`}
      aria-pressed={playing} disabled={status !== "ready"}
      onKeyDown={event => keyDown(event, source, [midi])} onKeyUp={event => keyUp(event, source)}
      onBlur={() => { pointerNotes.keyUp(source); sync(); }}>
      <span className="degree">{note?.degree ?? "·"}</span>
      <span className="key-note">{pretty(name)}<small>{Math.floor(midi / 12) - 1}</small></span>
    </button>;
  };

  return <main className="midide-play">
    <header className="tonality-panel" aria-label="演奏设置">
      <h1 className="sr-only">{title}</h1>
      <label className="select-field"><select aria-label="根音" value={tonic} onChange={event => { panic(); setTonic(event.target.value); }}>{ROOT_OPTIONS.map(root => <option key={root} value={root}>{pretty(root)}</option>)}</select></label>
      <label className="select-field mode-field"><select aria-label="调式" value={mode} onChange={event => { panic(); setMode(event.target.value as Mode); }}>{MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="volume-control"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4zM17 8c3 2 3 6 0 8" /></svg><input aria-label="音量" type="range" min="0" max="1" step="0.01" value={volume} onChange={event => setVolume(Number(event.target.value))} /><output className="sr-only">{Math.round(volume * 100)}%</output></label>
      <span className={`sound-status status-${status}`} role="status" aria-label={status === "ready" ? `${soundLabel}已就绪` : status === "loading" ? "正在准备声音" : status === "paused" ? "声音已暂停" : "请开启声音"}><i /></span>
      <button type="button" className="prepare-button" hidden={status === "ready"} aria-label={status === "paused" ? "恢复声音" : "准备声音"} onClick={() => void prepare()} disabled={status === "loading"}>{status === "loading" ? "…" : "▶"}</button>
      <button type="button" className="panic-button" aria-label="停止全部" title="停止全部" onClick={panic}>■</button>
    </header>
    {error && <p className="audio-error" role="alert">{error}</p>}

    <div className={`performance ${status !== "ready" ? "not-ready" : ""}`} ref={performance}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={panic}
      onLostPointerCapture={event => { pointerNotes.up(event.pointerId); sync(); }} onContextMenu={event => event.preventDefault()}>
      <section className="chord-section" aria-label="调内和弦">
        <div className="chord-row">{chords.map(chord => {
          const source = `chord:${chord.degree}`;
          const playing = chord.notes.every(note => active.includes(note));
          return <button type="button" key={chord.degree} className={`chord-button ${playing ? "is-playing" : ""}`} disabled={status !== "ready"}
            data-play-notes={chord.notes.join(",")} aria-label={`${chord.degreeLabel}，${pretty(chord.symbol)}和弦`} aria-pressed={playing}
            onKeyDown={event => keyDown(event, source, chord.notes)} onKeyUp={event => keyUp(event, source)}
            onBlur={() => { pointerNotes.keyUp(source); sync(); }}>
            <span className="chord-degree">{chord.degreeLabel}</span><strong>{pretty(chord.symbol)}</strong>
          </button>;
        })}</div>
      </section>
      {octaves.map((octave, row) => <section className="keyboard-section" key={row} aria-label={`${row === 0 ? "上排" : "下排"}钢琴键盘`}>
        <label className="octave-control" aria-label={`${row === 0 ? "上排" : "下排"}八度`}><button type="button" aria-label={`${row === 0 ? "上排" : "下排"}降低八度`} disabled={octave <= 1} onClick={() => { panic(); setOctaves(previous => previous.map((value, index) => index === row ? value - 1 : value) as [number, number]); }}>−</button><output>{octave}</output><button type="button" aria-label={`${row === 0 ? "上排" : "下排"}升高八度`} disabled={octave >= 6} onClick={() => { panic(); setOctaves(previous => previous.map((value, index) => index === row ? value + 1 : value) as [number, number]); }}>+</button></label>
        <div className="piano"><div className="white-keys">{[0, 1].flatMap(offset => WHITE.map(pc => renderKey(12 * (octave + offset + 1) + pc, row, false)))}</div><div className="black-keys">{[0, 1].flatMap(offset => BLACK.map(({ pc, after }) => renderKey(12 * (octave + offset + 1) + pc, row, true, { left: `${((offset * 7 + after + 1) / 14) * 100}%` })))}</div></div>
      </section>)}
    </div>

  </main>;
}
