import { useMemo, useState } from "react";
import type { NoteEventIR, TrackIR } from "@midide/core";
import { jumpToSpan } from "../editor/editorBus";
import { spanKey, useIde } from "../state/store";
import { TRACK_COLORS } from "./PianoRoll";
import { useT } from "../i18n/context";

interface Row {
  event: NoteEventIR;
  track: TrackIR;
  trackIdx: number;
}

export function IrInspector() {
  const ir = useIde((s) => s.ir);
  const selectedKey = useIde((s) => s.selectedKey);
  const setSelectedKey = useIde((s) => s.setSelectedKey);
  const [measureFilter, setMeasureFilter] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const { t } = useT();

  const rows = useMemo(() => {
    const out: Row[] = [];
    ir.tracks.forEach((track, trackIdx) => {
      for (const event of track.events) {
        if (measureFilter !== null && event.measureIndex !== measureFilter) continue;
        out.push({ event, track, trackIdx });
      }
    });
    out.sort(
      (a, b) =>
        a.event.startBeat - b.event.startBeat || a.trackIdx - b.trackIdx || a.event.midi - b.event.midi,
    );
    return out;
  }, [ir, measureFilter]);

  const copyJson = async () => {
    await navigator.clipboard.writeText(JSON.stringify(ir, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="ir-inspector">
      <div className="ir-meta">
        <div className="ir-meta-grid">
          <span>
            {t("ir.key")} <b>{ir.meta.key}</b>
          </span>
          <span>
            {t("ir.tempo")} <b>{ir.meta.tempo}</b>
          </span>
          <span>
            {t("ir.time")}{" "}
            <b>
              {ir.meta.timeSignature.numerator}/{ir.meta.timeSignature.denominator}
            </b>
          </span>
          <span>
            {t("ir.measures")} <b>{ir.measures.length}</b>
          </span>
          <span>
            {t("ir.totalBeats")} <b>{round3(ir.totalBeats)}</b>
          </span>
          <span>
            {t("ir.tracks")} <b>{ir.tracks.length}</b>
          </span>
        </div>
        <button className="ghost-btn" onClick={copyJson}>
          {copied ? t("common.copied") : t("ir.copyJson")}
        </button>
      </div>

      {ir.diagnostics.length > 0 && (
        <div className="ir-diagnostics">
          {ir.diagnostics.map((d, i) => (
            <div
              key={i}
              className={`diag diag-${d.severity}`}
              onClick={() => d.span && jumpToSpan(d.span)}
              role={d.span ? "button" : undefined}
            >
              <span className="diag-badge">
                {d.severity === "error"
                  ? t("common.error")
                  : d.severity === "warning"
                    ? t("common.warning")
                    : t("common.info")}
              </span>
              {d.message}
              {d.span && <span className="diag-loc">L{d.span.line}</span>}
            </div>
          ))}
        </div>
      )}

      <div className="ir-filter">
        <label>{t("ir.filter")}</label>
        <select
          value={measureFilter ?? ""}
          onChange={(e) => setMeasureFilter(e.target.value === "" ? null : Number(e.target.value))}
        >
          <option value="">{t("ir.all")}</option>
          {ir.measures.map((m) => (
            <option key={m.index} value={m.index}>
              {t("ir.measureOption", {
                n: m.index,
                a: round3(m.startBeat),
                b: round3(m.startBeat + m.beats),
              })}
            </option>
          ))}
        </select>
        <span className="ir-count">{t("ir.eventCount", { n: rows.length })}</span>
      </div>

      <div className="ir-table-wrap">
        <table className="ir-table">
          <thead>
            <tr>
              <th>{t("ir.colMeasure")}</th>
              <th>{t("ir.colStart")}</th>
              <th>{t("ir.colDur")}</th>
              <th>{t("ir.colPitch")}</th>
              <th>{t("ir.colMidi")}</th>
              <th>{t("ir.colVel")}</th>
              <th>{t("ir.colTrack")}</th>
              <th>{t("ir.colSource")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ event, track, trackIdx }, i) => {
              const key = event.origin ? spanKey(event.origin) : null;
              const selected = key !== null && key === selectedKey;
              return (
                <tr
                  key={i}
                  className={selected ? "selected" : ""}
                  onClick={() => {
                    if (event.origin) {
                      setSelectedKey(spanKey(event.origin));
                      jumpToSpan(event.origin);
                    }
                  }}
                >
                  <td>{event.measureIndex}</td>
                  <td>{round3(event.startBeat)}</td>
                  <td>{round3(event.durationBeats)}</td>
                  <td className="pitch">{event.pitchName}</td>
                  <td>{event.midi}</td>
                  <td>{event.velocity}</td>
                  <td>
                    <span
                      className="dot"
                      style={{ background: TRACK_COLORS[trackIdx % TRACK_COLORS.length] }}
                    />
                    {track.name}
                  </td>
                  <td className="src">
                    {event.sourceText ?? "—"}
                    {event.origin && <span className="diag-loc">L{event.origin.line}</span>}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="empty">
                  {t("ir.empty")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}
