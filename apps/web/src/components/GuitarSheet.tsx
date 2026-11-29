import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_GUITAR_SHEET_OPTIONS,
  guitarAccompanimentTracks,
  scoreToAlphaTex,
  type GuitarSheetOptions,
} from "@midide/core";
import type { AlphaTabApi } from "@coderline/alphatab";
import { useT } from "../i18n/context";
import { createSheetApi, loadAlphaTab, printScore, type AlphaTabModule } from "../sheet/alphaTabSetup";
import { useIde } from "../state/store";
import { downloadBlob } from "../utils/download";

interface SheetPrefs {
  options: Omit<GuitarSheetOptions, "labels">;
  /** -1 = 自动 */
  barsPerRow: number;
  scale: number;
}

const PREFS_KEY = "midide.sheet.v1";
const BARS_PER_ROW_CHOICES = [-1, 2, 3, 4, 5, 6];
const SCALE_CHOICES = [0.7, 0.8, 0.9, 1, 1.1, 1.25];
const RENDER_DEBOUNCE_MS = 300;

function loadPrefs(): SheetPrefs {
  const fallback: SheetPrefs = { options: { ...DEFAULT_GUITAR_SHEET_OPTIONS }, barsPerRow: 4, scale: 0.9 };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SheetPrefs>;
    return {
      options: { ...fallback.options, ...parsed.options },
      barsPerRow: parsed.barsPerRow ?? fallback.barsPerRow,
      scale: parsed.scale ?? fallback.scale,
    };
  } catch {
    return fallback;
  }
}

function safeFileName(title: string | undefined): string {
  return (title?.trim() || "score").replace(/[\\/:*?"<>|]+/g, "_");
}

type Toggle = "jianpu" | "melodyTab" | "accompaniment" | "chordDiagrams" | "strumMarks" | "annotations";
const TOGGLES: Toggle[] = ["jianpu", "melodyTab", "accompaniment", "chordDiagrams", "strumMarks", "annotations"];

export function GuitarSheet() {
  const { t } = useT();
  const ir = useIde((s) => s.ir);
  const [prefs, setPrefs] = useState<SheetPrefs>(loadPrefs);
  const [api, setApi] = useState<AlphaTabApi | null>(null);
  const [status, setStatus] = useState<"loading" | "rendering" | "ready">("loading");
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const moduleRef = useRef<AlphaTabModule | null>(null);

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  const guitarTracks = useMemo(() => guitarAccompanimentTracks(ir), [ir]);
  const hasContent = ir.chords.some((c) => c.symbol.toUpperCase() !== "O") || ir.tracks.some((tr) => tr.kind === "melody" && tr.events.length > 0);

  const tex = useMemo(
    () =>
      scoreToAlphaTex(ir, {
        ...prefs.options,
        labels: { melody: t("sheet.melodyLabel"), accompaniment: t("sheet.accompanimentLabel") },
      }),
    [ir, prefs.options, t],
  );

  useEffect(() => {
    let disposed = false;
    let instance: AlphaTabApi | null = null;
    loadAlphaTab()
      .then((at) => {
        if (disposed || !hostRef.current) return;
        moduleRef.current = at;
        const { barsPerRow, scale } = loadPrefs();
        instance = createSheetApi(at, hostRef.current, { barsPerRow, scale });
        instance.error.on((e) => {
          setError(e?.message ?? String(e));
          setStatus("ready");
        });
        instance.renderFinished.on(() => setStatus("ready"));
        setApi(instance);
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setStatus("ready");
      });
    return () => {
      disposed = true;
      instance?.destroy();
      setApi(null);
    };
  }, []);

  useEffect(() => {
    if (!api || !hasContent) return;
    const handle = window.setTimeout(() => {
      setError(null);
      setStatus("rendering");
      const trackCount = (tex.match(/\\track\b/g) ?? []).length;
      try {
        api.tex(tex, Array.from({ length: Math.max(1, trackCount) }, (_, i) => i));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setStatus("ready");
      }
    }, RENDER_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [api, tex, hasContent]);

  useEffect(() => {
    if (!api) return;
    if (api.settings.display.barsPerRow === prefs.barsPerRow && api.settings.display.scale === prefs.scale) return;
    api.settings.display.barsPerRow = prefs.barsPerRow;
    api.settings.display.scale = prefs.scale;
    api.updateSettings();
    if (api.score) api.render();
  }, [api, prefs.barsPerRow, prefs.scale]);

  const setOption = <K extends keyof SheetPrefs["options"]>(key: K, value: SheetPrefs["options"][K]) =>
    setPrefs((p) => ({ ...p, options: { ...p.options, [key]: value } }));

  const print = () => {
    const at = moduleRef.current;
    if (!api?.score || !at || printing) return;
    setPrinting(true);
    const tracks = api.tracks.map((tr) => tr.index);
    printScore(at, api.score, tracks, { barsPerRow: prefs.barsPerRow, title: ir.meta.title?.trim() || "score" })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setPrinting(false));
  };

  const exportGuitarPro = () => {
    const at = moduleRef.current;
    if (!api?.score || !at) return;
    try {
      const data = new at.exporter.Gp7Exporter().export(api.score, api.settings);
      downloadBlob(data as Uint8Array<ArrayBuffer>, `${safeFileName(ir.meta.title)}.gp`, "application/octet-stream");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const exportTex = () => {
    downloadBlob(tex, `${safeFileName(ir.meta.title)}.alphatex`, "text/plain;charset=utf-8");
  };

  const ready = !!api?.score && !error;

  return (
    <div className="sheet-pane">
      <div className="sheet-toolbar">
        <div className="sheet-toggles">
          {TOGGLES.map((key) => (
            <label key={key} className="check-label">
              <input type="checkbox" checked={prefs.options[key]} onChange={(e) => setOption(key, e.target.checked)} />
              {t(`sheet.${key}`)}
            </label>
          ))}
        </div>
        <div className="sheet-controls">
          {guitarTracks.length > 1 && (
            <label className="check-label">
              {t("sheet.accompanimentTrack")}
              <select
                value={prefs.options.accompanimentPattern ?? guitarTracks[0].patternName ?? ""}
                onChange={(e) => setOption("accompanimentPattern", e.target.value)}
              >
                {guitarTracks.map((tr) => (
                  <option key={tr.id} value={tr.patternName ?? ""}>
                    {tr.patternName ?? tr.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="check-label">
            {t("sheet.barsPerRow")}
            <select
              value={prefs.barsPerRow}
              onChange={(e) => setPrefs((p) => ({ ...p, barsPerRow: Number(e.target.value) }))}
            >
              {BARS_PER_ROW_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n < 0 ? t("sheet.barsAuto") : n}
                </option>
              ))}
            </select>
          </label>
          <label className="check-label">
            {t("sheet.zoom")}
            <select value={prefs.scale} onChange={(e) => setPrefs((p) => ({ ...p, scale: Number(e.target.value) }))}>
              {SCALE_CHOICES.map((s) => (
                <option key={s} value={s}>
                  {Math.round(s * 100)}%
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="ghost-btn" disabled={!ready} onClick={exportTex}>
            {t("sheet.exportTex")}
          </button>
          <button type="button" className="ghost-btn" disabled={!ready} onClick={exportGuitarPro}>
            {t("sheet.exportGp")}
          </button>
          <button type="button" className="ghost-btn active-toggle" disabled={!ready || printing} onClick={print} title={t("sheet.printHint")}>
            {t("sheet.print")}
          </button>
        </div>
      </div>
      {(error || (prefs.options.accompaniment && guitarTracks.length === 0 && hasContent)) && (
        <div className={`sheet-notice${error ? " is-error" : ""}`}>
          {error ? `${t("sheet.renderError")}: ${error}` : t("sheet.noGuitarTrack")}
        </div>
      )}
      <div className="sheet-scroll">
        {!hasContent ? (
          <div className="sheet-empty">{t("sheet.empty")}</div>
        ) : (
          status !== "ready" && <div className="sheet-status">{t(status === "loading" ? "sheet.loading" : "sheet.rendering")}</div>
        )}
        <div className="sheet-paper" hidden={!hasContent}>
          <div ref={hostRef} />
        </div>
      </div>
    </div>
  );
}
