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
