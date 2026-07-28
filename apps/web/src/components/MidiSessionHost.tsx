import { useEffect } from "react";
import { midiSession } from "../midi/midiSession";

/** Keep global MIDI routing alive for every panel. */
export function MidiSessionHost() {
  useEffect(() => {
    midiSession.start();
    return () => midiSession.stop();
  }, []);
  return null;
}
