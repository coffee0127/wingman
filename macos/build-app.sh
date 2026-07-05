#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

if [[ ! -f "macos/WingmanAppIconBuilder/icon.png" ]]; then
  echo "macos/WingmanAppIconBuilder/icon.png not found."
  exit 1
fi

node scripts/sync-version.mjs

echo "Building standalone wingman binary..."
npm run package

VERSION="$(node -p "require('./package.json').version")"
BUILD_DIR="$APP_DIR/macos-build"
APP_NAME="Wingman"
APP_BUNDLE="$BUILD_DIR/$APP_NAME.app"
ICONSET_DIR="$BUILD_DIR/AppIcon.iconset"
ICNS_PATH="$BUILD_DIR/AppIcon.icns"
EXECUTABLE_NAME="WingmanMenuBar"
COPILOT_RUNTIME_DIR="$APP_BUNDLE/Contents/Resources/copilot-runtime/node_modules"
COPILOT_RUNTIME_ROOT="$APP_BUNDLE/Contents/Resources/copilot-runtime"

rm -rf "$BUILD_DIR"
mkdir -p "$ICONSET_DIR"

echo "Generating .icns from macos/WingmanAppIconBuilder/icon.png..."
sips -z 16 16 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_16x16.png" >/dev/null
sips -z 32 32 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_16x16@2x.png" >/dev/null
sips -z 32 32 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_32x32.png" >/dev/null
sips -z 64 64 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_32x32@2x.png" >/dev/null
sips -z 128 128 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_128x128.png" >/dev/null
sips -z 256 256 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_128x128@2x.png" >/dev/null
sips -z 256 256 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_256x256.png" >/dev/null
sips -z 512 512 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
sips -z 512 512 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_512x512.png" >/dev/null
sips -z 1024 1024 macos/WingmanAppIconBuilder/icon.png --out "$ICONSET_DIR/icon_512x512@2x.png" >/dev/null
iconutil -c icns "$ICONSET_DIR" -o "$ICNS_PATH"

echo "Compiling menu bar app..."
swiftc \
  macos/WingmanApp/main.swift \
  -parse-as-library \
  -O \
  -framework Cocoa \
  -framework ServiceManagement \
  -o "$BUILD_DIR/$EXECUTABLE_NAME"

echo "Assembling app bundle..."
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
cp "$BUILD_DIR/$EXECUTABLE_NAME" "$APP_BUNDLE/Contents/MacOS/$EXECUTABLE_NAME"
cp release/wingman "$APP_BUNDLE/Contents/Resources/wingman"
chmod +x "$APP_BUNDLE/Contents/Resources/wingman"
cp "$ICNS_PATH" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

echo "Bundling compatible Copilot runtime for protocol stability..."
PLATFORM_PACKAGE="$(node -e "console.log('@github/copilot-' + process.platform + '-' + process.arch)")"
mkdir -p "$COPILOT_RUNTIME_DIR/@github"
cp -R "node_modules/@github/copilot" "$COPILOT_RUNTIME_DIR/@github/copilot"
cp -R "node_modules/$PLATFORM_PACKAGE" "$COPILOT_RUNTIME_DIR/$PLATFORM_PACKAGE"

echo "Bundling default settings.json..."
cp settings.example.json "$APP_BUNDLE/Contents/Resources/default-settings.json"

cp "$(command -v node)" "$COPILOT_RUNTIME_ROOT/node"
chmod +x "$COPILOT_RUNTIME_ROOT/node"

cat > "$COPILOT_RUNTIME_ROOT/copilot" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$SCRIPT_DIR/node" "$SCRIPT_DIR/node_modules/@github/copilot/npm-loader.js" "$@"
EOF
chmod +x "$COPILOT_RUNTIME_ROOT/copilot"

cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>Wingman</string>
  <key>CFBundleExecutable</key><string>$EXECUTABLE_NAME</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleIdentifier</key><string>com.coffee0127.wingman.menubar</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Wingman</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
EOF

codesign --force --deep --sign - "$APP_BUNDLE"

mkdir -p release
rm -rf release/Wingman.app
cp -R "$APP_BUNDLE" release/Wingman.app

echo "Done: release/Wingman.app"
echo "Run: open release/Wingman.app"
