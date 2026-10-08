import { describe, expect, it, test } from "vitest";
import assert from "node:assert/strict";
import { MODE_INTERVALS, makeScale, deriveTriads, chordRow, type Mode, type Tonality } from "../src/diatonic";
import { parseChordSymbol } from "../src/chords";
import { detectChordFromMidiNotes } from "../src/chordDetection";
import { NOTE2MIDI } from "../src/constants";

// 调式 / 音阶拼写 / 调内三和弦(原 @midide/play-core theory 测试)

test("major has the requested six labels and a diminished seventh", () => {
  const tonality: Tonality = { tonic: "C", mode: "ionian", tonicOctave: 3 };
  assert.deepEqual(chordRow(tonality).map(c => c.degreeLabel), ["I", "IIm", "IIIm", "IV", "V", "VIm"]);
  assert.deepEqual(deriveTriads(tonality).map(c => c.symbol), ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
});

test("natural minor derives different qualities and pitches", () => {
  const chords = deriveTriads({ tonic: "A", mode: "aeolian", tonicOctave: 3 });
  assert.deepEqual(chords.map(c => c.symbol), ["Am", "Bdim", "C", "Dm", "Em", "F", "G"]);
  assert.deepEqual(chords[6].notes, [67, 71, 74]);
});

test("Dorian is not treated as major or natural minor", () => {
  assert.deepEqual(deriveTriads({ tonic: "D", mode: "dorian", tonicOctave: 3 }).map(c => c.symbol), ["Dm", "Em", "F", "G", "Am", "Bdim", "C"]);
});

test("tonic transposition preserves modal qualities for all modes", () => {
  for (const mode of Object.keys(MODE_INTERVALS) as Mode[]) {
    const c = deriveTriads({ tonic: "C", mode, tonicOctave: 3 });
    const d = deriveTriads({ tonic: "D", mode, tonicOctave: 3 });
    assert.deepEqual(c.map(x => x.quality), d.map(x => x.quality));
    for (let i = 0; i < 7; i++) assert.deepEqual(d[i].notes, c[i].notes.map(n => n + 2));
  }
});

test("flat keys and theoretical sharps use correct letter spelling", () => {
  assert.deepEqual(makeScale({ tonic: "Bb", mode: "ionian", tonicOctave: 3 }).map(n => n.name), ["Bb", "C", "D", "Eb", "F", "G", "A"]);
  assert.deepEqual(makeScale({ tonic: "F#", mode: "ionian", tonicOctave: 3 }).map(n => n.name), ["F#", "G#", "A#", "B", "C#", "D#", "E#"]);
  assert.deepEqual(makeScale({ tonic: "Cb", mode: "ionian", tonicOctave: 4 }).map(n => n.name), ["Cb", "Db", "Eb", "Fb", "Gb", "Ab", "Bb"]);
});

test("invalid scale configuration or out-of-range voicing is rejected", () => {
  assert.throws(() => makeScale({ tonic: "H", mode: "ionian", tonicOctave: 3 }), RangeError);
  assert.throws(() => makeScale({ tonic: "C", mode: "unknown" as Mode, tonicOctave: 3 }), RangeError);
  assert.throws(() => deriveTriads({ tonic: "C", mode: "ionian", tonicOctave: 9 }), RangeError);
});


// 与 IDE 和弦语言一致:调内三和弦写成 .midide 和弦符号、或被实时和弦识别时含义相同

const TONICS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MODES = Object.keys(MODE_INTERVALS) as Mode[];
const pcs = (notes: readonly number[]) => [...new Set(notes.map((n) => ((n % 12) + 12) % 12))].sort((a, b) => a - b);

describe("play-core triads vs @midide/core chord symbols", () => {
  for (const mode of MODES) {
    it(`${mode}: parseChordSymbol agrees on pitch classes for every spellable root`, () => {
      let checked = 0;
      for (const tonic of TONICS) {
        for (const triad of deriveTriads({ tonic, mode, tonicOctave: 3 })) {
          const root = triad.symbol.replace(/(m|dim|aug)$/, "");
          // midide scores only spell single-accidental roots (no E#, Cb, Fx, ...).
          if (!(root in NOTE2MIDI)) continue;
          const parsed = parseChordSymbol(triad.symbol);
          expect(parsed, triad.symbol).not.toBeNull();
          expect(pcs(parsed!.notes), triad.symbol).toEqual(pcs(triad.notes));
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(60);
    });

    it(`${mode}: detectChordFromMidiNotes recognises each triad with the same root and quality`, () => {
      for (const tonic of TONICS) {
        for (const triad of deriveTriads({ tonic, mode, tonicOctave: 3 })) {
          const detected = detectChordFromMidiNotes(triad.notes);
          expect(detected, triad.symbol).not.toBeNull();
          expect(detected!.rootPc).toBe(triad.notes[0] % 12);
          expect(detected!.pattern.quality).toBe(triad.quality);
        }
      }
    });
  }
});
