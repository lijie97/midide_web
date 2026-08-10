"""SoundFont piano via TinySoundFont + PortAudio (ASIO / WASAPI)."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Optional, Tuple

import numpy as np
import sounddevice as sd
import tinysoundfont

def _app_dir() -> Path:
    """Directory of this module, or PyInstaller extract dir when frozen."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent


SOUNDFONT_DIR = _app_dir() / "soundfonts"
DEFAULT_SOUNDFONT = SOUNDFONT_DIR / "GeneralUserGS.sf3"
# Keep in sync with scripts/fetch-soundfont.mjs
SOUNDFONT_URL = (
    "https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@"
    "6f7505087eba09bdbf345c97f5cf573fc547412e/soundfonts/GeneralUserGS.sf3"
)
_repo_root = Path(__file__).resolve().parents[1]
DEFAULT_SOUNDFONTS = [
    DEFAULT_SOUNDFONT,
    SOUNDFONT_DIR / "GeneralUserGS.sf2",
    _repo_root / "apps" / "web" / "public" / "soundfont.sf3",
]


def ensure_default_soundfont() -> Path:
    """Download GeneralUserGS.sf3 once if missing."""
    if DEFAULT_SOUNDFONT.is_file():
        return DEFAULT_SOUNDFONT
    SOUNDFONT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"正在下载钢琴音色库 → {DEFAULT_SOUNDFONT} …", flush=True)
    import urllib.request

    urllib.request.urlretrieve(SOUNDFONT_URL, DEFAULT_SOUNDFONT)
    print("下载完成。", flush=True)
    return DEFAULT_SOUNDFONT


def find_soundfont(explicit: Optional[str] = None) -> Path:
    if explicit:
        p = Path(explicit)
        if not p.is_file():
            raise FileNotFoundError(f"SoundFont 不存在: {p}")
        return p
    for p in DEFAULT_SOUNDFONTS:
        if p.is_file():
            return p
    return ensure_default_soundfont()


class PianoSynth:
    """GM Acoustic Grand Piano (program 0) through sounddevice."""

    def __init__(
        self,
        sample_rate: int = 48000,
        blocksize: int = 128,
        device: Optional[int | str] = None,
        soundfont: Optional[str] = None,
        program: int = 0,
        hostapi_prefer: Tuple[str, ...] = ("ASIO", "Windows WASAPI", "Core Audio"),
    ):
        self.sample_rate = sample_rate
        self.blocksize = blocksize
        self.program = program
        self.sf_path = find_soundfont(soundfont)
        self.device = device if device is not None else self._pick_device(hostapi_prefer)
        self.hostapi_name = self._hostapi_name(self.device)

        self._synth = tinysoundfont.Synth(samplerate=int(sample_rate))
        self._sfid = self._synth.sfload(str(self.sf_path))
        # bank 0, preset 0 = Acoustic Grand Piano
        self._synth.program_select(0, self._sfid, 0, int(program))

        self._stream: Optional[sd.OutputStream] = None
        # tinysoundfont requires unsigned-char buffer (stereo float32 interleaved)
        self._raw = bytearray(blocksize * 2 * 4)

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
                    if info["max_output_channels"] <= 0:
                        continue
                    name = str(info["name"]).lower()
                    if "digital" in name or "spdif" in name:
                        continue
                    return int(dev_index)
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
            needed = frames * 2 * 4
            if len(self._raw) < needed:
                self._raw = bytearray(needed)
            mv = memoryview(self._raw)[:needed]
            self._synth.generate_simple(frames, mv)
            stereo = np.frombuffer(mv, dtype=np.float32).reshape(frames, 2)
            outdata[:] = stereo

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
        try:
            self._synth.notes_off(0)
        except Exception:
            pass

    def note_on(self, note: int, velocity: int) -> None:
        self._synth.noteon(0, int(note) & 0x7F, max(1, min(127, int(velocity))))

    def note_off(self, note: int) -> None:
        self._synth.noteoff(0, int(note) & 0x7F)

    def all_notes_off(self) -> None:
        try:
            self._synth.notes_off(0)
        except Exception:
            # fallback
            for n in range(128):
                self._synth.noteoff(0, n)

    @property
    def info(self) -> dict:
        lat = None
        if self._stream is not None:
            try:
                lat = self._stream.latency
            except Exception:
                lat = None
        return {
            "engine": "tinysoundfont",
            "soundfont": str(self.sf_path.name),
            "program": self.program,
            "device": self.device,
            "hostapi": self.hostapi_name,
            "sample_rate": self.sample_rate,
            "blocksize": self.blocksize,
            "latency_sec": lat,
        }


def main_smoke() -> None:
    """Quick audible test: C major arpeggio."""
    import time

    print("loading…", flush=True)
    s = PianoSynth(blocksize=128)
    print(s.info, flush=True)
    s.start()
    for n in (60, 64, 67, 72):
        s.note_on(n, 100)
        time.sleep(0.25)
    time.sleep(1.0)
    s.all_notes_off()
    time.sleep(0.3)
    s.stop()
    print("ok", flush=True)


if __name__ == "__main__":
    try:
        main_smoke()
    except Exception as e:
        print(e, file=sys.stderr)
        raise
