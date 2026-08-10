/**
 * Download pinned GeneralUser GS into web public/ and midi_bridge/soundfonts/.
 * Used by local `pnpm fetch-sf` and GitHub Actions (Pages + bridge release).
 */
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

/** Pin to SpessaSynth commit that last updated GeneralUserGS.sf3 (avoid @master drift). */
export const SPESSASYNTH_SF_COMMIT = "6f7505087eba09bdbf345c97f5cf573fc547412e";
export const SOUNDFONT_URL =
  `https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@${SPESSASYNTH_SF_COMMIT}/soundfonts/GeneralUserGS.sf3`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const targets = [
  join(root, "apps/web/public/soundfont.sf3"),
  join(root, "midi_bridge/soundfonts/GeneralUserGS.sf3"),
];

const force = process.argv.includes("--force");

async function download(url, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(dest) && !force) {
    console.log(`skip (exists): ${dest}`);
    return;
  }
  console.log(`fetch ${url}`);
  console.log(`  → ${dest}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body) throw new Error("empty body");
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

for (const dest of targets) {
  await download(SOUNDFONT_URL, dest);
}
console.log("SoundFont ready.");
