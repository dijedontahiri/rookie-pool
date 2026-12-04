"""Rebuild the public edition's sampled effects and spoken match commentary."""
import hashlib
import json
import math
import random
import struct
import subprocess
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / 'apps/web/public/audio'
RATE = 24000

# Resonance (Hz), decay (seconds), surface noise and peak level.
IMPACTS = {
    'cue_soft': (690, .019, .17, .39), 'cue_medium': (775, .023, .21, .49),
    'cue_firm': (830, .027, .25, .65), 'ball_light': (1810, .010, .11, .36),
    'ball_medium': (1920, .013, .15, .52), 'ball_hard': (2050, .015, .17, .68),
    'cushion_soft': (170, .024, .08, .35), 'cushion_firm': (240, .032, .12, .5),
    'pocket_jaw': (510, .021, .2, .48), 'pocket_pool': (140, .058, .36, .58),
    'pocket_snooker': (180, .041, .45, .44), 'snooker_feather': (2130, .008, .12, .27),
    'snooker_net': (115, .044, .54, .28), 'ui_select': (650, .013, .06, .27),
    'ui_confirm': (830, .020, .05, .31), 'ui_back': (490, .017, .05, .28),
    'cloth_landing': (200, .021, .26, .35), 'rack_cluster': (1510, .015, .28, .60),
    'brand_reveal': (535, .042, .16, .48),
}


def write_effect(name):
    rng = random.Random(name)
    samples = []
    if name == 'room_tone':
        pressure = 0
        for _ in range(RATE * 4):
            pressure = pressure * .96 + rng.uniform(-.006, .006)
            samples.append(pressure)
        for i in range(240):
            samples[i] *= i / 240
            samples[-1-i] *= i / 240
    else:
        frequency, decay, noise, peak = IMPACTS[name]
        impacts = [(0, 1.)]
        if name == 'rack_cluster':
            impacts += [(.018, .73), (.033, .55), (.057, .36), (.084, .23)]
        if name == 'pocket_pool':
            impacts += [(.092, .4)]
        for frame in range(math.ceil(RATE * (impacts[-1][0] + decay * 9))):
            value = 0.
            for delay, gain in impacts:
                t = frame / RATE - delay
                if t >= 0:
                    angle = math.tau * frequency * t
                    contact = .67 * math.sin(angle) + .21 * math.sin(2.73 * angle)
                    value += gain * math.exp(-t / decay) * (contact + noise * rng.uniform(-1, 1))
            samples.append(peak * value)
    with wave.open(str(OUTPUT / (name + '.wav')), 'wb') as clip:
        clip.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        clip.writeframes(b''.join(struct.pack('<h', round(32767 * min(1., max(-1., x)))) for x in samples))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    commentary = OUTPUT / 'commentary'
    commentary.mkdir(parents=True, exist_ok=True)
    samples, takes = [], []
    for name in [*IMPACTS, 'room_tone']:
        write_effect(name)
        filename = name + '.wav'
        samples.append(dict(family=name, file='audio/' + filename, sha256=digest(OUTPUT / filename)))
    for name, text in json.loads((HERE / 'commentary-lines.json').read_text()).items():
        path = commentary / (name + '.wav')
        subprocess.run(['flite', '-voice', 'awb', '-t', text, '-o', str(path)], check=True)
        takes.append(dict(id=name, sha256=digest(path)))
    inventory = dict(samples=samples, commentary=dict(voice='Flite cmu_us_awb', takes=takes))
    (HERE / 'manifest.json').write_text(json.dumps(inventory, indent=2) + '\n')


if __name__ == '__main__':
    main()
