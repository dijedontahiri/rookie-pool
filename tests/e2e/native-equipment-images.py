"""Compare the visible WebKit pixels with plates of the selected and preceding equipment models."""
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

captures = Path(sys.argv[1])
plates = Path(__file__).resolve().parents[2] / 'apps/web/public/circuit'

def centre(image):
    width = 240
    image = image.resize((width, round(image.height * width / image.width)), Image.Resampling.LANCZOS)
    middle = image.height // 2
    return image.crop((10, middle - 46, width - 10, middle + 46))

def difference(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3

samples = [
    ('mac-cue-detail', 'bench-pool-meridian-tip', 'bench-pool-meridian-splice'),
    ('mac-rest-head', 'rest-swan', 'rest-cross'),
]
results = []
for name, selected, previous in samples:
    frame = Image.open(captures / (name + '.png')).convert('RGB')
    x, y, w, h, screen_w, screen_h = json.loads((captures / (name + '-bounds.json')).read_text())
    kx, ky = frame.width / screen_w, frame.height / screen_h
    court = centre(frame.crop((round(x*kx), round(y*ky), round((x+w)*kx), round((y+h)*ky))))
    matches = {}
    for subject in [selected, previous]:
        plate = centre(Image.open(plates / (subject + '.webp')).convert('RGB'))
        matches[subject] = round(difference(court, plate), 2)
    passed = matches[selected] < 11 and matches[selected] < .76 * matches[previous]
    results.append({'capture': name, 'selected': selected, 'previous': previous, 'meanAbsoluteChannelDifference': matches, 'passed': passed})
    print(name, matches, 'PASS' if passed else 'FAIL')
(captures / 'mac-visible-products.json').write_text(json.dumps(results, indent=2) + '\n')
if not all(row['passed'] for row in results):
    sys.exit(1)
