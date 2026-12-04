"""Reproject the cloth in the table-height Cycles panorama to the centre of a resting ball."""
import json
import math
import struct
import sys
from pathlib import Path


def read_hdr(path):
    with path.open("rb") as stream:
        while line := stream.readline():
            if not line.strip():
                break
        y, height, x, width = stream.readline().decode().split()
        height, width = int(height), int(width)
        if (y, x) != ("-Y", "+X"):
            raise ValueError("Expected a top-down equirectangular panorama")
        rows = []
        for _ in range(height):
            if stream.read(4) != struct.pack(">BBH", 2, 2, width):
                raise ValueError("Unexpected Radiance scanline")
            planes = []
            for _ in range(4):
                data = bytearray()
                while len(data) < width:
                    count = stream.read(1)[0]
                    if count > 128:
                        data.extend(stream.read(1) * (count - 128))
                    elif count:
                        data.extend(stream.read(count))
                    else:
                        raise ValueError("Empty Radiance run")
                planes.append(data)
            rows.append(planes)
    return width, height, rows


def bake(source, target, ball_height):
    width, height, rows = read_hdr(source)
    scales = [0.0] + [math.ldexp(1.0, e - 136) for e in range(1, 256)]
    with target.open("wb") as out:
        out.write(f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {height} +X {width}\n".encode())
        for y in range(height):
            result = rows[y]
            if y >= height / 2:
                # The master camera is 180 mm above the slate. Trace the reflected ray
                # to the cloth, then look up that same point from the master camera.
                taps = []
                for phase in (.125, .375, .625, .875):
                    angle = ((y + phase) / height - .5) * math.pi
                    master = math.atan2(.18 * math.sin(angle), ball_height * math.cos(angle))
                    v = min(height-1, (.5 + master/math.pi)*height - .5)
                    lo = math.floor(v)
                    taps.extend([(rows[lo], (lo+1-v)*.25), (rows[min(height-1,lo+1)], (v-lo)*.25)])
                result = [bytearray(width) for _ in range(4)]
                for x in range(width):
                    rgb = [0.,0.,0.]
                    for row, weight in taps:
                        scale = weight * scales[row[3][x]]
                        for c in range(3):
                            rgb[c] += row[c][x] * scale
                    peak = max(rgb)
                    if peak:
                        _, exponent = math.frexp(peak)
                        scale = math.ldexp(1.0, 8-exponent)
                        for c in range(3):
                            result[c][x] = min(255,int(rgb[c]*scale))
                        result[3][x] = exponent+128
            out.write(struct.pack(">BBH", 2, 2, width))
            for channel in result:
                for start in range(0,width,128):
                    span = channel[start:start+128]
                    out.write(bytes([len(span)]) + span)


if __name__ == "__main__":
    master, output = map(Path,sys.argv[1:])
    bake(master/"matched-ball.hdr", output, json.loads((master/"profile.json").read_text())["radiusM"])
