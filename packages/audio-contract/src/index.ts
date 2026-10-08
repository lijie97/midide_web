/** Platform-neutral boundary. Loading may be async; warmed live input must not await. */
export interface AudioAdapter {
  readonly kind: "web-audio" | "native";
  prepare(bank: BundledSoundBank): Promise<void>;
  /** Must be invoked from the surface's user gesture when using Web Audio. */
  activate(): Promise<void>;
  noteOn(channel: number, midi: number, velocity: number): void;
  noteOff(channel: number, midi: number): void;
  allNotesOff(): void;
  /** 0..1 user level; calibrated headroom and peak protection live in the adapter. */
  setVolume(level: number): void;
  dispose(): Promise<void>;
}

/** URI is resolved by the platform, never assumed to be a network URL. */
export interface BundledSoundBank {
  id: string;
  version: string;
  format: "sf2" | "sf3";
  localUri: string;
  sha256: string;
  byteLength: number;
  licenseFileUri: string;
}

/** Touch and chord controller only needs this synchronous subset. */
export type NoteSink = Pick<AudioAdapter, "noteOn" | "noteOff" | "allNotesOff">;
