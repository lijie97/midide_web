'use strict';
const {readFileSync, realpathSync} = require('node:fs');
const {resolve, sep} = require('node:path');
const {createHash} = require('node:crypto');
const root = realpathSync(resolve(process.argv[2]));
const manifest = JSON.parse(readFileSync(resolve(root, 'offline-assets.json'), 'utf8'));
if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new Error('Unsupported offline asset inventory');
const names = new Set();
for (const file of manifest.files) {
  if (typeof file.path !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(file.path) || file.path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Unsafe inventory path');
  if (names.has(file.path)) throw new Error(`Duplicate asset: ${file.path}`);
  names.add(file.path);
  const path = realpathSync(resolve(root, file.path));
  if (!path.startsWith(root + sep)) throw new Error('Asset escapes bundle directory');
  const bytes = readFileSync(path);
  if (bytes.length !== file.byteLength || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`Offline asset integrity mismatch: ${file.path}`);
}
if (!names.has('index.html') || !names.has('soundfont-manifest.json') || ![...names].some(name => /spessasynth_processor.*\.js$/.test(name)) || ![...names].some(name => /peak-limiter.*\.m?js$/.test(name))) throw new Error('HTML, bank manifest or required AudioWorklet missing');
const bank = JSON.parse(readFileSync(resolve(root, 'soundfont-manifest.json'), 'utf8')).defaultBank;
const bankPath = bank?.localUri?.replace(/^bundle:\/\/\//, '');
if (!bank || !names.has(bankPath) || bank.byteLength !== 8423728 || bank.sha256 !== 'e2ed326ff44d15f78f2fdc72403b6fa6b77ee7266d3aad0d2198bc95797bc66c') throw new Error('Pinned default SoundFont missing or changed');
if (!names.has(bank.licenseFileUri.replace(/^bundle:\/\/\//, ''))) throw new Error('SoundFont license missing');
console.log(`Verified ${names.size} bundled offline assets in ${root}`);
