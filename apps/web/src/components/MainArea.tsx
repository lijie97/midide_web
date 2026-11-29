import { useCallback, useEffect, useRef, useState } from "react";
import { EditorPane } from "../editor/EditorPane";
import { FileList } from "./FileList";
import { PianoRoll } from "./PianoRoll";
import { ChordKtv } from "./ChordKtv";
import { IrInspector } from "./IrInspector";
import { LiveChord } from "./LiveChord";
import { ChordRecorder } from "./ChordRecorder";
import { WhistleTuner } from "./WhistleTuner";
import { SettingsPanel } from "./SettingsPanel";
import { EarTrainer } from "./EarTrainer";
import { GuitarSheet } from "./GuitarSheet";
import { useIde } from "../state/store";
import { useT } from "../i18n/context";
import { clampRatio, loadLayoutPrefs, saveLayoutPrefs, type LayoutPrefs } from "../layout/layoutPrefs";

export function MainArea() {
  const panel = useIde((s) => s.panel);
  const activeId = useIde((s) => s.activeId);
  const { t } = useT();

  /** Keep chord recorder mounted after first visit so tab switches don't wipe the session. */
  const [keepRecorder, setKeepRecorder] = useState(false);
  useEffect(() => {
    if (panel === "recorder") setKeepRecorder(true);
  }, [panel]);

  const [layout, setLayout] = useState<LayoutPrefs>(() => loadLayoutPrefs());
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const dragRef = useRef<{ startX: number; startRatio: number } | null>(null);

  const patch = useCallback((partial: Partial<LayoutPrefs>) => {
    setLayout((prev) => {
      let next = { ...prev, ...partial };
      if (next.editorCollapsed && next.panelCollapsed) {
        if (partial.editorCollapsed) next = { ...next, panelCollapsed: false };
        else if (partial.panelCollapsed) next = { ...next, editorCollapsed: false };
        else next = { ...next, panelCollapsed: false };
      }
      saveLayoutPrefs(next);
      return next;
    });
  }, []);

  const splitRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      const split = splitRef.current;
      if (!drag || !split) return;
      const usable = split.clientWidth - 6;
      if (usable <= 0) return;
      const delta = e.clientX - drag.startX;
      const editorRatio = clampRatio(drag.startRatio + delta / usable);
      const cur = layoutRef.current;
      const next = { ...cur, editorRatio };
      layoutRef.current = next;
      setLayout(next);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.classList.remove("is-resizing-col");
      saveLayoutPrefs(layoutRef.current);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const onSplitDown = (e: React.MouseEvent) => {
    if (layout.editorCollapsed || layout.panelCollapsed) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startRatio: layout.editorRatio };
    document.body.classList.add("is-resizing-col");
  };

  const { sidebarCollapsed, editorCollapsed, panelCollapsed, editorRatio } = layout;

  return (
    <div className="main-area">
      <aside className={`sidebar${sidebarCollapsed ? " is-collapsed" : ""}`}>
        {sidebarCollapsed ? (
          <button
            type="button"
            className="col-rail-btn"
            title={t("layout.expandSidebar")}
            onClick={() => patch({ sidebarCollapsed: false })}
          >
            »
          </button>
        ) : (
          <FileList onCollapse={() => patch({ sidebarCollapsed: true })} />
        )}
      </aside>

      <div className="split-region" ref={splitRef}>
        {editorCollapsed ? (
          <button
            type="button"
            className="col-rail"
            title={t("layout.expandEditor")}
            onClick={() => patch({ editorCollapsed: false })}
          >
            <span className="col-rail-label">{t("layout.score")}</span>
          </button>
        ) : (
          <section
            className={`editor-col${panelCollapsed ? " is-grow" : ""}`}
            key={activeId ?? "none"}
            style={panelCollapsed ? undefined : { flex: `0 0 ${editorRatio * 100}%` }}
          >
            <div className="col-head">
              <span>{t("layout.score")}</span>
              <button
                type="button"
                className="col-fold-btn"
                title={t("layout.collapseEditor")}
                onClick={() => patch({ editorCollapsed: true })}
              >
                «
              </button>
            </div>
            <div className="editor-body">
              <EditorPane />
            </div>
          </section>
        )}

        {!editorCollapsed && !panelCollapsed && (
          <div
            className="split-handle"
            onMouseDown={onSplitDown}
            title={t("layout.resize")}
            role="separator"
            aria-orientation="vertical"
          />
        )}

        {panelCollapsed ? (
          <button
            type="button"
            className="col-rail"
            title={t("layout.expandPanel")}
            onClick={() => patch({ panelCollapsed: false })}
          >
            <span className="col-rail-label">{t("layout.panel")}</span>
          </button>
        ) : (
          <section className={`panel-col${editorCollapsed ? " is-grow" : ""}`}>
            <div className="col-head">
              <span>{t("layout.panel")}</span>
              <button
                type="button"
                className="col-fold-btn"
                title={t("layout.collapsePanel")}
                onClick={() => patch({ panelCollapsed: true })}
              >
                »
              </button>
            </div>
            <div className="panel-body">
              {panel === "roll" ? (
                <>
                  <div className="roll-pane">
                    <PianoRoll />
                  </div>
                  <div className="ktv-pane">
                    <ChordKtv />
                  </div>
                </>
              ) : panel === "live" ? (
                <LiveChord />
              ) : panel === "ir" ? (
                <IrInspector />
              ) : panel === "whistle" ? (
                <WhistleTuner />
              ) : panel === "settings" ? (
                <SettingsPanel />
              ) : panel === "ear" ? (
                <EarTrainer />
              ) : panel === "sheet" ? (
                <GuitarSheet />
              ) : null}
              {keepRecorder && (
                <div className="panel-keep-alive" hidden={panel !== "recorder"}>
                  <ChordRecorder active={panel === "recorder"} />
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
