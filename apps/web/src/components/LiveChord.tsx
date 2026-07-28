import { useMidiInput } from "../midi/useMidiInput";
import { midiNoteToName } from "../midi/webMidi";
import { MidiConnectBar } from "./MidiConnectBar";
import { useT } from "../i18n/context";

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "B", "F#", "F", "Bb", "Eb", "Ab", "Db", "Gb"];

export function LiveChord() {
  const { t } = useT();
  const {
    status,
    ports,
    selectedId,
    noteState,
    error,
    accumulate,
    browser,
    bridgeHello,
    bridgeConnected,
    connect,
    selectPort,
    setAccumulateMode,
    setKey,
  } = useMidiInput();

  const chordName = noteState.chord?.name ?? "—";

  return (
    <div className="live-chord">
      <MidiConnectBar
        status={status}
        ports={ports}
        selectedId={selectedId}
        error={error}
        browser={browser}
        bridgeConnected={bridgeConnected}
        bridgeHello={bridgeHello}
        onConnect={() => void connect()}
        onSelectPort={(id) => void selectPort(id)}
        extra={
          <>
            <label className="midi-field">
              <span>{t("midi.key")}</span>
              <select defaultValue="C" onChange={(e) => setKey(e.target.value)}>
                {KEY_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label className="midi-check">
              <input
                type="checkbox"
                checked={accumulate}
                onChange={(e) => setAccumulateMode(e.target.checked)}
              />
              {t("midi.accumulate")}
            </label>
          </>
        }
      />

      <div className="live-chord-display">
        <div className={`live-chord-name${noteState.chord ? " active" : ""}`}>{chordName}</div>
        <div className="live-chord-notes">
          {status !== "ready"
            ? t("midi.clickEnable")
            : noteState.notes.length === 0
              ? t("midi.waitingNotes")
              : noteState.notes.map((n) => midiNoteToName(n)).join("  ")}
        </div>
      </div>

      <div className="live-chord-tip">
        {bridgeConnected ? t("midi.bridgeTip") : t("midi.liveTip")}
      </div>
    </div>
  );
}
