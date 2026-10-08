/// <reference lib="dom" />
import type { BundledSoundBank } from '@midide/audio-contract';

export const DEFAULT_BUNDLED_SOUND_BANK: BundledSoundBank = Object.freeze({
  id: 'generaluser-gs', version: '2.0.3-beta', format: 'sf3',
  localUri: 'bundle:///soundfonts/GeneralUserGS.sf3',
  sha256: 'e2ed326ff44d15f78f2fdc72403b6fa6b77ee7266d3aad0d2198bc95797bc66c',
  byteLength: 8423728,
  licenseFileUri: 'bundle:///soundfonts/GeneralUserGS.LICENSE.txt',
});

export function validateSoundBank(value: unknown): asserts value is BundledSoundBank {
  const bank = value as Partial<BundledSoundBank> | null;
  if (!bank || typeof bank.id !== 'string' || !bank.id ||
      typeof bank.version !== 'string' || !bank.version ||
      !['sf2', 'sf3'].includes(bank.format ?? '') ||
      typeof bank.localUri !== 'string' || !bank.localUri ||
      typeof bank.licenseFileUri !== 'string' || !bank.licenseFileUri ||
      typeof bank.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(bank.sha256) ||
      !Number.isSafeInteger(bank.byteLength) || !(Number(bank.byteLength) > 0)) {
    throw new TypeError('Invalid bundled SoundFont manifest');
  }
}

/** The native shell serves Vite assets at a trusted localhost HTTP origin. */
export function resolveBundledUri(uri: string, baseUrl = globalThis.location.href): string {
  const base = new URL(baseUrl);
  // Bundle root is the app document directory, including a native server token.
  const mapped = uri.startsWith('bundle:///') ? uri.slice('bundle:///'.length) : uri;
  const resolved = new URL(mapped, base);
  if (!['http:', 'https:'].includes(resolved.protocol) || resolved.origin !== base.origin ||
      resolved.username || resolved.password) {
    throw new TypeError('SoundFont assets must be served from the local app origin');
  }
  return resolved.href;
}

export async function loadBundledSoundBankManifest(
  uri = './soundfont-manifest.json',
  options: { baseUrl?: string; fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<BundledSoundBank> {
  const url = resolveBundledUri(uri, options.baseUrl);
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    signal: options.signal, redirect: 'error', credentials: 'same-origin',
  });
  if (!response.ok) throw new Error(`Bundled SoundFont manifest: HTTP ${response.status}`);
  const manifest = await response.json() as { schemaVersion?: unknown; defaultBank?: unknown };
  if (manifest.schemaVersion !== 1) throw new TypeError('Unsupported SoundFont manifest version');
  validateSoundBank(manifest.defaultBank);
  // Resolve at the manifest location so relative resources remain deterministic.
  return { ...manifest.defaultBank,
    localUri: resolveBundledUri(manifest.defaultBank.localUri, url),
    licenseFileUri: resolveBundledUri(manifest.defaultBank.licenseFileUri, url),
  };
}
