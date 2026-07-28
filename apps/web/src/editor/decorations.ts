import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  gutter,
  GutterMarker,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { foldService } from "@codemirror/language";
import { tokenBeats } from "@midide/core";
import { useIde } from "../state/store";
import { lookup, type Locale } from "../i18n/translations";

type BeamRole = "solo" | "start" | "mid" | "end";

function currentLocale(): Locale {
  const raw = localStorage.getItem("midide.locale");
  return raw === "en" ? "en" : "zh";
}

/** 时值字母后的视觉标记(非半阅读时) */
class DurationMark extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }
  eq(other: DurationMark) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-duration-mark";
    span.textContent = this.text;
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

/** 半阅读:把 1w / 0h / 1e 等合成简谱读法(类似 ligature) */
class HalfReadWidget extends WidgetType {
  constructor(
    private readonly head: string,
    private readonly tail: string,
    private readonly underlines: number,
    private readonly octaveUp: number,
    private readonly octaveDown: number,
    private readonly tie: boolean,
    private readonly beam: BeamRole = "solo",
    private readonly alignCh = 0,
  ) {
    super();
  }
  eq(other: HalfReadWidget) {
    return (
      other.head === this.head &&
      other.tail === this.tail &&
      other.underlines === this.underlines &&
      other.octaveUp === this.octaveUp &&
      other.octaveDown === this.octaveDown &&
      other.tie === this.tie &&
      other.beam === this.beam &&
      other.alignCh === this.alignCh
    );
  }
  toDOM() {
    const root = document.createElement("span");
    root.className = `cm-half-read cm-half-read-beam-${this.beam}`;
    root.setAttribute("aria-hidden", "true");
    if (this.alignCh > 0) root.style.minWidth = `${this.alignCh}ch`;

    // 纵向: 度数 → 下划线;上下点绝对定位,不影响组内对齐
    const stack = document.createElement("span");
    stack.className = "cm-half-read-stack";

    const noteRow = document.createElement("span");
    noteRow.className = "cm-half-read-note-row";
    if (this.tie) {
      const tie = document.createElement("span");
      tie.className = "cm-half-read-tie";
      tie.title = "^";
      noteRow.appendChild(tie);
    }
    const head = document.createElement("span");
    head.className = "cm-half-read-head";
    head.textContent = this.head;
    noteRow.appendChild(head);
    stack.appendChild(noteRow);

    if (this.underlines > 0) {
      const beams = document.createElement("span");
      beams.className = `cm-half-read-beams cm-half-read-beams-${Math.min(this.underlines, 3)}`;
      stack.appendChild(beams);
    }

    if (this.octaveUp > 0) {
      const up = document.createElement("span");
      up.className = "cm-half-read-oct-up";
      up.textContent = "•".repeat(Math.min(this.octaveUp, 3));
      stack.appendChild(up);
    }
    if (this.octaveDown > 0) {
      const down = document.createElement("span");
      down.className = "cm-half-read-oct-down";
      down.textContent = "•".repeat(Math.min(this.octaveDown, 3));
      stack.appendChild(down);
    }

    root.appendChild(stack);

    if (this.tail) {
      const tail = document.createElement("span");
      tail.className = "cm-half-read-tail";
      tail.textContent = this.tail;
      root.appendChild(tail);
    }
    return root;
  }
  ignoreEvent() {
    return false;
  }
}

/** 折叠梁组内空格 */
class BeamGapWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-half-read-beam-gap";
    span.setAttribute("aria-hidden", "true");
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

/** 半阅读:行内 CHORD_PATTERN 收成小标记,不占乐谱排版宽度 */
class PatternChipWidget extends WidgetType {
  constructor(private readonly label: string) {
    super();
  }
  eq(other: PatternChipWidget) {
    return other.label === this.label;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-half-read-pattern";
    span.title = this.label;
    span.textContent = "P";
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

const halfReadingEffect = StateEffect.define<boolean>();

/** 半阅读模式:时值 ligature + 八度点(单一开关) */
export const halfReadingField = StateField.define<boolean>({
  create: () => true,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(halfReadingEffect)) return e.value;
    }
    return value;
  },
});

export function setHalfReadingMode(view: EditorView, on: boolean) {
  view.dispatch({ effects: halfReadingEffect.of(on) });
}

/** 音符(时值可选):升降 + 度数 + 八度 + 可选时值/附点/连音 */
const NOTE_RE = /^([#b]?)([1-7])([#b]?)([',]*)([whqest]|\/\d+)?(\.*)(\^?)$/;
const REST_RE = /^([R0])([whqest]|\/\d+)?(\.*)$/;

/** 半阅读时值 → 简谱读法 */
function halfReadShape(
  kind: "note" | "rest",
  head: string,
  dur: string,
  dots: string,
): { head: string; tail: string; underlines: number } {
  const dotSuffix = dots ? ".".repeat(dots.length) : "";
  if (dur.startsWith("/")) return { head: head + dur + dotSuffix, tail: "", underlines: 0 };
  if (kind === "rest") {
    if (dur === "w") return { head, tail: ` ${head} ${head} ${head}${dotSuffix}`, underlines: 0 };
    if (dur === "h") return { head, tail: ` ${head}${dotSuffix}`, underlines: 0 };
    if (dur === "e") return { head: head + dotSuffix, tail: "", underlines: 1 };
    if (dur === "s") return { head: head + dotSuffix, tail: "", underlines: 2 };
    if (dur === "t") return { head: head + dotSuffix, tail: "", underlines: 3 };
    return { head: head + dotSuffix, tail: "", underlines: 0 };
  }
  if (dur === "w") return { head, tail: ` - - -${dotSuffix}`, underlines: 0 };
  if (dur === "h") return { head, tail: ` -${dotSuffix}`, underlines: 0 };
  if (dur === "e") return { head: head + dotSuffix, tail: "", underlines: 1 };
  if (dur === "s") return { head: head + dotSuffix, tail: "", underlines: 2 };
  if (dur === "t") return { head: head + dotSuffix, tail: "", underlines: 3 };
  return { head: head + dotSuffix, tail: "", underlines: 0 };
}

/** 一拍时值(四分音符单位):4/4→1, 6/8→1.5(附点四分=三只八分) */
function primaryBeatBeats(numerator: number, denominator: number): number {
  if (denominator === 8 && numerator % 3 === 0) return 1.5;
  if (denominator === 8) return 0.5;
  return 4 / denominator;
}

/** 半阅读对齐宽度(ch),让 1w/1h 等占位更接近拍长 */
function alignChForBeats(beats: number): number {
  if (beats >= 3.5) return 8;
  if (beats >= 1.5) return 4;
  if (beats >= 0.9) return 2;
  return 0;
}

interface HalfItem {
  from: number;
  to: number;
  gapTo: number;
  kind: "note" | "rest";
  beats: number;
  startInMeasure: number;
  beamable: boolean;
  shape: { head: string; tail: string; underlines: number };
  up: number;
  down: number;
  tie: boolean;
  beam: BeamRole;
  joinNext: boolean;
}

class MeasureMarker extends GutterMarker {
  constructor(private readonly label: string) {
    super();
  }
  eq(other: MeasureMarker) {
    return other.label === this.label;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-measure-num";
    el.textContent = this.label;
    return el;
  }
}

type DecoBuild = { decorations: DecorationSet; atomic: DecorationSet };

/** 时值装饰 + 简谱八度点 + 半阅读 ligature */
export const notationDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet = Decoration.none;
    atomic: DecorationSet = Decoration.none;

    constructor(view: EditorView) {
      const built = buildNotationDecos(view);
      this.decorations = built.decorations;
      this.atomic = built.atomic;
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.transactions.some((tr) => tr.effects.some((e) => e.is(halfReadingEffect)))
      ) {
        const built = buildNotationDecos(update.view);
        this.decorations = built.decorations;
        this.atomic = built.atomic;
      }
    }
  },
  {
    decorations: (v) => v.decorations,
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  },
);

/** @deprecated 别名,保持旧 import 可用 */
export const durationDecorations = notationDecorations;

function buildNotationDecos(view: EditorView): DecoBuild {
  const halfRead = view.state.field(halfReadingField);
  const marks: { from: number; to: number; deco: Decoration }[] = [];
  const atomics: { from: number; to: number; deco: Decoration }[] = [];

  if (halfRead) {
    buildHalfReadDecos(view, marks, atomics);
  } else {
    buildPlainDecos(view, marks);
  }

  marks.sort((a, b) => a.from - b.from || a.to - b.to);
  atomics.sort((a, b) => a.from - b.from || a.to - b.to);
  const decoBuilder = new RangeSetBuilder<Decoration>();
  for (const mark of marks) decoBuilder.add(mark.from, mark.to, mark.deco);
  const atomicBuilder = new RangeSetBuilder<Decoration>();
  for (const mark of atomics) atomicBuilder.add(mark.from, mark.to, mark.deco);
  return { decorations: decoBuilder.finish(), atomic: atomicBuilder.finish() };
}

function buildHalfReadDecos(
  view: EditorView,
  marks: { from: number; to: number; deco: Decoration }[],
  atomics: { from: number; to: number; deco: Decoration }[],
) {
  const ir = useIde.getState().ir;
  const unitBeats = ir.meta.unitBeats || 1;
  const { numerator, denominator } = ir.meta.timeSignature;
  const groupBeats = primaryBeatBeats(numerator, denominator);

  /* 全文构建(而非仅可视区):开启自动折行时,原始文本与半阅读渲染宽度不同,
     若视口外的行未装饰,滚动/跳转进入视口时折行数会突变 → 行高乱跳 */
  const doc = view.state.doc;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    collectHalfReadLine(line.text, line.from, unitBeats, groupBeats, marks, atomics);
  }
}

function collectHalfReadLine(
  text: string,
  lineFrom: number,
  unitBeats: number,
  groupBeats: number,
  marks: { from: number; to: number; deco: Decoration }[],
  atomics: { from: number; to: number; deco: Decoration }[],
) {
  const items: HalfItem[] = [];
  let measureBeat = 0;
  const wordRe = /<[^>]*>|\S+/g;
  let m: RegExpExecArray | null;

  while ((m = wordRe.exec(text))) {
    const token = m[0];
    const abs = lineFrom + m.index;
    const tokenEnd = abs + token.length;
    let gapTo = tokenEnd;
    while (gapTo - lineFrom < text.length && /\s/.test(text[gapTo - lineFrom]!)) gapTo++;

    if (token === "|" || token === "||") {
      if (token === "||") {
        marks.push({
          from: abs,
          to: abs + 2,
          deco: Decoration.mark({ class: "cm-double-barline" }),
        });
      }
      measureBeat = 0;
      continue;
    }

    // <CHORD_PATTERN:...> 收成角标,不推动后面音符
    if (token.startsWith("<") && /CHORD_PATTERN/i.test(token)) {
      const deco = Decoration.replace({
        widget: new PatternChipWidget(token),
      });
      marks.push({ from: abs, to: tokenEnd, deco });
      atomics.push({ from: abs, to: tokenEnd, deco });
      // 吞掉后面空格,避免留下大空隙
      if (gapTo > tokenEnd) {
        const gapDeco = Decoration.replace({ widget: new BeamGapWidget() });
        marks.push({ from: tokenEnd, to: gapTo, deco: gapDeco });
        atomics.push({ from: tokenEnd, to: gapTo, deco: gapDeco });
      }
      continue;
    }

    const rm = REST_RE.exec(token);
    if (rm) {
      const sym = rm[1];
      const dur = rm[2] ?? "";
      const dots = rm[3] ?? "";
      const beats = tokenBeats(dur, dots, unitBeats);
      const shape = halfReadShape("rest", sym, dur, dots);
      items.push({
        from: abs,
        to: tokenEnd,
        gapTo,
        kind: "rest",
        beats,
        startInMeasure: measureBeat,
        beamable: false,
        shape,
        up: 0,
        down: 0,
        tie: false,
        beam: "solo",
        joinNext: false,
      });
      measureBeat += beats;
      continue;
    }

    const nm = NOTE_RE.exec(token);
    if (!nm) continue;

    const preAcc = nm[1] ?? "";
    const degree = nm[2];
    const postAcc = nm[3] ?? "";
    const oct = nm[4] ?? "";
    const dur = nm[5] ?? "";
    const dots = nm[6] ?? "";
    const tie = nm[7] === "^";
    const up = (oct.match(/'/g) ?? []).length;
    const down = (oct.match(/,/g) ?? []).length;
    const head = `${preAcc}${degree}${postAcc}`;
    const beats = tokenBeats(dur, dots, unitBeats);
    const shape = halfReadShape("note", head, dur, dots);
    // 短于一拍的可梁连(八分/十六分…);附点八分等仍按 underlines/时值判断
    const beamable = shape.underlines >= 1 || (!!dur && !dur.startsWith("/") && beats < groupBeats - 1e-9 && beats <= 0.5 + 1e-9);

    items.push({
      from: abs,
      to: tokenEnd,
      gapTo,
      kind: "note",
      beats,
      startInMeasure: measureBeat,
      beamable,
      shape,
      up,
      down,
      tie,
      beam: "solo",
      joinNext: false,
    });
    measureBeat += beats;
  }

  // 梁组:同一拍组内连续可梁音符,中间空格折叠
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    if (a.kind !== "note" || !a.beamable) continue;
    const group = Math.floor((a.startInMeasure + 1e-9) / groupBeats);
    let j = i;
    while (j + 1 < items.length) {
      const b = items[j + 1]!;
      if (b.kind !== "note" || !b.beamable) break;
      const g2 = Math.floor((b.startInMeasure + 1e-9) / groupBeats);
      if (g2 !== group) break;
      // 中间只能是空白(已体现在 gapTo → next.from)
      if (b.from !== items[j]!.gapTo) break;
      j++;
    }
    if (j > i) {
      for (let k = i; k <= j; k++) {
        const it = items[k]!;
        it.beam = k === i ? "start" : k === j ? "end" : "mid";
        it.joinNext = k < j;
      }
      i = j;
    }
  }

  for (const it of items) {
    const deco = Decoration.replace({
      widget: new HalfReadWidget(
        it.shape.head,
        it.shape.tail,
        it.shape.underlines,
        it.up,
        it.down,
        it.tie,
        it.beam,
        it.beam === "solo" ? alignChForBeats(it.beats) : 0,
      ),
    });
    marks.push({ from: it.from, to: it.to, deco });
    atomics.push({ from: it.from, to: it.to, deco });

    if (it.joinNext && it.gapTo > it.to) {
      const gapDeco = Decoration.replace({ widget: new BeamGapWidget() });
      marks.push({ from: it.to, to: it.gapTo, deco: gapDeco });
      atomics.push({ from: it.to, to: it.gapTo, deco: gapDeco });
    }
  }
}

function buildPlainDecos(
  view: EditorView,
  marks: { from: number; to: number; deco: Decoration }[],
) {
  const doc = view.state.doc;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    const wordRe = /<[^>]*>|\S+/g;
    let m: RegExpExecArray | null;
    while ((m = wordRe.exec(text))) {
      const token = m[0];
      const abs = line.from + m.index;

      if (token === "||") {
        marks.push({
          from: abs,
          to: abs + 2,
          deco: Decoration.mark({ class: "cm-double-barline" }),
        });
        continue;
      }

      const rm = REST_RE.exec(token);
      if (rm) {
        const dur = rm[2] ?? "";
        const dots = rm[3] ?? "";
        if (dur && !dur.startsWith("/")) {
          addPlainDurationMarks(marks, abs, abs + rm[1].length, dur, dots.length, false);
        }
        continue;
      }

      const nm = NOTE_RE.exec(token);
      if (!nm) continue;

      const preAcc = nm[1] ?? "";
      const degree = nm[2];
      const postAcc = nm[3] ?? "";
      const oct = nm[4] ?? "";
      const dur = nm[5] ?? "";
      const dots = nm[6] ?? "";
      const durPos = abs + preAcc.length + degree.length + postAcc.length + oct.length;

      // 关半阅读:只看原始 ' /,不渲染上下点
      if (dur && !dur.startsWith("/")) {
        addPlainDurationMarks(marks, abs, durPos, dur, dots.length, false);
      }
    }
  }
}

function addPlainDurationMarks(
  marks: { from: number; to: number; deco: Decoration }[],
  tokenFrom: number,
  durPos: number,
  dur: string,
  dotsLen: number,
  hideLetter: boolean,
) {
  const letterPos = durPos;
  if (hideLetter && /^[whqest]$/.test(dur)) {
    marks.push({
      from: letterPos,
      to: letterPos + 1,
      deco: Decoration.mark({ class: "cm-duration-hidden" }),
    });
  }
  if (dur === "w") {
    marks.push({
      from: letterPos + 1,
      to: letterPos + 1,
      deco: Decoration.widget({ widget: new DurationMark("---"), side: 1 }),
    });
  } else if (dur === "h") {
    marks.push({
      from: letterPos + 1,
      to: letterPos + 1,
      deco: Decoration.widget({ widget: new DurationMark("-"), side: 1 }),
    });
  } else if (dur === "e") {
    marks.push({
      from: tokenFrom,
      to: letterPos + 1 + dotsLen,
      deco: Decoration.mark({ class: "cm-duration-e" }),
    });
  } else if (dur === "s") {
    marks.push({
      from: tokenFrom,
      to: letterPos + 1 + dotsLen,
      deco: Decoration.mark({ class: "cm-duration-s" }),
    });
  } else if (dur === "t") {
    marks.push({
      from: tokenFrom,
      to: letterPos + 1 + dotsLen,
      deco: Decoration.mark({ class: "cm-duration-t" }),
    });
  }
}

/** 是否为可播放的乐谱行(非空/非注释/非元数据头) */
function isScoreLine(text: string): boolean {
  const t = text.trim();
  if (!t || t.startsWith(";")) return false;
  if (t.startsWith("#") && !/^#[1-7]/.test(t)) return false;
  return true;
}

/** 小节号 gutter:按 | 累计 */
export const measureGutter = gutter({
  class: "cm-measure-gutter",
  markers: (view) => {
    const builder = new RangeSetBuilder<GutterMarker>();
    let measure = 1;

    for (let i = 1; i <= view.state.doc.lines; i++) {
      const line = view.state.doc.line(i);
      if (!isScoreLine(line.text)) continue;
      const bars = (line.text.match(/\|+/g) ?? []).length;
      builder.add(line.from, line.from, new MeasureMarker(String(measure).padStart(2, "0")));
      measure += bars;
    }
    return builder.finish();
  },
});

class PlayFromMarker extends GutterMarker {
  constructor(private readonly measure: number) {
    super();
  }
  eq(other: PlayFromMarker) {
    return other.measure === this.measure;
  }
  toDOM() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-play-from-btn";
    const label = lookup(currentLocale(), "editor.playFromLine");
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.textContent = "▶";
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const { ir, playFromBeat } = useIde.getState();
      const m = ir.measures[this.measure - 1];
      if (m) void playFromBeat(m.startBeat);
    };
    return btn;
  }
}

/** 乐谱行左侧:从此行(该行起始小节)播放 */
export const playFromGutter = gutter({
  class: "cm-play-from-gutter",
  markers: (view) => {
    const builder = new RangeSetBuilder<GutterMarker>();
    let measure = 1;

    for (let i = 1; i <= view.state.doc.lines; i++) {
      const line = view.state.doc.line(i);
      if (!isScoreLine(line.text)) continue;
      const bars = (line.text.match(/\|+/g) ?? []).length;
      builder.add(line.from, line.from, new PlayFromMarker(measure));
      measure += bars;
    }
    return builder.finish();
  },
});

/** 折叠:连续 # 元数据行;或从当前乐谱行到下一个 || */
export const midideFoldService = foldService.of((state, from) => {
  const line = state.doc.lineAt(from);
  const text = line.text.trim();

  if (text.startsWith("#") && !/^#[1-7]/.test(text)) {
    let endLine = line.number;
    while (endLine < state.doc.lines) {
      const next = state.doc.line(endLine + 1);
      const t = next.text.trim();
      if (t.startsWith("#") && !/^#[1-7]/.test(t)) endLine++;
      else break;
    }
    if (endLine > line.number) {
      return { from: line.to, to: state.doc.line(endLine).to };
    }
  }

  if (/\|/.test(line.text) || /^[A-Ga-g1-7R0<#]/.test(text)) {
    for (let i = line.number + 1; i <= state.doc.lines; i++) {
      const l = state.doc.line(i);
      if (l.text.includes("||")) {
        return { from: line.from, to: l.to };
      }
    }
  }
  return null;
});

export const decorationTheme = EditorView.baseTheme({
  ".cm-duration-mark": {
    color: "rgba(130, 170, 255, 0.65)",
    pointerEvents: "none",
  },
  ".cm-half-read": {
    position: "relative",
    display: "inline-flex",
    alignItems: "baseline",
    color: "#d6deeb",
    letterSpacing: "0.02em",
    boxSizing: "content-box",
    verticalAlign: "baseline",
  },
  ".cm-half-read-stack": {
    position: "relative",
    display: "inline-flex",
    flexDirection: "column",
    alignItems: "center",
    lineHeight: "1",
    boxSizing: "border-box",
  },
  ".cm-half-read-note-row": {
    position: "relative",
    display: "inline-block",
    lineHeight: "1",
  },
  ".cm-half-read-head": {
    display: "inline-block",
    lineHeight: "1",
  },
  ".cm-half-read-tail": {
    color: "rgba(130, 170, 255, 0.85)",
    whiteSpace: "pre",
    lineHeight: "1",
  },
  /* 下划线层:组内 stretch + 负边距,和相邻音符的线连成一条(同五线谱符尾梁)
     槽高按线数自适应,让下点紧贴线下方 */
  ".cm-half-read-beams": {
    display: "block",
    alignSelf: "stretch",
    minWidth: "0.65em",
    marginTop: "1px",
    boxSizing: "border-box",
  },
  ".cm-half-read-beams-1": {
    height: "2px",
    background: "linear-gradient(to bottom, rgba(130,170,255,0.85) 0 1.4px, transparent 1.4px)",
  },
  ".cm-half-read-beams-2": {
    height: "4px",
    background:
      "linear-gradient(to bottom, rgba(130,170,255,0.9) 0 1.2px, transparent 1.2px 2.4px, rgba(130,170,255,0.9) 2.4px 3.6px, transparent 3.6px)",
  },
  ".cm-half-read-beams-3": {
    height: "5px",
    background:
      "linear-gradient(to bottom, rgba(130,170,255,0.95) 0 1.1px, transparent 1.1px 2.1px, rgba(130,170,255,0.95) 2.1px 3.2px, transparent 3.2px 4.2px, rgba(130,170,255,0.95) 4.2px 5px)",
  },
  ".cm-half-read-beam-start .cm-half-read-beams": {
    marginRight: "-0.14em",
  },
  ".cm-half-read-beam-mid .cm-half-read-beams": {
    marginLeft: "-0.14em",
    marginRight: "-0.14em",
  },
  ".cm-half-read-beam-end .cm-half-read-beams": {
    marginLeft: "-0.14em",
  },
  /* 上下点绝对定位:不参与排版,组内音符高度恒定;紧贴数字/下划线 */
  ".cm-half-read-oct-up, .cm-half-read-oct-down": {
    position: "absolute",
    left: "50%",
    transform: "translateX(-50%)",
    fontSize: "7px",
    lineHeight: "6px",
    color: "#82aaff",
    letterSpacing: "1px",
    textAlign: "center",
    pointerEvents: "none",
    whiteSpace: "nowrap",
  },
  ".cm-half-read-oct-up": {
    bottom: "100%",
  },
  ".cm-half-read-oct-down": {
    top: "100%",
  },
  /* 连音弧紧贴度数上方 */
  ".cm-half-read-tie": {
    position: "absolute",
    left: "0.15em",
    right: "-0.55em",
    top: "-0.28em",
    height: "0.28em",
    border: "none",
    borderTop: "1.5px solid #82aaff",
    borderRadius: "50%",
    pointerEvents: "none",
    zIndex: "2",
  },
  /* 行内 pattern 角标:几乎不占宽 */
  ".cm-half-read-pattern": {
    display: "inline-block",
    width: "0.85em",
    fontSize: "9px",
    lineHeight: "1",
    color: "#f78c6c",
    verticalAlign: "super",
    opacity: "0.75",
    cursor: "help",
    marginRight: "0.1em",
  },
  ".cm-half-read-pattern:hover": {
    opacity: "1",
  },
  /* 梁组内去掉空格,下划线视觉连成一条 */
  ".cm-half-read-beam-gap": {
    display: "inline-block",
    width: "0",
    overflow: "hidden",
    fontSize: "0",
  },
  ".cm-half-read-beam-start .cm-half-read-stack, .cm-half-read-beam-mid .cm-half-read-stack": {
    paddingRight: "0.1em",
  },
  ".cm-half-read-beam-mid .cm-half-read-stack, .cm-half-read-beam-end .cm-half-read-stack": {
    paddingLeft: "0.1em",
  },
  ".cm-duration-hidden": {
    opacity: "0",
    color: "transparent",
  },
  ".cm-octave-hidden": {
    opacity: "0",
    color: "transparent",
    fontSize: "0",
    letterSpacing: "-0.4em",
  },
  ".cm-jianpu-degree": {
    position: "relative",
    display: "inline-block",
  },
  ".cm-jianpu-degree::before, .cm-jianpu-degree::after": {
    position: "absolute",
    left: "50%",
    transform: "translateX(-50%)",
    fontSize: "8px",
    lineHeight: "6px",
    color: "#82aaff",
    pointerEvents: "none",
    whiteSpace: "pre",
    textAlign: "center",
  },
  // CSS content 里 \\A = 换行,叠点表示多八度
  ".cm-octave-up-1::before": { content: '"•"', top: "-0.5em" },
  ".cm-octave-up-2::before": { content: '"•\\A•"', top: "-1.05em" },
  ".cm-octave-up-3::before": { content: '"•\\A•\\A•"', top: "-1.6em" },
  ".cm-octave-down-1::after": { content: '"•"', bottom: "-0.4em" },
  ".cm-octave-down-2::after": { content: '"•\\A•"', bottom: "-0.95em" },
  ".cm-octave-down-3::after": { content: '"•\\A•\\A•"', bottom: "-1.5em" },
  ".cm-duration-e": {
    textDecoration: "underline",
    textDecorationColor: "rgba(130, 170, 255, 0.7)",
    textUnderlineOffset: "2px",
  },
  ".cm-duration-s": {
    textDecoration: "underline",
    textDecorationColor: "rgba(130, 170, 255, 0.9)",
    textDecorationThickness: "2px",
    textUnderlineOffset: "2px",
  },
  ".cm-duration-t": {
    textDecoration: "underline",
    textDecorationColor: "rgba(130, 170, 255, 1)",
    textDecorationThickness: "3px",
    textUnderlineOffset: "2px",
  },
  ".cm-double-barline": {
    backgroundColor: "rgba(255, 204, 0, 0.18)",
    color: "#ffcc00",
    fontWeight: "700",
  },
  ".cm-measure-gutter": {
    width: "28px",
    color: "#ffa500",
    fontSize: "10px",
    fontFamily: "monospace",
  },
  ".cm-measure-num": {
    paddingRight: "4px",
    textAlign: "right",
  },
  ".cm-play-from-gutter": {
    width: "18px",
  },
  ".cm-play-from-btn": {
    display: "block",
    width: "16px",
    height: "16px",
    margin: "1px 0 0",
    padding: "0",
    border: "none",
    borderRadius: "3px",
    background: "transparent",
    color: "#5c6a86",
    fontSize: "9px",
    lineHeight: "16px",
    textAlign: "center",
    cursor: "pointer",
    opacity: "0.35",
  },
  ".cm-play-from-btn:hover": {
    opacity: "1",
    color: "#82aaff",
    background: "#ffffff14",
  },
});
