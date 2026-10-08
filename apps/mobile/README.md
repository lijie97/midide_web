# Midide Android / iPhone shell

Pinned local prototype: React Native **0.76.9**, React **18.3.1**, react-native-webview **13.12.5**. Legacy native modules are enabled (`newArchEnabled=false`). Java 17, Android SDK/build-tools 34, and Xcode 16 / iOS 15.1+ are the local build baseline. Dependencies are isolated from the React DOM workspace; do not hoist this app into its React 19 tree.

This app is **not** part of the pnpm workspace (excluded in `pnpm-workspace.yaml`); install it with `npm ci` here or `pnpm mobile:install` at the repo root. Run `pnpm bundle:mobile` at the repo root before building the shell (it fetches the pinned SoundFont, builds `apps/play-web`, verifies it, then copies it into both native projects via `scripts/mobile/copy-mobile-assets.mjs`). Both native builds fail if the copied asset hashes or pinned SoundFont do not match the offline inventory. The synchronized directories are:

- `android/app/src/main/assets/midide/`
- `ios/MidideMobile/midide/` (an Xcode folder reference, copied recursively)

Then from this directory:

```sh
npm ci
npm run typecheck
cd ios
pod install
cd ..
cd android
GRADLE_USER_HOME=/tmp/midide-gradle ./gradlew assembleRelease --no-daemon
cd ..
xcodebuild -workspace ios/MidideMobile.xcworkspace -scheme MidideMobile \
  -configuration Release -sdk iphonesimulator \
  -derivedDataPath /tmp/midide-derived-data CODE_SIGNING_ALLOWED=NO build
```

The Android release APK is locally signed with the template **development key** for local installation. It is not configured for store release. An iPhone device build requires the user's own signing team; the simulator build does not. `android/local.properties` may point to the installed SDK and is ignored by Git. Keep `.xcode.env.local`, `Pods`, build directories, and native caches out of version control.

For the smaller **standalone arm64-v8a APK**, run `npm run android:arm64-release` (equivalent to `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` from `android`). This produces one installable APK, without requiring bundletool or split APKs. The explicit `defaultConfig.ndk.abiFilters` also honors the property with RN's legacy architecture. Default builds retain all four configured ABIs. Preserve the universal artifact before copying a new build from `android/app/build/outputs/apk/release/app-release.apk`.

The latest arm64 variant built by the original standalone prototype (`artifacts/` is gitignored and was not migrated) was **21,190,299 bytes (20.21 MiB)**, with the compact single-row controls and green scale-key highlighting. All 12 offline assets match the current inventory. The RN bundle and 393 native/package entries remain byte-identical to the previous arm64 APK. Signature and unchanged certificate validation pass. It has the same development signature and remains untested on an Android device. The original universal APK and the previous arm64 APK are preserved.

Both platforms serve only bundled `midide` assets on **127.0.0.1:18767**, with a fresh unguessable path token. A stable loopback origin preserves browser localStorage preferences across cold starts. A port conflict fails visibly; it does not silently select a new origin and discard saved settings. The service rejects traversal, malformed resource paths, unsupported methods, and paths outside the token scope. It sets a restrictive CSP, MIME types including ES module/worklet `.mjs`, and no external fetch permission. It has bounded clients and short request timeouts. Android permits cleartext only for loopback through its network security config. iOS allows local networking through ATS. No `file://` privileges are enabled, and WebView navigation is limited to the current local scope.

The WebView owns the user gesture and every note event. Its RN bridge is only for lifecycle and audio-session control:

- Web → RN `{type: 'audio-start'}` activates Android audio focus / iOS `.playback` session. After activation RN emits `CustomEvent('midide-native-audio', {detail: {active: true}})` into the page; failure carries `{active: false, error}`. WebAudio `resume()` must still occur in the WebView user gesture.
- Web → RN `{type: 'audio-stop'}` releases native audio ownership and panics the page.
- RN → Web `CustomEvent('midide-native-lifecycle', {detail: {type: 'panic', reason}})` clears voices on background, interruption, output-route changes, focus loss, and web process termination. It does not automatically resume held notes.

A complete first offline launch requires the synchronized SoundFont, worklets, scripts, styles, and licenses as well as the RN release JS bundle. Debug/Metro operation is a development convenience and is not offline acceptance evidence. Warm touch-to-speaker latency, silent switch behavior, phone interruptions, route recovery, five-finger input, and long sustained playing need actual devices; simulator compilation alone cannot establish those results.

Primary references: [RN 0.76 release](https://reactnative.dev/blog/2024/10/23/release-0.76-new-architecture), [WebView API](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md), [Android network security config](https://developer.android.com/privacy-and-security/security-config), [Apple playback audio session](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/playback).
