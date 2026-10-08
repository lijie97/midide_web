import type { NoteSink } from "@midide/audio-contract";
import { assertMidi } from "@midide/core";

/**
 * Each finger/chord button owns a set of notes. Overlapping notes remain sounding
 * until the final owner releases. This intentionally shares one voice per pitch.
 * A future independent retrigger policy would need voice IDs in the adapter.
 */
export class HeldNotes {
  private sink: NoteSink;
  private channel: number;
  private sources = new Map<string, Set<number>>();
  private counts = new Map<number, number>();

  constructor(sink: NoteSink, channel = 0) {
    if (!Number.isInteger(channel) || channel < 0 || channel > 15) throw new RangeError("Channel must be in 0..15");
    this.sink = sink;
    this.channel = channel;
  }

  /** Atomic validation before changing ownership; suitable for down and glissando. */
  set(source: string, notes: readonly number[], velocity = 100): void {
    if (!source) throw new RangeError("Source ID must be nonempty");
    if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) throw new RangeError("Velocity must be in 1..127");
    notes.forEach(assertMidi);
    const next = new Set(notes);
    const previous = this.sources.get(source) ?? new Set<number>();
    for (const note of previous) if (!next.has(note)) this.releasePitch(note);
    for (const note of next) {
      if (previous.has(note)) continue;
      const count = this.counts.get(note) ?? 0;
      this.counts.set(note, count + 1);
      if (count === 0) this.sink.noteOn(this.channel, note, velocity);
    }
    if (next.size) this.sources.set(source, next);
    else this.sources.delete(source);
  }

  release(source: string): void {
    const previous = this.sources.get(source);
    if (!previous) return;
    this.sources.delete(source);
    for (const note of previous) this.releasePitch(note);
  }

  /** Call on cancel, background, route interruption, or tonality/row change. */
  panic(): void {
    this.sources.clear();
    this.counts.clear();
    this.sink.allNotesOff();
  }

  get heldPitches(): number[] { return [...this.counts.keys()].sort((a, b) => a - b); }

  private releasePitch(note: number): void {
    const count = this.counts.get(note) ?? 0;
    if (count <= 1) {
      this.counts.delete(note);
      this.sink.noteOff(this.channel, note);
    } else this.counts.set(note, count - 1);
  }
}
