import { HeldNotes } from "@midide/play-core";
import type { NoteSink } from "@midide/audio-contract";

/** One owner per pointer. Empty hits silence a finger without ending its gesture. */
export class PointerNotes {
  private readonly held: HeldNotes;
  private readonly pointers = new Set<number>();

  constructor(sink: NoteSink) { this.held = new HeldNotes(sink); }

  down(pointerId: number, notes: readonly number[]): void {
    this.held.set(`pointer:${pointerId}`, notes);
    this.pointers.add(pointerId);
  }

  move(pointerId: number, notes: readonly number[]): void {
    if (this.pointers.has(pointerId)) this.held.set(`pointer:${pointerId}`, notes);
  }

  up(pointerId: number): void {
    this.pointers.delete(pointerId);
    this.held.release(`pointer:${pointerId}`);
  }

  key(source: string, notes: readonly number[]): void { this.held.set(`key:${source}`, notes); }
  keyUp(source: string): void { this.held.release(`key:${source}`); }
  has(pointerId: number): boolean { return this.pointers.has(pointerId); }
  get pointerIds(): number[] { return [...this.pointers]; }
  get pitches(): number[] { return this.held.heldPitches; }
  panic(): void { this.pointers.clear(); this.held.panic(); }
}
