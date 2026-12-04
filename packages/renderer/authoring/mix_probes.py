"""Energy-match table-height Cycles radiance to the calibrated production lighting probes."""
import bpy, hashlib, json, math, pathlib, struct, sys
import numpy as np

folder,source,ball_source=map(pathlib.Path,sys.argv[sys.argv.index('--')+1:])
width,height=640,320
def load(path):
    image=bpy.data.images.load(str(path))
    if tuple(image.size)!=(width,height):image.scale(width,height)
    pixels=np.empty(width*height*4,dtype=np.float32)
    image.pixels.foreach_get(pixels)
    rgb=pixels.reshape(height,width,4)[::-1,:,:3].copy()
    bpy.data.images.remove(image)
    assert np.isfinite(rgb).all() and np.min(rgb)>=0
    return rgb

def metrics(rgb):
    luminance=rgb[:,:,0]*.2126+rgb[:,:,1]*.7152+rgb[:,:,2]*.0722
    # Equal pixels in an equirectangular map span different solid angles.
    strip=np.sin((np.arange(height)+.5)*math.pi/height)
    return {'solidAngleMean':float(np.average(luminance.mean(axis=1),weights=strip)),
            'p50':float(np.quantile(luminance,.50)),'p99':float(np.quantile(luminance,.99)),
            'peak':float(luminance.max()),'upperMean':float(np.mean(luminance[:height//4])),
            'lowerMean':float(np.mean(luminance[3*height//4:]))}

def save_hdr(path,data):
    # Linear RGBE, top to bottom. Literal RGBE runs preserve source precision.
    peak=data.max(axis=2)
    _,exponent=np.frexp(peak)
    scale=np.ldexp(np.ones_like(peak),8-exponent)
    mantissa=np.uint8(np.clip(data*scale[:,:,None],0,255))
    channel=np.uint8(np.where(peak>1e-30,128+exponent,0))
    pixels=np.dstack([mantissa,channel])
    content=bytearray(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n'+f'-Y {height} +X {width}\n'.encode())
    for row in pixels:
        content.extend(struct.pack('>BBH',2,2,width))
        for values in row.T:
            for start in range(0,width,128):
                span=values[start:start+128];content.append(len(span));content.extend(span.tobytes())
    path.write_bytes(content)

table=load(folder/'venue-bounce.hdr')
gallery=load(folder/'gallery-bounce.hdr')
report={'projection':'640x320 equirectangular, centre +X, right toward +Z in Babylon, top +Y',
        'table':metrics(table),'gallery':metrics(gallery),'mix':{}}
for kind,studio_file,angle,fraction in [('room',source,1.09,.67),('ball',ball_source,.65,.92)]:
    # Fold the production material's existing Y rotation into the unchanged studio component.
    studio=np.roll(load(studio_file),round(angle*width/(2*math.pi)),axis=1)
    old=metrics(studio)
    room=table.copy() if kind=='ball' else gallery.copy()
    lower_gain=1.0
    if kind=='ball':
        # The Cycles reconstruction and runtime baize use different exposure units. Calibrate
        # diffuse cloth return at steep angles while preserving the gallery and fixture response.
        lower_gain=old['lowerMean']/metrics(room)['lowerMean']
        latitude=(.5-(np.arange(height)+.5)/height)*math.pi
        amount=np.clip(-np.sin(latitude)/.5,0,1)
        amount=amount*amount*(3-2*amount)
        room*= (1+(lower_gain-1)*amount)[:,None,None]
    gain=old['solidAngleMean']/metrics(room)['solidAngleMean']
    mixed=studio*(1-fraction)+room*(gain*fraction)
    destination=folder/('matched-'+kind+'.hdr')
    save_hdr(destination,mixed)
    measured=metrics(load(destination))
    assert abs(measured['solidAngleMean']/old['solidAngleMean']-1)<.012
    report['mix'][kind]={'studio':old,'bakedFraction':fraction,'bakeGain':gain,'lowerClothExposureCorrection':lower_gain,
                        'formerStudioYRotationRad':angle,'output':measured,
                        'hdrSha256':hashlib.sha256(destination.read_bytes()).hexdigest()}
(folder/'probe-calibration.json').write_text(json.dumps(report,indent=2)+'\n')
print('ROOKIE probe calibration',json.dumps(report))
