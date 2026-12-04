"""Bake actual Cycles diffuse indirect and finite-range hemispherical visibility onto neutral receivers."""
import bpy, hashlib, json, pathlib, struct, sys, zlib
import numpy as np
sport,output,archive=sys.argv[sys.argv.index('--')+1:]
output=pathlib.Path(output);archive=pathlib.Path(archive);archive.mkdir(exist_ok=True,parents=True)
scene=bpy.context.scene;scene.frame_set(3)
scene.render.engine='CYCLES';scene.cycles.samples=20;scene.cycles.max_bounces=4;scene.cycles.diffuse_bounces=3
scene.cycles.use_denoising=False
# Blender CPU fallback is available for a workstation without a supported Metal device.
device='CPU'
try:
    prefs=bpy.context.preferences.addons['cycles'].preferences;prefs.compute_device_type='METAL';prefs.refresh_devices()
    metal=[d for d in prefs.devices if d.type=='METAL']
    if metal:
        for d in prefs.devices:d.use=d.type=='METAL'
        scene.cycles.device='GPU';device=metal[0].name
except (TypeError,RuntimeError):pass
for o in scene.objects:
    if o.type=='MESH':
        part=str(o.get('sourcePart',o.name)).lower()
        if o.get('category') in ('balls','cue') or any(s in part for s in ['floor contact','floor occlusion','table foot on wool','contact shadow','shaft shadow','shadow on baize','spot marking','baulk line','baulk d','light spread on plaster']):o.hide_render=True
    if o.get('cutaway'):o.animation_data_clear();o.hide_render=False
# The glTF importer stores exported PBR occlusion in an export-only node group. Clear
# that signal before solving, including files edited by artists since export.
for mat in bpy.data.materials:
    if not mat.use_nodes:continue
    for node in mat.node_tree.nodes:
        if node.type=='GROUP' and node.inputs.get('Occlusion'):
            socket=node.inputs['Occlusion']
            for link in list(socket.links):mat.node_tree.links.remove(link)
            socket.default_value=1
def world_points(o):return [o.matrix_world@v.co for v in o.data.vertices]
def source_plane(name):
    return next(o for o in scene.objects if o.type=='MESH' and o.get('sourcePart')==name)
def receiver(name,dimensions,height):
    w,l=dimensions[0]/2,dimensions[1]/2
    vertices=[(-w,-l,height),(w,-l,height),(w,l,height),(-w,l,height)]
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(vertices,[],[(0,1,2,3)]);mesh.update()
    uv=mesh.uv_layers.new(name='Physical receiver')
    for loop,coord in zip(mesh.loops,[(0,0),(0,1),(1,1),(1,0)]):uv.data[loop.index].uv=coord
    obj=bpy.data.objects.new(name,mesh);scene.collection.objects.link(obj)
    return obj
def bake(obj,w,h,kind,distance):
    bpy.ops.object.select_all(action='DESELECT');obj.select_set(True);bpy.context.view_layer.objects.active=obj
    material=bpy.data.materials.new('white receiver '+kind);material.use_nodes=True;tree=material.node_tree;tree.nodes.clear()
    final=tree.nodes.new('ShaderNodeOutputMaterial')
    if kind=='indirect':
        shader=tree.nodes.new('ShaderNodeBsdfDiffuse');shader.inputs['Color'].default_value=(1,1,1,1)
    else:
        ao=tree.nodes.new('ShaderNodeAmbientOcclusion');ao.samples=18;ao.inputs['Distance'].default_value=distance
        shader=tree.nodes.new('ShaderNodeEmission');tree.links.new(ao.outputs['AO'],shader.inputs['Color'])
    tree.links.new(shader.outputs[0],final.inputs['Surface'])
    image=bpy.data.images.new('Raw '+kind,width=w,height=h,alpha=False,float_buffer=True);image.colorspace_settings.name='Non-Color'
    texture=tree.nodes.new('ShaderNodeTexImage');texture.image=image;tree.nodes.active=texture
    obj.data.materials.clear();obj.data.materials.append(material)
    scene.render.bake.use_clear=True;scene.render.bake.margin=0
    bpy.context.view_layer.update();print('ROOKIE BAKING',sport,obj.name,kind,device,w,h,flush=True)
    if kind=='indirect':bpy.ops.object.bake(type='DIFFUSE',pass_filter={'INDIRECT'},margin=0)
    else:bpy.ops.object.bake(type='EMIT',margin=0)
    data=np.empty(w*h*4,dtype=np.float32);image.pixels.foreach_get(data)
    # Blender pixels start at the bottom row; PNG rows begin at the top.
    rgb=data.reshape(h,w,4)[::-1,:,:3].copy();gray=rgb[...,0]*.2126+rgb[...,1]*.7152+rgb[...,2]*.0722
    del data,rgb;bpy.data.images.remove(image);obj.data.materials.clear();bpy.data.materials.remove(material)
    assert np.isfinite(gray).all() and gray.max()>1e-5,(kind,gray.min(),gray.max())
    return gray
def smooth(data,r):
    a=np.pad(data,((r,r),(r,r)),mode='edge').astype(np.float64);summed=np.pad(np.cumsum(np.cumsum(a,axis=0),axis=1),((1,0),(1,0)))
    k=2*r+1;return ((summed[k:,k:]-summed[k:,:-k]-summed[:-k,k:]+summed[:-k,:-k])/(k*k)).astype(np.float32)
def png(data,path):
    a=np.uint8(np.clip(data*255+.5,0,255));h,w=a.shape
    def chunk(name,b):return struct.pack('>I',len(b))+name+b+struct.pack('>I',zlib.crc32(name+b)&0xffffffff)
    blob=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,0,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(b'\x00'+row.tobytes() for row in a),9))+chunk(b'IEND',b'')
    path.write_bytes(blob);return {'bytes':len(blob),'sha256':hashlib.sha256(blob).hexdigest(),'minimum':int(a.min()),'maximum':int(a.max()),'median':int(np.median(a))}
venue=scene.get('venue','club')
prefix='' if venue=='club' else venue+'-'
source_hashes=json.loads((archive.parent/'manifest.json').read_text())['runtimeConstructors']
geometry_hashes={f:h for f,h in source_hashes.items() if not f.endswith('-ambient.png')}
geometry_digest=hashlib.sha256(json.dumps(geometry_hashes,sort_keys=True,separators=(',',':')).encode()).hexdigest()
report={'geometryInputSetSha256':geometry_digest,'sport':sport,'device':device,'blender':bpy.app.version_string,'sourceBlendSha256':hashlib.sha256(pathlib.Path(bpy.data.filepath).read_bytes()).hexdigest(),'receivers':{}}
for kind,source,w,h,reach in [('cloth','playing surface',1024,512,.24),('floor','herringbone parquet' if venue=='club' else 'continuous playing floor',1024,1024,1.10)]:
    base=source_plane(source);points=world_points(base)
    width=max(p.x for p in points)-min(p.x for p in points);length=max(p.y for p in points)-min(p.y for p in points);height=max(p.z for p in points)
    if kind=='cloth':
        # The original UV projection uses the outer bed rectangle; a pocket shelf can extend beyond it.
        width=scene['widthM']+.282;length=scene['lengthM']+.282
    switched=[]
    for o in scene.objects:
        if o.type!='MESH' or o.hide_render:continue
        part=str(o.get('sourcePart',o.name)).lower()
        if o==base or kind=='floor' and (part in ['fitted wool rug','rug binding','cabinet floor contact','slate base contact patch','herringbone parquet','continuous playing floor'] or 'floor occlusion' in part):o.hide_render=True;switched.append(o)
    obj=receiver('Neutral '+kind+' receiver',(width,length),height+.001)
    indirect=bake(obj,w,h,'indirect',reach);ao=bake(obj,w,h,'occlusion',reach)
    np.savez_compressed(archive/(sport+'-'+kind+'-source-passes.npz'),diffuseIndirect=indirect,hemisphereVisibility=ao)
    for footprint in ([28,20,11] if kind=='cloth' else [24,17,9]):indirect=smooth(indirect,footprint)
    clean=smooth(smooth(ao,3),2)
    if kind=='cloth':
        central=indirect[int(h*.17):int(h*.83),int(w*.12):int(w*.88)]
        reference=float(np.quantile(central,.90));indirect_weight=.24;ao_weight=.45
    else:
        reference=float(np.quantile(indirect,.90));indirect_weight=.34;ao_weight=.43
    assert reference>1e-6,(kind,reference)
    relative=np.clip(indirect/reference,0,1)
    final=np.clip(1-indirect_weight*(1-relative)-ao_weight*(1-np.clip(clean,0,1)),0,1)
    name=prefix+'venue-'+sport+'-'+kind+'-ambient.png';entry=png(final,output/name)
    entry.update({'file':'assets/'+name,'widthM':width,'lengthM':length,'receiverHeightM':height+.001,'resolution':[w,h],'diffuseIndirectP90':reference,'hemisphereReachM':reach,
      'indirectWeight':indirect_weight,'aoWeight':ao_weight,'rays':'20 Cycles path samples; AO node 18 samples','uv':'U=0.5+tableV/lengthM; V=0.5+tableU/widthM. PNG top is table +U. Non-color linear multiplier.'})
    half=final.reshape(h//2,2,w//2,2).mean(axis=(1,3))
    halfname=sport+'-'+kind+'-512.png'
    entry['halfResolution']={**png(half,archive/halfname),'file':halfname,'resolution':[w//2,h//2]}
    report['receivers'][kind]=entry
    for o in switched:o.hide_render=False
    bpy.data.objects.remove(obj,do_unlink=True)
    print('ROOKIE SURFACE',kind,json.dumps(entry),flush=True)
(archive/(sport+'-surface-bake.json')).write_text(json.dumps(report,indent=2)+'\n')
if all((archive/(s+'-surface-bake.json')).is_file() for s in ['pool','snooker']):
    receipts={s:json.loads((archive/(s+'-surface-bake.json')).read_text()) for s in ['pool','snooker']}
    if all(r.get('geometryInputSetSha256')==geometry_digest for r in receipts.values()):
        target=pathlib.Path(__file__).with_name(prefix+'surface-lighting.json')
        target.write_text(json.dumps({'algorithm':'cycles-static-indirect-ao-v1','profiles':receipts},indent=2)+'\n')
        pack_manifest=target.parent.parent/'assets-manifest.json'
        pack=json.loads(pack_manifest.read_text())
        surfaces={m['file']:m for r in receipts.values() for m in r['receivers'].values()}
        for item in pack['shipped']:
            if item['file'] in surfaces:
                item['bytes']=surfaces[item['file']]['bytes']
                item['sha256']=surfaces[item['file']]['sha256']
        pack_manifest.write_text(json.dumps(pack,indent=2,ensure_ascii=False)+'\n')
