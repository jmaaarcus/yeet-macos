#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${APPLE_SIGNING_IDENTITY:?Set Developer ID Application certificate}"
: "${NOTARY_PROFILE:?Set a notarytool keychain profile}"
: "${UPDATER_KEY:?Set path to updater signing key}"
app=target/universal-apple-darwin/release/bundle/macos/Yeet.app
version=$(node -p 'require("./package.json").version')
out=target/distribution/$version
archive=$out/Yeet-$version.app.tar.gz
dmg=$out/Yeet-$version.dmg
check_app() {
  test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$1/Contents/Info.plist")" = app.yeet.latex
  test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$1/Contents/Info.plist")" = "$version"
  case "$(lipo -archs "$1/Contents/MacOS/yeet")" in "arm64 x86_64"|"x86_64 arm64") ;; *) return 1 ;; esac
  codesign --verify --strict --deep "$1"
  local info
  info=$(codesign -dvv "$1" 2>&1)
  grep -q 'Authority=Developer ID Application:' <<<"$info"
  grep -q 'runtime' <<<"$info"
}
notarize() {
  xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --wait --output-format json >"$out/notary-$2.json"
  test "$(node -p "require('./$out/notary-$2.json').status")" = Accepted
  xcrun stapler staple "$3"
  xcrun stapler validate "$3"
}
check_app "$app"
mkdir -p "$out"
if ! xcrun stapler validate "$app" >/dev/null 2>&1; then
  ditto -c -k --keepParent "$app" "$out/Yeet.zip"
  notarize "$out/Yeet.zip" app "$app"
fi
spctl --assess --type execute "$app"
mkdir "$out/disk" "$out/extracted" "$out/mounted"
ditto "$app" "$out/disk/Yeet.app"
ln -s /Applications "$out/disk/Applications"
hdiutil create -volname Yeet -srcfolder "$out/disk" -format UDZO "$dmg"
codesign --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$dmg"
notarize "$dmg" dmg "$dmg"
codesign --verify --strict "$dmg"
hdiutil attach -nobrowse -readonly -mountpoint "$out/mounted" "$dmg"
trap 'hdiutil detach "$out/mounted"' EXIT
check_app "$out/mounted/Yeet.app"
test "$(readlink "$out/mounted/Applications")" = /Applications
spctl --assess --type execute "$out/mounted/Yeet.app"
hdiutil detach "$out/mounted"
trap - EXIT
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$(dirname "$app")" Yeet.app
tar -xzf "$archive" -C "$out/extracted"
check_app "$out/extracted/Yeet.app"
xcrun stapler validate "$out/extracted/Yeet.app"
spctl --assess --type execute "$out/extracted/Yeet.app"
pnpm exec tauri signer sign -f "$UPDATER_KEY" "$archive" </dev/null >/dev/null
node - "$out" "$version" <<'NODE'
const fs = require('node:fs')
const [, , path, version] = process.argv
const url = 'https://github.com/jmaaarcus/yeet-releases/releases/download/v'+version+'/Yeet-'+version
const signature = fs.readFileSync(path+'/Yeet-'+version+'.app.tar.gz.sig','utf8').trim()
if (!signature) throw Error('Missing update signature')
const update = { signature, url: url+'.app.tar.gz' }
fs.writeFileSync(path+'/latest.json', JSON.stringify({
  version, pub_date:new Date().toISOString(), notes:process.env.RELEASE_NOTES || 'Yeet '+version,
  download:url+'.dmg', platforms:{'darwin-aarch64':update,'darwin-x86_64':update}
}, null, 2)+'\n')
NODE
(cd "$out"; shasum -a 256 Yeet-"$version".{dmg,app.tar.gz,app.tar.gz.sig} >SHA256SUMS)
echo "Packages ready in $out"
