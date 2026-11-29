import { useEffect } from "react";
import { MainArea } from "./components/MainArea";
import { MenuBar } from "./components/MenuBar";
import { LocalAudioButton } from "./components/LocalAudioButton";
import { MidiSessionHost } from "./components/MidiSessionHost";
import { Transport } from "./components/Transport";
import { useIde } from "./state/store";
import { useT } from "./i18n/context";
import { useGlobalHotkeys } from "./hooks/useGlobalHotkeys";

export function App() {
  useGlobalHotkeys();
  const panel = useIde((s) => s.panel);
  const setPanel = useIde((s) => s.setPanel);
  const halfReadingMode = useIde((s) => s.halfReadingMode);
  const setHalfReadingMode = useIde((s) => s.setHalfReadingMode);
  const ir = useIde((s) => s.ir);
  const errorCount = ir.diagnostics.filter((d) => d.severity === "error").length;
  const warnCount = ir.diagnostics.filter((d) => d.severity === "warning").length;
  const { t, locale, setLocale } = useT();

  useEffect(() => {
    void useIde.getState().init();
  }, []);

  return (
    <div className="app">
      <MidiSessionHost />
      <header className="top-bar">
        <div className="brand">
          {t("brand.name")} <span className="brand-sub">{t("brand.subtitle")}</span>
        </div>
        <MenuBar />
        <div className="top-title">{ir.meta.title ?? ""}</div>
        <div className="top-actions">
          <button
            className={`ghost-btn${halfReadingMode ? " active-toggle" : ""}`}
            onClick={() => setHalfReadingMode(!halfReadingMode)}
            title={halfReadingMode ? t("editor.halfReadingOff") : t("editor.halfReadingOn")}
          >
            {halfReadingMode ? t("editor.halfReadingLabelOn") : t("editor.halfReadingLabelOff")}
          </button>
          <div className="lang-switch">
            {/* Fixed labels — not via t(), so they never flip with locale */}
            <button className={locale === "zh" ? "active" : ""} onClick={() => setLocale("zh")}>
              中文
            </button>
            <button className={locale === "en" ? "active" : ""} onClick={() => setLocale("en")}>
              EN
            </button>
          </div>
          <nav className="panel-tabs">
            <button className={panel === "roll" ? "active" : ""} onClick={() => setPanel("roll")}>
              {t("panels.pianoRoll")}
            </button>
            <button className={panel === "live" ? "active" : ""} onClick={() => setPanel("live")}>
              {t("panels.liveChord")}
            </button>
            <button
              className={panel === "recorder" ? "active" : ""}
              onClick={() => setPanel("recorder")}
            >
              {t("panels.recorder")}
            </button>
            <button
              className={panel === "whistle" ? "active" : ""}
              onClick={() => setPanel("whistle")}
            >
              {t("panels.whistle")}
            </button>
            <button className={panel === "ear" ? "active" : ""} onClick={() => setPanel("ear")}>
              {t("panels.ear")}
            </button>
            <button className={panel === "sheet" ? "active" : ""} onClick={() => setPanel("sheet")}>
              {t("panels.sheet")}
            </button>
            <button className={panel === "ir" ? "active" : ""} onClick={() => setPanel("ir")}>
              {t("panels.irInspector")}
              {errorCount > 0 && <span className="err-badge">{errorCount}</span>}
              {warnCount > 0 && <span className="warn-badge">{warnCount}</span>}
            </button>
          </nav>
          <LocalAudioButton />
        </div>
      </header>

      <MainArea />

      <footer className="bottom-bar">
        <Transport />
      </footer>
    </div>
  );
}
