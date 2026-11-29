import {
  DUR2BEAT,
  MAJOR_INTERVALS,
  MAX_GUITAR_FRET,
  MELODY_VELOCITY,
  METRO_NOTE,
  NOTE2MIDI,
  DRUM_CHANNEL,
} from "./constants";
import { lex, tokenBeats, type ChordToken, type NoteToken, type ScoreToken } from "./lexer";
import { parseChordSymbol, isKnownQuality, type ParsedChord } from "./chords";
import { midiToPitchName, clampMidi } from "./pitch";
import { parseHumanizeValue, parseSwingValue } from "./humanize";
import {
  createPattern,
  knownPatternNames,
  parseCustomPattern,
  BlockChordPattern,
  type CustomPatternDef,
  type PatternGenerator,
  type PatternWindow,
} from "./patterns";
import type {
  AnnotationIR,
  ChordEventIR,
  CompileOptions,
  Diagnostic,
  MeasureIR,
  NoteEventIR,
  ScoreIR,
  ScoreMeta,
  SourceSpan,
  TimeSignature,
  TrackIR,
} from "./types";

interface ChordOccurrence {
  chord: ParsedChord;
  startBeat: number;
  measureIndex: number;
  measureStartBeat: number;
  activePatterns: string[];
  span: SourceSpan;
  text: string;
}

interface MeasureInternal extends MeasureIR {
  /** 小节结束时活跃的伴奏模式(用于鼓组按小节触发) */
  activePatterns: string[];
}

export function compile(source: string, options: CompileOptions = {}): ScoreIR {
  const { tokens, diagnostics } = lex(source);

  // ── 元数据 ────────────────────────────────────────────
  const meta = extractMeta(tokens, diagnostics);
  const beatsPerMeasure = (meta.timeSignature.numerator * 4) / meta.timeSignature.denominator;

  // ── 收集全部会用到的伴奏模式,建轨并分配通道 ──────────
  // 记录每个模式名首次出现的 span,未知模式的诊断可以精确定位
  const allPatternNames: string[] = [];
  const patternSpans = new Map<string, SourceSpan | undefined>();
  const addPattern = (name: string, span?: SourceSpan) => {
    if (!name) return;
    if (!allPatternNames.includes(name)) {
      allPatternNames.push(name);
      patternSpans.set(name, span);
    }
  };
  const headerPatternSpan = tokens.find(
    (t): t is Extract<ScoreToken, { type: "meta" }> => t.type === "meta" && t.key === "CHORD_PATTERN",
  )?.span;
  meta.initialPatterns.forEach((p) => addPattern(p, headerPatternSpan));
  let musicStarted = false;
  for (const tok of tokens) {
    if (tok.type === "note" || tok.type === "rest" || tok.type === "chord" || tok.type === "barline") {
      musicStarted = true;
    }
    if (tok.type === "patternSwitch") tok.patterns.forEach((p) => addPattern(p, tok.span));
    if (tok.type === "meta" && tok.key === "CHORD_PATTERN" && musicStarted) {
      tok.value.split(",").map((s) => s.trim()).filter(Boolean).forEach((p) => addPattern(p, tok.span));
    }
  }

  const customPatterns = collectCustomPatterns(tokens, diagnostics);

  const generators = new Map<string, PatternGenerator>();
  for (const name of allPatternNames) {
    const gen = createPattern(name, meta.timeSignature, customPatterns);
    if (!gen) {
      const suggestion = closestPatternName(name, [...customPatterns.keys()]);
      diagnostics.push({
        severity: "warning",
        message:
          `未知伴奏模式 "${name}",已按柱式和弦(block)处理` +
          (suggestion ? `;是否想写 "${suggestion}"?` : ""),
        span: patternSpans.get(name),
      });
      generators.set(name, new BlockChordPattern());
    } else {
      generators.set(name, gen);
    }
  }

  // 通道分配:旋律 0;鼓 9;贝斯优先 1;其余从小到大,跳过 9
  const patternChannels = new Map<string, number>();
  const usedChannels = new Set<number>([0]);
  const isDrumName = (name: string) => generators.get(name)!.isDrum || name.toLowerCase().includes("drum");
  const isBassName = (name: string) => name.toLowerCase().includes("bass");
  const nextFreeChannel = () => {
    let ch = 1;
    while (usedChannels.has(ch) || ch === DRUM_CHANNEL) ch++;
    return ch;
  };
  for (const name of allPatternNames.filter(isDrumName)) {
    patternChannels.set(name, DRUM_CHANNEL);
  }
  for (const name of allPatternNames.filter((n) => !isDrumName(n) && isBassName(n))) {
    const ch = usedChannels.has(1) ? nextFreeChannel() : 1;
    patternChannels.set(name, ch);
    usedChannels.add(ch);
  }
  for (const name of allPatternNames.filter((n) => !isDrumName(n) && !isBassName(n))) {
    const ch = nextFreeChannel();
    patternChannels.set(name, ch);
    usedChannels.add(ch);
  }

  // ── 主扫描:旋律事件、小节核算、和弦出现位置 ──────────
  const melodyEvents: NoteEventIR[] = [];
  const chordOccurrences: ChordOccurrence[] = [];
  const annotations: AnnotationIR[] = [];
  const measures: MeasureInternal[] = [];

  let currentBeat = 0;
  let measureIndex = 1;
  let measureStartBeat = 0;
  let measureBeatsWritten = 0;
  let measureHadRhythm = false;
  let measureHadChord = false;
  let activePatterns = [...meta.initialPatterns];
  let sawMusicToken = false;

  const closeMeasure = (span?: SourceSpan, atEof = false) => {
    const missing = beatsPerMeasure - measureBeatsWritten;
    if (-missing > 1e-6) {
      diagnostics.push({
        severity: "error",
        message: `第 ${measureIndex} 小节超拍:应为 ${beatsPerMeasure} 拍,实际 ${round3(measureBeatsWritten)} 拍`,
        span,
      });
    } else if (missing > 1e-6) {
      // 不足自动补齐;按情形给出不同提示:
      // - 有节奏内容但欠拍 → 大概率漏写/误删,警告(曲尾未写完降为 info)
      // - 只有和弦无节奏 → 「整小节和弦」惯用法,不提示
      // - 什么都没有 → 空小节 info
      if (measureHadRhythm) {
        diagnostics.push({
          severity: atEof ? "info" : "warning",
          message: `第 ${measureIndex} 小节欠拍:应为 ${beatsPerMeasure} 拍,实际 ${round3(measureBeatsWritten)} 拍,已自动补齐静音`,
          span,
        });
      } else if (!measureHadChord) {
        diagnostics.push({
          severity: "info",
          message: `第 ${measureIndex} 小节为空,整小节静音`,
          span,
        });
      }
      currentBeat = measureStartBeat + beatsPerMeasure;
    }
    measures.push({
      index: measureIndex,
      startBeat: measureStartBeat,
      beats: beatsPerMeasure,
      actualBeats: round3(measureBeatsWritten),
      activePatterns: [...activePatterns],
    });
    measureIndex += 1;
    measureStartBeat = currentBeat;
    measureBeatsWritten = 0;
    measureHadRhythm = false;
    measureHadChord = false;
  };

  let i = 0;
  const n = tokens.length;
  while (i < n) {
    const tok = tokens[i];

    if (tok.type === "comment") {
      // 时间戳取遇到 ; 时的当前拍;durationBeats 扫完后按「到下一注释」补齐
      annotations.push({
        text: tok.text,
        startBeat: currentBeat,
        durationBeats: 0,
        measureIndex,
        markBeat: currentBeat,
        origin: tok.span,
      });
      i++;
      continue;
    }
    if (tok.type === "meta") {
      if (tok.key === "CHORD_PATTERN" && sawMusicToken) {
        activePatterns = tok.value.split(",").map((s) => s.trim()).filter(Boolean);
      }
      i++;
      continue;
    }
    if (tok.type === "patternSwitch") {
      activePatterns = [...tok.patterns];
      sawMusicToken = true;
      i++;
      continue;
    }
    if (tok.type === "barline") {
      sawMusicToken = true;
      closeMeasure(tok.span);
      i++;
      continue;
    }
    if (tok.type === "rest") {
      sawMusicToken = true;
      measureHadRhythm = true;
      const beats = tokenBeats(tok.duration, tok.dots, meta.unitBeats);
      currentBeat += beats;
      measureBeatsWritten += beats;
      i++;
      continue;
    }
    if (tok.type === "chord") {
      sawMusicToken = true;
      measureHadChord = true;
      const parsed = parseChordSymbol(tok.symbol);
      if (!parsed) {
        diagnostics.push({ severity: "error", message: `无法解析和弦: ${tok.symbol}`, span: tok.span });
      } else {
        if (parsed.notes.length > 0 && !isKnownQuality(parsed.quality) && parsed.quality !== "") {
          diagnostics.push({
            severity: "warning",
            message: `未知和弦品质 "${parsed.quality}",已按大三和弦处理`,
            span: tok.span,
          });
        }
        chordOccurrences.push({
          chord: parsed,
          startBeat: currentBeat,
          measureIndex,
          measureStartBeat,
          activePatterns: [...activePatterns],
          span: tok.span,
          text: tok.symbol,
        });
      }
      i++;
      continue;
    }

    // ── 音符(含连音线合并) ──
    sawMusicToken = true;
    measureHadRhythm = true;
    const note = tok as NoteToken;
    let pitch = degreeToMidi(note, meta.key);
    if (pitch < 0 || pitch > 127) {
      diagnostics.push({
        severity: "error",
        message: `音高超出 MIDI 音域(0–127):${note.text} → ${pitch},请减少八度点`,
        span: note.span,
      });
      pitch = clampMidi(pitch);
    }
    let beats = tokenBeats(note.duration, note.dots, meta.unitBeats);
    let tie = note.tie;
    let j = i;
    let mergedText = note.text;
    while (tie && j + 1 < n) {
      const nxt = tokens[j + 1];
      if (nxt.type !== "note") break;
      if (degreeToMidi(nxt, meta.key) !== pitch) break;
      beats += tokenBeats(nxt.duration, nxt.dots, meta.unitBeats);
      mergedText += ` ${nxt.text}`;
      tie = nxt.tie;
      j++;
    }
    if (tie) {
      // ^ 后跨小节线/和弦记号时按重新起音处理,不告警;
      // 只有紧跟的音符音高不同才是真正可疑(大概率写错音)
      const nxt = j + 1 < n ? tokens[j + 1] : null;
      if (nxt?.type === "note") {
        const last = tokens[j] as NoteToken;
        diagnostics.push({
          severity: "warning",
          message: `连音线两端音高不同(${last.text} → ${nxt.text}),连音已断开、按两个音演奏`,
          span: tokens[j].span,
        });
      }
    }

    melodyEvents.push({
      startBeat: currentBeat,
      durationBeats: beats,
      midi: pitch,
      pitchName: "", // 统一在移调后填充
      velocity: MELODY_VELOCITY,
      measureIndex,
      sourceText: mergedText,
      origin: { line: note.span.line, colStart: note.span.colStart, colEnd: tokens[j].span.colEnd },
    });
    currentBeat += beats;
    measureBeatsWritten += beats;
    i = j + 1;
  }

  // 收尾:最后一个小节(若有内容)
  if (measureBeatsWritten > 1e-6) {
    closeMeasure(undefined, true);
  }
  const totalBeats = Math.max(currentBeat, measureStartBeat);

  // ── 伴奏事件生成 ──────────────────────────────────────
  const patternEvents = new Map<string, NoteEventIR[]>();
  for (const name of allPatternNames) patternEvents.set(name, []);

  // 非鼓模式:按和弦窗口
  for (let k = 0; k < chordOccurrences.length; k++) {
    const occ = chordOccurrences[k];
    if (occ.chord.notes.length === 0) continue; // O 和弦:静默

    const nextStart = chordOccurrences[k + 1]?.startBeat ?? Infinity;
    const measureEnd = occ.measureStartBeat + beatsPerMeasure;
    const windowEnd = Math.min(nextStart, measureEnd);
    if (windowEnd <= occ.startBeat) continue;

    const win: PatternWindow = {
      startBeat: occ.startBeat,
      endBeat: windowEnd,
      measureStartBeat: occ.measureStartBeat,
      beatsPerMeasure,
      fromRatio: clamp01((occ.startBeat - occ.measureStartBeat) / beatsPerMeasure),
      toRatio: clamp01((windowEnd - occ.measureStartBeat) / beatsPerMeasure),
      measureIndex: occ.measureIndex,
    };

    for (const name of occ.activePatterns) {
      const gen = generators.get(name);
      if (!gen || gen.isDrum) continue;
      const events = patternEvents.get(name)!;
      for (const pn of gen.generate(occ.chord, win)) {
        events.push({
          startBeat: pn.startBeat,
          durationBeats: pn.durationBeats,
          midi: pn.midi,
          pitchName: "",
          velocity: pn.velocity,
          measureIndex: occ.measureIndex,
          sourceText: occ.text,
          origin: occ.span,
          ...(pn.guitar && { guitar: pn.guitar }),
          ...(pn.strum && { strum: pn.strum }),
        });
      }
    }
  }

  // 鼓模式:每小节触发一次完整节奏网格
  const dummyChord: ParsedChord = { symbol: "", root: "", quality: "", notes: [] };
  for (const measure of measures) {
    for (const name of measure.activePatterns) {
      const gen = generators.get(name);
      if (!gen?.isDrum) continue;
      const win: PatternWindow = {
        startBeat: measure.startBeat,
        endBeat: measure.startBeat + beatsPerMeasure,
        measureStartBeat: measure.startBeat,
        beatsPerMeasure,
        fromRatio: 0,
        toRatio: 1,
        measureIndex: measure.index,
      };
      const events = patternEvents.get(name)!;
      for (const pn of gen.generate(dummyChord, win)) {
        events.push({
          startBeat: pn.startBeat,
          durationBeats: pn.durationBeats,
          midi: pn.midi,
          pitchName: "",
          velocity: pn.velocity,
          measureIndex: measure.index,
        });
      }
    }
  }

  // ── 组装轨道 + 移调 + 音名 ────────────────────────────
  const tracks: TrackIR[] = [];

  tracks.push({
    id: "melody",
    name: "Melody",
    kind: "melody",
    channel: 0,
    program: 0,
    events: melodyEvents,
  });

  for (const name of allPatternNames) {
    const gen = generators.get(name)!;
    const channel = patternChannels.get(name)!;
    const isDrum = channel === DRUM_CHANNEL;
    const prefix = isDrum ? "Drums" : name.toLowerCase().includes("bass") ? "Bass" : "Chords";
    tracks.push({
      id: `pattern:${name}`,
      name: `${prefix}_${name}`,
      kind: "pattern",
      patternName: name,
      channel,
      program: isDrum ? undefined : gen.program ?? 48,
      events: patternEvents.get(name)!,
    });
  }

  // 节拍器轨
  if (options.metronome) {
    const [accent, regular] = options.metronomeVelocity ?? [90, 60];
    const clickBeats = 4 / meta.timeSignature.denominator;
    const clickLen = clickBeats * 0.2;
    const events: NoteEventIR[] = [];
    let beatIdx = 0;
    for (let b = 0; b < totalBeats - 1e-6; b += clickBeats) {
      events.push({
        startBeat: b,
        durationBeats: clickLen,
        midi: METRO_NOTE,
        pitchName: "",
        velocity: beatIdx % meta.timeSignature.numerator === 0 ? accent : regular,
        measureIndex: Math.floor(b / beatsPerMeasure) + 1,
      });
      beatIdx++;
    }
    tracks.push({
      id: "metronome",
      name: "Metronome",
      kind: "metronome",
      channel: DRUM_CHANNEL,
      events,
    });
  }

  // 移调(跳过鼓通道)+ 填充音名 + 排序
  let clampedCount = 0;
  let clampedSpan: SourceSpan | undefined;
  for (const track of tracks) {
    const shift = track.channel === DRUM_CHANNEL ? 0 : meta.transpose;
    for (const ev of track.events) {
      if (shift !== 0) {
        const shifted = ev.midi + shift;
        if (track.kind === "melody" && (shifted < 0 || shifted > 127)) {
          clampedCount++;
          clampedSpan = clampedSpan ?? ev.origin;
        }
        ev.midi = clampMidi(shifted);
        if (ev.guitar) {
          // 移调视作整体移把:同弦品位跟着平移,超出指板则丢弃弦位
          const fret = ev.guitar.fret + shift;
          if (fret >= 0 && fret <= MAX_GUITAR_FRET) ev.guitar = { ...ev.guitar, fret };
          else delete ev.guitar;
        }
      }
      ev.pitchName = midiToPitchName(ev.midi);
    }
    track.events.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  }
  if (clampedCount > 0) {
    diagnostics.push({
      severity: "warning",
      message: `#TRANSPOSE=${meta.transpose} 使 ${clampedCount} 个旋律音超出 MIDI 音域,已截断到边界`,
      span: clampedSpan,
    });
  }

  // KTV / -w:和弦时长到下一和弦(可跨小节);O 也导出
  const chords: ChordEventIR[] = chordOccurrences.map((occ, k) => {
    const nextStart = chordOccurrences[k + 1]?.startBeat ?? totalBeats;
    return {
      symbol: occ.text,
      startBeat: occ.startBeat,
      durationBeats: Math.max(0, nextStart - occ.startBeat),
      measureIndex: occ.measureIndex,
      origin: occ.span,
    };
  });

  // 注释落点时间戳先暂存在 startBeat,再折成显示区间
  // ann[i] 显示 [E_{i-1}|0, E_i);末条 [E_{n-2}|0, totalBeats)
  const encounters = annotations.map((a) => a.startBeat);
  for (let k = 0; k < annotations.length; k++) {
    const displayStart = k === 0 ? 0 : encounters[k - 1];
    const displayEnd = k < annotations.length - 1 ? encounters[k] : totalBeats;
    annotations[k].startBeat = displayStart;
    annotations[k].durationBeats = Math.max(0, displayEnd - displayStart);
    annotations[k].measureIndex = Math.floor(displayStart / beatsPerMeasure) + 1;
  }

  return {
    meta,
    measures: measures.map(({ activePatterns: _ap, ...m }) => m),
    tracks,
    chords,
    annotations,
    totalBeats,
    diagnostics,
  };
}

// ──────────── 工具 ────────────────────────────────────

function extractMeta(tokens: ScoreToken[], diagnostics: Diagnostic[]): ScoreMeta {
  const raw: Record<string, string> = {};
  let musicStarted = false;
  for (const tok of tokens) {
    if (tok.type === "note" || tok.type === "rest" || tok.type === "chord" || tok.type === "barline" || tok.type === "patternSwitch") {
      musicStarted = true;
    }
    if (tok.type !== "meta") continue;
    if (CUSTOM_PATTERN_KEYS.has(tok.key)) continue;
    if (musicStarted) {
      if (tok.key !== "CHORD_PATTERN") {
        diagnostics.push({
          severity: "warning",
          message: `元数据 #${tok.key} 出现在乐谱中间,仅文件头的设置生效`,
          span: tok.span,
        });
      }
      continue;
    }
    if (tok.key in raw) {
      diagnostics.push({ severity: "warning", message: `元数据 #${tok.key} 重复,以后一次为准`, span: tok.span });
    }
    raw[tok.key] = tok.value;

    // 简单校验
    if (tok.key === "KEY" && normKey(tok.value) === null) {
      diagnostics.push({ severity: "error", message: `#KEY 不支持: ${tok.value}`, span: tok.span });
    }
    if (tok.key === "TEMPO" && !(Number(tok.value) > 0)) {
      diagnostics.push({ severity: "error", message: `#TEMPO 必须是正数: ${tok.value}`, span: tok.span });
    }
    if (tok.key === "TIME") {
      const ts = parseTimeSignature(tok.value);
      if (!ts) {
        diagnostics.push({ severity: "error", message: `#TIME 格式应为 "4/4" 且分母为 2 的幂: ${tok.value}`, span: tok.span });
      }
    }
    if (tok.key === "UNIT" && !(tok.value.toLowerCase() in DUR2BEAT)) {
      diagnostics.push({ severity: "error", message: `#UNIT 不支持: ${tok.value}`, span: tok.span });
    }
    if ((tok.key === "HUMANIZE" || tok.key === "DRUM_VARIATION") && parseHumanizeValue(tok.value) === null) {
      diagnostics.push({
        severity: "warning",
        message: `#${tok.key} 应为 off / light / medium / strong 或 0–100: ${tok.value},已改用全局设置`,
        span: tok.span,
      });
    }
    if (tok.key === "SWING" && parseSwingValue(tok.value) === undefined) {
      diagnostics.push({
        severity: "warning",
        message: `#SWING 应为 off、8、16 或 8:62(前一个音占 50–80%): ${tok.value},已忽略`,
        span: tok.span,
      });
    }
    if (tok.key === "SEED" && !Number.isInteger(Number(tok.value))) {
      diagnostics.push({ severity: "warning", message: `#SEED 应为整数: ${tok.value}`, span: tok.span });
    }
    if (tok.key === "TRANSPOSE" && tok.value && !Number.isInteger(Number(tok.value))) {
      diagnostics.push({
        severity: "error",
        message: `#TRANSPOSE 必须是整数半音数: ${tok.value}`,
        span: tok.span,
      });
    }
  }

  const key = normKey(raw["KEY"] ?? "C") ?? "C";
  const tempo = Number(raw["TEMPO"]) > 0 ? Number(raw["TEMPO"]) : 120;
  const timeSignature = parseTimeSignature(raw["TIME"] ?? "4/4") ?? { numerator: 4, denominator: 4 };
  const unitBeats = DUR2BEAT[(raw["UNIT"] ?? "q").toLowerCase()] ?? 1;
  const transpose = Number.isFinite(Number(raw["TRANSPOSE"])) && raw["TRANSPOSE"] ? Number(raw["TRANSPOSE"]) : 0;
  const initialPatterns = (raw["CHORD_PATTERN"] ?? "block").split(",").map((s) => s.trim()).filter(Boolean);

  return { title: raw["TITLE"], key, tempo, timeSignature, unitBeats, transpose, initialPatterns, raw };
}

function normKey(name: string): string | null {
  const s = name.trim();
  if (s.length === 1) {
    const k = s.toUpperCase();
    return k in NOTE2MIDI ? k : null;
  }
  if (s.length === 2 && (s[1] === "#" || s[1] === "b")) {
    const k = s[0].toUpperCase() + s[1];
    return k in NOTE2MIDI ? k : null;
  }
  return null;
}

function parseTimeSignature(value: string): TimeSignature | null {
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(value.trim());
  if (!m) return null;
  const numerator = Number(m[1]);
  const denominator = Number(m[2]);
  if (numerator <= 0 || denominator <= 0) return null;
  if ((denominator & (denominator - 1)) !== 0) return null;
  return { numerator, denominator };
}

function degreeToMidi(note: NoteToken, keyRoot: string): number {
  const root = NOTE2MIDI[keyRoot] ?? 60;
  const acc = note.accidental === "#" ? 1 : note.accidental === "b" ? -1 : 0;
  return root + MAJOR_INTERVALS[note.degree - 1] + acc + 12 * note.octaveShift;
}

const CUSTOM_PATTERN_KEYS = new Set(["STRUM", "PICK"]);

/** 读取 `#STRUM=` / `#PICK=` 自定义节奏型;可写多行,同名以后一次为准 */
function collectCustomPatterns(tokens: ScoreToken[], diagnostics: Diagnostic[]): Map<string, CustomPatternDef> {
  const defs = new Map<string, CustomPatternDef>();
  const builtin = new Set(knownPatternNames());
  for (const tok of tokens) {
    if (tok.type !== "meta" || !CUSTOM_PATTERN_KEYS.has(tok.key)) continue;
    const def = parseCustomPattern(tok.key as "STRUM" | "PICK", tok.value);
    if ("error" in def) {
      diagnostics.push({ severity: "error", message: def.error, span: tok.span });
      continue;
    }
    if (defs.has(def.name)) {
      diagnostics.push({ severity: "warning", message: `节奏型 "${def.name}" 重复定义,以后一次为准`, span: tok.span });
    } else if (builtin.has(def.name)) {
      diagnostics.push({ severity: "info", message: `自定义节奏型 "${def.name}" 覆盖了同名内置模式`, span: tok.span });
    }
    defs.set(def.name, def);
  }
  return defs;
}

/** 未知伴奏模式的 did-you-mean:编辑距离 ≤2 的最近已注册名 */
function closestPatternName(name: string, extra: string[] = []): string | null {
  const target = name.toLowerCase();
  let best: string | null = null;
  let bestDist = 3;
  for (const cand of [...extra, ...knownPatternNames()]) {
    const d = editDistance(target, cand);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const tmp = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[a.length];
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}
