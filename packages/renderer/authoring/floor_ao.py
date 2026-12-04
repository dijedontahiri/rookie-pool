"""Bake local diffuse ambient footprints by casting cosine-weighted rays against the shipped furniture."""
import bpy, hashlib, json, math, pathlib, struct, sys, zlib
from mathutils import Vector
from mathutils.bvhtree import BVHTree
folder=pathlib.Path(sys.argv[-1]);report={}
def chunk(name,body):
    return struct.pack('>I',len(body))+name+body+struct.pack('>I',zlib.crc32(name+body)&0xffffffff)
for name in ['club-settee','club-lounge-chair']:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder/(name+'.glb')))
    vertices=[];faces=[]
    for o in bpy.context.scene.objects:
        if o.type!='MESH':continue
        o.data.calc_loop_triangles();offset=len(vertices);vertices += [o.matrix_world@v.co for v in o.data.vertices]
        faces += [tuple(offset+i for i in f.vertices) for f in o.data.loop_triangles]
    tree=BVHTree.FromPolygons(vertices,faces,all_triangles=True)
    width=max(v.x for v in vertices)-min(v.x for v in vertices)+.72
    depth=max(v.y for v in vertices)-min(v.y for v in vertices)+.72
    grid=160;sample_count=112;golden=math.pi*(3-math.sqrt(5));pixels=bytearray();peak=0;master=0
    for y in range(grid):
        pixels.append(0)
        for x in range(grid):
            px=((x+.5)/grid-.5)*width;py=(.5-(y+.5)/grid)*depth;start=Vector((px,py,.001));loss=0
            rotation=2*math.pi*((((x*73856093)^(y*19349663))&65535)/65536)
            for i in range(sample_count):
                u=(i+.5)/sample_count;a=i*golden+rotation;s=math.sqrt(u);up=math.sqrt(1-u)
                hit=tree.ray_cast(start,Vector((s*math.cos(a),s*math.sin(a),up)),1.25)
                if hit[0] is not None:loss+=(1-hit[3]/1.25)**1.25
            edge=min(x,y,grid-1-x,grid-1-y);fade=min(1,edge/9);alpha=round(255*.65*(loss/sample_count)*fade)
            peak=max(peak,alpha);master+=alpha
            # Neutral dark contact tint with straight alpha. Image top points toward glTF -Z.
            pixels.extend((17,16,13,alpha))
    raw=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',grid,grid,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(pixels,9))+chunk(b'IEND',b'')
    path=folder/(name+'-floor-ao.png');path.write_bytes(raw)
    report[name]={'file':'assets/'+path.name,'meshSha256':hashlib.sha256((folder/(name+'.glb')).read_bytes()).hexdigest(),'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),
      'widthM':round(width,6),'depthM':round(depth,6),'origin':'same floor-centred origin as prop','pixels':grid,'raysPerTexel':sample_count,'hemisphereReachM':1.25,'peakAlpha':peak,'meanAlpha':round(master/(grid*grid),2),'orientation':'image top toward glTF -Z. Horizontal +X to right.'}
    print('ROOKIE AO',name,report[name])
(pathlib.Path(__file__).parent/'floor-ao.json').write_text(json.dumps(report,indent=2)+'\n')
