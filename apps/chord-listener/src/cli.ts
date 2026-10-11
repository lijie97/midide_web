#!/usr/bin/env node
/**
 * 实时显示 Mac 正在播放的音频的和弦。
 *   pnpm chords                       读取系统音频输出（需要“屏幕与系统录音”权限）
 *   pnpm chords --file song.m4a       分析音频文件
 *   pnpm chords --self-test           生成已知和弦的测试音频并汇总识别准确率
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ChordTracker, type ChordUpdate, type TrackerOptions } from "./tracker";
import { rootName, type Spelling } from "./chords";
import { readWav, writeWav } from "./wav";
import { allTestChords, layout, renderAdditive, renderSoundFont } from "./testAudio";
import { evaluate } from "./evaluate";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const repoRoot = resolve(appDir, "../..");
const captureBinary = resolve(appDir, "swift/.build/release/system-audio-capture");
const SAMPLE_RATE = 24000;

interface CliOptions {
  file?: string;
  stdin: boolean;
  selfTest: boolean;
  saveTestAudio?: string;
  json: boolean;
  verbose: boolean;
  spelling: Spelling;
  tracker: Partial<TrackerOptions>;
}

function usage(): never {
  console.log(`用法：
  pnpm chords [选项]                  读取系统音频输出，和弦变化时打印一行
  pnpm chords --file <音频文件> [选项]  分析文件（WAV 直接读取；mp3/m4a 等先用 afconvert 转换）
  pnpm chords --stdin                从标准输入读取 24 kHz 单声道 float32 PCM（供 MidideChords.app 使用）
  pnpm chords --self-test [--save-test-audio <目录>]  用合成音频和音源渲染的已知和弦汇总准确率

选项：
  --json              每次变化输出一行 JSON
  --verbose           每帧打印前三个候选与电平
  --sharps / --flats  根音全部用升号 / 降号（默认 C# Eb F# Ab Bb）
  --smoothing <秒>    音级能量平滑时间，默认 0.4
  --hold <秒>         新和弦需持续领先的时间，默认 0.5
  --silence-db <dB>   低于该电平视为静音，默认 -70
  --min-score <0..1>  最佳得分低于该值输出“无和弦”，默认 0.5

调参（一般不需要改）：
  --harmonic-decay <0..1>   模板中泛音权重的递减系数，默认 0.45
  --seventh-penalty <0..1>  七和弦得分系数，默认 1
  --bass-bonus <数值>       低音区最强音级等于根音时的加分，默认 0.03`);
  process.exit(0);
}

function parseArgs(argv: string[]): CliOptions {
  const o: CliOptions = { stdin: false, selfTest: false, json: false, verbose: false, spelling: "common", tracker: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const num = () => { const v = Number(argv[++i]); if (!Number.isFinite(v)) throw new Error(`${a} 需要数字`); return v; };
    switch (a) {
      case "--": break;
      case "--file": o.file = argv[++i]; break;
      case "--stdin": o.stdin = true; break;
      case "--self-test": o.selfTest = true; break;
      case "--save-test-audio": o.saveTestAudio = argv[++i]; break;
      case "--json": o.json = true; break;
      case "--verbose": o.verbose = true; break;
      case "--sharps": o.spelling = "sharps"; break;
      case "--flats": o.spelling = "flats"; break;
      case "--smoothing": o.tracker.smoothingSeconds = num(); break;
      case "--hold": o.tracker.holdSeconds = num(); break;
      case "--silence-db": o.tracker.silenceDb = num(); break;
      case "--min-score": o.tracker.minScore = num(); break;
      case "--seventh-penalty": o.tracker.seventhPenalty = num(); break;
      case "--harmonic-decay": o.tracker.harmonicDecay = num(); break;
      case "--bass-bonus": o.tracker.bassRootBonus = num(); break;
      case "-h": case "--help": usage();
      default: throw new Error(`未知参数：${a}（--help 查看用法）`);
    }
  }
  return o;
}

const clock = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(1).padStart(4, "0")}`;

function attachOutput(tracker: ChordTracker, o: CliOptions, live: boolean) {
  const tty = live && process.stdout.isTTY && !o.json && !o.verbose;
  const print = (u: ChordUpdate) => {
    if (o.json) {
      console.log(JSON.stringify({ time: +u.time.toFixed(2), chord: u.chord?.name ?? null, pitchClasses: u.chord?.pitchClasses ?? [], notes: (u.chord?.pitchClasses ?? []).map(pc => rootName(pc, o.spelling)), score: u.chord ? +u.chord.score.toFixed(3) : null, levelDb: +u.levelDb.toFixed(1) }));
    } else {
      const name = u.chord?.name ?? "—（无和弦/静音）";
      const line = `${clock(u.time)}  ${name.padEnd(8)}${u.chord ? `  得分 ${u.chord.score.toFixed(2)}` : ""}`;
      if (tty) process.stdout.write(`\r\x1b[2K`);
      console.log(line);
    }
  };
  tracker.onChange = print;
  if (o.verbose) {
    tracker.onFrame = u => console.log(`${clock(u.time)}  ${u.levelDb.toFixed(0).padStart(4)} dB  ${u.candidates.map(c => `${c.name}:${c.score.toFixed(2)}`).join("  ")}`);
  } else if (tty) {
    tracker.onFrame = u => process.stdout.write(`\r\x1b[2K当前：${tracker.currentChord ?? "—"}   电平 ${u.levelDb.toFixed(0)} dB`);
  }
}

function loadAudioFile(path: string) {
  if (!existsSync(path)) throw new Error(`找不到文件：${path}`);
  let wavPath = path;
  if (extname(path).toLowerCase() !== ".wav") {
    wavPath = join(mkdtempSync(join(tmpdir(), "chord-listener-")), "input.wav");
    execFileSync("afconvert", ["-f", "WAVE", "-d", `LEF32@${SAMPLE_RATE}`, "-c", "1", path, wavPath]);
  }
  return readWav(readFileSync(wavPath));
}

function frameSizeFor(sampleRate: number) {
  return sampleRate > 32000 ? 16384 : 8192;
}

function runFile(o: CliOptions) {
  const audio = loadAudioFile(o.file!);
  const tracker = new ChordTracker({ sampleRate: audio.sampleRate, frameSize: frameSizeFor(audio.sampleRate), hopSize: frameSizeFor(audio.sampleRate) / 4, spelling: o.spelling, ...o.tracker });
  attachOutput(tracker, o, false);
  tracker.push(audio.samples);
}

/** 把任意切分的字节流按 4 字节对齐成 float32 样本，交给识别器。 */
function pcmReader(tracker: ChordTracker) {
  let leftover = Buffer.alloc(0);
  return (chunk: Buffer) => {
    const data = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
    const usable = data.length - (data.length % 4);
    const aligned = new Float32Array(usable / 4);
    for (let i = 0; i < aligned.length; i++) aligned[i] = data.readFloatLE(i * 4);
    leftover = Buffer.from(data.subarray(usable));
    tracker.push(aligned);
  };
}

function runStdin(o: CliOptions) {
  const tracker = new ChordTracker({ sampleRate: SAMPLE_RATE, spelling: o.spelling, ...o.tracker });
  attachOutput(tracker, o, false);
  process.stdin.on("data", pcmReader(tracker));
  process.stdin.on("end", () => process.exit(0));
}

function runLive(o: CliOptions) {
  if (!existsSync(captureBinary)) throw new Error(`缺少采集程序 ${captureBinary}，请先运行 pnpm chords:build`);
  const tracker = new ChordTracker({ sampleRate: SAMPLE_RATE, spelling: o.spelling, ...o.tracker });
  attachOutput(tracker, o, true);
  const child = spawn(captureBinary, ["--sample-rate", String(SAMPLE_RATE)], { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", pcmReader(tracker));
  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString().trim();
    if (text.startsWith("ready")) { if (!o.json) console.error("正在读取系统音频输出（Ctrl+C 结束）…"); }
    else if (text) console.error(text);
  });
  child.on("exit", code => { if (code) process.exitCode = code; });
  const stop = () => { child.kill("SIGTERM"); if (process.stdout.isTTY) process.stdout.write("\n"); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function runSelfTest(o: CliOptions) {
  const segments = layout(allTestChords(), 1.5, 0.25);
  const sources: { label: string; samples: Float32Array }[] = [
    { label: "加法合成（类钢琴音）", samples: renderAdditive(segments, SAMPLE_RATE) },
  ];
  const sf = resolve(repoRoot, "apps/web/public/soundfont.sf3");
  if (existsSync(sf)) {
    const bytes = readFileSync(sf);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    for (const [program, label] of [[0, "GeneralUser GS 钢琴"], [24, "GeneralUser GS 尼龙吉他"], [48, "GeneralUser GS 弦乐"]] as const) {
      sources.push({ label, samples: await renderSoundFont(segments, SAMPLE_RATE, buffer, program) });
    }
  } else {
    console.log(`未找到 ${sf}，跳过音源渲染（先运行 pnpm fetch-sf）`);
  }
  for (const source of sources) {
    if (o.saveTestAudio) writeFileSync(join(o.saveTestAudio, `${source.label.replace(/\s+/g, "-")}.wav`), writeWav({ sampleRate: SAMPLE_RATE, samples: source.samples }));
    const report = evaluate(source.samples, segments, { sampleRate: SAMPLE_RATE, spelling: o.spelling, ...o.tracker });
    console.log(`${source.label}：和弦名一致 ${report.exact}/${report.total}（${(100 * report.exact / report.total).toFixed(1)}%），音级集合一致 ${report.samePitchClasses}/${report.total}（${(100 * report.samePitchClasses / report.total).toFixed(1)}%）`);
    const wrong = report.results.filter(r => !r.samePitchClasses);
    if (wrong.length) console.log(`  错误：${wrong.map(r => `${r.expected}→${r.detected ?? "无"}`).join("  ")}`);
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.selfTest) await runSelfTest(o);
  else if (o.file) runFile(o);
  else if (o.stdin) runStdin(o);
  else runLive(o);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
