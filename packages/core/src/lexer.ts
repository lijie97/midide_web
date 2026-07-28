import type { Diagnostic, SourceSpan } from "./types";

export interface NoteToken {
  type: "note";
  degree: number;
  accidental: "" | "#" | "b";
  /** 高八度 ' 数减低八度 , 数 */
  octaveShift: number;
  /** 原始时值串,如 "w"、"/8",空串表示单位时值 */
  duration: string;
  dots: string;
  tie: boolean;
  text: string;
  span: SourceSpan;
}

export interface RestToken {
  type: "rest";
  duration: string;
  dots: string;
  text: string;
  span: SourceSpan;
}

export interface ChordToken {
  type: "chord";
  symbol: string;
  span: SourceSpan;
}

export interface BarlineToken {
  type: "barline";
  double: boolean;
  span: SourceSpan;
}

export interface MetaToken {
  type: "meta";
  key: string;
  value: string;
  span: SourceSpan;
}

export interface CommentToken {
  type: "comment";
  text: string;
  span: SourceSpan;
}

export interface PatternSwitchToken {
  type: "patternSwitch";
  patterns: string[];
  span: SourceSpan;
}

export type ScoreToken =
  | NoteToken
  | RestToken
  | ChordToken
  | BarlineToken
  | MetaToken
  | CommentToken
  | PatternSwitchToken;

// 升降号支持前置(#1,README 文档语义)与后置(1#,原版实现语义)
export const NOTE_RE = /^([#b]?)([1-7])([#b]?)([',]*)([whqest]|\/\d+)?(\.*)(\^?)$/;
export const REST_RE = /^([R0])([whqest]|\/\d+)?(\.*)$/;
export const CHORD_RE = /^[A-Ga-g][#b]?[^/]*$|^O$/;
export const PATTERN_SWITCH_RE = /^<\s*CHORD_PATTERN\s*:([^>]+)>$/;

export interface LexResult {
  tokens: ScoreToken[];
  diagnostics: Diagnostic[];
}

/** 把 .midide 源码切成带位置信息的 token 流 */
export function lex(source: string): LexResult {
  const tokens: ScoreToken[] = [];
  const diagnostics: Diagnostic[] = [];

  const lines = source.split(/\r\n|\r|\n/);
  for (let li = 0; li < lines.length; li++) {
    const lineNo = li + 1;
    const line = lines[li];
    const stripped = line.trim();
    if (!stripped) continue;

    const indent = line.length - line.trimStart().length;

    if (stripped.startsWith(";")) {
      tokens.push({
        type: "comment",
        text: stripped.slice(1).trim(),
        span: { line: lineNo, colStart: indent, colEnd: indent + stripped.length },
      });
      continue;
    }

    // "#KEY=..." 形式的行是元数据;"#1 2 3" 这类以升号音符开头的行是乐谱内容
    if (stripped.startsWith("#") && !/^#[1-7]/.test(stripped)) {
      const span: SourceSpan = { line: lineNo, colStart: indent, colEnd: indent + stripped.length };
      const eq = stripped.indexOf("=");
      if (eq < 0) {
        diagnostics.push({ severity: "error", message: `元数据行缺少 "=": ${stripped}`, span });
        continue;
      }
      tokens.push({
        type: "meta",
        key: stripped.slice(1, eq).trim().toUpperCase(),
        value: stripped.slice(eq + 1).trim(),
        span,
      });
      continue;
    }

    // 音乐内容行:按空白切词并记录列位置。<...> 整体视为一个记号(内部允许空格)
    const wordRe = /<[^>]*>|\S+/g;
    let m: RegExpExecArray | null;
    while ((m = wordRe.exec(line)) !== null) {
      const text = m[0];
      const span: SourceSpan = { line: lineNo, colStart: m.index, colEnd: m.index + text.length };
      const tok = classifyWord(text, span);
      if (tok) {
        tokens.push(tok);
      } else {
        diagnostics.push({ severity: "error", message: `无法解析记号: ${text}`, span });
      }
    }
  }

  return { tokens, diagnostics };
}

function classifyWord(text: string, span: SourceSpan): ScoreToken | null {
  if (text === "|" || text === "||") {
    return { type: "barline", double: text === "||", span };
  }

  const ps = PATTERN_SWITCH_RE.exec(text);
  if (ps) {
    const patterns = ps[1].split(",").map((s) => s.trim()).filter(Boolean);
    return { type: "patternSwitch", patterns, span };
  }

  const rest = REST_RE.exec(text);
  if (rest) {
    return { type: "rest", duration: rest[2] ?? "", dots: rest[3] ?? "", text, span };
  }

  const note = NOTE_RE.exec(text);
  if (note && !(note[1] && note[3])) {
    const oct = note[4] ?? "";
    return {
      type: "note",
      degree: Number(note[2]),
      accidental: ((note[1] || note[3]) ?? "") as "" | "#" | "b",
      octaveShift: (oct.match(/'/g)?.length ?? 0) - (oct.match(/,/g)?.length ?? 0),
      duration: note[5] ?? "",
      dots: note[6] ?? "",
      tie: note[7] === "^",
      text,
      span,
    };
  }

  if (CHORD_RE.test(text)) {
    return { type: "chord", symbol: text, span };
  }

  return null;
}

/** n 是否为 2 的幂(传统音符分母:/2 /4 /8 /16 /32) */
function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

/**
 * 时值串 + 附点 → 四分音拍(unit 为 UNIT 对应拍数)。
 * `/n` 规则:
 * - n 为 2 的幂 → 1/n 音符(`/8` = 八分 = 0.5 拍)
 * - 否则 → 四分音符÷n(`/3` ≈ 0.333 拍,三连音)
 */
export function tokenBeats(duration: string, dots: string, unitBeats: number): number {
  let b: number;
  if (!duration) {
    b = unitBeats;
  } else if (duration.startsWith("/")) {
    const n = Number(duration.slice(1));
    if (!Number.isFinite(n) || n <= 0) {
      b = unitBeats;
    } else if (isPowerOfTwo(n)) {
      b = (4 / n) * unitBeats;
    } else {
      // 连音:固定以四分音符为基准分割,不受 UNIT 缩放(与「四分音符/3」语义一致)
      b = 1 / n;
    }
  } else {
    b = ({ w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125 } as Record<string, number>)[duration] * unitBeats;
  }
  if (dots) {
    b *= dots === "." ? 1.5 : 1.75;
  }
  return b;
}
