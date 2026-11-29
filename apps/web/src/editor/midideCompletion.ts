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
  {
    label: "#STRUM=",
    type: "keyword",
    info: "自定义扫弦节奏型:名称: D-DU-UDU(D/U 全弦下/上扫,d/u 高音弦,X 切音,B 低音,- 延音,0 休止,| 分小节)",
  },
  {
    label: "#PICK=",
    type: "keyword",
    info: "自定义分解和弦:名称: B 3 2 1 B' 3 2 1(B 低音,B' 交替低音,1–6 弦号,B+1 同时弹,换和弦从头开始)",
  },
  { label: "#HUMANIZE=", type: "keyword", info: "自然化演奏强度:off / light / medium / strong / 0–100(覆盖全局设置)" },
  { label: "#DRUM_VARIATION=", type: "keyword", info: "鼓的变化与过门强度:off / light / medium / strong / 0–100(覆盖全局设置)" },
  { label: "#SWING=", type: "keyword", info: "摇摆:8 或 16,可写 8:62 指定前一个音占比" },
  { label: "#SEED=", type: "keyword", info: "自然化随机种子(整数),换一个数得到另一种变化" },
];

const HUMANIZE_VALUES = ["off", "light", "medium", "strong"];
const SWING_VALUES = ["8", "8:62", "8:67", "16", "16:58", "off"];

const STRUM_TEMPLATES: Completion[] = [
  { label: "my_strum: D-DU-UDU", type: "text", info: "民谣经典:下 下上 上下上" },
  { label: "my_strum: D-DUX-DUD-DUX-DU", type: "text", info: "切音扫弦(16 分)" },
  { label: "my_strum: B-d-B'-d-", type: "text", info: "低音 + 扫弦" },
];
const PICK_TEMPLATES: Completion[] = [
  { label: "my_pick: B 3 2 1 B' 3 2 1", type: "text", info: "PIMA 分解" },
  { label: "my_pick: B+1 3 B' 2 B 1 B' 2", type: "text", info: "Travis 指弹" },
  { label: "my_pick: B 3 2 3 1 3 2 3", type: "text", info: "慢歌分解" },
];

/** 当前文件里 #STRUM= / #PICK= 定义的节奏型名 */
function customPatternNames(doc: string): Completion[] {
  const out: Completion[] = [];
  for (const m of doc.matchAll(/^\s*#\s*(STRUM|PICK)\s*=\s*([A-Za-z_][\w-]*)\s*:/gim)) {
    const name = m[2].toLowerCase();
    if (!out.some((c) => c.label === name)) {
      out.push({ label: name, type: "variable", info: m[1].toUpperCase() === "PICK" ? "本文件的分解和弦" : "本文件的扫弦", boost: 3 });
    }
  }
  return out;
}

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

function patternCompletions(doc: string): Completion[] {
  return [
    ...customPatternNames(doc),
    ...knownPatternNames().map((n) => ({
      label: n,
      type: "constant",
      info: n.includes("drum") ? "鼓组" : n.includes("bass") ? "贝斯" : n.includes("guitar") ? "吉他" : "和弦伴奏",
    })),
  ];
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
    return { from, options: patternCompletions(ctx.state.doc.toString()), validFor: /^[\w]*$/ };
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
      return { from, options: patternCompletions(ctx.state.doc.toString()), validFor: /^[\w]*$/ };
    }
    if (key === "HUMANIZE" || key === "DRUM_VARIATION" || key === "SWING") {
      const values = key === "SWING" ? SWING_VALUES : HUMANIZE_VALUES;
      return { from, options: values.map((v) => ({ label: v, type: "constant" })), validFor: /^[\w:]*$/ };
    }
    if ((key === "STRUM" || key === "PICK") && before.slice(eq + 1).trim() === "") {
      return { from: ctx.pos, options: key === "STRUM" ? STRUM_TEMPLATES : PICK_TEMPLATES };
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
