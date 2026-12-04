"""Measure visibility to the sky hemisphere and table lamp inside the actual two pocket geometries."""
import base64, bisect, bpy, hashlib, json, math, pathlib, sys
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sport, output, *runtime = sys.argv[sys.argv.index('--')+1:]
scene=bpy.context.scene
vertices,faces=[],[]
if runtime:
    mesh=json.loads(pathlib.Path(runtime[0]).read_text())
    w,l=mesh['width']/2,mesh['length']/2
    vertices,faces=mesh['vertices'],mesh['faces']
else:
    w,l=scene['widthM']/2,scene['lengthM']/2
    for obj in scene.objects:
        if obj.type!='MESH' or obj.get('category')!='table': continue
        part=str(obj.get('sourcePart',obj.name)).lower()
        if any(s in part for s in ('shadow','occlusion','contact patch','sight bezel','pearl diamond','foot spot')):continue
        xyz=[obj.matrix_world@v.co for v in obj.data.vertices]
        if not xyz or max(p.x for p in xyz)<w-.39 or max(p.z for p in xyz)<-.16:continue
        start=len(vertices);vertices.extend(xyz);obj.data.calc_loop_triangles()
        faces.extend(tuple(start+i for i in tri.vertices) for tri in obj.data.loop_triangles)
bvh=BVHTree.FromPolygons(vertices,faces,all_triangles=True)
assert len(faces)>2000
rays=[]
for i in range(48):
    radius=math.sqrt((i+.5)/48)
    a=i*math.pi*(3-math.sqrt(5))
    rays.append(Vector((radius*math.cos(a),radius*math.sin(a),math.sqrt(1-radius*radius))))
# Integrate over the emitting undersides of this room's actual lamp meshes.
venue=scene.get('venue','club')
triangles=[];areas=[];area=0
for obj in scene.objects:
    if obj.type!='MESH' or obj.get('sourcePart') not in ('opal diffuser','opal match diffuser','recessed broadcast softbox panel','lighting end diffuser'):continue
    points=[obj.matrix_world@v.co for v in obj.data.vertices]
    lowest=min(v.z for v in points)
    obj.data.calc_loop_triangles()
    for tri in obj.data.loop_triangles:
        a,b,c=[points[i] for i in tri.vertices]
        if max(a.z,b.z,c.z)>lowest+.0002:continue
        measure=(b-a).cross(c-a).length*.5
        if measure<1e-12:continue
        area+=measure;areas.append(area);triangles.append((a,b,c))
emitters=[]
for i in range(48):
    if triangles:
        a,b,c=triangles[bisect.bisect_left(areas,area*(i+.5)/48)]
        u=math.sqrt(((i+.5)*.61803398875)%1);v=((i+.5)*.41421356237)%1
        emitters.append((1-u)*a+u*(1-v)*b+u*v*c)
    else:
        assert runtime and venue=='club','Missing physical lamp underside'
        r=(.29 if sport=='snooker' else .255)*.78*math.sqrt(((i%16)+.5)/16)
        theta=i*math.pi*(3-math.sqrt(5))
        emitters.append(Vector((r*math.cos(theta),(i//16-1)*l*.59+r*math.sin(theta),1.317)))
result={'venue':venue,'skySamples':len(rays),'lampSamples':len(emitters),'emittingAreaM2':round(area,5) if triangles else None}
for kind,origin,shape in [('corner',[-.132,-.132,-.134],[35,35,27]),('side',[-.108,0,-.134],[33,19,27])]:
    step=.008;pixels=bytearray()
    for k in range(shape[2]):
        for j in range(shape[1]):
            for i in range(shape[0]):
                p=Vector((w+origin[0]+i*step,(l if kind=='corner' else 0)+origin[1]+j*step,origin[2]+k*step))
                sky=sum(bvh.ray_cast(p,d,.36)[0] is None for d in rays)
                direct=sum(bvh.ray_cast(p,(e-p).normalized(),(e-p).length)[0] is None for e in emitters)
                # Two 4-bit channels. Interpolation takes place after unpacking.
                pixels.append(round(15*sky/len(rays))*16+round(15*direct/len(emitters)))
    assert min(pixels)<17 and max(pixels)==255
    result[kind]={'origin':origin,'shape':shape,'step':step,'samples':base64.b64encode(pixels).decode('ascii')}
outfile=pathlib.Path(output)/(('' if venue=='club' else venue+'-')+sport+'-pocket-light.json')
outfile.write_text(json.dumps(result,separators=(',',':'))+'\n')
print('ROOKIE pocket visibility',sport,len(faces),'triangles',len(vertices),'vertices',outfile.stat().st_size,'bytes',hashlib.sha256(outfile.read_bytes()).hexdigest())
