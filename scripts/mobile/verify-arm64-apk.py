"""Check a standalone arm64 APK without installing it on a device."""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile

parser = argparse.ArgumentParser()
parser.add_argument('apk', type=Path)
parser.add_argument('--baseline', type=Path, required=True)
parser.add_argument('--build-tools', type=Path, required=True)
parser.add_argument('--output', type=Path, required=True)
parser.add_argument('--allow-web-update', action='store_true', help='Verify the current web inventory while comparing all native files to the previous package')
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
inventory = json.loads((root / 'apps/play-web/dist/offline-assets.json').read_text())
digest = lambda data: hashlib.sha256(data).hexdigest()

assert args.apk.stat().st_size < 32 * 1024 * 1024, 'APK exceeds 32 MiB'
with ZipFile(args.baseline) as old, ZipFile(args.apk) as new:
    abis = sorted({name.split('/')[1] for name in new.namelist() if name.startswith('lib/')})
    assert abis == ['arm64-v8a'], f'Unexpected ABIs: {abis}'
    for asset in inventory['files']:
        data = new.read('assets/midide/' + asset['path'])
        assert len(data) == asset['byteLength'] and digest(data) == asset['sha256'], asset['path']
    assert new.read('assets/index.android.bundle') == old.read('assets/index.android.bundle')
    compared = 0
    for entry in new.infolist():
        if entry.filename.startswith('META-INF/'):
            continue  # Repackaging changes the APK signature, not the signing identity.
        if args.allow_web_update and entry.filename.startswith('assets/midide/'):
            continue  # The new shared UI is independently checked against its full inventory.
        assert new.read(entry.filename) == old.read(entry.filename), entry.filename
        compared += 1

def run(tool, *arguments):
    return subprocess.run([str(args.build_tools / tool), *map(str, arguments)], check=True, text=True, capture_output=True).stdout

certificate = lambda result: re.search(r'Signer #1 certificate SHA-256 digest: ([a-f0-9]+)', result).group(1)
signature = run('apksigner', 'verify', '--verbose', '--print-certs', args.apk)
baseline_signature = run('apksigner', 'verify', '--verbose', '--print-certs', args.baseline)
assert certificate(signature) == certificate(baseline_signature), 'Signing certificate changed'
badging = run('aapt', 'dump', 'badging', args.apk)
package = next(line for line in badging.splitlines() if line.startswith('package:'))
assert 'split=' not in package, 'APK is a split'
assert "native-code: 'arm64-v8a'" in badging
manifest = run('aapt', 'dump', 'xmltree', args.apk, 'AndroidManifest.xml')
assert 'E: uses-split' not in manifest and 'isFeatureSplit' not in manifest, 'APK requires split installation'
report = {
    'timestampUtc': datetime.now(timezone.utc).isoformat(),
    'file': args.apk.name, 'bytes': args.apk.stat().st_size,
    'MiB': args.apk.stat().st_size / (1024 * 1024), 'sha256': digest(args.apk.read_bytes()),
    'abis': abis, 'standalone': True, 'package': package,
    'offlineAssetsVerified': len(inventory['files']), 'unchangedEntriesCompared': compared,
    'rnBundleUnchanged': True, 'signatureVerified': True, 'sameCertificateAsUniversal': True,
    'certificateSha256': certificate(signature),
    'originalBytes': args.baseline.stat().st_size, 'originalSha256': digest(args.baseline.read_bytes()),
    'limitations': 'arm64-v8a only; template development signature; no Android device or emulator runtime validation',
}
args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
print(json.dumps(report, indent=2, ensure_ascii=False))
