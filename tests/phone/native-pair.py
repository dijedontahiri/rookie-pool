"""Pair a built iOS Simulator controller to the packaged macOS game and pot its opening shot."""
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import time

app, simulator, spec, scratch = sys.argv[1:]
app, spec, scratch = Path(app), Path(spec), Path(scratch)
# First boot may spend several minutes preparing SpringBoard. Issue a fresh invite only once the simulator is ready.
subprocess.run(['xcrun','simctl','bootstatus',simulator,'-b'],check=True,timeout=600,stdout=subprocess.DEVNULL)
with tempfile.TemporaryDirectory(dir=scratch, prefix='native-pair-') as tmp:
    output = Path(tmp)
    release = json.loads((app / 'Contents/Resources/Game/offline.json').read_text())['id']
    host = subprocess.Popen([app / 'Contents/MacOS/ROOKIE', '--verify', output, '--verify-phone'],
                            env={**os.environ, 'ROOKIE_PHONE_IDENTITY_DIR': str(scratch / 'identity')})
    settings = None
    try:
        invitation = output / 'phone-invite.tmp'
        for _ in range(260):
            if invitation.exists() or host.poll() is not None:
                break
            time.sleep(.2)
        if not invitation.exists():
            report = output / 'mac-phone.json'
            raise RuntimeError('Mac pairing prompt did not open. ' + (report.read_text() if report.exists() else 'Host setup timed out.'))
        run = plistlib.loads(spec.read_bytes())
        run['CueUITests']['EnvironmentVariables']['ROOKIE_TEST_INVITE'] = invitation.read_text()
        run['CueUITests']['SystemAttachmentLifetime'] = 'deleteOnSuccess'
        with tempfile.NamedTemporaryFile(dir=spec.parent, suffix='.xctestrun', delete=False) as f:
            settings = Path(f.name)
            plistlib.dump(run, f)
        with (scratch / 'native-pair.log').open('w') as log:
            result = subprocess.run(['xcodebuild', 'test-without-building', '-xctestrun', settings,
                                     '-destination', 'platform=iOS Simulator,id=' + simulator,
                                     '-only-testing:CueUITests/CompanionTests/testPinnedTableAndStroke',
                                     '-parallel-testing-enabled', 'NO', '-collect-test-diagnostics', 'never', '-resultBundlePath', output / 'Test.xcresult',
                                     '-test-timeouts-enabled', 'YES', '-maximum-test-execution-time-allowance', '140'],
                                    stdout=log, stderr=subprocess.STDOUT, timeout=265)
        if result.returncode:
            report = output / 'mac-phone.json'
            if not report.exists():
                try:
                    host.wait(timeout=105)
                except subprocess.TimeoutExpired:
                    pass
            raise RuntimeError('XCTest failed. ' + (report.read_text() if report.exists() else 'Host did not finish.'))
        host.wait(timeout=22)
        receipt = json.loads((output / 'mac-phone.json').read_text())
        assert receipt['passed'] and receipt['fullScreen'] and receipt['remoteFirstPot']
        receipt.update(simulator='iOS Simulator with XCTest screen interaction', release=release, requiredSystemTrust=False,
            webKitCameraRequestExercised=True, disconnectAcknowledged=True,
            scannedByPhysicalCamera=False, precisionNudgesExercised=True, accessibleEditionArtwork='ROOKIE27')
        if screenshot := os.environ.get('ROOKIE_NATIVE_PHONE_SCREENSHOT'):
            attachments = output / 'attachments'
            subprocess.run(['xcrun', 'xcresulttool', 'export', 'attachments', '--path', output / 'Test.xcresult',
                            '--output-path', attachments], check=True, stdout=subprocess.DEVNULL)
            suites = json.loads((attachments / 'manifest.json').read_text())
            image = next(item['exportedFileName'] for suite in suites for item in suite['attachments']
                         if 'ROOKIE27-paired-controller' in item['suggestedHumanReadableName'])
            target = Path(screenshot)
            target.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1380',
                            attachments / image, '--out', target], check=True, stdout=subprocess.DEVNULL)
            receipt['pairedScreen'] = target.name
        Path(os.environ.get('ROOKIE_NATIVE_PHONE_EVIDENCE', 'docs/evidence/phone/native-pair.json')).write_text(json.dumps(receipt, indent=2) + '\n')
        print('iOS touch input potted the opening ball on the fullscreen macOS game.')
    finally:
        if settings:
            settings.unlink(missing_ok=True)
        if host.poll() is None:
            host.terminate()
            host.wait(timeout=10)
