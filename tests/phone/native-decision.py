"""Run one iOS UI test against a short-lived invitation to a live remote match."""
import json
import os
import plistlib
import re
import subprocess
import tempfile
from pathlib import Path

spec = Path(os.environ['ROOKIE_XCTESTRUN']).resolve(strict=True)
scratch = Path(os.environ['ROOKIE_DECISION_SCRATCH'])
simulator = os.environ['ROOKIE_SIMULATOR_ID']
duty = os.environ['ROOKIE_TEST_DUTY']
settings = plistlib.loads(spec.read_bytes())
settings['CueUITests']['EnvironmentVariables'].update(
    ROOKIE_TEST_INVITE=os.environ['ROOKIE_TEST_INVITE'], ROOKIE_TEST_DUTY=duty,
)
settings['CueUITests']['SystemAttachmentLifetime'] = 'deleteOnSuccess'

# Keep the disposable invite on the local test volume and remove it as the context exits.
with tempfile.TemporaryDirectory(dir=scratch) as temp, tempfile.NamedTemporaryFile(
    dir=spec.parent, suffix='.xctestrun'
) as launch:
    plistlib.dump(settings, launch)
    launch.flush()
    work = Path(temp)
    bundle = work / 'decision.xcresult'
    with (work / 'result.log').open('w+') as log:
        result = subprocess.run([
            'xcodebuild', 'test-without-building', '-xctestrun', launch.name,
            '-destination', 'platform=iOS Simulator,id=' + simulator, '-parallel-testing-enabled', 'NO',
            '-only-testing:CueUITests/CompanionTests/testLiveTableDecision', '-collect-test-diagnostics', 'never',
            '-resultBundlePath', bundle, '-test-timeouts-enabled', 'YES',
            '-maximum-test-execution-time-allowance', '130',
        ], stdout=log, stderr=subprocess.STDOUT, timeout=265)
        log.seek(0)
        lines = log.read().splitlines()
    summary = next((line.strip() for line in lines if 'testLiveTableDecision' in line and
                    re.search(r' (passed|failed) \([\d.]+ seconds\)', line)), None)
    if result.returncode or not summary:
        details = [line.strip() for line in lines if 'XCTAssert' in line or 'error:' in line]
        message = '\n'.join(details[-2:]) or 'The focused XCTest did not report a pass.'
        raise SystemExit(re.sub(r'(?:https?|rookiecue)://\S+', '[local invitation]', message))

    attachments = work / 'screens'
    subprocess.run(['xcrun', 'xcresulttool', 'export', 'attachments', '--path', bundle,
                    '--output-path', attachments], check=True, stdout=subprocess.DEVNULL)
    entries = json.loads((attachments / 'manifest.json').read_text())
    screen = next(item['exportedFileName'] for suite in entries for item in suite['attachments']
                  if 'phone-decision-' + duty in item['suggestedHumanReadableName'])
    output = Path(os.environ['ROOKIE_DECISION_EVIDENCE']) / f'native-{duty}.jpg'
    subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', '920',
                    attachments / screen, '--out', output], check=True, stdout=subprocess.DEVNULL)
    print(summary)
