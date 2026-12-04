"""Rebuild the single rail albedo from the original 1K CC0 Poly Haven colour scan."""
import hashlib
import pathlib
import subprocess
import sys

source, output = map(pathlib.Path, sys.argv[1:3])
if hashlib.md5(source.read_bytes()).hexdigest() != '56652a7339b16a76afad20d3585f66ea':
    raise SystemExit('Expected the original wood_table_001_diff_1k.jpg from Poly Haven')
pixels = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(source), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
if len(pixels) != 1024 * 1024 * 3:
    raise SystemExit('Unexpected scan dimensions')
colours = bytearray(len(pixels))
for j in range(0, len(pixels), 3):
    r,g,b = pixels[j:j+3]
    # The original dye is deep red. Preserve pore/figure contrast independently from the dye
    # so the game can stain the same scanned timber for different equipment finishes.
    luminance = .30*r + .56*g + .14*b
    grain = luminance-34
    rgb = (111 + 1.10*grain + .17*(r-luminance-28),
            80 + 1.01*grain + .08*(g-luminance+9),
            54 + .85*grain + .06*(b-luminance+24))
    colours[j:j+3] = bytes(max(0,min(255,round(v))) for v in rgb)
subprocess.run(['cwebp', '-quiet', '-m', '6', '-q', '91', '-o', str(output), '--', '-'],
               input=b'P6\n1024 1024\n255\n'+colours, check=True)
