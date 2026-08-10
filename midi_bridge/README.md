# midide local audio bridge

Low-latency SoundFont piano sink for the midide web IDE.

```
MIDI keyboard → Browser (Web MIDI / UI)
                    │
                    └── WebSocket → midide-bridge → GeneralUser GS → ASIO / WASAPI
```

## Option A — Windows exe (recommended)

1. Download `midide-bridge-windows.zip` from the repo [Releases](https://github.com/lijie97/midide_web/releases).
2. Run `midide-bridge.exe` (console window stays open).
3. In the web app: **Enable MIDI** → **Connect local audio**.

The exe bundles GeneralUser GS. Default bind: `ws://127.0.0.1:8765` only.

Optional: [ASIO4ALL](https://asio4all.org/). Do not expose `--ws-host 0.0.0.0` on untrusted networks (no authentication).

## Option B — run from source

```bash
# from repo root
pnpm fetch-sf
cd midi_bridge
pip install -r requirements.txt
python bridge_server.py --test
python bridge_server.py
```

## Protocol

Browser → bridge:

```json
{ "type": "note_on", "note": 60, "velocity": 100 }
{ "type": "note_off", "note": 60 }
{ "type": "all_notes_off" }
```

Bridge → browser:

```json
{ "type": "hello", "version": 2, "role": "audio_sink", "audio": { "hostapi": "ASIO", "...": "..." } }
```

## Build exe locally

```bash
pnpm fetch-sf
cd midi_bridge
pip install -r requirements.txt pyinstaller
pyinstaller midide-bridge.spec --noconfirm --clean
```

Output: `midi_bridge/dist/midide-bridge.exe`.
