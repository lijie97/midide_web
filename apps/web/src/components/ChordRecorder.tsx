import { useCallback, useEffect, useRef, useState } from "react";
import { useMidiInput } from "../midi/useMidiInput";
import { exportChordGridToMidide, type MidideProjectMeta } from "../midi/exportMidide";
import { ensureAudio, playMetronomeClick } from "../midi/metronomeClick";
import { downloadBlob } from "../utils/download";
import { useIde } from "../state/store";
import { useT } from "../i18n/context";
import { MidiConnectBar } from "./MidiConnectBar";

type Mode = "metronome" | "free";

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "B", "F#", "F", "Bb", "Eb", "Ab", "Db", "Gb"];
const DEFAULT_ROWS = 8;

type Project = MidideProjectMeta & {
  mode: Mode;
  freeHoldSec: number;
};

type Props = {
  /** False when another panel tab is shown (component stays mounted). */
  active?: boolean;
};

export function ChordRecorder({ active = true }: Props) {
  const { t } = useT();
  const createFile = useIde((s) => s.createFile);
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

  const [project, setProject] = useState<Project | null>(null);
  const [cells, setCells] = useState<string[]>([]);
  const [selected, setSelected] = useState(0);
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
    freeHoldSec: 0.35,
  });

  const recordingRef = useRef(false);
  const pausedRef = useRef(false);
  const waitingRef = useRef(false);
  const selectedRef = useRef(0);
  const cellsRef = useRef<string[]>([]);
  const projectRef = useRef<Project | null>(null);
  const beatChordDur = useRef<Map<string, number>>(new Map());
  const lastChordChange = useRef(0);
  const lastChordName = useRef<string | null>(null);
  const freeStable = useRef<{ name: string | null; since: number }>({ name: null, since: 0 });
  const liveChordRef = useRef<string | null>(null);
  const metroTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const freeRaf = useRef(0);

  useEffect(() => {
    recordingRef.current = recording;
    pausedRef.current = paused;
    waitingRef.current = waitingFirst;
    selectedRef.current = selected;
    cellsRef.current = cells;
    projectRef.current = project;
  }, [recording, paused, waitingFirst, selected, cells, project]);

  // Leaving the tab: pause so metronome/free capture doesn't keep running in the background.
  useEffect(() => {
    if (!active && recordingRef.current && !pausedRef.current) {
      setPaused(true);
      setStatusText(t("recorder.pausedByTab"));
    }
  }, [active, t]);

  const stopMetronome = useCallback(() => {
    if (metroTimer.current) {
      clearTimeout(metroTimer.current);
      metroTimer.current = null;
    }
    cancelAnimationFrame(freeRaf.current);
  }, []);

  const writeCell = useCallback((index: number, chord: string) => {
    setCells((prev) => {
      const next = [...prev];
      if (index >= 0 && index < next.length) next[index] = chord;
      cellsRef.current = next;
      return next;
    });
  }, []);

  const advance = useCallback(() => {
    setSelected((i) => {
      const next = Math.min(i + 1, cellsRef.current.length - 1);
      selectedRef.current = next;
      return next;
    });
  }, []);

  /** Metronome: flush longest-held chord of previous beat, then advance. */
  const flushBeatChord = useCallback(() => {
    const now = performance.now();
    if (lastChordName.current) {
      const elapsed = now - lastChordChange.current;
      const prev = lastChordName.current;
      beatChordDur.current.set(prev, (beatChordDur.current.get(prev) ?? 0) + elapsed);
    }
    let best = "";
    let bestDur = 0;
    for (const [name, dur] of beatChordDur.current) {
      if (dur > bestDur) {
        bestDur = dur;
        best = name;
      }
    }
    beatChordDur.current.clear();
    lastChordName.current = null;
    lastChordChange.current = now;
    if (best) writeCell(selectedRef.current, best);
    advance();
  }, [advance, writeCell]);

  const startMetronomeLoop = useCallback(
    async (proj: Project) => {
      await ensureAudio();
      const interval = 60_000 / proj.tempo;
      const preWindow = 200;
      let beatCounter = -proj.beatsPerBar; // 1 bar count-in

      const tick = () => {
        if (!recordingRef.current) return;
        if (pausedRef.current) {
          metroTimer.current = setTimeout(tick, 100);
          return;
        }

        if (beatCounter < 0) {
          const b = ((-beatCounter - 1) % proj.beatsPerBar) + 1;
          setBeatInBar(-b);
          playMetronomeClick(b === 1, true);
          beatCounter += 1;
          metroTimer.current = setTimeout(tick, interval);
          return;
        }

        const b = (beatCounter % proj.beatsPerBar) + 1;
        setBeatInBar(b);
        playMetronomeClick(b === 1, false);
        lastChordChange.current = performance.now();
        beatChordDur.current.clear();
        lastChordName.current = null;

        const waitAdvance = Math.max(0, interval - preWindow);
        metroTimer.current = setTimeout(() => {
          if (!recordingRef.current || pausedRef.current) {
            metroTimer.current = setTimeout(tick, 100);
            return;
          }
          flushBeatChord();
          metroTimer.current = setTimeout(() => {
            beatCounter += 1;
            tick();
          }, preWindow);
        }, waitAdvance);
      };

      tick();
    },
    [flushBeatChord],
  );

  const startFreeLoop = useCallback(() => {
    const loop = () => {
      if (!recordingRef.current) return;
      freeRaf.current = requestAnimationFrame(loop);
      if (pausedRef.current || waitingRef.current) return;

      const proj = projectRef.current;
      if (!proj) return;
      const now = performance.now();
      const chordName = liveChordRef.current;

      if (chordName !== freeStable.current.name) {
        // Previous chord held long enough? (on change)
        if (freeStable.current.name) {
          const held = (now - freeStable.current.since) / 1000;
          if (held >= proj.freeHoldSec) {
            writeCell(selectedRef.current, freeStable.current.name);
            advance();
          }
        }
        freeStable.current = { name: chordName, since: now };
        return;
      }

      if (chordName && (now - freeStable.current.since) / 1000 >= proj.freeHoldSec) {
        writeCell(selectedRef.current, chordName);
        advance();
        freeStable.current = { name: null, since: now };
      }
    };
    freeRaf.current = requestAnimationFrame(loop);
  }, [advance, writeCell]);

  // Track chord durations while recording
  useEffect(() => {
    liveChordRef.current = noteState.chord?.name ?? null;
    if (!recording || paused) return;
    const chordName = liveChordRef.current;
    const now = performance.now();
    const proj = projectRef.current;

    if (waitingRef.current && noteState.notes.length > 0) {
      setWaitingFirst(false);
      waitingRef.current = false;
      setStatusText(t("recorder.recording"));
      if (proj?.mode === "metronome") void startMetronomeLoop(proj);
      else startFreeLoop();
    }

    if (waitingRef.current) return;

    if (proj?.mode === "metronome" && beatInBar > 0) {
      if (chordName !== lastChordName.current) {
        if (lastChordName.current) {
          const elapsed = now - lastChordChange.current;
          const prev = lastChordName.current;
          beatChordDur.current.set(prev, (beatChordDur.current.get(prev) ?? 0) + elapsed);
        }
        lastChordChange.current = now;
        lastChordName.current = chordName;
      }
    }
  }, [noteState, recording, paused, beatInBar, startMetronomeLoop, startFreeLoop, t]);

  const setupProject = () => {
    const proj: Project = {
      title: draft.title.trim() || "未命名",
      key: draft.key,
      tempo: draft.tempo,
      beatsPerBar: draft.beatsPerBar,
      beatUnit: draft.beatUnit,
      barsPerRow: draft.barsPerRow,
      mode: draft.mode,
      freeHoldSec: draft.freeHoldSec,
    };
    const total = DEFAULT_ROWS * proj.barsPerRow * proj.beatsPerBar;
    stopMetronome();
    setProject(proj);
    projectRef.current = proj;
    setCells(Array(total).fill(""));
    setSelected(0);
    setRecording(false);
    setPaused(false);
    setWaitingFirst(false);
    setBeatInBar(0);
    setKey(proj.key);
    setStatusText(t("recorder.ready"));
  };

  const startRecording = async () => {
    if (!project) return;
    await ensureAudio();
    setRecording(true);
    setPaused(false);
    setWaitingFirst(true);
    waitingRef.current = true;
    recordingRef.current = true;
    freeStable.current = { name: null, since: 0 };
    beatChordDur.current.clear();
    setStatusText(t("recorder.waitFirst"));
  };

  const stopRecording = () => {
    stopMetronome();
    setRecording(false);
    setPaused(false);
    setWaitingFirst(false);
    setBeatInBar(0);
    setStatusText(t("recorder.stopped"));
  };

  const togglePause = () => {
    setPaused((p) => !p);
  };

  const clearCurrent = () => writeCell(selected, "");
  const clearAll = () => {
    if (!confirm(t("recorder.clearAllConfirm"))) return;
    setCells((prev) => prev.map(() => ""));
  };

  const addRow = () => {
    if (!project) return;
    const n = project.barsPerRow * project.beatsPerBar;
    setCells((prev) => [...prev, ...Array(n).fill("")]);
  };

  const exportFile = () => {
    if (!project) return;
    const text = exportChordGridToMidide(project, cells);
    downloadBlob(text, `${project.title}.midide`, "text/plain;charset=utf-8");
    setStatusText(t("recorder.exported"));
  };

  const openInEditor = () => {
    if (!project) return;
    const text = exportChordGridToMidide(project, cells);
    createFile(`${project.title}.midide`, text);
    setStatusText(t("recorder.opened"));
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

      {!project ? (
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
                    setDraft({ ...draft, freeHoldSec: Number(e.target.value) || 0.35 })
                  }
                />
              </label>
            )}
          </div>
          <button className="primary-btn" type="button" onClick={setupProject}>
            {t("recorder.create")}
          </button>
        </div>
      ) : (
        <>
          <div className="recorder-info">
            <strong>{project.title}</strong>
            <span>
              {project.key} · {project.tempo} BPM · {project.beatsPerBar}/{project.beatUnit} ·{" "}
              {project.mode === "free" ? t("recorder.modeFree") : t("recorder.modeMetro")}
            </span>
            <button className="ghost-btn" type="button" onClick={() => { stopRecording(); setProject(null); }}>
              {t("recorder.newProject")}
            </button>
          </div>

          <div className="recorder-controls">
            {!recording ? (
              <button className="primary-btn" type="button" onClick={() => void startRecording()}>
                {t("recorder.record")}
              </button>
            ) : (
              <>
                <button className="ghost-btn" type="button" onClick={togglePause}>
                  {paused ? t("recorder.resume") : t("recorder.pause")}
                </button>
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
            <button className="ghost-btn" type="button" onClick={openInEditor}>
              {t("recorder.openEditor")}
            </button>
          </div>

          <div className="recorder-live">
            <span className="recorder-live-chord">{liveChord}</span>
            {project.mode === "metronome" && (
              <span className="recorder-beat">
                {beatInBar < 0
                  ? t("recorder.countIn", { b: Math.abs(beatInBar) })
                  : beatInBar > 0
                    ? t("recorder.beat", { b: beatInBar })
                    : "♩"}
              </span>
            )}
          </div>

          <div className="recorder-grid">
            {Array.from({ length: Math.ceil(cells.length / (project.barsPerRow * project.beatsPerBar)) }).map(
              (_, row) => {
                const cols = project.barsPerRow * project.beatsPerBar;
                const start = row * cols;
                return (
                  <div className="recorder-row" key={row}>
                    {cells.slice(start, start + cols).map((chord, i) => {
                      const idx = start + i;
                      const isBarStart = i % project.beatsPerBar === 0;
                      return (
                        <button
                          key={idx}
                          type="button"
                          className={[
                            "recorder-cell",
                            isBarStart ? "bar-start" : "",
                            idx === selected ? "selected" : "",
                            recording && idx === selected ? "recording" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => {
                            if (!recording) setSelected(idx);
                          }}
                        >
                          {chord || "·"}
                        </button>
                      );
                    })}
                  </div>
                );
              },
            )}
          </div>

          <div className="recorder-status">{statusText}</div>
        </>
      )}
    </div>
  );
}
