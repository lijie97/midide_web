import { useCallback, useEffect, useState } from "react";
import { midiSession } from "./midiSession";
import { useBridgeAudio } from "./useBridgeAudio";
import { detectMidiBrowser } from "./browserMidi";
import type { MidiNoteState, MidiPortInfo } from "./webMidi";

export type MidiStatus =
  | "idle"
  | "requesting"
  | "ready"
  | "denied"
  | "unsupported"
  | "insecure"
  | "error";

function mapStatus(s: typeof midiSession.status): MidiStatus {
  if (s === "requesting") return "requesting";
  if (s === "ready") return "ready";
  if (s === "error") return "error";
  return "idle";
}

/** React view over the global midiSession (+ helper status). */
export function useMidiInput() {
  const bridge = useBridgeAudio();
  const browser = detectMidiBrowser();
  const [tick, setTick] = useState(0);

  useEffect(() => midiSession.subscribe(() => setTick((n) => n + 1)), []);
  void tick;

  const connect = useCallback(() => {
    void midiSession.ensureMidi();
  }, []);

  const selectPort = useCallback((id: string | null) => {
    void midiSession.selectPort(id);
  }, []);

  const [accumulate, setAccumulateLocal] = useState(false);
  const setAccumulateMode = useCallback((on: boolean) => {
    setAccumulateLocal(on);
    midiSession.setAccumulate(on);
  }, []);

  const setKey = useCallback((key: string) => {
    midiSession.setKey(key);
  }, []);

  return {
    status: mapStatus(midiSession.status),
    ports: midiSession.ports as MidiPortInfo[],
    selectedId: midiSession.selectedId,
    noteState: midiSession.noteState as MidiNoteState,
    error: midiSession.error,
    accumulate,
    browser,
    bridgeHello: bridge.hello,
    bridgeConnected: bridge.connected,
    connect,
    selectPort,
    setAccumulateMode,
    setKey,
    refreshPorts: () => {
      void midiSession.ensureMidi();
    },
  };
}
