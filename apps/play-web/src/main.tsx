import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { PlaySurface } from "@midide/play-ui-web";
import { createWebAudioAdapter, loadBundledSoundBankManifest } from "@midide/audio-web";
import "@midide/play-ui-web/styles.css";

const root = createRoot(document.getElementById("root")!);
root.render(<main style={{ padding: 24, fontFamily: "sans-serif", color: "#dce0fa" }} role="status">正在读取离线音源清单…</main>);

async function boot() {
  try {
    const soundBank = await loadBundledSoundBankManifest("./soundfont-manifest.json");
    const audit = new URLSearchParams(window.location.search).get("audit") === "1";
    const native = (window as Window & { ReactNativeWebView?: { postMessage(message: string): void } }).ReactNativeWebView;
    const report = (data: unknown) => native?.postMessage(JSON.stringify({ type: 'audio-diagnostic', data }));
    const audio = createWebAudioAdapter({ enableDiagnostics: audit,
      onPreparationStage: audit ? (stage, contextState) => report({ stage, contextState }) : undefined });
    // Explicit opt-in for local browser verification; absent from ordinary runs.
    if (audit) Object.defineProperty(window, "__midideAudit", { configurable: true, value: {
      snapshot: () => ({ status: audio.status, diagnostics: audio.diagnostics, latency: audio.latencyInfo }),
    } });
    if (audit && native) setInterval(() => report({ status: audio.status, diagnostics: audio.diagnostics, latency: audio.latencyInfo }), 2000);
    function WebInstrument() {
      const [audioUnavailable, setAudioUnavailable] = useState(false);
      useEffect(() => audio.subscribe(status => setAudioUnavailable(status === "error" || status === "disposed")), []);
      return <PlaySurface audio={audio} soundBank={soundBank} soundLabel="GeneralUser GS · 钢琴" audioUnavailable={audioUnavailable} />;
    }
    root.render(<WebInstrument />);
    // Ordinary pagehide is handled by the surface's panic. Disposal is explicit,
    // so bfcache restores can resume the same instrument with a new user gesture.
    window.addEventListener("midide-dispose", () => {
      (window as Window & { ReactNativeWebView?: { postMessage(message: string): void } }).ReactNativeWebView?.postMessage(JSON.stringify({ type: "audio-stop" }));
      root.unmount();
      void audio.dispose();
    }, { once: true });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    root.render(<main style={{ padding: 24, fontFamily: "sans-serif", color: "#dce0fa", lineHeight: 1.6 }}>
      <h1 style={{ fontSize: 22 }}>离线音源清单加载失败</h1>
      <p>请确认应用包含 soundfont-manifest.json 和随包提供的音源文件，然后重新打开。</p>
      <p role="alert" style={{ color: "#ffbbb5", overflowWrap: "anywhere" }}>{detail}</p>
      <button type="button" onClick={() => window.location.reload()}>重新加载</button>
    </main>);
  }
}
void boot();
