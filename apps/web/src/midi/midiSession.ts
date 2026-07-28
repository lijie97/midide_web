/**
 * App-wide MIDI session.
 * User-facing idea: sound on/off.
 * Local helper (if running) is just a lower-latency output path.
 */

import { webMidi, type MidiLiveEvent, type MidiNoteState, type MidiPortInfo } from "./webMidi";
import { midiBridge } from "./bridgeClient";
import { playback } from "../audio/playback";

type Status = "idle" | "requesting" | "ready" | "error";
type Listener = () => void;

class MidiSession {
  status: Status = "idle";
  error = "";
  ports: MidiPortInfo[] = [];
  selectedId: string | null = null;
  noteState: MidiNoteState = { notes: [], chord: null };
  /** Master sound on/off (top-bar button). */
  soundOn = false;

  private listeners = new Set<Listener>();
  private started = false;
  private unsubLive: (() => void) | null = null;
  private unsubState: (() => void) | null = null;
  private unsubBridge: (() => void) | null = null;
  private turningOff = false;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn();
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Call once from App. */
  start() {
    if (this.started) return;
    this.started = true;

    this.unsubState = webMidi.subscribe((state) => {
      this.noteState = state;
      this.emit();
    });

    this.unsubLive = webMidi.subscribeLive((ev) => this.route(ev));

    this.unsubBridge = midiBridge.subscribeStatus(() => {
      if (midiBridge.isOpen) {
        // Prefer local path: stop browser voices
        playback.liveAllNotesOff();
      } else if (this.soundOn && !this.turningOff) {
        // Helper gone / unavailable → keep sound via browser SF
        void playback.warmUp().catch(() => undefined);
      }
      this.emit();
    });
  }

  stop() {
    this.unsubLive?.();
    this.unsubState?.();
    this.unsubBridge?.();
    this.unsubLive = null;
    this.unsubState = null;
    this.unsubBridge = null;
    this.started = false;
  }

  private route(ev: MidiLiveEvent) {
    if (!this.soundOn) return;
    if (midiBridge.isOpen) {
      if (ev.type === "on") midiBridge.noteOn(ev.note, ev.velocity);
      else midiBridge.noteOff(ev.note);
      return;
    }
    if (ev.type === "on") playback.liveNoteOn(ev.channel, ev.note, ev.velocity);
    else playback.liveNoteOff(ev.channel, ev.note);
  }

  silence() {
    playback.liveAllNotesOff();
    midiBridge.allNotesOff();
  }

  /**
   * User toggles sound. Tries local helper for low latency; otherwise browser SF.
   */
  async setSound(on: boolean): Promise<void> {
    if (on) {
      this.turningOff = false;
      this.soundOn = true;
      this.emit();
      await this.ensureMidi();
      // Try local helper; ignore failure and keep browser path
      await this.tryLocalHelper();
      if (!midiBridge.isOpen) {
        await playback.warmUp().catch(() => undefined);
      }
      this.emit();
      return;
    }

    this.turningOff = true;
    this.soundOn = false;
    this.silence();
    midiBridge.close();
    this.turningOff = false;
    this.emit();
  }

  /** Best-effort connect to local piano helper. */
  private tryLocalHelper(): Promise<void> {
    if (midiBridge.isOpen) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        unsub();
        resolve();
      };
      const unsub = midiBridge.subscribeStatus(() => {
        if (midiBridge.status === "open" || midiBridge.status === "error") finish();
      });
      midiBridge.connect();
      const timer = window.setTimeout(finish, 1200);
    });
  }

  async ensureMidi(): Promise<void> {
    if (this.status === "requesting") return;

    if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
      this.status = "error";
      this.error = "当前浏览器不支持 Web MIDI";
      this.emit();
      return;
    }

    // Already authorized: just refresh port list
    if (this.status === "ready") {
      this.ports = webMidi.listInputs();
      if (this.selectedId && !this.ports.some((p) => p.id === this.selectedId)) {
        this.selectedId = this.ports[0]?.id ?? null;
        await webMidi.selectInput(this.selectedId);
      }
      this.emit();
      return;
    }

    this.status = "requesting";
    this.error = "";
    this.emit();

    try {
      await webMidi.requestAccess();
      webMidi.onPortsChanged = () => {
        this.ports = webMidi.listInputs();
        if (this.selectedId && !this.ports.some((p) => p.id === this.selectedId)) {
          this.selectedId = this.ports[0]?.id ?? null;
          void webMidi.selectInput(this.selectedId);
        }
        this.emit();
      };
      this.ports = webMidi.listInputs();
      if (!this.selectedId || !this.ports.some((p) => p.id === this.selectedId)) {
        this.selectedId = this.ports[0]?.id ?? null;
      }
      await webMidi.selectInput(this.selectedId);
      this.status = "ready";
      this.emit();
    } catch (e) {
      this.status = "error";
      this.error = e instanceof Error ? e.message : String(e);
      this.emit();
    }
  }

  async selectPort(id: string | null) {
    this.selectedId = id;
    await webMidi.selectInput(id);
    this.emit();
  }

  setKey(key: string) {
    webMidi.setKey(key);
  }

  setAccumulate(on: boolean) {
    webMidi.setAccumulateMode(on);
  }

  get usingLocalHelper() {
    return this.soundOn && midiBridge.isOpen;
  }
}

export const midiSession = new MidiSession();
