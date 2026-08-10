import type { SourceSpan } from "@midide/core";
import { applyEditsToSource, type SourceEdit } from "./sourceOps";
import { useIde } from "../state/store";

/** 编辑器命令总线:让琴键瀑布/IR 检查器可以请求编辑器跳转/编辑 */
type JumpFn = (span: SourceSpan) => void;
type ApplyEditsFn = (edits: SourceEdit[]) => void;

let jumpFn: JumpFn | null = null;
let applyFn: ApplyEditsFn | null = null;

export function registerEditorJump(fn: JumpFn | null): void {
  jumpFn = fn;
}

export function jumpToSpan(span: SourceSpan): void {
  jumpFn?.(span);
}

export function registerEditorApply(fn: ApplyEditsFn | null): void {
  applyFn = fn;
}

/** 经 CodeMirror 派发文本编辑(走 undo 历史,自动触发重编译);编辑器折叠时直接改 store */
export function applySourceEdits(edits: SourceEdit[]): void {
  if (edits.length === 0) return;
  if (applyFn) {
    applyFn(edits);
    return;
  }
  const s = useIde.getState();
  s.setSource(applyEditsToSource(s.source, edits));
}

type HistoryFn = () => boolean;

let undoFn: HistoryFn | null = null;
let redoFn: HistoryFn | null = null;

export function registerEditorHistory(undo: HistoryFn | null, redo: HistoryFn | null): void {
  undoFn = undo;
  redoFn = redo;
}

/** 编辑器失焦时(如点过瀑布)也能全局 Ctrl+Z */
export function undoSource(): boolean {
  return undoFn?.() ?? false;
}

export function redoSource(): boolean {
  return redoFn?.() ?? false;
}
