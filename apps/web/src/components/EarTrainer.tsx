import { useCallback, useEffect, useRef, useState } from "react";
import {
  compile,
  degreeToMidi,
  encodeMidi,
  makeEarQuestion,
  midiToMotifNote,
  motifToken,
  questionToMidide,
  sameMotif,
  tonicMidide,
  type EarLevel,
  type EarQuestion,
  type MotifNote,
} from "@midide/core";
import { playback } from "../audio/playback";
import { setEarReplayHandler } from "../ear/earBus";
import { useT } from "../i18n/context";
import { webMidi } from "../midi/webMidi";
import { centsFnFor, useSettings } from "../state/settings";
import { useIde } from "../state/store";

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "F", "Bb", "Eb", "Ab"];
const PIANO_LO = 48;
const PIANO_HI = 72;
const WHITE_PC = new Set([0, 2, 4, 5, 7, 9, 11]);

type Accidental = "" | "#" | "b";

export function EarTrainer() {
  const { t } = useT();
  const [level, setLevel] = useState<EarLevel>("beginner");
  const [key, setKey] = useState("C");
  const [leadTonic, setLeadTonic] = useState(true);
  const [question, setQuestion] = useState<EarQuestion>(() => makeEarQuestion({ level: "beginner", key: "C" }));
  const [answer, setAnswer] = useState<Omit<MotifNote, "beats">[]>([]);
  const [accidental, setAccidental] = useState<Accidental>("");
  const [oct, setOct] = useState(0);
  const [result, setResult] = useState<"ok" | "bad" | "reveal" | null>(null);
  const [listens, setListens] = useState(0);
  const [streak, setStreak] = useState(0);
  const [okCount, setOkCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const playingRef = useRef(false);

  const nextQuestion = useCallback(
    (lvl: EarLevel, k: string) => {
      const q = makeEarQuestion({ level: lvl, key: k });
      setQuestion(q);
      setAnswer([]);
      setResult(null);
      setListens(0);
      setAccidental("");
      setOct(0);
    },
    [],
  );

  const playSrc = useCallback(async (src: string, qKey: string) => {
    useIde.getState().stop();
    const ir = compile(src);
    await playback.ensureReady();
    const fn = centsFnFor(useSettings.getState(), qKey);
    const apply = () => playback.applyKeyTuning(fn, [0]);
    apply();
    await playback.playMidi(encodeMidi(ir), apply);
  }, []);

  const playMotif = useCallback(async () => {
    if (playingRef.current) return;
    playingRef.current = true;
    setBusy(true);
    try {
      await playSrc(questionToMidide(question, { withTonic: leadTonic }), question.key);
      setListens((n) => n + 1);
    } finally {
      playingRef.current = false;
      setBusy(false);
    }
  }, [leadTonic, playSrc, question]);

  const playTonic = useCallback(async () => {
    if (playingRef.current) return;
    playingRef.current = true;
    setBusy(true);
    try {
      await playSrc(tonicMidide(question.key), question.key);
    } finally {
      playingRef.current = false;
      setBusy(false);
    }
  }, [playSrc, question.key]);

  useEffect(() => {
    setEarReplayHandler(() => {
      void playMotif();
    });
    return () => setEarReplayHandler(null);
  }, [playMotif]);

  const pushNote = useCallback(
    (note: Omit<MotifNote, "beats">) => {
      if (result) return;
      setAnswer((prev) => (prev.length >= question.notes.length ? prev : [...prev, note]));
    },
    [question.notes.length, result],
  );

  const pushDegree = useCallback(
    (degree: number) => {
      pushNote({ degree, accidental, octaveShift: oct });
      setAccidental("");
    },
    [accidental, oct, pushNote],
  );

  const pushMidi = useCallback(
    (midi: number) => {
      const note = midiToMotifNote(midi, question.key);
      if (note) pushNote(note);
      void playback.ensureReady().then(() => {
        playback.applyKeyTuning(centsFnFor(useSettings.getState(), question.key), [0]);
        playback.liveNoteOn(0, midi, 80);
        window.setTimeout(() => playback.liveNoteOff(0, midi), 280);
      });
    },
    [pushNote, question.key],
  );

  useEffect(() => {
    return webMidi.subscribeLive((ev) => {
      if (ev.type === "on") pushMidi(ev.note);
    });
  }, [pushMidi]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (el?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key >= "1" && e.key <= "7") {
        e.preventDefault();
        pushDegree(Number(e.key));
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        if (!result) setAnswer((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pushDegree, result]);

  const submit = () => {
    if (result || answer.length !== question.notes.length) return;
    const ok = sameMotif(question.notes, answer);
    setResult(ok ? "ok" : "bad");
    setTotal((n) => n + 1);
    if (ok) {
      setOkCount((n) => n + 1);
      setStreak((n) => n + 1);
    } else {
      setStreak(0);
    }
  };

  const whites: number[] = [];
  const blacks: number[] = [];
  for (let m = PIANO_LO; m <= PIANO_HI; m++) {
    if (WHITE_PC.has(((m % 12) + 12) % 12)) whites.push(m);
    else blacks.push(m);
  }

  const selected = new Set(
    (result ? question.notes : answer).map((n) => degreeToMidi(n, question.key)),
  );

  return (
    <div className="ear-pane">
      <div className="ear-toolbar">
        <label className="midi-field">
          <span>{t("ear.level")}</span>
          <select
            value={level}
            onChange={(e) => {
              const lvl = e.target.value as EarLevel;
              setLevel(lvl);
              nextQuestion(lvl, key);
            }}
          >
            <option value="beginner">{t("ear.beginner")}</option>
            <option value="intermediate">{t("ear.intermediate")}</option>
            <option value="advanced">{t("ear.advanced")}</option>
          </select>
        </label>
        <label className="midi-field">
          <span>{t("ear.key")}</span>
          {level === "advanced" ? (
            <strong className="ear-random-key">{t("ear.randomKey", { key: question.key })}</strong>
          ) : (
            <select
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                nextQuestion(level, e.target.value);
              }}
            >
              {KEY_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="midi-check">
          <input type="checkbox" checked={leadTonic} onChange={(e) => setLeadTonic(e.target.checked)} />
          {t("ear.leadTonic")}
        </label>
      </div>

      <p className="ear-hint">{t("ear.hint")}</p>

      <div className="ear-actions">
        <button type="button" className="primary-btn" disabled={busy} onClick={() => void playMotif()}>
          {listens === 0 ? t("ear.play") : t("ear.replay")}
        </button>
        <button type="button" className="ghost-btn" disabled={busy} onClick={() => void playTonic()}>
          {t("ear.tonic")}
        </button>
        <button type="button" className="ghost-btn" disabled={!!result || answer.length !== question.notes.length} onClick={submit}>
          {t("ear.submit")}
        </button>
        <button
          type="button"
          className="ghost-btn"
          disabled={!!result}
          onClick={() => {
            setResult("reveal");
            setStreak(0);
            setTotal((n) => n + 1);
          }}
        >
          {t("ear.reveal")}
        </button>
        <button type="button" className="ghost-btn" onClick={() => nextQuestion(level, key)}>
          {t("ear.next")}
        </button>
      </div>

      <div className="ear-status">
        <span>{t("ear.listens", { n: listens })}</span>
        <span>{t("ear.streak", { n: streak })}</span>
        <span>{t("ear.score", { ok: okCount, n: total })}</span>
      </div>

      <div className={`ear-answer${result === "ok" ? " is-ok" : result === "bad" || result === "reveal" ? " is-bad" : ""}`}>
        <span className="ear-answer-label">{t("ear.yourAnswer")}</span>
        <div className="ear-chips">
          {question.notes.map((_, i) => {
            const tok = answer[i] ? motifToken(answer[i]!) : "·";
            return (
              <button
                key={i}
                type="button"
                className={`ear-chip${answer[i] ? " filled" : ""}`}
                disabled={!!result}
                onClick={() => setAnswer((prev) => prev.filter((_, j) => j !== i))}
              >
                {tok}
              </button>
            );
          })}
        </div>
        {result === "ok" && <div className="ear-result ok">{t("ear.correct")}</div>}
        {(result === "bad" || result === "reveal") && (
          <div className="ear-result bad">{t("ear.answerIs", { notes: question.tokens.join("  ") })}</div>
        )}
        {!result && listens === 0 && <div className="ear-waiting">{t("ear.waiting")}</div>}
      </div>

      <div className="ear-pad">
        <div className="ear-degrees">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <button key={d} type="button" className="ear-deg" disabled={!!result} onClick={() => pushDegree(d)}>
              {accidental}
              {d}
              {oct > 0 ? "'".repeat(oct) : ",".repeat(-oct)}
            </button>
          ))}
        </div>
        <div className="ear-mods">
          <button type="button" className={accidental === "#" ? "active" : ""} onClick={() => setAccidental((a) => (a === "#" ? "" : "#"))}>
            #
          </button>
          <button type="button" className={accidental === "b" ? "active" : ""} onClick={() => setAccidental((a) => (a === "b" ? "" : "b"))}>
            b
          </button>
          <button type="button" className={oct === 1 ? "active" : ""} onClick={() => setOct((v) => (v === 1 ? 0 : 1))}>
            '
          </button>
          <button type="button" className={oct === -1 ? "active" : ""} onClick={() => setOct((v) => (v === -1 ? 0 : -1))}>
            ,
          </button>
          <button type="button" disabled={!!result || answer.length === 0} onClick={() => setAnswer((p) => p.slice(0, -1))}>
            {t("ear.back")}
          </button>
          <button type="button" disabled={!!result || answer.length === 0} onClick={() => setAnswer([])}>
            {t("ear.clear")}
          </button>
        </div>
      </div>

      <p className="ear-piano-hint">{t("ear.pianoHint")}</p>
      <div className="ear-piano" role="group" aria-label="piano">
        <div className="ear-piano-whites">
          {whites.map((m) => (
            <button
              key={m}
              type="button"
              className={`ear-key white${selected.has(m) ? " on" : ""}`}
              disabled={!!result}
              onClick={() => pushMidi(m)}
            />
          ))}
        </div>
        <div className="ear-piano-blacks">
          {blacks.map((m) => {
            const whitesBefore = whites.filter((w) => w < m).length;
            const left = ((whitesBefore - 0.38) / whites.length) * 100;
            return (
              <button
                key={m}
                type="button"
                className={`ear-key black${selected.has(m) ? " on" : ""}`}
                style={{ left: `${left}%` }}
                disabled={!!result}
                onClick={() => pushMidi(m)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
