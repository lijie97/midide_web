/** Simple Web Audio metronome clicks (replaces MIDI ch.9 cowbell in chord_recorder). */

let ctx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

export async function ensureAudio(): Promise<void> {
  const c = getCtx();
  if (c.state === "suspended") await c.resume();
}

/**
 * resume() 在音频设备被占用(如本地 bridge 低延迟独占)时可能永远不 resolve;
 * 录制流程用这个带超时的版本,拿不到声音就静音继续,绝不卡住录制。
 */
export async function ensureAudioNonBlocking(timeoutMs = 300): Promise<void> {
  try {
    await Promise.race([
      ensureAudio(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // 无声可用:节拍器不响,但录制照常
  }
}

export function playMetronomeClick(isDownbeat: boolean, isCountIn = false): void {
  const c = getCtx();
  const t = c.currentTime;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.connect(gain);
  gain.connect(c.destination);

  if (isCountIn) {
    osc.frequency.value = isDownbeat ? 1200 : 900;
  } else {
    osc.frequency.value = isDownbeat ? 1000 : 750;
  }
  osc.type = "square";
  const peak = isDownbeat ? 0.18 : 0.1;
  gain.gain.setValueAtTime(peak, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  osc.start(t);
  osc.stop(t + 0.07);
}
