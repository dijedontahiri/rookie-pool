#!/bin/bash
set -euo pipefail
app=${1:-'/Volumes/External SSD/ROOKIE/ROOKIE.app'}
evidence=${2:-'/Volumes/External SSD/ROOKIE/native-evidence'}
mkdir -p "$evidence"
"$app/Contents/MacOS/ROOKIE" --verify "$evidence/save" --persistence-save
"$app/Contents/MacOS/ROOKIE" --verify "$evidence/reopen" --persistence-reopen
project=$(cd "$(dirname "$0")/../.." && pwd)
python3 - "$evidence" "$app" "$project" <<'PY'
from pathlib import Path
import datetime,json,sys
root=Path(sys.argv[1]); save=json.loads((root/'save/mac-smoke.json').read_text()); opened=json.loads((root/'reopen/mac-smoke.json').read_text())
assert save['passed'] and save['fullScreen'] and save['archiveSaved'] and save['strikeUsedNativeMouse'],save
assert opened['passed'] and opened['replayedAfterRestart'],opened
assert save['origin']==opened['origin'],(save['origin'],opened['origin'])
assert not save['assets'] and not opened['assets'],(save['assets'],opened['assets'])
release=json.loads((Path(sys.argv[2])/'Contents/Resources/Game/offline.json').read_text())
receipt={
  'checked':datetime.datetime.now(datetime.timezone.utc).isoformat(), 'release':release['id'],
  'sameAppOriginAfterRelaunch':True,
  'save':{k:v for k,v in save.items() if k!='origin'},
  'reopen':{k:v for k,v in opened.items() if k!='origin'},
}
target=Path(sys.argv[3])/'docs/evidence/native/persistence.json'
target.parent.mkdir(parents=True,exist_ok=True)
target.write_text(json.dumps(receipt,indent=2)+'\n')
print('Native opening, pot, pause and archived replay after relaunch passed.')
PY
