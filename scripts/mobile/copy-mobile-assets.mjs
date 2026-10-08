import { cp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dist = resolve(root, "apps/play-web/dist");
await readFile(resolve(dist, "offline-assets.json"));
for (const target of ["apps/mobile/android/app/src/main/assets/midide", "apps/mobile/ios/MidideMobile/midide"]) {
  // These folders contain only generated resources; never keep obsolete chunks.
  await rm(resolve(root, target), { recursive: true, force: true });
  await mkdir(resolve(root, target), { recursive: true });
  await cp(dist, resolve(root, target), { recursive: true });
  console.log(`Copied the same web build to ${target}`);
}
await writeFile(resolve(root, "apps/mobile/web-bundle-info.json"), JSON.stringify({ schemaVersion: 1, builtFrom: "apps/play-web/dist/offline-assets.json" }, null, 2) + "\n");
