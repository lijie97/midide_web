import { useEffect, type ReactNode } from "react";
import type { MidiStatus } from "../midi/useMidiInput";
import type { MidiPortInfo } from "../midi/webMidi";
import type { MidiBrowserKind } from "../midi/browserMidi";
import type { BridgeHello } from "../midi/bridgeClient";
import { useT } from "../i18n/context";

type Props = {
  status: MidiStatus;
  ports: MidiPortInfo[];
  selectedId: string | null;
  error: string;
  browser: MidiBrowserKind;
  bridgeConnected: boolean;
  bridgeHello?: BridgeHello | null;
  onConnect: () => void;
  onSelectPort: (id: string | null) => void;
  extra?: ReactNode;
};

/** Panel MIDI toolbar: port pick only. Sound is the top-right button. */
export function MidiConnectBar({
  status,
  ports,
  selectedId,
  error,
  browser,
  bridgeConnected,
  onConnect,
  onSelectPort,
  extra,
}: Props) {
  const { t } = useT();
  const ready = status === "ready";

  useEffect(() => {
    onConnect();
  }, [onConnect]);

  return (
    <div className="midi-connect">
      <div className="live-chord-toolbar">
        <label className="midi-field">
          <span>{t("midi.port")}</span>
          <select
            value={selectedId ?? ""}
            disabled={!ready}
            onChange={(e) => onSelectPort(e.target.value || null)}
          >
            <option value="">{t("midi.noPort")}</option>
            {ports.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="ghost-btn"
          type="button"
          onClick={onConnect}
          disabled={status === "requesting"}
        >
          {status === "requesting" ? t("midi.connecting") : t("midi.refresh")}
        </button>

        {bridgeConnected && <span className="midi-badge bridge">{t("midi.lowLatency")}</span>}

        {extra}
      </div>

      {!ready && browser === "firefox" && (
        <div className="midi-hint">{t("midi.firefoxHint")}</div>
      )}
      {!ready && browser === "safari" && (
        <div className="midi-error">{t("midi.safariHint")}</div>
      )}
      {ready && ports.length === 0 && <div className="midi-hint">{t("midi.noDevices")}</div>}
      {error && <div className="midi-error">{error}</div>}
      {status === "unsupported" && !error && <div className="midi-error">{t("midi.unsupported")}</div>}
      {status === "insecure" && !error && <div className="midi-error">{t("midi.insecure")}</div>}
    </div>
  );
}
