#!/usr/bin/env python3
"""
Local low-latency piano sink for midide web.

  MIDI → Browser (detect/UI) → WebSocket note on/off → SoundFont piano (ASIO/WASAPI)

Usage:
  pip install -r requirements.txt
  python bridge_server.py
  python bridge_server.py --blocksize 64 --soundfont soundfonts/GeneralUserGS.sf3
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from typing import Any, Dict, Optional, Set, Protocol

import websockets

from piano_synth import PianoSynth

Client = Any
DEFAULT_WS_HOST = "127.0.0.1"
DEFAULT_WS_PORT = 8765


class NoteSynth(Protocol):
    def note_on(self, note: int, velocity: int) -> None: ...
    def note_off(self, note: int) -> None: ...
    def all_notes_off(self) -> None: ...
    def stop(self) -> None: ...
    @property
    def info(self) -> dict: ...


class AudioSink:
    def __init__(self, synth: Optional[NoteSynth]):
        self.synth = synth
        self._clients: Set[Client] = set()

    def close(self) -> None:
        if self.synth is not None:
            self.synth.stop()

    async def register(self, ws: Client) -> None:
        self._clients.add(ws)
        hello = {
            "type": "hello",
            "version": 2,
            "role": "audio_sink",
            "audio": self.synth.info if self.synth else None,
        }
        await ws.send(json.dumps(hello, ensure_ascii=False))

    def unregister(self, ws: Client) -> None:
        self._clients.discard(ws)
        if not self._clients and self.synth is not None:
            self.synth.all_notes_off()

    def handle_message(self, data: Dict[str, Any]) -> None:
        t = data.get("type")
        if t == "note_on":
            note = int(data.get("note", -1))
            vel = int(data.get("velocity", 100))
            if 0 <= note <= 127 and self.synth is not None:
                self.synth.note_on(note, vel)
        elif t == "note_off":
            note = int(data.get("note", -1))
            if 0 <= note <= 127 and self.synth is not None:
                self.synth.note_off(note)
        elif t == "all_notes_off":
            if self.synth is not None:
                self.synth.all_notes_off()


async def run_server(sink: AudioSink, host: str, port: int) -> None:
    async def handler(ws: Client) -> None:
        await sink.register(ws)
        try:
            async for raw in ws:
                try:
                    data = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if isinstance(data, dict):
                    sink.handle_message(data)
        finally:
            sink.unregister(ws)

    print(f"WebSocket  → ws://{host}:{port}", flush=True)
    if sink.synth:
        print(f"音频输出  → {sink.synth.info}", flush=True)
    else:
        print("音频输出  → (关闭)", flush=True)
    print("网页：启用 MIDI → 连接本地出声。Ctrl+C 退出。", flush=True)

    async with websockets.serve(handler, host, port, ping_interval=20, ping_timeout=20):
        await asyncio.Future()


def main() -> None:
    parser = argparse.ArgumentParser(description="midide local SoundFont piano sink")
    parser.add_argument("--list", action="store_true", help="列出音频设备后退出")
    parser.add_argument("--ws-host", default=DEFAULT_WS_HOST)
    parser.add_argument("--ws-port", type=int, default=DEFAULT_WS_PORT)
    parser.add_argument("--blocksize", type=int, default=128)
    parser.add_argument("--sample-rate", type=int, default=48000)
    parser.add_argument("--audio-device", default=None)
    parser.add_argument("--soundfont", default=None, help="SF2/SF3 路径")
    parser.add_argument("--program", type=int, default=0, help="GM program (0=大钢琴)")
    parser.add_argument("--no-audio", action="store_true")
    parser.add_argument("--test", action="store_true", help="播放测试和弦后退出")
    args = parser.parse_args()

    if args.list:
        print(PianoSynth.list_devices())
        return

    if args.test:
        from piano_synth import main_smoke

        main_smoke()
        return

    synth: Optional[PianoSynth] = None
    if not args.no_audio:
        device: Optional[int | str] = None
        if args.audio_device is not None:
            try:
                device = int(args.audio_device)
            except ValueError:
                device = args.audio_device
        print("正在加载钢琴音色…", flush=True)
        try:
            synth = PianoSynth(
                sample_rate=args.sample_rate,
                blocksize=args.blocksize,
                device=device,
                soundfont=args.soundfont,
                program=args.program,
            )
            synth.start()
            print("钢琴音色已就绪。", flush=True)
        except Exception as e:
            print(f"打开音频/音色失败: {e}", file=sys.stderr, flush=True)
            raise SystemExit(1) from e

    sink = AudioSink(synth)
    try:
        asyncio.run(run_server(sink, args.ws_host, args.ws_port))
    except KeyboardInterrupt:
        print("\nbye", flush=True)
    finally:
        sink.close()


if __name__ == "__main__":
    main()
