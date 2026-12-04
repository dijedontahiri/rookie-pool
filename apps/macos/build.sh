#!/bin/bash
# Package an already-built production web game as a local, offline macOS application.
set -euo pipefail
cd "$(dirname "$0")/../.."
output=${1:-'/Volumes/External SSD/ROOKIE/ROOKIE.app'}
if [[ "$output" == '/Volumes/External SSD/'* ]] && ! /sbin/mount | /usr/bin/grep -Fq ' on /Volumes/External SSD ('; then
  echo 'Reconnect the external SSD to build ROOKIE.app.' >&2; exit 1
fi
if [[ "$output" != /*.app ]]; then echo 'Supply an absolute .app output path.' >&2; exit 1; fi
if [[ ! -f apps/web/dist/offline.json ]]; then echo 'Build the production client with pnpm build first.' >&2; exit 1; fi
if [[ -e "$output" ]] && [[ "$('/usr/libexec/PlistBuddy' -c 'Print :CFBundleIdentifier' "$output/Contents/Info.plist" 2>/dev/null || true)" != club.rookie.snookerpool ]]; then
  echo 'The output path already contains an unrelated item.' >&2; exit 1
fi
parent=$(dirname "$output"); mkdir -p "$parent"
stage=$(mktemp -d "$parent/.rookie-native.XXXXXX")
trap 'rm -rf "$stage"' EXIT
app="$stage/ROOKIE.app"; resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources/Game" "$stage/Club.iconset"
cp apps/macos/Info.plist "$app/Contents/Info.plist"
node --input-type=module - "$resources/Game" <<'NODE'
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {PHYSICS_HASH} from './packages/physics/pins.ts';
const src='apps/web/dist', dst=process.argv[2], manifest=JSON.parse(await readFile(path.join(src,'offline.json'),'utf8'));
if(!manifest.entries.some(item=>item.url.endsWith('.wasm')&&item.hash===PHYSICS_HASH))throw Error('The production web build has an older physics artifact. Rebuild it before packaging.');
for(const {url,hash,size} of [...manifest.entries,{url:'offline.json'},{url:'sw.js'}]){
  if(!url||path.isAbsolute(url)||url.split('/').includes('..'))throw Error('Invalid export path');
  const data=await readFile(path.join(src,url));if(hash&&(createHash('sha256').update(data).digest('hex')!==hash||data.length!==size))throw Error(`Web build changed during packaging: ${url}`);
  const dest=path.join(dst,url);await mkdir(path.dirname(dest),{recursive:true});await writeFile(dest,data);
}
NODE
node tools/package-native-authority.mjs "$resources/Server"
sips -s format png -z 1024 1024 apps/web/public/club.svg --out "$stage/icon.png" >/dev/null
for side in 16 32 128 256 512; do
  sips -z "$side" "$side" "$stage/icon.png" --out "$stage/Club.iconset/icon_${side}x${side}.png" >/dev/null
  double=$((side*2)); sips -z "$double" "$double" "$stage/icon.png" --out "$stage/Club.iconset/icon_${side}x${side}@2x.png" >/dev/null
done
iconutil -c icns "$stage/Club.iconset" -o "$resources/Club.icns"
arch=$(uname -m)
MACOSX_DEPLOYMENT_TARGET=13.0 swiftc -O -swift-version 5 -target "${arch}-apple-macos13.0" -module-cache-path "${ROOKIE_SWIFT_CACHE:-$stage/module-cache}" \
  apps/macos/StaticHost.swift apps/macos/GameProbe.swift apps/macos/main.swift -o "$app/Contents/MacOS/ROOKIE" -framework Cocoa -framework WebKit -framework Network
codesign --force --sign - "$app"
codesign --verify --strict "$app"
python3 - "$app" "$output" <<'PY'
import ctypes,os,sys
src,dst=sys.argv[1:]
if os.path.exists(dst):
    libc=ctypes.CDLL(None,use_errno=True)
    if libc.renamex_np(os.fsencode(src),os.fsencode(dst),2)!=0:raise OSError(ctypes.get_errno(),'Unable to replace prior ROOKIE build')
else:os.rename(src,dst)
PY
echo "$output"
