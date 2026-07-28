"""Low-latency polyphonic sine synth via PortAudio (ASIO / WASAPI / …)."""

from __future__ import annotations

import threading
from typing import Dict, Optional, Tuple

import numpy as np
import sounddevice as sd


class SimpleSynth:
    """Callback-driven synth. MIDI only mutates shared note state."""

    def __init__(
        self,
        sample_rate: int = 48000,
        blocksize: int = 128,
        device: Optional[int | str] = None,
        hostapi_prefer: Tuple[str, ...] = ("ASIO", "Windows WASAPI", "Core Audio"),
    ):
        self.sample_rate = sample_rate
        self.blocksize = blocksize
        self._phases: Dict[int, float] = {}
        self._gains: Dict[int, float] = {}
        self._targets: Dict[int, float] = {}
        self._lock = threading.Lock()
        self._stream: Optional[sd.OutputStream] = None
        self.device = device if device is not None else self._pick_device(hostapi_prefer)
        self.hostapi_name = self._hostapi_name(self.device)

    @staticmethod
    def list_devices() -> str:
        return str(sd.query_devices())

    def _hostapi_name(self, device: Optional[int | str]) -> str:
        try:
            info = sd.query_devices(device)
            api = sd.query_hostapis(info["hostapi"])
            return str(api["name"])
        except Exception:
            return "unknown"

    def _pick_device(self, prefer: Tuple[str, ...]) -> Optional[int]:
        try:
            hostapis = sd.query_hostapis()
        except Exception:
            return None

        for want in prefer:
            for api in hostapis:
                if want.lower() not in str(api["name"]).lower():
                    continue
                for dev_index in api.get("devices", []):
                    info = sd.query_devices(dev_index)
                    if info["max_output_channels"] > 0:
                        # skip digital-only names when possible
                        name = str(info["name"]).lower()
                        if "digital" in name or "spdif" in name:
                            continue
                        return int(dev_index)
                # fallback within this hostapi even if digital
                for dev_index in api.get("devices", []):
                    info = sd.query_devices(dev_index)
                    if info["max_output_channels"] > 0:
                        return int(dev_index)

        try:
            return int(sd.default.device[1])
        except Exception:
            return None

    def start(self) -> None:
        if self._stream is not None:
            return

        def callback(outdata, frames, time_info, status):  # noqa: ARG001
            buf = np.zeros(frames, dtype=np.float32)
            t = np.arange(frames, dtype=np.float32)
            with self._lock:
                items = [
                    (note, self._targets[note], self._gains.get(note, 0.0), self._phases.get(note, 0.0))
                    for note in list(self._targets.keys())
                ]
            dead: list[int] = []
            updates: list[tuple[int, float, float]] = []
            for note, target, gain, phase in items:
                freq = 440.0 * (2.0 ** ((note - 69) / 12.0))
                step = (2.0 * np.pi * freq) / self.sample_rate
                alpha = 0.02 if target > gain else 0.004
                # approximate gain envelope across block
                gains = gain + (target - gain) * (1.0 - np.power(1.0 - alpha, t + 1))
                phases = phase + step * t
                buf += np.sin(phases) * gains * 0.18
                new_gain = float(gains[-1]) if frames else gain
                new_phase = float((phase + step * frames) % (2.0 * np.pi))
                if target <= 0.0 and new_gain < 1e-4:
                    dead.append(note)
                else:
                    updates.append((note, new_gain, new_phase))
            np.clip(buf, -1.0, 1.0, out=buf)
            outdata[:, 0] = buf
            if outdata.shape[1] > 1:
                outdata[:, 1] = buf
            with self._lock:
                for note, g, p in updates:
                    if note in self._targets:
                        self._gains[note] = g
                        self._phases[note] = p
                for note in dead:
                    self._targets.pop(note, None)
                    self._gains.pop(note, None)
                    self._phases.pop(note, None)

        self._stream = sd.OutputStream(
            samplerate=self.sample_rate,
            blocksize=self.blocksize,
            channels=2,
            dtype="float32",
            device=self.device,
            latency="low",
            callback=callback,
        )
        self._stream.start()

    def stop(self) -> None:
        if self._stream is not None:
            self._stream.stop()
            self._stream.close()
            self._stream = None
        with self._lock:
            self._targets.clear()
            self._gains.clear()
            self._phases.clear()

    def note_on(self, note: int, velocity: int) -> None:
        vel = max(1, min(127, velocity)) / 127.0
        with self._lock:
            self._targets[note] = vel
            self._gains.setdefault(note, 0.0)
            self._phases.setdefault(note, 0.0)

    def note_off(self, note: int) -> None:
        with self._lock:
            if note in self._targets:
                self._targets[note] = 0.0

    def all_notes_off(self) -> None:
        with self._lock:
            for n in list(self._targets.keys()):
                self._targets[n] = 0.0

    @property
    def info(self) -> dict:
        lat = None
        if self._stream is not None:
            try:
                lat = self._stream.latency
            except Exception:
                lat = None
        return {
            "device": self.device,
            "hostapi": self.hostapi_name,
            "sample_rate": self.sample_rate,
            "blocksize": self.blocksize,
            "latency_sec": lat,
        }
