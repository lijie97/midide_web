import type { SourceSpan } from "@midide/core";
import type { SourceEdit } from "./sourceOps";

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

/** 经 CodeMirror 派发文本编辑(走 undo 历史,自动触发重编译) */
export function applySourceEdits(edits: SourceEdit[]): void {
  applyFn?.(edits);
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
