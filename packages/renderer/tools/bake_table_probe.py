"""Adapt a Radiance studio exposure to the light visible from a ball sitting on baize."""
import argparse
import math
import struct
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument("studio",type=Path)
parser.add_argument("output",type=Path)
args=parser.parse_args()
source=args.studio.read_bytes()
end=source.index(b"\n\n")+2
line,body=source[end:].split(b"\n",1)
axes=line.decode().split()
if axes[0:1]!=["-Y"] or axes[2:3]!=["+X"]:
    raise ValueError("Expected a top-down, left-to-right Radiance panorama")
height,width=int(axes[1]),int(axes[3])
out=bytearray(source[:end]+line+b"\n");offset=0
def mix(a,b,t):return a+(b-a)*max(0,min(1,t))
def smoothstep(a,b,x):
    t=max(0,min(1,(x-a)/(b-a)));return t*t*(3-2*t)
for row in range(height):
    if body[offset:offset+2]!=b"\x02\x02":raise ValueError("Expected new-style RGBE scanlines")
    offset+=4;channels=[]
    for j in range(4):
        ch=bytearray()
        while len(ch)<width:
            n=body[offset];offset+=1
            if n>128:ch.extend([body[offset]]*(n-128));offset+=1
            else:ch.extend(body[offset:offset+n]);offset+=n
        channels.append(ch)
    lat=(.5-(row+.5)/height)*math.pi;vy=math.sin(lat);cl=math.cos(lat)
    for x in range(width):
        phi=((x+.5)/width*2-1)*math.pi
        vx,vz=cl*math.cos(phi),cl*math.sin(phi)
        scale=math.ldexp(1.0,int(channels[3][x])-136) if channels[3][x] else 0
        rgb=[channels[j][x]*scale for j in range(3)]
        # Diffuse return from the heritage green bed occupies the entire lower hemisphere.
        # At grazing angles the room's walnut panelling contributes a narrow warm band.
        if vy<.20:
            ground=[.021,.064,.044]
            gallery=[.087,.062,.033]
            floor=[mix(c,g,smoothstep(-.25,.05,vy)) for c,g in zip(ground,gallery)]
            rgb=[mix(a,b,smoothstep(.015,.20,vy)) for a,b in zip(floor,rgb)]
        else:
            rgb=[v*.74 for v in rgb]
        if vy>.25:
            # Two adjacent ceiling diffusers projected onto the probe's upper hemisphere.
            a,b=vx/vy,vz/vy
            for cx,cz,hw,hl in [(-.45,-.29,.055,.27),(-.31,-.29,.024,.27),(.47,.60,.034,.18)]:
                soft=.015
                panel=1-smoothstep(-soft,soft,max(abs(a-cx)-hw,abs(b-cz)-hl))
                rgb=[c+panel*p for c,p in zip(rgb,[6.8,6.4,5.45])]
        peak=max(rgb)
        if peak<1e-32:r,g,b,e=0,0,0,0
        else:
            _,exp=math.frexp(peak);factor=math.ldexp(1.0,8-exp)
            r,g,b=[min(255,int(max(0,v)*factor)) for v in rgb];e=exp+128
        for j,value in enumerate((r,g,b,e)):channels[j][x]=value
    out.extend(struct.pack(">BBH",2,2,width))
    for ch in channels:
        for start in range(0,width,128):
            values=ch[start:start+128];out.append(len(values));out.extend(values)
args.output.write_bytes(out)
