import { useEffect, useRef, useState } from "react";
import { useIde } from "../state/store";
import { applySourceEdits, redoSource, undoSource } from "../editor/editorBus";
import { fillIncompleteMeasures, melodyNoteToRest } from "../editor/sourceOps";
import { downloadBlob } from "../utils/download";
import { useT } from "../i18n/context";

type MenuKind = "file" | "edit";

function selectedMelodySpan(selectedKey: string | null): {
  line: number;
  colStart: number;
  colEnd: number;
} | null {
  if (!selectedKey) return null;
  const [line, colStart, colEnd] = selectedKey.split(":").map(Number);
  if (![line, colStart, colEnd].every((n) => Number.isFinite(n))) return null;
  return { line, colStart, colEnd };
}

export function MenuBar() {
  const { t } = useT();
  const files = useIde((s) => s.files);
  const activeId = useIde((s) => s.activeId);
  const source = useIde((s) => s.source);
  const selectedKey = useIde((s) => s.selectedKey);
  const createFile = useIde((s) => s.createFile);
  const setSelectedKey = useIde((s) => s.setSelectedKey);
  const setPanel = useIde((s) => s.setPanel);
  const panel = useIde((s) => s.panel);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<MenuKind | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const span = selectedMelodySpan(selectedKey);
  const canDeleteMelody = span != null && melodyNoteToRest(source, span).length > 0;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const importFiles = (list: FileList | null) => {
    if (!list) return;
    for (const file of Array.from(list)) {
      void file.text().then((content) => createFile(file.name, content));
    }
    setOpen(null);
  };

  const exportActive = () => {
    const file = files.find((f) => f.id === activeId);
    const name = file?.name?.endsWith(".midide")
      ? file.name
      : `${file?.name ?? "score"}.midide`;
    downloadBlob(source, name, "text/plain;charset=utf-8");
    setOpen(null);
  };

  const fillRests = () => {
    const edits = fillIncompleteMeasures(useIde.getState().source);
    if (edits.length > 0) applySourceEdits(edits);
    setOpen(null);
  };

  const deleteSelectedMelody = () => {
    const cur = selectedMelodySpan(useIde.getState().selectedKey);
    if (!cur) return;
    const edits = melodyNoteToRest(useIde.getState().source, cur);
    if (edits.length > 0) {
      applySourceEdits(edits);
      setSelectedKey(null);
    }
    setOpen(null);
  };

  const trigger = (kind: MenuKind, label: string) => (
    <button
      type="button"
      className={`menu-trigger${open === kind ? " open" : ""}`}
      onClick={() => setOpen((v) => (v === kind ? null : kind))}
      onMouseEnter={() => {
        if (open && open !== kind) setOpen(kind);
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="menu-bar" ref={menuRef}>
      <div className="menu-item">
        {trigger("file", t("menu.file"))}
        {open === "file" && (
          <div className="menu-dropdown">
            <button
              type="button"
              onClick={() => {
                createFile();
                setOpen(null);
              }}
            >
              {t("menu.new")}
            </button>
            <button type="button" onClick={() => inputRef.current?.click()}>
              {t("menu.upload")}
            </button>
            <button type="button" onClick={exportActive} disabled={!activeId}>
              {t("menu.download")}
            </button>
          </div>
        )}
      </div>
      <div className="menu-item">
        {trigger("edit", t("menu.edit"))}
        {open === "edit" && (
          <div className="menu-dropdown">
            <button
              type="button"
              onClick={() => {
                undoSource();
                setOpen(null);
              }}
            >
              {t("menu.undo")}
              <span className="menu-shortcut">Ctrl+Z</span>
            </button>
            <button
              type="button"
              onClick={() => {
                redoSource();
                setOpen(null);
              }}
            >
              {t("menu.redo")}
              <span className="menu-shortcut">Ctrl+Shift+Z</span>
            </button>
            <button type="button" onClick={fillRests} title={t("menu.fillRestsHint")}>
              {t("menu.fillRests")}
            </button>
            <button
              type="button"
              onClick={deleteSelectedMelody}
              disabled={!canDeleteMelody}
              title={t("menu.deleteMelodyHint")}
            >
              {t("menu.deleteMelody")}
              <span className="menu-shortcut">Del</span>
            </button>
          </div>
        )}
      </div>
      <div className="menu-item">
        <button
          type="button"
          className={`menu-trigger${panel === "settings" ? " open" : ""}`}
          onClick={() => {
            setPanel("settings");
            setOpen(null);
          }}
        >
          {t("menu.settings")}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".midide,.txt"
        multiple
        hidden
        onChange={(e) => {
          importFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
