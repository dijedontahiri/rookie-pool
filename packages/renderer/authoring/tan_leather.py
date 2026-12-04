"""Recolour the existing licensed hide scan while retaining the grain in its albedo."""
import math
import pathlib
import statistics
import subprocess

assets = pathlib.Path(__file__).resolve().parents[1] / 'assets'
side = 512
pixels = subprocess.check_output([
    'ffmpeg', '-v', 'error', '-i', str(assets / 'brown-leather-color.webp'),
    '-vf', f'scale={side}:{side}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
])
mid = statistics.median(pixels)
spread = max(1, statistics.pstdev(pixels))
lookup = [bytes(round(c + slope * math.tanh((k-mid)/(2*spread)))
                for c, slope in [(220, 18), (190, 21), (153, 20)]) for k in range(256)]
ppm = f'P6\n{side} {side}\n255\n'.encode() + b''.join(lookup[k] for k in pixels)
subprocess.run(['cwebp','-quiet','-q','89','-o',str(assets / 'snooker-pocket-hide.webp'), '--', '-'],
               input=ppm,check=True)
