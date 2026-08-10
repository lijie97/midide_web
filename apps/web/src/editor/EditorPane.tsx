import { useEffect, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { midideCompletionSource } from "./midideCompletion";
import {
  syntaxHighlighting,
  HighlightStyle,
  indentOnInput,
  foldGutter,
  foldKeymap,
} from "@codemirror/language";
import { linter, lintGutter, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { tags } from "@lezer/highlight";
import { compile, type SourceSpan } from "@midide/core";
import { midideLanguage } from "./midideLanguage";
import { registerEditorApply, registerEditorHistory, registerEditorJump } from "./editorBus";
import { melodyNoteToRest, type SourceEdit } from "./sourceOps";
import { spanKey, useIde } from "../state/store";
import {
  decorationTheme,
  durationDecorations,
  halfReadingField,
  measureGutter,
  midideFoldService,
  playFromGutter,
  setHalfReadingMode,
} from "./decorations";

const midideHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: "#c792ea" },
  { tag: tags.string, color: "#c3e88d" },
  { tag: tags.comment, color: "#546e7a", fontStyle: "italic" },
  { tag: tags.number, color: "#82aaff" },
  { tag: tags.atom, color: "#697098" },
  { tag: tags.typeName, color: "#ffcb6b", fontWeight: "600" },
  { tag: tags.punctuation, color: "#89ddff" },
  { tag: tags.meta, color: "#f78c6c" },
  { tag: tags.invalid, color: "#ff5370", textDecoration: "underline wavy" },
]);

const editorTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#0f1117",
      color: "#d6deeb",
      height: "100%",
      fontSize: "14px",
    },
    ".cm-content": {
      fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      caretColor: "#82aaff",
      paddingBottom: "40vh",
      lineHeight: "1.5",
    },
    /* 半阅读:固定行高,上下点/下划线/连音弧都落在同一行盒内 */
    "&.cm-half-reading .cm-content": {
      lineHeight: "32px",
    },
    "&.cm-half-reading .cm-line": {
      minHeight: "32px",
    },
    "&.cm-half-reading .cm-half-read": {
      maxHeight: "30px",
    },
    ".cm-gutters": {
      backgroundColor: "#0f1117",
      color: "#3f4a63",
      border: "none",
    },
    ".cm-activeLine": { backgroundColor: "#ffffff08" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#8f9bb8" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "#2c3b5e88",
    },
    ".cm-cursor": { borderLeftColor: "#82aaff" },
    ".cm-lintRange-error": { textDecoration: "underline wavy #ff5370" },
    ".cm-lintRange-warning": { textDecoration: "underline wavy #ffcb6b" },
  },
  { dark: true },
);

function spanToRange(view: EditorView, span: SourceSpan): { from: number; to: number } | null {
  const doc = view.state.doc;
  if (span.line < 1 || span.line > doc.lines) return null;
  const line = doc.line(span.line);
  const from = Math.min(line.from + span.colStart, line.to);
  const to = Math.min(line.from + span.colEnd, line.to);
  return { from, to };
}

function editsToChanges(
  view: EditorView,
  edits: SourceEdit[],
): { from: number; to: number; insert: string }[] {
  const doc = view.state.doc;
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const e of edits) {
    if (e.from.line < 1 || e.from.line > doc.lines) continue;
    const fromLine = doc.line(e.from.line);
    const from = Math.min(fromLine.from + e.from.col, fromLine.to);
    let to = from;
    if (e.to) {
      if (e.to.line < 1 || e.to.line > doc.lines) continue;
      const toLine = doc.line(e.to.line);
      to = Math.min(toLine.from + e.to.col, toLine.to);
    }
    changes.push({ from, to, insert: e.insert });
  }
  return changes;
}

/**
 * Delete/Backspace 智能删音符:选区恰好是一个旋律音(瀑布点选跳转的选区)时,
 * 换成同时值休止符补 0,不破坏小节时序;其他情况回落默认删除。
 */
function deleteSelectedNoteAsRest(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (sel.empty) return false;
  const melody = useIde.getState().ir.tracks.find((t) => t.kind === "melody");
  for (const ev of melody?.events ?? []) {
    if (!ev.origin) continue;
    const range = spanToRange(view, ev.origin);
    if (!range || range.from !== sel.from || range.to !== sel.to) continue;
    const changes = editsToChanges(view, melodyNoteToRest(view.state.doc.toString(), ev.origin));
    if (changes.length === 0) return false;
    view.dispatch({ changes, selection: { anchor: changes[0].from } });
    return true;
  }
  return false;
}

const midideLinter = linter(
  (view) => {
    const ir = compile(view.state.doc.toString());
    const out: CmDiagnostic[] = [];
    for (const d of ir.diagnostics) {
      let from = 0;
      let to = 0;
      if (d.span) {
        const range = spanToRange(view, d.span);
        if (range) {
          from = range.from;
          to = Math.max(range.to, range.from + 1);
        }
      }
      out.push({ from, to, severity: d.severity === "info" ? "info" : d.severity, message: d.message });
    }
    return out;
  },
  { delay: 300 },
);

/**
 * 半阅读 class 必须经 editorAttributes 声明:CodeMirror 会整体重写根元素的
 * className(如获得焦点加 cm-focused 时),手动 classList.toggle 上去的类会被抹掉。
 */
const halfReadClassCompartment = new Compartment();

function halfReadClassAttr(on: boolean) {
  return on ? EditorView.editorAttributes.of({ class: "cm-half-reading" }) : [];
}

export function EditorPane() {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeId = useIde((s) => s.activeId);
  const halfReadingMode = useIde((s) => s.halfReadingMode);
  const applyingExternal = useRef(false);

  useEffect(() => {
    if (!containerRef.current) return;

    const updateListener = EditorView.updateListener.of((update) => {
      const store = useIde.getState();
      if (update.docChanged && !applyingExternal.current) {
        store.setSource(update.state.doc.toString());
      }
      if (update.selectionSet || update.docChanged) {
        const pos = update.state.selection.main.head;
        const line = update.state.doc.lineAt(pos);
        const col = pos - line.from;
        const key = findEventKeyAt(line.number, col);
        if (key !== store.selectedKey) store.setSelectedKey(key);
      }
    });

    const view = new EditorView({
      state: EditorState.create({
        doc: useIde.getState().source,
        extensions: [
          lineNumbers(),
          playFromGutter,
          measureGutter,
          foldGutter(),
          midideFoldService,
          history(),
          drawSelection(),
          highlightActiveLine(),
          indentOnInput(),
          midideLanguage,
          syntaxHighlighting(midideHighlight),
          editorTheme,
          decorationTheme,
          halfReadingField.init(() => useIde.getState().halfReadingMode),
          halfReadClassCompartment.of(halfReadClassAttr(useIde.getState().halfReadingMode)),
          durationDecorations,
          midideLinter,
          lintGutter(),
          autocompletion({ override: [midideCompletionSource], defaultKeymap: false }),
          keymap.of([
            { key: "Delete", run: deleteSelectedNoteAsRest },
            { key: "Backspace", run: deleteSelectedNoteAsRest },
            ...completionKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            ...foldKeymap,
          ]),
          updateListener,
          EditorView.lineWrapping,
        ],
      }),
      parent: containerRef.current,
    });
    viewRef.current = view;

    registerEditorJump((span) => {
      const range = spanToRange(view, span);
      if (!range) return;
      // 目标已可见时不滚动,避免每次点击瀑布都整屏重新定位
      const coords = view.coordsAtPos(range.from);
      const scroller = view.scrollDOM.getBoundingClientRect();
      const visible =
        coords !== null && coords.top >= scroller.top && coords.bottom <= scroller.bottom;
      view.dispatch({
        selection: { anchor: range.from, head: range.to },
        effects: visible ? [] : EditorView.scrollIntoView(range.from, { y: "center" }),
      });
      view.focus();
    });

    registerEditorApply((edits) => {
      const changes = editsToChanges(view, edits);
      if (changes.length === 0) return;
      view.dispatch({ changes, effects: EditorView.scrollIntoView(changes[0].from, { y: "center" }) });
    });

    registerEditorHistory(
      () => undo(view),
      () => redo(view),
    );

    return () => {
      registerEditorJump(null);
      registerEditorApply(null);
      registerEditorHistory(null, null);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const source = useIde.getState().source;
    if (view.state.doc.toString() !== source) {
      applyingExternal.current = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source } });
      applyingExternal.current = false;
    }
  }, [activeId]);

  // 侧栏重命名等外部改源码时同步进编辑器(同文件、未换 activeId)
  useEffect(() => {
    return useIde.subscribe((s, prev) => {
      if (s.source === prev.source) return;
      const view = viewRef.current;
      if (!view || applyingExternal.current) return;
      if (view.state.doc.toString() === s.source) return;
      applyingExternal.current = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s.source } });
      applyingExternal.current = false;
    });
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: halfReadClassCompartment.reconfigure(halfReadClassAttr(halfReadingMode)),
    });
    if (view.state.field(halfReadingField) !== halfReadingMode) {
      setHalfReadingMode(view, halfReadingMode);
    }
  }, [halfReadingMode]);

  return <div className="editor-pane" ref={containerRef} />;
}

function findEventKeyAt(line: number, col: number): string | null {
  const ir = useIde.getState().ir;
  // 旋律音优先(同一位置更具体),再和弦 — 供瀑布/KTV 联动选中
  for (const track of ir.tracks) {
    for (const ev of track.events) {
      const o = ev.origin;
      if (o && o.line === line && col >= o.colStart && col <= o.colEnd) {
        return spanKey(o);
      }
    }
  }
  for (const c of ir.chords) {
    const o = c.origin;
    if (o && o.line === line && col >= o.colStart && col <= o.colEnd) {
      return spanKey(o);
    }
  }
  return null;
}
