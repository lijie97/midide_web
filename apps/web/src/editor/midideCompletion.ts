import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { knownPatternNames } from "@midide/core";

/** midide DSL 自动补全:元数据键/值、伴奏模式名、和弦记号、切换记号 */

const META_KEYS: Completion[] = [
  { label: "#TITLE=", type: "keyword", info: "曲名" },
  { label: "#KEY=", type: "keyword", info: "调号(C/G/F#/Bb…)" },
  { label: "#TEMPO=", type: "keyword", info: "速度 BPM" },
  { label: "#TIME=", type: "keyword", info: "拍号,如 4/4" },
  { label: "#UNIT=", type: "keyword", info: "单位时值 w/h/q/e/s/t" },
  { label: "#TRANSPOSE=", type: "keyword", info: "整数半音移调" },
  { label: "#CHORD_PATTERN=", type: "keyword", info: "伴奏模式,逗号分隔" },
];

const KEY_VALUES = ["C", "G", "D", "A", "E", "B", "F#", "C#", "F", "Bb", "Eb", "Ab", "Db", "Gb"];
const UNIT_VALUES = ["q", "e", "h", "s", "w", "t"];

/** 与 chords.ts QUALITY_INTERVALS 对齐的常用品质(按常用度排序) */
const CHORD_QUALITIES = [
  "",
  "m",
  "7",
  "maj7",
  "m7",
  "sus4",
  "sus2",
  "6",
  "m6",
  "9",
  "m9",
  "maj9",
  "add9",
  "dim",
  "dim7",
  "m7b5",
  "aug",
  "11",
  "13",
  "7#9",
];

function patternCompletions(): Completion[] {
  return knownPatternNames().map((n) => ({
    label: n,
    type: "constant",
    info: n.includes("drum") ? "鼓组" : n.includes("bass") ? "贝斯" : "和弦伴奏",
  }));
}

export function midideCompletionSource(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);

  // <CHORD_PATTERN:...> 内:补模式名(支持逗号多选)
  const sw = /<\s*CHORD_PATTERN\s*:([^>]*)$/.exec(before);
  if (sw) {
    const seg = sw[1].split(",").pop() ?? "";
    const from = ctx.pos - seg.trim().length;
    if (!ctx.explicit && seg.trim() === "" && !before.endsWith(":") && !before.endsWith(","))
      return null;
    return { from, options: patternCompletions(), validFor: /^[\w]*$/ };
  }

  // 元数据行
  if (/^\s*#/.test(before)) {
    const eq = before.indexOf("=");
    if (eq < 0) {
      // 键补全(整行替换到 # 开头)
      const hash = before.indexOf("#");
      return {
        from: line.from + hash,
        options: META_KEYS,
        validFor: /^#[A-Z_]*=?$/i,
      };
    }
    const key = before.slice(before.indexOf("#") + 1, eq).trim().toUpperCase();
    const valSeg = before.slice(eq + 1).split(",").pop() ?? "";
    const from = ctx.pos - valSeg.trim().length;
    if (key === "CHORD_PATTERN") {
      return { from, options: patternCompletions(), validFor: /^[\w]*$/ };
    }
    if (key === "KEY") {
      return {
        from,
        options: KEY_VALUES.map((k) => ({ label: k, type: "constant" })),
        validFor: /^[A-Ga-g][#b]?$/,
      };
    }
    if (key === "UNIT") {
      return {
        from,
        options: UNIT_VALUES.map((u) => ({ label: u, type: "constant" })),
        validFor: /^[whqest]?$/,
      };
    }
    return null;
  }

  // 乐谱行:和弦记号(词首大写字母 A–G)与 < 切换记号
  const word = /(^|\s)([A-G][#b]?[\w#()]*)$/.exec(before);
  if (word) {
    const stem = word[2];
    const root = /^[A-G][#b]?/.exec(stem)![0];
    const from = ctx.pos - stem.length;
    const options: Completion[] = CHORD_QUALITIES.map((q) => ({
      label: `${root}${q}`,
      type: "class",
      boost: q === "" ? 2 : q.length <= 2 ? 1 : 0,
    }));
    options.push({ label: "O", type: "class", info: "静默和弦(占位)" });
    return { from, options, validFor: /^[A-G][#b]?[\w#()]*$/ };
  }

  if (before.endsWith("<")) {
    return {
      from: ctx.pos - 1,
      options: [
        {
          label: "<CHORD_PATTERN:>",
          type: "keyword",
          info: "从此处切换伴奏模式",
          apply: (view, _c, f) => {
            view.dispatch({
              changes: { from: f, to: ctx.pos, insert: "<CHORD_PATTERN:>" },
              selection: { anchor: f + "<CHORD_PATTERN:".length },
            });
          },
        },
      ],
      validFor: /^<[\w:]*$/,
    };
  }

  return null;
}
