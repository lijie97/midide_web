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

### Guitar accompaniment and rhythm patterns

Guitar patterns use real chord voicings (from chords-db) and give every note a string and fret; the guitar sheet panel reads them directly.

| Kind | Pattern names |
| --- | --- |
| Strumming | `folk_guitar` `classic_folk_guitar` `adv_guitar` `rock_guitar` `ballad_guitar` `country_guitar` `boom_chick_guitar` `slap_guitar` `funk_guitar` `reggae_guitar` `shuffle_guitar` `bossa_guitar` `waltz_guitar` `six_eight_guitar` |
| Fingerpicking | `guitar_arpeggio` `travis_guitar` `pima_guitar` `ballad_arpeggio_guitar` `six_eight_arpeggio_guitar` |
| Bass | `bass` `walking_bass` `rock_bass` `funk_bass` `country_bass` `root_fifth_bass` `reggae_bass` `bossa_bass` `shuffle_bass` `waltz_bass` |
| Drums | `drum` `pop_drum` `rock_drum` `funk_drum` `ballad_drum` `shuffle_drum` `latin_drum` `metal_drum` `reggae_drum` `bossa_drum` `cajon_drum` `waltz_drum` `jazz_waltz_drum` `march_drum` `irish_drum` `six_eight_drum` |

Strums stay aligned to their position in the bar; a chord change that lands on a held cell gets an extra downstroke. Fingerpicking restarts from the bass note on every chord change.

Define your own patterns in the file and use them like built-ins:

```
#STRUM=my_strum: D-DU-UDU
#PICK=my_pick: B 3 2 1 B' 3 2 1 @nylon
#CHORD_PATTERN=my_strum,root_fifth_bass
```

The bar is split evenly by the number of symbols (spaces optional); `|` separates bars that alternate:

| Symbol | Meaning |
| --- | --- |
| `D` / `U` | Down / up strum, all strings |
| `d` / `u` | Down / up strum, top three strings (lighter) |
| `b` | Down strum, low three strings |
| `X` | Muted strum (chuck) |
| `B` / `B'` | Chord bass / alternating bass |
| `1`–`6` | A specific string |
| `+` | Play together, e.g. `B+1`, `B+d` |
| `>` | Accent (before a hit) |
| `-` or `.` | Hold |
| `0` | Rest |

Append `@nylon` `@steel` `@jazz` `@clean` `@muted` `@overdrive` to pick the guitar sound.

### Natural playback

Playback and exported `.mid` get small timing drift, accents by beat position, varied strum speed and an early release before chord changes. The score and piano roll are unchanged. Set the global amount in Settings, or override per file:

```
#HUMANIZE=medium
#SWING=8:62
#SEED=2
```

- `#HUMANIZE`: `off` / `light` / `medium` / `strong` or 0–100
- `#SWING`: `8` for eighth-note swing, `16` for sixteenths; `8:62` gives the first note 62%
- `#SEED`: another variation; the same seed always gives the same result
- `#DRUM_VARIATION`: amount of drum variation and fills, same values as `#HUMANIZE`; defaults to the global setting (medium)

Drum variation follows repetition, variation and return:

- Bars at the same phrase position within a section share the same ghost snare notes, so the groove repeats
- The last bar of every 4 gets a small change: open hi-hat, an anticipated kick, or a snare pickup
- Every 8th bar ends with a short fill
- The bar before a section boundary (a comment line naming a section such as `; Verse`, `; Chorus 2`, `; [Bridge]`, `; 副歌`, or where the drum pattern stops) gets a longer fill that grows with the amount; lyric and other comments are not boundaries
- Short bars such as 2/4 are counted in pairs, so the spacing feels like 4/4
- New sections, and the bar after a fill, open with a crash and return to the groove
- The final bar keeps only a crash and kick on beat 1
- Fills use eighth notes in compound meters such as 6/8, triplet feels and fast tempos (≥150 BPM); sixteenths otherwise

### Guitar sheet

The Guitar sheet panel engraves with [alphaTab](https://github.com/CoderLine/alphaTab): chord diagrams, numbered melody, melody tab, accompaniment tab (with strum arrows) and section text can each be toggled. “Print / Save PDF” opens the browser print dialog — choose “Save as PDF” as the printer. Guitar Pro (`.gp`) and alphaTex export are also available.

## Backend reuse

`@midide/core` has no DOM dependency. Persistence goes through a small storage interface (currently `localStorage`).
