"""Build a private reference sheet from the supplied PDFs and two actual game captures."""
import argparse
import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pypdf import PdfReader

parser=argparse.ArgumentParser()
for arg in ('before','after','downloads','output'):
    parser.add_argument('--'+arg,type=Path,required=True)
args=parser.parse_args()
args.output.mkdir(exist_ok=True,parents=True)


def lab(photo):
    rgb=np.asarray(photo.convert('RGB'),dtype=np.float32)/255
    linear=np.where(rgb<=.04045,rgb/12.92,((rgb+.055)/1.055)**2.4)
    matrix=np.array([[.4124564,.3575761,.1804375],[.2126729,.7151522,.072175],[.0193339,.119192,.9503041]],dtype=np.float32)
    xyz=(linear@matrix.T)/[.95047,1,1.08883]
    f=np.where(xyz>(6/29)**3,np.cbrt(xyz),xyz/(3*(6/29)**2)+4/29)
    return np.stack([116*f[:,:,1]-16,500*(f[:,:,0]-f[:,:,1]),200*(f[:,:,1]-f[:,:,2])],axis=2)


def cloth(photo):
    rgb=np.asarray(photo.convert('RGB'),dtype=float)
    red,green,blue=rgb.transpose(2,0,1)
    return np.median(rgb[(green>1.42*red)&(green>1.41*blue)&(green>55)],axis=0).astype(int).tolist()


def points_bar(photo):
    pixels=np.asarray(photo.convert('RGB'),dtype=float)
    h,w=pixels.shape[:2]
    r,g,b=pixels.transpose(2,0,1)
    gold=(r>179)&(g>110)&(g<230)&(b<102)&(r>g*1.18)
    width_at_row=gold[:,int(w*.35):int(w*.64)].mean(1)
    rows=np.flatnonzero((width_at_row>.104)&(np.arange(h)>.83*h))
    return [round(float(rows[0])/h,3),round(float(rows[-1])/h,3)] if len(rows) else None


def frame(sheet, photo, left, top):
    full=ImageOps.contain(photo.convert('RGB'),(868,543),Image.Resampling.LANCZOS)
    sheet.paste(full,(left+(868-full.width)//2,top+(543-full.height)//2))


def font(name,size):
    try:return ImageFont.truetype('/System/Library/Fonts/Supplemental/'+name+'.ttf',size)
    except OSError:return ImageFont.load_default(size=size)


sheet=Image.new('RGB',(1780,1240),'#121416');draw=ImageDraw.Draw(sheet)
title=font('Arial Bold',26);body=font('Arial',19)
draw.text((18,13),'SNOOKER 19',font=title,fill='white')
draw.text((898,13),'ROOKIE',font=title,fill='white')
specs=[('cue','02_Graphics_and_Equipment.pdf',10),('television','01_HUD_and_Screen_Flow.pdf',23)]
measurements={}
for n,(camera,filename,page) in enumerate(specs):
    reference=PdfReader(args.downloads/filename).pages[page-1].images[0].image.convert('RGB')
    before=Image.open(args.before/(camera+'.jpg'));after=Image.open(args.after/(camera+'.jpg'))
    if before.size!=after.size:raise ValueError('Before and after captures must use the same viewport')
    difference=np.linalg.norm(lab(before)-lab(after),axis=2)
    measurements[camera]={'viewport':list(after.size),'pixelShareAboveDeltaE8':round(100*float((difference>=8).mean()),2),
        'medianDeltaE76':round(float(np.median(difference)),2),'medianClothRGB':{'prior':cloth(before),'current':cloth(after),'reference':cloth(reference)},
        'reference':f'{filename}, page {page}'}
    if camera=='television':
        measurements[camera]['scoreCellVerticalExtentFraction']={'reference':points_bar(reference),'current':points_bar(after)}
    top=50+n*591
    frame(sheet,reference,18,top);frame(sheet,after,898,top)
    draw.text((18,top+548),f'{filename[3:-4].replace("_"," ")}  ·  p. {page}',font=body,fill='#a3a9ac')
    draw.text((898,top+548),['Cue-height opening position','End-on broadcast camera'][n],font=body,fill='#c5c9cb')
sheet.save(args.output/'ROOKIE-reference-comparison.jpg',quality=94,optimize=True)
report={'method':'Baseline and new release show the same starting layout and named cameras. Each is a complete 1440 × 900 JPEG. Pixel fractions count CIE76 colour differences of at least eight in standard D65 Lab. The cue camera also changed pose. The broadcast camera is fixed. This measures image change, not realism.','comparison':measurements}
(args.output/'visual-measurements.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(measurements,indent=2))
