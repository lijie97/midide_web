#!/bin/sh
# 生成 MidideChords.app 并安装到 ~/Applications（只在那里保留一份，避免 LaunchServices 登记两份 App）。
# 签名：默认用临时签名（ad-hoc，codesign -s -）。本机构建的 App 没有隔离属性，Gatekeeper 不会联网检查。
# 临时签名的默认指定要求（designated requirement）是 cdhash，每次重新构建都会变，“屏幕与系统录音”权限随之失效；
# 这里把指定要求设为只核对标识符 com.lijie97.midide.chords，重新构建后权限仍然有效。
# 可用 CHORD_APP_SIGN_IDENTITY 指定证书；脚本会先检查证书是否被吊销——用已吊销证书签名的 App
# 会被 macOS 当作恶意软件移到废纸篓。
set -eu
cd "$(dirname "$0")/.."
APP_NAME="MidideChords"
BUNDLE_ID="com.lijie97.midide.chords"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
OUT="$STAGE/$APP_NAME.app"
INSTALL_DIR="$HOME/Applications"

swift build -c release --package-path swift --quiet 1>&2
./node_modules/.bin/vite build --logLevel warn

# 旧版本脚本会在 build/ 下留一份 App；删除并从 LaunchServices 注销
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
if [ -d "build/$APP_NAME.app" ]; then
  "$LSREGISTER" -u "build/$APP_NAME.app" 2>/dev/null || true
  rm -rf "build/$APP_NAME.app"
fi

# 图标：深色底金色 ♪
mkdir -p build
if [ ! -f build/AppIcon.icns ] || [ scripts/make-icon.swift -nt build/AppIcon.icns ]; then
  ICONSET="$STAGE/AppIcon.iconset"
  mkdir -p "$ICONSET"
  swift scripts/make-icon.swift "$STAGE/icon-1024.png"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$STAGE/icon-1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$STAGE/icon-1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o build/AppIcon.icns
fi
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
cp swift/.build/release/chord-listener-app "$OUT/Contents/MacOS/$APP_NAME"
cp build/AppIcon.icns "$OUT/Contents/Resources/AppIcon.icns"
cp dist/cli.mjs "$OUT/Contents/Resources/cli.mjs"
NODE_PATH="$(command -v node)"
printf '{ "node": "%s" }\n' "$NODE_PATH" > "$OUT/Contents/Resources/config.json"
cat > "$OUT/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>MidideChords</string>
  <key>CFBundleExecutable</key><string>$APP_NAME</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

IDENTITY="${CHORD_APP_SIGN_IDENTITY:--}"
if [ "$IDENTITY" != "-" ]; then
  CERT="$(mktemp)"
  security find-certificate -c "$IDENTITY" -p > "$CERT" 2>/dev/null || true
  if ! security verify-cert -c "$CERT" -p codeSign -R ocsp >/dev/null 2>&1; then
    echo "证书“$IDENTITY”无效或已被吊销，改用临时签名" 1>&2
    IDENTITY="-"
  fi
  rm -f "$CERT"
fi
if [ "$IDENTITY" = "-" ]; then
  codesign --force --sign - --identifier "$BUNDLE_ID" -r="designated => identifier \"$BUNDLE_ID\"" "$OUT"
else
  codesign --force --sign "$IDENTITY" --identifier "$BUNDLE_ID" "$OUT"
fi
codesign --verify --strict "$OUT"
echo "签名：$IDENTITY" 1>&2

# 替换正在运行的旧版本
pkill -x "$APP_NAME" 2>/dev/null || true
mkdir -p "$INSTALL_DIR"
rm -rf "$INSTALL_DIR/$APP_NAME.app"
cp -R "$OUT" "$INSTALL_DIR/"
"$LSREGISTER" -f "$INSTALL_DIR/$APP_NAME.app" 2>/dev/null || true
echo "已生成 $INSTALL_DIR/$APP_NAME.app" 1>&2
