"""Bake diffuse room contact and broad window exposure in the four wall elevations (metres)."""
import bpy, hashlib, json, math, pathlib, struct, sys, zlib
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sport, out_dir = sys.argv[sys.argv.index('--')+1:]
scene = bpy.context.scene
assert scene.get('venue','club') == 'club'
floor, ceiling = -.788, 2.22
rw, rl = scene['widthM']/2+2.65, scene['lengthM']/2+2.49
vertices, polygons = [], []
for obj in scene.objects:
    if obj.type != 'MESH' or obj.get('category') in ('balls','cue','references'): continue
    name = str(obj.get('sourcePart',obj.name)).lower()
    material = ' '.join(slot.name.lower() for slot in obj.material_slots)
    if any(s in name+' '+material for s in ['glazing','glass','quadrangle','shadow','occlusion','light spread',
        'score reel','floor contact','foot on wool','number silk','marking','courtyard beyond','dirtiest']): continue
    mesh=obj.data
    points=[obj.matrix_world@v.co for v in mesh.vertices]
    if not points:continue
    offset=len(vertices)
    vertices.extend(points)
    mesh.calc_loop_triangles()
    polygons.extend(tuple(offset+i for i in tri.vertices) for tri in mesh.loop_triangles)
bvh=BVHTree.FromPolygons(vertices,polygons,all_triangles=True)
N=32
hemisphere=[]
for i in range(N):
    radial=math.sqrt((i+.5)/N);angle=i*math.pi*(3-math.sqrt(5))
    hemisphere.append((radial*math.cos(angle),radial*math.sin(angle),math.sqrt(1-radial*radial)))
def area(center, across, up):
    return [Vector(center)+Vector(across)*u+Vector(up)*v for u,v in
        [(-.68,-.48),(.18,-.72),(.72,-.06),(-.24,.12),(-.74,.63),(.36,.65)]]
# Evaluate real window apertures from inside the glazing. The room's fixed structure tests each ray.
windows=[(area((-rw+.016,0,.67),(0,1.2,0),(0,0,.90)),4.3),
         (area((.18,-rl+.015,.91),(.78,0,0),(0,0,.62)),1.8),
         (area((-.20,rl-.015,.91),(.78,0,0),(0,0,.62)),1.8)]
def irradiance(origin,normal):
    tangent=normal.cross(Vector((0,0,1)) if abs(normal.z)<.92 else Vector((1,0,0))).normalized()
    up=normal.cross(tangent)
    visibility=0
    for a,b,c in hemisphere:
        _,_,_,d=bvh.ray_cast(origin, tangent*a+up*b+normal*c,1.18)
        visibility+=1 if d is None else (min(1,d/1.18)**.68)
    sky=0
    for samples,size in windows:
        for target in samples:
            ray=target-origin;dist=ray.length
            if dist<.04:continue
            ray/=dist;cosine=ray.dot(normal)
            if cosine<=0:continue
            if bvh.ray_cast(origin,ray,max(.001,dist-.015))[0] is None:
                sky+=cosine*size/((1.1+dist*dist)*len(samples))
    ao=visibility/N
    return np.clip((.26+.74*ao)*(.68+.31*(1-math.exp(-3.6*sky))),.16,1)
# Rays start ahead of the picture frames and dado, so the first hit selects the actual moulding profile.
w,h,gutter=240,120,3
tw,th=(w+2*gutter),(h+2*gutter)
atlas=np.ones((th*2,tw*2),np.float32)
for wall in range(4):
    along=rl if wall<2 else rw
    n=Vector(((1 if wall==0 else -1),0,0) if wall<2 else (0,(1 if wall==2 else -1),0))
    samples=np.ones((h,w),np.float32)
    for row in range(h):
        height=floor+(row+.5)/h*(ceiling-floor)
        for col in range(w):
            run=((col+.5)/w*2-1)*along
            target=Vector(((-rw if wall==0 else rw),run,height) if wall<2 else (run,(-rl if wall==2 else rl),height))
            hit,normal,_,_=bvh.ray_cast(target+n*.23,-n,1.0)
            if hit is None:continue
            if normal.dot(n)<0:normal.negate()
            samples[row,col]=irradiance(hit+normal*.005,normal)
    # Sub-pixel geometry should not leave a black one-texel seam on adjoining boards.
    pad=np.pad(samples,1,mode='edge')
    smooth=sum(pad[j:j+h,i:i+w]*v for j,row in enumerate([[1,2,1],[2,4,2],[1,2,1]]) for i,v in enumerate(row))/16
    ox=(wall%2)*tw;oy=(wall//2)*th
    atlas[oy:oy+th,ox:ox+tw]=np.pad(smooth,gutter,mode='edge')
    print('ROOKIE room elevation',sport,wall,round(float(samples.min()),3),round(float(np.median(samples)),3),flush=True)
# 2x2 unused centre texels give non-wall parts a neutral irradiance value.
atlas[th-2:th+2,tw-2:tw+2]=1
def chunk(name,data):return struct.pack('>I',len(data))+name+data+struct.pack('>I',zlib.crc32(name+data)&0xffffffff)
rows=np.uint8(np.clip(atlas[::-1]*255+.5,0,255))
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',2*tw,2*th,8,0,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(b'\0'+r.tobytes() for r in rows),9))+chunk(b'IEND',b'')
out=pathlib.Path(out_dir)/('club-'+sport+'-wall-visibility.png');out.write_bytes(png)
digest=hashlib.sha256(png).hexdigest()
inventory_file=pathlib.Path(__file__).resolve().parent.parent/'assets-manifest.json'
inventory=json.loads(inventory_file.read_text())
entry=next((item for item in inventory['shipped'] if item['file']=='assets/'+out.name),None)
if entry is None:
    entry={'file':'assets/'+out.name}
    inventory['shipped'].append(entry)
entry.update(source='Original furnished Velvet Club Blender scene', recipe='authoring/wall_visibility.py',
             processing='Four wall elevations, 32 cosine-weighted rays per texel and visibility to three physical window openings.',
             resolution=[tw*2,th*2], bytes=len(png), sha256=digest)
inventory_file.write_text(json.dumps(inventory,indent=2,ensure_ascii=False)+'\n')
print('ROOKIE wall bake:',out,len(png),digest,flush=True)
