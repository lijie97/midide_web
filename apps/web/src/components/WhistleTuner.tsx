import { useCallback, useEffect, useRef, useState } from "react";
import {
  freqToMidiFloat,
  midiToHz,
  midiToNoteLabel,
  NOTE_NAMES,
  WHISTLE_MAX_HZ,
  WHISTLE_MIN_HZ,
  whistleMic,
  type PitchFrame,
} from "../audio/whistlePitch";
import { midiToDegreeText, snapMidiToKey } from "../editor/sourceOps";
import { useIde } from "../state/store";
import { useT } from "../i18n/context";

const TRACE_MS = 8000;
/** 同一段被瞬间抖动/换气打断,小于这个空隙就并回一段 */
const NOTE_GAP_MS = 100;
/** 与段内均值差超过这么多半音就算换音 */
const NOTE_SPLIT_SEMI = 0.7;
const KEY_OPTIONS = ["C", "G", "D", "A", "E", "B", "F#", "F", "Bb", "Eb", "Ab", "Db", "Gb"];

type TracePoint = { t: number; midi: number | null };

type NoteSeg = { midi: number; t0: number; t1: number };

/**
 * 把轨迹切成稳定音段:按「音高连续性」分段(与段内均值比,不逐帧取整),
 * 吹得稍偏、颤音、滑进音符都不会把段切碎;段的音名取段内均值就近取整。
 */
function findNoteSegments(points: TracePoint[], minMs: number): NoteSeg[] {
  type Acc = { sum: number; n: number; t0: number; t1: number };
  const accs: Acc[] = [];
  let cur: Acc | null = null;
  for (const p of points) {
    if (p.midi == null) {
      // 短暂无声不马上断段,超过 GAP 才断(换气/检测掉帧)
      if (cur && p.t - cur.t1 > NOTE_GAP_MS) {
        accs.push(cur);
        cur = null;
      }
      continue;
    }
    if (
      cur &&
      Math.abs(p.midi - cur.sum / cur.n) <= NOTE_SPLIT_SEMI &&
      p.t - cur.t1 <= NOTE_GAP_MS
    ) {
      cur.sum += p.midi;
      cur.n += 1;
      cur.t1 = p.t;
    } else {
      if (cur) accs.push(cur);
      cur = { sum: p.midi, n: 1, t0: p.t, t1: p.t };
    }
  }
  if (cur) accs.push(cur);

  // 同音相邻段并回(被短噪声切开的长音接上),再按最短时长过滤
  const merged: NoteSeg[] = [];
  for (const a of accs) {
    const s = { midi: Math.round(a.sum / a.n), t0: a.t0, t1: a.t1 };
    const prev = merged[merged.length - 1];
    if (prev && prev.midi === s.midi && s.t0 - prev.t1 < NOTE_GAP_MS) {
      prev.t1 = s.t1;
    } else {
      merged.push(s);
    }
  }
  return merged.filter((s) => s.t1 - s.t0 >= minMs);
}

/** 整数 MIDI 是否落在调内大调音级 */
function isInKeyMidi(midi: number, key: string): boolean {
  return snapMidiToKey(midi, key) === midi;
}

/** 口哨音高识别器:第一步先做"听得准",之后再接进旋律录制 */
export function WhistleTuner() {
  const { t } = useT();
  const irKey = useIde((s) => s.ir.meta.key);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState("");
  const [frame, setFrame] = useState<PitchFrame | null>(null);
  const [key, setKey] = useState(irKey || "C");
  const [snapKey, setSnapKey] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fftCanvasRef = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);
  const hist = useRef<TracePoint[]>([]);
  /** 最近几个有声帧,取中位数让读数稳定 */
  const recent = useRef<number[]>([]);
  const lastUiPush = useRef(0);
  const frameRef = useRef<PitchFrame | null>(null);
  /** 标注最短音长(ms):80bpm 的八分音符 375ms,默认值要能兜住快速乐句 */
  const [minNoteMs, setMinNoteMs] = useState(150);
  const minNoteMsRef = useRef(150);
  const keyRef = useRef(key);
  const snapKeyRef = useRef(snapKey);

  useEffect(() => {
    if (irKey && KEY_OPTIONS.includes(irKey)) {
      setKey(irKey);
      keyRef.current = irKey;
    }
  }, [irKey]);

  const drawTrace = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w === 0 || h === 0) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const keyNow = keyRef.current;
    const snap = snapKeyRef.current;

    // 纵轴范围:围绕最近的音高自适应,至少一个八度
    const voiced = hist.current.filter((p) => p.midi != null) as { t: number; midi: number }[];
    let loM = 70; // 默认 A#4..C7 附近(常见口哨区)
    let hiM = 96;
    if (voiced.length > 0) {
      const ms = voiced.map((p) => p.midi);
      loM = Math.min(...ms) - 3;
      hiM = Math.max(...ms) + 3;
      if (hiM - loM < 12) {
        const mid = (hiM + loM) / 2;
        loM = mid - 6;
        hiM = mid + 6;
      }
    }
    const yOf = (m: number) => h - ((m - loM) / (hiM - loM)) * h;

    // 半音网格;调内音级加亮并标 1234567
    for (let m = Math.ceil(loM); m <= Math.floor(hiM); m++) {
      const y = yOf(m);
      const inKey = isInKeyMidi(m, keyNow);
      const isC = ((m % 12) + 12) % 12 === 0;
      g.strokeStyle = inKey
        ? "rgba(224,176,96,0.40)"
        : isC
          ? "rgba(140,160,200,0.28)"
          : "rgba(140,160,200,0.10)";
      g.lineWidth = inKey ? 1.5 : 1;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      if (inKey) {
        const deg = midiToDegreeText(m, keyNow) ?? "";
        const label = `${midiToNoteLabel(m)} ${deg}`;
        g.fillStyle = "rgba(224,176,96,0.85)";
        g.font = "10px sans-serif";
        g.fillText(label, 4, y - 3);
      } else if (isC) {
        g.fillStyle = "rgba(140,160,200,0.55)";
        g.font = "10px sans-serif";
        g.fillText(midiToNoteLabel(m), 4, y - 3);
      }
    }

    // 音高轨迹:断口(null)处断线
    const now = performance.now();
    const xOf = (tp: number) => w - ((now - tp) / TRACE_MS) * w;
    g.strokeStyle = "#7dd3a8";
    g.lineWidth = 2;
    g.beginPath();
    let pen = false;
    for (const p of hist.current) {
      if (p.midi == null) {
        pen = false;
        continue;
      }
      const x = xOf(p.t);
      const y = yOf(p.midi);
      if (pen) g.lineTo(x, y);
      else g.moveTo(x, y);
      pen = true;
    }
    g.stroke();

    // 长音段:半透明横带 + 音名/唱名标注
    for (const seg of findNoteSegments(hist.current, minNoteMsRef.current)) {
      const noteMidi = snap ? snapMidiToKey(seg.midi, keyNow) : seg.midi;
      const x0 = Math.max(0, xOf(seg.t0));
      const x1 = xOf(seg.t1);
      if (x1 <= 0) continue;
      const y = yOf(snap ? noteMidi : seg.midi);
      g.fillStyle = "rgba(224,176,96,0.18)";
      g.fillRect(x0, y - 5, x1 - x0, 10);
      g.strokeStyle = "rgba(224,176,96,0.8)";
      g.lineWidth = 1;
      g.strokeRect(x0 + 0.5, y - 5.5, x1 - x0 - 1, 11);

      const deg = midiToDegreeText(noteMidi, keyNow);
      const label = deg ? `${midiToNoteLabel(noteMidi)} ${deg}` : midiToNoteLabel(noteMidi);
      g.font = "bold 12px sans-serif";
      const tw = g.measureText(label).width;
      const lx = Math.max(2, Math.min(x0 + 3, w - tw - 4));
      const ly = y - 9 < 12 ? y + 20 : y - 9;
      g.fillStyle = "rgba(16,18,25,0.75)";
      g.fillRect(lx - 2, ly - 11, tw + 6, 14);
      g.fillStyle = "#e0c078";
      g.fillText(label, lx, ly);
    }
  }, []);

  /** 下半:实时 FFT + 调内音级窗(标 1234567);未开调内时退回 CDEFGAB */
  const drawSpectrum = useCallback(() => {
    const cv = fftCanvasRef.current;
    const spec = whistleMic.readSpectrum();
    if (!cv || !spec) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w === 0 || h === 0) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const { spectrum, hzPerBin } = spec;
    const padTop = 14;
    const padBot = 18;
    const plotH = h - padTop - padBot;
    const keyNow = keyRef.current;

    // 横轴:围绕最近音高自适应,至少覆盖一个八度
    let loHz = WHISTLE_MIN_HZ;
    let hiHz = WHISTLE_MAX_HZ;
    const voiced = hist.current.filter((p) => p.midi != null) as { t: number; midi: number }[];
    if (voiced.length > 0) {
      const ms = voiced.map((p) => p.midi);
      const midHz = midiToHz((Math.min(...ms) + Math.max(...ms)) / 2);
      loHz = Math.max(WHISTLE_MIN_HZ, midHz / 1.5);
      hiHz = Math.min(WHISTLE_MAX_HZ, midHz * 1.5);
      if (hiHz - loHz < 600) {
        loHz = Math.max(WHISTLE_MIN_HZ, midHz - 300);
        hiHz = Math.min(WHISTLE_MAX_HZ, midHz + 300);
      }
    }
    const xOf = (hz: number) => ((hz - loHz) / (hiHz - loHz)) * w;

    const loMidi = Math.ceil(freqToMidiFloat(loHz) - 0.5);
    const hiMidi = Math.floor(freqToMidiFloat(hiHz) + 0.5);

    // 调内音级窗(±50¢),标唱名 1234567 + 小号音名
    for (let m = loMidi; m <= hiMidi; m++) {
      if (!isInKeyMidi(m, keyNow)) continue;
      const pc = ((m % 12) + 12) % 12;

      const x0 = xOf(midiToHz(m - 0.5));
      const x1 = xOf(midiToHz(m + 0.5));
      if (x1 <= 0 || x0 >= w) continue;
      g.fillStyle = "rgba(224,176,96,0.12)";
      g.fillRect(Math.max(0, x0), padTop, Math.min(w, x1) - Math.max(0, x0), plotH);
      g.strokeStyle = "rgba(224,176,96,0.35)";
      g.lineWidth = 1;
      g.strokeRect(Math.max(0, x0) + 0.5, padTop + 0.5, Math.min(w, x1) - Math.max(0, x0) - 1, plotH - 1);

      const cx = xOf(midiToHz(m));
      if (cx >= 0 && cx <= w) {
        g.strokeStyle = "rgba(224,176,96,0.55)";
        g.beginPath();
        g.moveTo(cx, padTop);
        g.lineTo(cx, padTop + plotH);
        g.stroke();
      }

      const deg = midiToDegreeText(m, keyNow) ?? String(pc);
      const letter = NOTE_NAMES[pc] + (Math.floor(m / 12) - 1);
      g.font = "bold 11px sans-serif";
      g.fillStyle = "rgba(224,176,96,0.9)";
      const tw = g.measureText(deg).width;
      g.fillText(deg, Math.max(2, Math.min(cx - tw / 2, w - tw - 2)), h - 4);
      g.font = "9px sans-serif";
      g.fillStyle = "rgba(140,160,200,0.65)";
      const tw2 = g.measureText(letter).width;
      g.fillText(letter, Math.max(2, Math.min(cx - tw2 / 2, w - tw2 - 2)), h - 15);
    }

    // 实时 FFT 曲线
    const loBin = Math.max(0, Math.floor(loHz / hzPerBin));
    const hiBin = Math.min(spectrum.length - 1, Math.ceil(hiHz / hzPerBin));
    let minDb = -90;
    let maxDb = -35;
    for (let i = loBin; i <= hiBin; i++) {
      const db = spectrum[i];
      if (db > maxDb) maxDb = db;
      if (db > minDb + 20) minDb = Math.min(minDb, db - 25);
    }
    const dbSpan = Math.max(20, maxDb - minDb);
    const yOf = (db: number) => padTop + plotH - ((db - minDb) / dbSpan) * plotH;

    g.fillStyle = "rgba(125,211,168,0.22)";
    g.beginPath();
    let started = false;
    for (let i = loBin; i <= hiBin; i++) {
      const x = xOf(i * hzPerBin);
      const y = yOf(spectrum[i]);
      if (!started) {
        g.moveTo(x, padTop + plotH);
        g.lineTo(x, y);
        started = true;
      } else {
        g.lineTo(x, y);
      }
    }
    if (started) {
      g.lineTo(xOf(hiBin * hzPerBin), padTop + plotH);
      g.closePath();
      g.fill();
    }

    g.strokeStyle = "#7dd3a8";
    g.lineWidth = 1.5;
    g.beginPath();
    let pen = false;
    for (let i = loBin; i <= hiBin; i++) {
      const x = xOf(i * hzPerBin);
      const y = yOf(spectrum[i]);
      if (pen) g.lineTo(x, y);
      else {
        g.moveTo(x, y);
        pen = true;
      }
    }
    g.stroke();

    // 检测到的基频竖线(吸附后画到调内音位)
    const peak = frameRef.current;
    if (peak) {
      const showHz = snapKeyRef.current
        ? midiToHz(snapMidiToKey(peak.midi, keyNow))
        : peak.freq;
      const px = xOf(showHz);
      if (px >= 0 && px <= w) {
        g.strokeStyle = "#e0b060";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(px, padTop);
        g.lineTo(px, padTop + plotH);
        g.stroke();
      }
    }

    // 轴标签
    g.fillStyle = "rgba(140,160,200,0.5)";
    g.font = "9px sans-serif";
    g.fillText(`${Math.round(loHz)} Hz`, 4, 10);
    g.fillText(`${Math.round(hiHz)} Hz`, w - 44, 10);
    g.fillText(`${keyNow} · 1–7`, w / 2 - 18, 10);
  }, []);

  const loop = useCallback(() => {
    raf.current = requestAnimationFrame(loop);
    const f = whistleMic.read();
    frameRef.current = f;
    const now = performance.now();

    hist.current.push({ t: now, midi: f?.midi ?? null });
    while (hist.current.length > 0 && now - hist.current[0].t > TRACE_MS) hist.current.shift();

    if (f) {
      recent.current.push(f.midi);
      if (recent.current.length > 5) recent.current.shift();
    } else {
      recent.current.length = 0;
    }

    // 读数限速刷新,轨迹/频谱每帧画
    if (now - lastUiPush.current > 66) {
      lastUiPush.current = now;
      setFrame(f);
    }
    drawTrace();
    drawSpectrum();
  }, [drawTrace, drawSpectrum]);

  const start = async () => {
    setErr("");
    try {
      await whistleMic.start();
      hist.current = [];
      recent.current = [];
      setRunning(true);
      raf.current = requestAnimationFrame(loop);
    } catch (e) {
      setErr(t("whistle.micError", { msg: e instanceof Error ? e.message : String(e) }));
    }
  };

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    whistleMic.stop();
    frameRef.current = null;
    setRunning(false);
    setFrame(null);
  }, []);

  useEffect(() => stop, [stop]); // 卸载时关麦克风

  // 中位数读数:比单帧稳,吹颤音也不乱跳;开调内吸附时再吸到 1–7
  const stableMidi = (() => {
    if (recent.current.length === 0 || !frame) return null;
    const s = [...recent.current].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  })();
  const displayMidi =
    stableMidi != null
      ? snapKey
        ? snapMidiToKey(stableMidi, key)
        : Math.round(stableMidi)
      : null;
  const cents =
    stableMidi != null && displayMidi != null
      ? Math.round((stableMidi - displayMidi) * 100)
      : 0;
  const degree = displayMidi != null ? midiToDegreeText(displayMidi, key) : null;
  const level =
    frame != null ? Math.max(0, Math.min(1, (frame.peakDb + 80) / 60)) : 0;

  return (
    <div className="whistle-pane">
      <div className="whistle-toolbar">
        {!running ? (
          <button className="primary-btn" type="button" onClick={() => void start()}>
            {t("whistle.start")}
          </button>
        ) : (
          <button className="danger-btn" type="button" onClick={stop}>
            {t("whistle.stop")}
          </button>
        )}
        <label className="recorder-quantize" title={t("whistle.keyHint")}>
          {t("midi.key")}
          <select
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              keyRef.current = e.target.value;
            }}
          >
            {KEY_OPTIONS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="recorder-quantize" title={t("whistle.snapKeyHint", { key })}>
          <input
            type="checkbox"
            checked={snapKey}
            onChange={(e) => {
              setSnapKey(e.target.checked);
              snapKeyRef.current = e.target.checked;
            }}
          />
          {t("whistle.snapKey")}
        </label>
        <label className="recorder-quantize" title={t("whistle.minNoteHint")}>
          {t("whistle.minNote")}
          <select
            value={minNoteMs}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMinNoteMs(v);
              minNoteMsRef.current = v;
            }}
          >
            <option value={80}>80ms</option>
            <option value={150}>150ms</option>
            <option value={250}>250ms</option>
            <option value={400}>400ms</option>
          </select>
        </label>
        <span className="whistle-hint">{running ? t("whistle.listening") : t("whistle.hint")}</span>
        {err && <span className="whistle-err">{err}</span>}
      </div>

      <div className="whistle-readout">
        <div className="whistle-note">
          {displayMidi != null ? midiToNoteLabel(displayMidi) : "—"}
          {degree && (
            <span className="whistle-degree">
              {t("whistle.degree", { key, deg: degree })}
            </span>
          )}
        </div>
        <div className="whistle-meta">
          <span className="whistle-freq">
            {frame
              ? `${frame.freq.toFixed(1)} Hz · ${t("whistle.tonality", {
                  p: Math.round(frame.tonality * 100),
                })}`
              : running
                ? t("whistle.silent")
                : ""}
          </span>
          <div className="whistle-cents" title={`${cents > 0 ? "+" : ""}${cents}¢`}>
            <div className="whistle-cents-mid" />
            {displayMidi != null && (
              <div
                className={`whistle-cents-needle${Math.abs(cents) <= 15 ? " in-tune" : ""}`}
                style={{ left: `${50 + Math.max(-50, Math.min(50, cents))}%` }}
              />
            )}
          </div>
          <div className="whistle-level">
            <div className="whistle-level-fill" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
        </div>
      </div>

      <div className="whistle-visuals">
        <canvas className="whistle-trace" ref={canvasRef} />
        <canvas className="whistle-fft" ref={fftCanvasRef} />
      </div>
    </div>
  );
}
