import { useMemo, useRef, useState } from "react";
import { encodeMidi } from "@midide/core";
import { useIde } from "../state/store";
import { isCustomTuning, performanceIr, useSettings } from "../state/settings";
import { downloadBlob } from "../utils/download";
import { useT } from "../i18n/context";

export function Transport() {
  const ir = useIde((s) => s.ir);
  const playState = useIde((s) => s.playState);
  const playheadBeat = useIde((s) => s.playheadBeat);
  const metronome = useIde((s) => s.metronome);
  const rangeFrom = useIde((s) => s.rangeFrom);
  const rangeTo = useIde((s) => s.rangeTo);
  const synthStatus = useIde((s) => s.synthStatus);
  const synthMessage = useIde((s) => s.synthMessage);
  const files = useIde((s) => s.files);
  const activeId = useIde((s) => s.activeId);
  const seekBeat = useIde((s) => s.seekBeat);
  const { t } = useT();

  const { play, pause, stop, setMetronome, setRange, setPanel } = useIde.getState();
  const temperament = useSettings((s) => s.temperament);
  const a4Hz = useSettings((s) => s.a4Hz);
  const customTuning = isCustomTuning({ temperament, a4Hz });
  const maxBeat = Math.max(0.01, ir.totalBeats);

  // 仅拖动时 seek,避免受控 range 在播放刷新时误触发把进度拽回 0
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [dragBeat, setDragBeat] = useState(0);

  const position = useMemo(() => {
    const beatsPerMeasure = (ir.meta.timeSignature.numerator * 4) / ir.meta.timeSignature.denominator;
    const beat = dragging ? dragBeat : playheadBeat;
    const measure = Math.min(ir.measures.length || 1, Math.floor(beat / beatsPerMeasure) + 1);
    const beatInMeasure = beat - (measure - 1) * beatsPerMeasure;
    return { measure, beat: beatInMeasure + 1 };
  }, [ir, playheadBeat, dragBeat, dragging]);

  const hasErrors = ir.diagnostics.some((d) => d.severity === "error");
  const scrubValue = dragging ? dragBeat : playheadBeat;

  const exportMid = () => {
    const name = (files.find((f) => f.id === activeId)?.name ?? "score").replace(/\.midide$/, "");
    downloadBlob(encodeMidi(performanceIr(ir)).slice().buffer, `${name}.mid`, "audio/midi");
  };

  return (
    <div className="transport">
      <div className="transport-group">
        {playState === "playing" ? (
          <button className="transport-btn" onClick={pause} title={t("transport.pause")}>
            ⏸
          </button>
        ) : (
          <button
            className="transport-btn primary"
            onClick={() => void play()}
            disabled={hasErrors}
            title={hasErrors ? t("transport.scoreErrors") : t("transport.play")}
          >
            ▶
          </button>
        )}
        <button className="transport-btn" onClick={stop} title={t("transport.stop")}>
          ⏹
        </button>
      </div>

      <div className="transport-group position">
        <span className="pos-display">
          {t("transport.measure")} <b>{position.measure}</b> · {t("transport.beat")}{" "}
          <b>{position.beat.toFixed(1)}</b>
        </span>
        <span className="tempo-display">♩= {ir.meta.tempo}</span>
        <span className="tempo-display">
          {ir.meta.timeSignature.numerator}/{ir.meta.timeSignature.denominator}
        </span>
      </div>

      <div className="transport-group scrubber" title={t("transport.scrub")}>
        <input
          type="range"
          min={0}
          max={maxBeat}
          step={0.01}
          value={Math.min(Math.max(0, scrubValue), maxBeat)}
          onPointerDown={() => {
            draggingRef.current = true;
            setDragging(true);
            setDragBeat(playheadBeat);
          }}
          onPointerUp={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            draggingRef.current = false;
            setDragging(false);
            seekBeat(v);
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
            setDragging(false);
          }}
          onChange={(e) => {
            if (!draggingRef.current) return;
            const v = Number(e.target.value);
            setDragBeat(v);
            seekBeat(v);
          }}
        />
      </div>

      <div className="transport-group">
        <label className="range-label">
          {t("transport.range")}
          <input
            type="number"
            min={1}
            max={ir.measures.length}
            placeholder={t("transport.from")}
            value={rangeFrom}
            onChange={(e) => setRange(e.target.value, rangeTo)}
          />
          −
          <input
            type="number"
            min={1}
            max={ir.measures.length}
            placeholder={t("transport.to")}
            value={rangeTo}
            onChange={(e) => setRange(rangeFrom, e.target.value)}
          />
        </label>
        <label className="check-label">
          <input type="checkbox" checked={metronome} onChange={(e) => setMetronome(e.target.checked)} />
          {t("transport.metronome")}
        </label>
      </div>

      <div className="transport-group grow status-area">
        {customTuning && (
          <button
            type="button"
            className="tuning-badge"
            title={t("transport.tuning", { name: t(`settings.names.${temperament}`) })}
            onClick={() => setPanel("settings")}
          >
            {t(`settings.names.${temperament}`)}
            {Math.abs(a4Hz - 440) >= 0.05 ? ` · A${a4Hz}` : ""}
          </button>
        )}
        {hasErrors && <span className="status error">{t("transport.scoreErrors")}</span>}
        {synthStatus === "loading" && <span className="status">{t("transport.loadingSf")}</span>}
        {synthStatus === "error" && (
          <span className="status error" title={synthMessage}>
            {t("transport.sfError", { msg: synthMessage })}
          </span>
        )}
      </div>

      <div className="transport-group">
        <button
          className="ghost-btn"
          onClick={exportMid}
          disabled={hasErrors}
          title={hasErrors ? t("transport.scoreErrors") : undefined}
        >
          {t("transport.exportMid")}
        </button>
      </div>
    </div>
  );
}
