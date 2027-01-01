#!/bin/bash
# Run on the signing Mac after the macOS package has passed its checks.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${UPDATER_KEY:?Set path to updater signing key}"
: "${1:?Pass the directory containing the verified Windows x64 CI artifact}"
version=$(node -p 'require("./package.json").version')
out=target/distribution/$version
base=Yeet-$version
installer=$base-windows-x64-setup.exe
test -s "$out/latest.json"
test -s "$1/$installer"
test "$(head -c 2 "$1/$installer")" = MZ
cp "$1/$installer" "$out/$installer"
pnpm exec tauri signer sign -f "$UPDATER_KEY" "$out/$installer" </dev/null >/dev/null
node - "$out" "$version" "$installer" <<'NODE'
const fs = require('node:fs')
const [, , path, version, installer] = process.argv
const file = path+'/latest.json'
const feed = JSON.parse(fs.readFileSync(file, 'utf8'))
const signature = fs.readFileSync(path+'/'+installer+'.sig','utf8').trim()
if (!signature || feed.version !== version) throw Error('Check version and installer signature')
feed.platforms['windows-x86_64'] = {
  signature,
  url: 'https://github.com/jmaaarcus/yeet-releases/releases/download/v'+version+'/'+installer
}
fs.writeFileSync(file, JSON.stringify(feed, null, 2)+'\n')
NODE
(cd "$out"; shasum -a 256 "$base".{dmg,app.tar.gz,app.tar.gz.sig} "$installer" "$installer.sig" >SHA256SUMS)
