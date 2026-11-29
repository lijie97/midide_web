import { useState } from "react";
import {
  HUMANIZE_LEVELS,
  TEMPERAMENTS,
  compile,
  encodeMidi,
  keyToPitchClass,
  scaleOffsets,
  temperamentInfo,
  type HumanizeLevel,
} from "@midide/core";
import { playback } from "../audio/playback";
import { useT } from "../i18n/context";
import { A4_PRESETS, centsFnFor, syncPlaybackTuning, useSettings } from "../state/settings";
import { useIde } from "../state/store";

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "B", "F#", "F", "Bb", "Eb", "Ab", "Db"];
const PC_LABELS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

function fmtCents(c: number): string {
  if (Math.abs(c) < 0.05) return "0";
  const n = c.toFixed(1);
  return c > 0 ? `+${n}` : n;
}

async function playSnippet(src: string, scoreKey: string, forceEqual = false): Promise<void> {
  useIde.getState().stop();
  const ir = compile(src);
  await playback.ensureReady();
  const settings = useSettings.getState();
  const fn = forceEqual ? null : centsFnFor(settings, scoreKey);
  playback.applyKeyTuning(fn, [0]);
  await playback.playMidi(encodeMidi(ir), () => playback.applyKeyTuning(fn, [0]));
}

export function SettingsPanel() {
  const { t } = useT();
  const scoreKey = useIde((s) => s.ir.meta.key);
  const temperament = useSettings((s) => s.temperament);
  const a4Hz = useSettings((s) => s.a4Hz);
  const tonicMode = useSettings((s) => s.tonicMode);
  const fixedTonic = useSettings((s) => s.fixedTonic);
  const humanizeAmount = useSettings((s) => s.humanize);
  const fileHumanize = useIde((s) => s.ir.meta.raw["HUMANIZE"]);
  const drumVariation = useSettings((s) => s.drumVariation);
  const fileDrumVariation = useIde((s) => s.ir.meta.raw["DRUM_VARIATION"]);
  const keyed = temperamentInfo(temperament).keyed;
  const tonic = !keyed ? "C" : tonicMode === "fixed" ? fixedTonic : scoreKey;
  const offsets = scaleOffsets(temperament, keyed ? keyToPitchClass(tonic) : 0);
  const [busy, setBusy] = useState<string | null>(null);

  const apply = (patch: () => void) => {
    patch();
    queueMicrotask(() => syncPlaybackTuning(useIde.getState().ir.meta.key));
  };

  const runPreview = (kind: "triad" | "scale" | "equal") => {
    if (busy) return;
    setBusy(kind);
    const key = keyed ? tonic : scoreKey;
    const src =
      kind === "scale"
        ? `#TITLE=scale\n#KEY=${key}\n#TEMPO=96\n#UNIT=q\n#CHORD_PATTERN=\n\n1e 2e 3e 4e 5e 6e 7e 1'q ||\n`
        : `#TITLE=triad\n#KEY=${key}\n#TEMPO=80\n#UNIT=q\n#CHORD_PATTERN=block\n\n${key} 1h ||\n`;
    void playSnippet(src, key, kind === "equal").finally(() => setBusy(null));
  };

  return (
    <div className="settings-pane">
      <header className="settings-head">
        <h2>{t("settings.title")}</h2>
        <p>{t("settings.temperamentHint")}</p>
      </header>

      <section className="settings-section">
        <h3>{t("settings.temperament")}</h3>
        <div className="temperament-list">
          {TEMPERAMENTS.map((info) => (
            <button
              key={info.id}
              type="button"
              className={`temperament-card${temperament === info.id ? " active" : ""}`}
              onClick={() => apply(() => useSettings.getState().setTemperament(info.id))}
            >
              <strong>{t(`settings.names.${info.id}`)}</strong>
              <span>{t(`settings.blurb.${info.id}`)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section settings-row">
        <label className="settings-field">
          <span>{t("settings.a4")}</span>
          <div className="a4-row">
            <input
              type="number"
              min={380}
              max={480}
              step={0.1}
              value={a4Hz}
              onChange={(e) => apply(() => useSettings.getState().setA4Hz(Number(e.target.value)))}
            />
            <span className="settings-unit">{t("settings.a4Unit")}</span>
            <div className="a4-presets">
              {A4_PRESETS.map((hz) => (
                <button
                  key={hz}
                  type="button"
                  className={Math.abs(a4Hz - hz) < 0.05 ? "active" : ""}
                  onClick={() => apply(() => useSettings.getState().setA4Hz(hz))}
                >
                  {hz}
                </button>
              ))}
            </div>
          </div>
        </label>
      </section>

      <section className="settings-section">
        <h3>{t("settings.humanize")}</h3>
        <p className="settings-note">{t("settings.humanizeHint")}</p>
        <div className="humanize-row">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={humanizeAmount}
            onChange={(e) => useSettings.getState().setHumanize(Number(e.target.value))}
          />
          <span className="settings-unit">{humanizeAmount}</span>
          <div className="a4-presets">
            {(Object.keys(HUMANIZE_LEVELS) as HumanizeLevel[]).map((level) => (
              <button
                key={level}
                type="button"
                className={humanizeAmount === HUMANIZE_LEVELS[level] ? "active" : ""}
                onClick={() => useSettings.getState().setHumanize(HUMANIZE_LEVELS[level])}
              >
                {t(`settings.humanizeLevels.${level}`)}
              </button>
            ))}
          </div>
        </div>
        {fileHumanize !== undefined && (
          <p className="settings-note humanize-override">
            {t("settings.humanizeFileOverride")}
            {fileHumanize}
          </p>
        )}
        <p className="settings-note">{t("settings.humanizeFileHint")}</p>
      </section>

      <section className="settings-section">
        <h3>{t("settings.drumVariation")}</h3>
        <p className="settings-note">{t("settings.drumVariationHint")}</p>
        <div className="humanize-row">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={drumVariation}
            onChange={(e) => useSettings.getState().setDrumVariation(Number(e.target.value))}
          />
          <span className="settings-unit">{drumVariation}</span>
          <div className="a4-presets">
            {(Object.keys(HUMANIZE_LEVELS) as HumanizeLevel[]).map((level) => (
              <button
                key={level}
                type="button"
                className={drumVariation === HUMANIZE_LEVELS[level] ? "active" : ""}
                onClick={() => useSettings.getState().setDrumVariation(HUMANIZE_LEVELS[level])}
              >
                {t(`settings.humanizeLevels.${level}`)}
              </button>
            ))}
          </div>
        </div>
        {fileDrumVariation !== undefined && (
          <p className="settings-note humanize-override">
            {t("settings.drumVariationFileOverride")}
            {fileDrumVariation}
          </p>
        )}
        <p className="settings-note">{t("settings.drumVariationFileHint")}</p>
      </section>

      <section className="settings-section">
        <h3>{t("settings.tonic")}</h3>
        <p className="settings-note">{t("settings.tonicHint")}</p>
        <div className="tonic-row">
          <label className={`check-label${keyed ? "" : " is-disabled"}`}>
            <input
              type="radio"
              name="tonic-mode"
              checked={tonicMode === "score"}
              disabled={!keyed}
              onChange={() => apply(() => useSettings.getState().setTonicMode("score"))}
            />
            {t("settings.tonicScore")}
            <em>#{scoreKey}</em>
          </label>
          <label className={`check-label${keyed ? "" : " is-disabled"}`}>
            <input
              type="radio"
              name="tonic-mode"
              checked={tonicMode === "fixed"}
              disabled={!keyed}
              onChange={() => apply(() => useSettings.getState().setTonicMode("fixed"))}
            />
            {t("settings.tonicFixed")}
            <select
              value={fixedTonic}
              disabled={!keyed || tonicMode !== "fixed"}
              onChange={(e) => apply(() => useSettings.getState().setFixedTonic(e.target.value))}
            >
              {KEY_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="settings-section">
        <h3>{t("settings.offsets")}</h3>
        <div className="cents-table">
          {PC_LABELS.map((name, i) => (
            <div key={name} className="cents-cell">
              <b>{name}</b>
              <span>{fmtCents(offsets[i] ?? 0)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3>{t("settings.preview")}</h3>
        <div className="settings-actions">
          <button type="button" className="ghost-btn" disabled={!!busy} onClick={() => runPreview("triad")}>
            {t("settings.previewTriad")}
          </button>
          <button type="button" className="ghost-btn" disabled={!!busy} onClick={() => runPreview("scale")}>
            {t("settings.previewScale")}
          </button>
          <button type="button" className="ghost-btn" disabled={!!busy} onClick={() => runPreview("equal")}>
            {t("settings.previewEqual")}
          </button>
        </div>
      </section>
    </div>
  );
}
