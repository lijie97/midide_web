/**
 * Web MIDI input: track held notes, optional accumulate window, chord callbacks.
 * Mirrors midi_parser/realtime_chord_input.MidiChordMonitor.
 */

import {
  detectChordFromMidiNotes,
  preferSharpsForKey,
  type DetectedChord,
} from "@midide/core";

export type MidiPortInfo = { id: string; name: string };

export type MidiNoteState = {
  notes: number[];
  chord: DetectedChord | null;
};

export type MidiLiveEvent =
  | { type: "on"; channel: number; note: number; velocity: number }
  | { type: "off"; channel: number; note: number };

type Listener = (state: MidiNoteState) => void;
type LiveListener = (ev: MidiLiveEvent) => void;

export class WebMidiInput {
  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null;
  private noteCounts = new Map<number, number>();
  private noteEvents: { t: number; note: number }[] = [];
  private listeners = new Set<Listener>();
  private liveListeners = new Set<LiveListener>();
  private accumulateMode = false;
  private accumulateTimeout = 1.0;
  private preferSharps = true;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;

  get supported(): boolean {
    return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
  }

  async requestAccess(): Promise<MIDIAccess> {
    if (!this.supported) throw new Error("Web MIDI API is not available in this browser");
    this.access = await navigator.requestMIDIAccess({ sysex: false });
    this.access.onstatechange = () => this.emitPortsChanged();
    return this.access;
  }

  listInputs(): MidiPortInfo[] {
    if (!this.access) return [];
    return [...this.access.inputs.values()].map((i) => ({
      id: i.id,
      name: i.name || i.id,
    }));
  }

  onPortsChanged: (() => void) | null = null;

  private emitPortsChanged() {
    this.onPortsChanged?.();
  }

  setPreferSharps(prefer: boolean) {
    this.preferSharps = prefer;
    this.pushState();
  }

  setKey(key: string) {
    this.setPreferSharps(preferSharpsForKey(key));
  }

  setAccumulateMode(on: boolean, timeoutSec = 1.0) {
    this.accumulateMode = on;
    this.accumulateTimeout = timeoutSec;
    if (!on) {
      this.noteEvents = [];
      this.clearCleanupTimer();
    }
    this.pushState();
  }

  getAccumulateMode() {
    return this.accumulateMode;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  /** Raw note on/off for SoundFont monitor / thru. */
  subscribeLive(fn: LiveListener): () => void {
    this.liveListeners.add(fn);
    return () => this.liveListeners.delete(fn);
  }

  async selectInput(id: string | null) {
    if (this.input) {
      this.input.onmidimessage = null;
      this.input = null;
    }
    // Release any held notes before switching ports
    for (const note of this.noteCounts.keys()) {
      this.emitLive({ type: "off", channel: 0, note });
    }
    this.noteCounts.clear();
    this.noteEvents = [];
    this.clearCleanupTimer();

    if (!id || !this.access) {
      this.pushState();
      return;
    }

    const next = this.access.inputs.get(id) ?? null;
    if (!next) {
      this.pushState();
      return;
    }
    this.input = next;
    this.input.onmidimessage = (ev) => this.handleMessage(ev);
    this.pushState();
  }

  private emitLive(ev: MidiLiveEvent) {
    for (const fn of this.liveListeners) fn(ev);
  }

  private handleMessage(ev: MIDIMessageEvent) {
    const data = ev.data;
    if (!data || data.length < 2) return;
    const status = data[0] & 0xf0;
    const channel = data[0] & 0x0f;
    const note = data[1];
    const velocity = data.length > 2 ? data[2] : 0;

    const isNoteOn = status === 0x90 && velocity > 0;
    const isNoteOff = status === 0x80 || (status === 0x90 && velocity === 0);
    if (!isNoteOn && !isNoteOff) return;

    if (isNoteOn) {
      this.noteCounts.set(note, (this.noteCounts.get(note) ?? 0) + 1);
      this.emitLive({ type: "on", channel, note, velocity });
      if (this.accumulateMode) {
        const now = performance.now() / 1000;
        this.noteEvents.push({ t: now, note });
        this.cleanupOldNotes(now);
        this.restartCleanupTimer();
      }
    } else {
      const cur = this.noteCounts.get(note) ?? 0;
      if (cur > 1) this.noteCounts.set(note, cur - 1);
      else this.noteCounts.delete(note);
      this.emitLive({ type: "off", channel, note });
    }

    this.pushState();
  }

  private cleanupOldNotes(now: number) {
    const cutoff = now - this.accumulateTimeout;
    this.noteEvents = this.noteEvents.filter((e) => e.t >= cutoff);
  }

  private restartCleanupTimer() {
    this.clearCleanupTimer();
    this.cleanupTimer = setTimeout(() => {
      this.cleanupOldNotes(performance.now() / 1000);
      this.pushState();
      if (this.noteEvents.length > 0) this.restartCleanupTimer();
    }, this.accumulateTimeout * 1000);
  }

  private clearCleanupTimer() {
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private notesToDetect(): number[] {
    if (this.accumulateMode) {
      return [...new Set(this.noteEvents.map((e) => e.note))].sort((a, b) => a - b);
    }
    return [...this.noteCounts.keys()].sort((a, b) => a - b);
  }

  private snapshot(): MidiNoteState {
    const notes = this.notesToDetect();
    const chord = detectChordFromMidiNotes(notes, this.preferSharps);
    return { notes, chord };
  }

  private pushState() {
    const state = this.snapshot();
    for (const fn of this.listeners) fn(state);
  }

  getActiveNotes(): number[] {
    return [...this.noteCounts.keys()].sort((a, b) => a - b);
  }

  close() {
    void this.selectInput(null);
    this.listeners.clear();
    this.clearCleanupTimer();
    this.access = null;
  }
}

export const webMidi = new WebMidiInput();

export function midiNoteToName(note: number, preferSharps = true): string {
  const names = preferSharps
    ? ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    : ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  return `${names[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
}
