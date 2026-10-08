import { createHash } from "node:crypto";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dist = resolve(root, "apps/play-web/dist");
async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else files.push(path);
  }
  return files;
}
const manifest = JSON.parse(await readFile(resolve(dist, "soundfont-manifest.json"), "utf8"));
const bank = manifest.defaultBank;
if (manifest.schemaVersion !== 1 || !bank?.localUri?.startsWith("bundle:///")) throw new Error("Missing bundled bank manifest");
const bankBytes = await readFile(resolve(dist, bank.localUri.slice("bundle:///".length)));
if (bankBytes.length !== bank.byteLength || createHash("sha256").update(bankBytes).digest("hex") !== bank.sha256) throw new Error("Built bank integrity mismatch");
await stat(resolve(dist, bank.licenseFileUri.slice("bundle:///".length)));
const files = await walk(dist);
if (!files.some(path => /spessasynth_processor.*\.js$/.test(path))) throw new Error("Missing SpessaSynth AudioWorklet");
if (!files.some(path => /peak-limiter.*\.m?js$/.test(path))) throw new Error("Missing peak limiter AudioWorklet");
const html = await readFile(resolve(dist, "index.html"), "utf8");
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const uri = match[1];
  if (/^(https?:)?\/\//.test(uri)) throw new Error(`External entry resource: ${uri}`);
  if (!uri.startsWith("data:")) await stat(resolve(dist, uri));
}
const inventory = [];
for (const path of files) {
  const content = await readFile(path);
  inventory.push({ path: relative(dist, path), byteLength: content.length, sha256: createHash("sha256").update(content).digest("hex") });
}
await writeFile(resolve(dist, "offline-assets.json"), JSON.stringify({ schemaVersion: 1, files: inventory }, null, 2) + "\n");
console.log(`Offline build verified: ${inventory.length} local assets; SoundFont and both AudioWorklets included`);
