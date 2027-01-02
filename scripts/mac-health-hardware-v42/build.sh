#!/bin/bash
# Separate read-only hardware version, never touch legacy bundle or service.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
target="${1:-$HOME/Desktop/Mac Health Guard Hardware v4.4.1.app}"
[[ ! -e "$target" ]] || { echo "Refusing to overwrite existing app: $target"; exit 2; }
stage="$(mktemp -d)/Mac Health Guard Hardware v4.4.1.app"
mkdir -p "$stage/Contents/MacOS" "$stage/Contents/Resources"
/usr/bin/swiftc -parse-as-library -O "$root/brand/macos-apps/MacHealthHardwareShell.swift" -o "$stage/Contents/MacOS/MacHealthHardware" -framework SwiftUI -framework AppKit -framework IOKit
cp "$root/brand/icons/icns/sina-mac-health.icns" "$stage/Contents/Resources/AppIcon.icns"
cat > "$stage/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.sina.machealth.hardware.v441</string>
<key>CFBundleName</key><string>Mac Health Guard Hardware</string>
<key>CFBundleDisplayName</key><string>Mac Health Guard Hardware v4.4.1</string>
<key>CFBundleExecutable</key><string>MacHealthHardware</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleShortVersionString</key><string>4.3.0</string>
<key>CFBundleVersion</key><string>441</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
"$stage/Contents/MacOS/MacHealthHardware" --self-test
/usr/bin/codesign --force --sign - --timestamp=none "$stage"
/usr/bin/codesign --verify --strict "$stage"
/usr/bin/ditto "$stage" "$target"
echo "Installed separate version: $target"
