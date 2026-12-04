"""Derive the relief and open-pore roughness of two cue stocks from their licensed veneer scans."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

assets=Path(__file__).resolve().parents[1]/'assets'
for name,strength in [('ash',.31),('white-maple',.17)]:
    image=Image.open(assets/(name+'-veneer-color.webp')).convert('L').resize((512,512),Image.Resampling.LANCZOS)
    grain=np.asarray(image,dtype=float)-np.asarray(image.filter(ImageFilter.GaussianBlur(3.2)),dtype=float)
    grain=np.tanh(grain/max(4,np.std(grain)*1.8))
    nx=(np.roll(grain,1,axis=1)-np.roll(grain,-1,axis=1))*strength
    ny=(np.roll(grain,1,axis=0)-np.roll(grain,-1,axis=0))*strength
    norm=np.sqrt(nx**2+ny**2+1)
    normal=np.stack([nx/norm,ny/norm,1/norm],axis=-1)
    Image.fromarray(np.uint8(np.round(np.clip(normal*.5+.5,0,1)*255))).save(assets/(name+'-cue-normal.webp'),quality=90,method=6)
    rough=np.clip(.50-grain*.10,.37,.64)
    orm=np.stack([np.ones_like(rough),rough,np.zeros_like(rough)],axis=-1)
    Image.fromarray(np.uint8(np.round(orm*255))).resize((256,256),Image.Resampling.BOX).save(assets/(name+'-cue-orm.webp'),quality=92,method=6)

# Unwrap a real section of the photographed timber around a tapered shaft. The
# interrupted latewood rings belong to the same cylinder around its full circumference.
for stock, diameter, end_diameter, ring, slope, tint in [
    ('ash', .0097, .0231, .0029, .013, (218, 183, 130)),
    ('white-maple', .01255, .0216, .0035, .009, (226, 202, 162)),
]:
    width, height = 256, 1024
    yy, xx = np.mgrid[0:height,0:width]
    axial = 1 - yy/(height-1)
    angle = 2*np.pi*xx/width + .37
    radius = .5*(diameter + axial*(end_diameter-diameter))
    across = radius*np.cos(angle)
    depth = .049 + across - slope*axial + .00054*np.sin(axial*9+.26*np.sin(angle))
    distance = np.hypot(depth, radius*np.sin(angle))
    phase = distance/ring + .076*np.sin(distance*1710)
    band = np.abs((phase+.5)%1-.5)
    latewood = np.exp(-(band/.105)**2)
    stripe = np.exp(-((band-.141)/.065)**2)
    source=Image.open(assets/(stock+'-veneer-color.webp')).convert('L').transpose(Image.Transpose.ROTATE_90)
    paper=np.asarray(source,dtype=float)
    py=np.int32((.06+.88*axial)*(.99*source.height))
    px=np.int32((.41+12*across+.023*np.sin(angle))*source.width)
    grain=paper[py,px]
    grain=grain-np.asarray(Image.fromarray(np.uint8(grain)).filter(ImageFilter.GaussianBlur(5)),dtype=float)
    weight=1 if stock=='ash' else .36
    dent=latewood*(.74+.26*np.cos(angle-.73)**2)*weight
    light=1-.35*dent+.045*stripe*weight+np.clip(grain*.0042,-.18,.13)
    colour=np.stack([light*c for c in tint],axis=-1)
    Image.fromarray(np.uint8(np.clip(colour,0,255))).save(assets/(stock+'-turned.webp'),quality=94,method=6)
    relief=grain*.005-dent*.68
    dx=(np.roll(relief,-1,axis=1)-np.roll(relief,1,axis=1))*.69
    dy=np.gradient(relief,axis=0)*.27
    norm=np.sqrt(dx*dx+dy*dy+1)
    normal=np.stack([-dx/norm,dy/norm,1/norm],axis=-1)
    Image.fromarray(np.uint8(np.clip(normal*.5+.5,0,1)*255)).save(assets/(stock+'-turned-normal.webp'),quality=91,method=6)
