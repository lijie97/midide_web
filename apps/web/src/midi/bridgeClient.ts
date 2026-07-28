/**
 * Client for local midi_bridge audio sink (ws://127.0.0.1:8765).
 * Browser owns MIDI; this only forwards note on/off for low-latency playback.
 */

export type BridgeHello = {
  role?: string;
  audio: {
    engine?: string;
    soundfont?: string;
    program?: number;
    device: number | string | null;
    hostapi: string;
    sample_rate: number;
    blocksize: number;
    latency_sec: number | [number, number] | null;
  } | null;
};

export type BridgeStatus = "idle" | "connecting" | "open" | "error";

type StatusListener = () => void;

const DEFAULT_URL = "ws://127.0.0.1:8765";

export class MidiBridgeClient {
  private ws: WebSocket | null = null;
  private _status: BridgeStatus = "idle";
  private _error = "";
  private _hello: BridgeHello | null = null;
  private statusListeners = new Set<StatusListener>();

  get status() {
    return this._status;
  }
  get error() {
    return this._error;
  }
  get hello() {
    return this._hello;
  }
  get isOpen() {
    return this._status === "open" && this.ws?.readyState === WebSocket.OPEN;
  }

  subscribeStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn);
    fn();
    return () => this.statusListeners.delete(fn);
  }

  connect(url = DEFAULT_URL): void {
    this.close();
    this._status = "connecting";
    this._error = "";
    this.emitStatus();
    try {
      this.ws = new WebSocket(url);
    } catch (e) {
      this._status = "error";
      this._error = e instanceof Error ? e.message : String(e);
      this.emitStatus();
      return;
    }

    this.ws.onopen = () => {
      this._status = "open";
      this._error = "";
      this.emitStatus();
    };
    this.ws.onerror = () => {
      this._status = "error";
      this._error =
        "无法连接本地出声。请先运行: cd midi_bridge && python bridge_server.py";
      this.emitStatus();
    };
    this.ws.onclose = () => {
      if (this._status === "open") {
        this._status = "idle";
        this._error = "本地出声已断开";
      } else if (this._status === "connecting") {
        this._status = "error";
        if (!this._error) {
          this._error =
            "无法连接本地出声。请先运行: cd midi_bridge && python bridge_server.py";
        }
      }
      this.ws = null;
      this._hello = null;
      this.emitStatus();
    };
    this.ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (data.type === "hello") {
          this._hello = {
            role: typeof data.role === "string" ? data.role : undefined,
            audio: (data.audio as BridgeHello["audio"]) ?? null,
          };
          this.emitStatus();
        }
      } catch {
        /* ignore */
      }
    };
  }

  send(msg: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  noteOn(note: number, velocity: number): void {
    this.send({ type: "note_on", note, velocity });
  }

  noteOff(note: number): void {
    this.send({ type: "note_off", note });
  }

  allNotesOff(): void {
    this.send({ type: "all_notes_off" });
  }

  close(): void {
    if (this.ws) {
      try {
        this.allNotesOff();
      } catch {
        /* ignore */
      }
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    const wasOpen = this._status === "open" || this._status === "connecting";
    this._status = "idle";
    this._hello = null;
    if (wasOpen) this._error = "";
    this.emitStatus();
  }

  private emitStatus() {
    for (const fn of this.statusListeners) fn();
  }
}

export const midiBridge = new MidiBridgeClient();
