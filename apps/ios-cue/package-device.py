#!/usr/bin/env python3
"""Package the iPhone companion with an existing local development profile."""
import datetime
import fnmatch
import hashlib
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
import zipfile

project = Path(__file__).resolve().parent
output = Path(sys.argv[1] if len(sys.argv) > 1 else '/Volumes/External SSD/ROOKIE/ROOKIE-Cue-iPhone.ipa').absolute()
bundle = 'club.rookie.phonecue'
if output.suffix != '.ipa':
    sys.exit('Choose a .ipa output file.')
if output.is_relative_to('/Volumes/External SSD') and not os.path.ismount('/Volumes/External SSD'):
    sys.exit('Reconnect the external SSD to package the controller.')
output.parent.mkdir(parents=True, exist_ok=True)
identity_list = subprocess.check_output(['security', 'find-identity', '-v', '-p', 'codesigning'], text=True)
identities = set(re.findall(r'\b[0-9A-F]{40}\b', identity_list))
specific = os.environ.get('ROOKIE_CUE_PROFILE')
profiles = []
for location in ('Library/Developer/Xcode/UserData/Provisioning Profiles', 'Library/MobileDevice/Provisioning Profiles'):
    profiles.extend((Path.home() / location).glob('*.mobileprovision'))
candidates = []
for filename in profiles:
    result = subprocess.run(['security', 'cms', '-D', '-i', filename], capture_output=True)
    if result.returncode:
        continue
    profile = plistlib.loads(result.stdout)
    ent = profile.get('Entitlements', {})
    pattern = ent.get('application-identifier', '').partition('.')[2]
    today = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    if (profile.get('ExpirationDate', today) <= today or 'iOS' not in profile.get('Platform', [])
        or not ent.get('get-task-allow') or not profile.get('ProvisionedDevices')
        or not fnmatch.fnmatchcase(bundle, pattern) or specific and profile['UUID'] != specific):
        continue
    match = next((hashlib.sha1(cert).hexdigest().upper() for cert in profile['DeveloperCertificates']
                  if hashlib.sha1(cert).hexdigest().upper() in identities), None)
    if match:
        candidates.append((pattern == bundle, profile['ExpirationDate'], profile, match))
if not candidates:
    sys.exit('No matching local iOS development signing identity and device profile. Set a signing team in Xcode to build for your connected phone.')
_, _, profile, identity = max(candidates, key=lambda x: (x[0], x[1]))
with tempfile.TemporaryDirectory(prefix='.cue-device-', dir=output.parent) as tmp:
    work = Path(tmp)
    args = ['xcodebuild', '-project', project / 'ROOKIE Cue.xcodeproj', '-scheme', 'ROOKIE Cue',
            '-configuration', 'Release', '-sdk', 'iphoneos', '-destination', 'generic/platform=iOS',
            '-derivedDataPath', work / 'DerivedData', 'DEVELOPMENT_TEAM=' + profile['TeamIdentifier'][0]]
    if os.environ.get('ROOKIE_CUE_HANDSET_ROOT'):
        args.append('ROOKIE_CUE_HANDSET_ROOT=' + str(Path(os.environ['ROOKIE_CUE_HANDSET_ROOT']).resolve(strict=True)))
    if profile.get('IsXcodeManaged') or profile['Name'].startswith('iOS Team Provisioning Profile'):
        args.extend(['CODE_SIGN_STYLE=Automatic', 'CODE_SIGN_IDENTITY=Apple Development'])
    else:
        args.extend(['CODE_SIGN_STYLE=Manual', 'PROVISIONING_PROFILE_SPECIFIER=' + profile['UUID'], 'CODE_SIGN_IDENTITY=' + identity])
    args.append('build')
    result = subprocess.run(args, cwd=project, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if result.returncode:
        sys.exit('\n'.join(line for line in result.stdout.splitlines() if 'error:' in line) or 'iOS build failed.')
    app = work / 'DerivedData/Build/Products/Release-iphoneos/ROOKIE Cue.app'
    subprocess.run(['codesign', '--verify', '--strict', '--deep', app], check=True)
    provision = plistlib.loads(subprocess.check_output(['security', 'cms', '-D', '-i', app / 'embedded.mobileprovision']))
    assert provision['UUID'] == profile['UUID']
    assert plistlib.loads((app / 'Info.plist').read_bytes())['CFBundleIdentifier'] == bundle
    archive = work / output.name
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as ipafile:
        for resource in sorted(app.rglob('*')):
            if resource.is_file():
                ipafile.write(resource, Path('Payload') / app.name / resource.relative_to(app))
    with zipfile.ZipFile(archive) as ipafile:
        assert ipafile.testzip() is None
    os.replace(archive, output)
print(f'{output}\nDevice signing and package integrity verified. Profile expires {profile["ExpirationDate"].date()}.')
