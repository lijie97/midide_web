/** Minimal Web MIDI typings (subset used by the app). */

interface MIDIOptions {
  sysex?: boolean;
  software?: boolean;
}

interface MIDIMessageEvent extends Event {
  data: Uint8Array | null;
}

type MIDIInputMap = Map<string, MIDIInput>;
type MIDIOutputMap = Map<string, MIDIOutput>;

interface MIDIPort extends EventTarget {
  id: string;
  name: string | null;
  manufacturer: string | null;
  state: "connected" | "disconnected";
  type: "input" | "output";
}

interface MIDIInput extends MIDIPort {
  onmidimessage: ((ev: MIDIMessageEvent) => void) | null;
}

interface MIDIOutput extends MIDIPort {
  send(data: number[] | Uint8Array, timestamp?: number): void;
}

interface MIDIConnectionEvent extends Event {
  port: MIDIPort;
}

interface MIDIAccess extends EventTarget {
  inputs: MIDIInputMap;
  outputs: MIDIOutputMap;
  onstatechange: ((ev: MIDIConnectionEvent) => void) | null;
}

interface Navigator {
  requestMIDIAccess(options?: MIDIOptions): Promise<MIDIAccess>;
}
