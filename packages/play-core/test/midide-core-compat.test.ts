/**
 * Keeps the mobile play engine consistent with the IDE's chord language (@midide/core):
 * every diatonic triad that play-core shows on the chord row must mean the same pitch
 * classes when typed as a chord symbol in a .midide score, and must be recognised by
 * the IDE's live chord detection.
 */
import { describe, expect, it } from "vitest";
import { detectChordFromMidiNotes, parseChordSymbol, NOTE2MIDI } from "@midide/core";
import { MODE_INTERVALS, deriveTriads, type Mode } from "../src/theory.ts";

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
