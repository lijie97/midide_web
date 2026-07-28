import { useEffect, useState } from "react";
import { midiSession } from "../midi/midiSession";
import { useBridgeAudio } from "../midi/useBridgeAudio";
import { useT } from "../i18n/context";

/**
 * Top-bar sound on/off.
 * Local helper (if running) only lowers latency — same button either way.
 */
export function LocalAudioButton() {
  const { t } = useT();
  const { connected: localHelper } = useBridgeAudio();
  const [soundOn, setSoundOn] = useState(midiSession.soundOn);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return midiSession.subscribe(() => setSoundOn(midiSession.soundOn));
  }, []);

  const title = !soundOn
    ? t("midi.soundTipOff")
    : localHelper
      ? t("midi.soundTipLocal")
      : t("midi.soundTipBrowser");

  const onClick = () => {
    if (busy) return;
    setBusy(true);
    void midiSession.setSound(!midiSession.soundOn).finally(() => setBusy(false));
  };

  return (
    <button
      type="button"
      className={`local-audio-btn${soundOn ? " on" : ""}${busy ? " busy" : ""}`}
      disabled={busy}
      title={title}
      onClick={onClick}
    >
      <span className={`local-audio-dot${soundOn ? " on" : ""}`} />
      {busy
        ? t("midi.connecting")
        : soundOn
          ? t("midi.soundOn")
          : t("midi.soundOff")}
      {soundOn && localHelper && <span className="local-audio-tag">{t("midi.lowLatency")}</span>}
    </button>
  );
}
