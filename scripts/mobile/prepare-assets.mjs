// Prepare offline assets for apps/play-web (and, via copy-mobile-assets.mjs, apps/mobile).
// The SoundFont is NOT stored in git: it is the same pinned GeneralUser GS SF3 that
// scripts/fetch-soundfont.mjs downloads for apps/web (`pnpm fetch-sf`). Here we only
// verify its pinned SHA-256 and copy it, plus third-party licenses, into public/.
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const inspection = JSON.parse(await readFile(resolve(here, "soundfont-inspection.json"), "utf8"));
const candidates = [
  process.env.MIDIDE_SOUNDFONT_PATH,
  resolve(root, "apps/web/public/soundfont.sf3"),
  resolve(root, "midi_bridge/soundfonts/GeneralUserGS.sf3"),
].filter(Boolean);
const source = candidates.find(path => existsSync(path));
if (!source) throw new Error(`GeneralUser GS SF3 not found (looked in: ${candidates.join(", ")}). Run \`pnpm fetch-sf\` first or set MIDIDE_SOUNDFONT_PATH.`);
const bytes = await readFile(source);
const hash = createHash("sha256").update(bytes).digest("hex");
if (hash !== inspection.sha256 || bytes.length !== inspection.byteLength) throw new Error(`SoundFont integrity mismatch in ${source}; refusing to bundle`);
const publicDir = resolve(root, "apps/play-web/public");
await mkdir(resolve(publicDir, "soundfonts"), { recursive: true });
await mkdir(resolve(publicDir, "licenses"), { recursive: true });
await writeFile(resolve(publicDir, "soundfonts/GeneralUserGS.sf3"), bytes);
await writeFile(resolve(publicDir, "soundfonts/GeneralUserGS.LICENSE.txt"), `${inspection.info.INAM}\nCopyright ${inspection.info.ICOP}\n\n${inspection.info.ICMT}\n`);

/** pnpm does not hoist to the root node_modules; find the copy actually bundled by play-web. */
function packageDir(name) {
  const dirs = [
    resolve(root, "apps/play-web/node_modules", name),
    resolve(root, "packages/audio-web/node_modules", name),
  ];
  if (name === "spessasynth_core") {
    // Transitive dependency of spessasynth_lib: use the sibling in pnpm's virtual store.
    const lib = resolve(root, "packages/audio-web/node_modules/spessasynth_lib");
    if (existsSync(lib)) dirs.unshift(resolve(dirname(realpathSync(lib)), name));
  }
  const found = dirs.find(dir => existsSync(resolve(dir, "LICENSE")));
  if (!found) throw new Error(`Cannot find LICENSE for ${name}; run \`pnpm install\` first`);
  return found;
}
const thirdParty = [
  ["spessasynth_lib", "SpessaSynth-lib-APACHE-2.0.txt"],
  ["spessasynth_core", "SpessaSynth-core-APACHE-2.0.txt"],
  ["react", "React-MIT.txt"],
  ["react-dom", "React-DOM-MIT.txt"],
];
for (const [pkg, name] of thirdParty) {
  const text = await readFile(resolve(packageDir(pkg), "LICENSE"));
  await writeFile(resolve(publicDir, "licenses", name), text);
}
await writeFile(resolve(publicDir, "soundfont-manifest.json"), JSON.stringify({
  schemaVersion: 1,
  defaultBank: {
    id: "generaluser-gs",
    version: "2.0.3-beta-spessa-6f750508",
    format: "sf3",
    localUri: "bundle:///soundfonts/GeneralUserGS.sf3",
    sha256: hash,
    byteLength: bytes.length,
    licenseFileUri: "bundle:///soundfonts/GeneralUserGS.LICENSE.txt",
  },
}, null, 2) + "\n");
console.log(`Prepared pinned offline SoundFont and licenses (${bytes.length} bytes, ${hash.slice(0,12)}) from ${source}`);
