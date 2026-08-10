import { useRef, useState } from "react";
import { titleFromSource, useIde } from "../state/store";
import { downloadBlob } from "../utils/download";
import { useT } from "../i18n/context";

/** 列表显示歌曲名(= #TITLE),没有标题时退回文件名 */
function songLabel(
  file: { id: string; name: string; content: string },
  activeId: string | null,
  activeTitle: string | undefined,
): string {
  if (file.id === activeId && activeTitle?.trim()) return activeTitle.trim();
  return titleFromSource(file.content) || file.name.replace(/\.midide$/i, "");
}

export function FileList({ onCollapse }: { onCollapse?: () => void }) {
  const files = useIde((s) => s.files);
  const activeId = useIde((s) => s.activeId);
  const activeTitle = useIde((s) => s.ir.meta.title);
  const { selectFile, createFile, deleteFile, renameFile } = useIde.getState();
  const inputRef = useRef<HTMLInputElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const { t } = useT();

  const importFiles = (list: FileList | null) => {
    if (!list) return;
    for (const file of Array.from(list)) {
      void file.text().then((content) => createFile(file.name, content));
    }
  };

  const exportMidide = (id: string) => {
    const file = files.find((f) => f.id === id);
    if (file) {
      downloadBlob(
        file.content,
        file.name.endsWith(".midide") ? file.name : `${file.name}.midide`,
        "text/plain;charset=utf-8",
      );
    }
  };

  const commitRename = () => {
    if (renamingId && renameValue.trim()) renameFile(renamingId, renameValue.trim());
    setRenamingId(null);
  };

  return (
    <div className="file-list">
      <div className="file-list-header">
        <span>{t("files.title")}</span>
        <div className="file-list-actions">
          <button className="icon-btn" title={t("files.import")} onClick={() => inputRef.current?.click()}>
            ⇪
          </button>
          <button className="icon-btn" title={t("files.new")} onClick={() => createFile()}>
            ＋
          </button>
          {onCollapse && (
            <button className="icon-btn" title={t("layout.collapseSidebar")} onClick={onCollapse}>
              «
            </button>
          )}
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
      <div className="file-items">
        {files.map((f) => {
          const label = songLabel(f, activeId, activeTitle);
          return (
            <div
              key={f.id}
              className={`file-item${f.id === activeId ? " active" : ""}`}
              onClick={() => selectFile(f.id)}
              onDoubleClick={() => {
                setRenamingId(f.id);
                setRenameValue(label);
              }}
            >
              {renamingId === f.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => e.key === "Enter" && commitRename()}
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <span className="file-name" title={f.name}>
                  {label}
                </span>
              )}
              <span className="file-actions">
                <button
                  className="icon-btn"
                  title={t("files.export")}
                  onClick={(e) => {
                    e.stopPropagation();
                    exportMidide(f.id);
                  }}
                >
                  ⇩
                </button>
                <button
                  className="icon-btn danger"
                  title={t("files.delete")}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm(t("files.deleteConfirm", { name: label }))) deleteFile(f.id);
                  }}
                >
                  ✕
                </button>
              </span>
            </div>
          );
        })}
      </div>
      <div className="file-list-tip">{t("files.renameHint")}</div>
    </div>
  );
}
