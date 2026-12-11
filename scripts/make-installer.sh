#!/bin/bash
# Wrap the tested release without modifying the Desktop-linked .app.
set -euo pipefail
cd "$(dirname "$0")/.."
# xorriso is a build-time tool only. It is never put on the disk image.
image_builder=$(command -v xorriso || true)
if [[ -z "$image_builder" ]]; then image_builder=.tools/xorriso; fi
if [[ ! -x "$image_builder" ]]; then
  echo 'Install xorriso (for example, brew install xorriso) to build the DMG.' >&2
  exit 1
fi
release=release/AGY-darwin-arm64
app="$release/AGY.app"
if [[ ! -x "$app/Contents/MacOS/AGY" || ! -f "$app/Contents/Resources/app/dist/index.html" || ! -f "$app/Contents/Resources/app/dist-server/server/index.js" ]]; then
  echo 'No packaged Apple Silicon app. Run npm run pack:mac first.' >&2
  exit 1
fi
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")
[[ "$version" =~ ^[0-9]+([.][0-9]+)*(-[0-9A-Za-z-]+([.][0-9A-Za-z-]+)*)?$ ]] || { echo 'Unexpected bundle version.' >&2; exit 1; }
target="release/AGY-${version}-macOS-arm64.dmg"
# Stage in /tmp so iCloud/FileProvider metadata on ~/Documents or ~/Desktop never taints codesign.
stage=$(mktemp -d "${TMPDIR:-/tmp}/agy-installer.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
payload="$stage/payload"
mkdir -p "$payload/Licenses"
# Finder metadata on the development bundle is not a signable app resource.
ditto --norsrc --noextattr "$app" "$payload/AGY.app"
xattr -cr "$payload/AGY.app" 2>/dev/null || true
find "$payload" -name '.DS_Store' -delete
cp -X "$release/LICENSE" "$payload/Licenses/Electron-LICENSE.txt"
cp -X "$release/LICENSES.chromium.html" "$payload/Licenses/"
python3 scripts/check-installer.py "$payload/AGY.app"
if ! codesign --verify --deep --strict "$payload/AGY.app" 2>/dev/null; then
  # Only repair a local build. Never silently downgrade an identified signature.
  if codesign -dv --verbose=4 "$payload/AGY.app" 2>&1 | grep '^Authority=' >/dev/null; then
    echo 'Existing identified signature is invalid. Re-sign the release first.' >&2
    exit 1
  fi
  codesign --force --deep --preserve-metadata=entitlements --sign - "$payload/AGY.app"
fi
# Ensure all staged files are world-readable before recording root:wheel ownership on the DMG.
chmod -R a+rX "$payload"
codesign --verify --deep --strict "$payload/AGY.app"
ln -s /Applications "$payload/Applications"
# Explicit UID/GID avoids recording the packaging user's ownership on the volume.
"$image_builder" -as mkisofs -quiet -R -iso-level 3 -D -uid 0 -gid 0 -V "Install AGY" \
  -o "$stage/volume.iso" "$payload"
hdiutil convert -quiet "$stage/volume.iso" -format UDZO -o "$stage/installer.dmg"
hdiutil verify "$stage/installer.dmg" >/dev/null
cp -f "$stage/installer.dmg" "${target}.tmp"
mv -f "${target}.tmp" "$target"
echo "$target"
shasum -a 256 "$target"
