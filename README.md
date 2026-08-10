# midide Web IDE

[中文说明](./README.zh-CN.md)

Browser IDE for a numbered-notation MIDI DSL (`.midide`): piano-roll view, human-readable Score IR, SoundFont playback, MIDI chord input, whistle pitch, and an optional **local low-latency audio bridge** (Windows).

**License:** [MIT](./LICENSE) · **Demo:** https://lijie97.github.io/midide_web/  
**Third-party notices:** [NOTICE](./NOTICE)

## Quick start (local)

```bash
pnpm install
pnpm fetch-sf    # download GeneralUser GS into apps/web/public/ (optional; CDN fallback exists)
pnpm dev         # http://localhost:5173
pnpm test
pnpm build
```

Requires **Node.js ≥ 20** and **pnpm 9**.

## Online demo (GitHub Pages)

Pushing to `main` builds the site with Actions: SoundFont is downloaded during the build and baked into the static site (not stored in git).

After the first deploy, set **Settings → Pages → Source = GitHub Actions**.

## Local audio bridge (Windows exe)

For lower-latency piano output (ASIO/WASAPI) while the browser still owns MIDI UI:

1. Download **`midide-bridge-windows.zip`** from [Releases](https://github.com/lijie97/midide_web/releases) (tags `bridge-v*`).
2. Run `midide-bridge.exe` (listens on `ws://127.0.0.1:8765` only).
3. In the web app: enable MIDI → connect local audio.

Source / Python run: see [midi_bridge/README.md](./midi_bridge/README.md).  
Optional: [ASIO4ALL](https://asio4all.org/) for lower latency. Do **not** bind the bridge to `0.0.0.0` on untrusted networks (no auth).

Publish a bridge build: push a tag `bridge-v0.1.0` (or run the **Release local bridge** workflow).

## Privacy / permissions (short)

- Scores & layout prefs: **browser `localStorage` only** (no account / no cloud sync in this repo).
- **Web MIDI**: in-page device access (`sysex` off).
- **Microphone**: optional whistle pitch panel; local FFT only.
- **Local bridge**: optional WebSocket to `127.0.0.1`; MIDI note on/off only.
- Playback may fetch a pinned SoundFont from jsDelivr if the local file is missing.

## Repository layout

```
packages/core/   Pure TS compiler (no DOM)
apps/web/        React IDE (Vite + CodeMirror 6 + zustand + SpessaSynth)
midi_bridge/     Optional Windows SoundFont sink (Python / PyInstaller exe)
scripts/         fetch-soundfont.mjs
```

## Compile pipeline

```
.midide → Lexer → Score IR → MIDI SMF → play / export .mid
```

The Score IR powers the IR inspector and two-way editor ↔ piano-roll selection.

## Language cheat sheet

```
#TITLE=Song  #KEY=C  #TEMPO=120  #TIME=4/4  #UNIT=q
#CHORD_PATTERN=block,bass,drum

C 1 2 3 4 | G7 5. 6e 7h | <CHORD_PATTERN:arpeggio> F 1' 7 6 5 | C 1h^ 1h ||
```

- Degrees `1–7`, accidentals `#1`/`b7`, octaves `'`/`,`, durations `w h q e s t` or `/n`, dots `.`, ties `^`
- Rests `0`/`R`; barlines `|`; chords `C` `Am7` …; `O` = no chord
- UI: EN/ZH; waterfall piano; recorder & whistle panels

## Intentional differences vs the original Python tool

- `CM7` parses as major-seventh (not minor-seventh)
- Leading accidentals `#1`/`b7` work
- `/n` durations are true 1/n notes
- Final chord rings only to the end of its measure

## Backend reuse

`@midide/core` has no DOM dependency. Persistence goes through a small storage interface (currently `localStorage`).
