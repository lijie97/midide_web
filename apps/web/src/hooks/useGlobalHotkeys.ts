import { useEffect } from "react";
import { applySourceEdits, redoSource, undoSource } from "../editor/editorBus";
import { melodyNoteToRest } from "../editor/sourceOps";
import { requestEarReplay } from "../ear/earBus";
import { useIde } from "../state/store";

/**
 * 编辑器外的全局快捷键(编辑器内 CodeMirror 自己处理):
 * - Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z / Ctrl+Y 重做(转发给 CodeMirror,历史一致)
 * - Delete/Backspace 删除选中的旋律音(补 0 保时序)
 * - Space 播放/暂停
 * - Ctrl/Cmd+S 吞掉浏览器保存(内容本就自动持久化)
 */
export function useGlobalHotkeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const inEditable =
        el?.isContentEditable === true || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === "s") {
        e.preventDefault();
        return;
      }
      if (inEditable) return;

      if (mod && key === "z" && !e.shiftKey) {
        e.preventDefault();
        undoSource();
        return;
      }
      if (mod && (key === "y" || (key === "z" && e.shiftKey))) {
        e.preventDefault();
        redoSource();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        const s = useIde.getState();
        if (!s.selectedKey) return;
        const [line, colStart, colEnd] = s.selectedKey.split(":").map(Number);
        const edits = melodyNoteToRest(s.source, { line, colStart, colEnd });
        if (edits.length > 0) {
          e.preventDefault();
          applySourceEdits(edits);
          s.setSelectedKey(null);
        }
        return;
      }
      if (e.key === " " && tag !== "BUTTON") {
        e.preventDefault();
        const s = useIde.getState();
        if (s.panel === "ear") {
          requestEarReplay();
          return;
        }
        if (s.playState === "playing") s.pause();
        else void s.play();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
