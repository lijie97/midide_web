import { StreamLanguage } from "@codemirror/language";
import { NOTE_RE, PATTERN_SWITCH_RE, REST_RE } from "@midide/core";

/**
 * midide 简谱 DSL 的 CodeMirror 语言(逐行 tokenizer)。
 * 高亮类别:元数据 keyword/string、注释 comment、音符 number、
 * 休止 atom、和弦 typeName、小节线 punctuation、模式切换 meta。
 */
export const midideLanguage = StreamLanguage.define<{ inMetaValue: boolean }>({
  name: "midide",
  startState: () => ({ inMetaValue: false }),
  token(stream, state) {
    if (stream.sol()) state.inMetaValue = false;

    if (state.inMetaValue) {
      stream.skipToEnd();
      state.inMetaValue = false;
      return "string";
    }

    if (stream.eatSpace()) return null;

    // 注释行
    if (stream.sol() || stream.string.trimStart().startsWith(";")) {
      if (stream.peek() === ";") {
        stream.skipToEnd();
        return "comment";
      }
    }

    // 元数据行:#KEY=... (但 #1 是音符)
    const lineStart = stream.string.trimStart();
    if (stream.peek() === "#" && lineStart.startsWith("#") && !/^#[1-7]/.test(lineStart)) {
      if (stream.match(/^#[^=]*/)) {
        state.inMetaValue = stream.peek() === "=";
        return "keyword";
      }
    }
    if (stream.peek() === "=") {
      stream.next();
      state.inMetaValue = true;
      return "punctuation";
    }

    // 小节线
    if (stream.match(/^\|\|?/)) return "punctuation";

    // 模式切换 <CHORD_PATTERN:...>
    if (stream.peek() === "<") {
      const m = /^<[^>]*>/.exec(stream.string.slice(stream.pos));
      if (m) {
        stream.match(m[0]);
        return PATTERN_SWITCH_RE.test(m[0]) ? "meta" : "invalid";
      }
    }

    // 单词级记号
    const word = /^\S+/.exec(stream.string.slice(stream.pos));
    if (!word) {
      stream.skipToEnd();
      return null;
    }
    const text = word[0];
    stream.match(text);

    if (REST_RE.test(text)) return "atom";
    if (NOTE_RE.test(text)) return "number";
    if (/^[A-Ga-g][#b]?[^/]*$|^O$/.test(text)) return "typeName";
    return "invalid";
  },
  languageData: {
    commentTokens: { line: ";" },
  },
});
