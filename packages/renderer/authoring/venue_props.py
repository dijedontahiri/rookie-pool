"""Run in Blender 4.5 to derive metre-scale GLBs for the game, using Poly Haven's CC0 source glTFs."""
import bpy, hashlib, json, pathlib, shutil, struct, subprocess, sys, tempfile
from mathutils import Matrix, Vector
source_root=pathlib.Path(sys.argv[sys.argv.index('--')+1]);destination=pathlib.Path(sys.argv[-1]);destination.mkdir(exist_ok=True,parents=True)
registry=[]
for source,asset,limit in [('mid_century_lounge_chair','club-lounge-chair',4500),('sofa_02','club-settee',3200)]:
    origin=source_root/source
    with tempfile.TemporaryDirectory(dir=source_root,prefix='.prop-') as scratch:
        temp=pathlib.Path(scratch);g=json.loads((origin/(source+'.gltf')).read_text())
        # Enable the occlusion channel explicitly. Poly Haven provides a packed AO/roughness/metalness map.
        for material in g['materials']:
            material['occlusionTexture']={'index':material['pbrMetallicRoughness']['metallicRoughnessTexture']['index'],'strength':.82}
        (temp/'model.gltf').write_text(json.dumps(g))
        for buf in g['buffers']:shutil.copyfile(origin/buf['uri'],temp/buf['uri'])
        for img in g['images']:
            loc=img['uri'];target=temp/loc;target.parent.mkdir(parents=True,exist_ok=True)
            resolution=768 if '_diff_' in loc else 512
            quality='84' if '_diff_' in loc else '90'
            subprocess.run(['/usr/bin/sips','-z',str(resolution),str(resolution),'-s','format','jpeg','-s','formatOptions',quality,str(origin/loc),'--out',str(target)],stdout=subprocess.DEVNULL,check=True)
            # A luma/chroma mask lifts the charcoal leather toward olive without painting over
            # the stronger red-brown carved timber. Dielectric roughness rises slightly on the
            # lounge chair while its metallic swivel foot retains its scan response.
            chair_rough=asset=='club-lounge-chair' and '_arm_' in loc
            settee_color=asset=='club-settee' and '_diff_' in loc
            if chair_rough or settee_color:
                pixels=bytearray(subprocess.check_output(['ffmpeg','-v','error','-i',str(target),'-pix_fmt','rgb24','-f','rawvideo','-']))
                for i in range(0,len(pixels),3):
                    r,g,b=pixels[i:i+3]
                    if chair_rough:
                        pixels[i+1]=min(255,round(g+(255-g)*.17*(1-b/255)))
                    else:
                        luma=.30*r+.59*g+.11*b
                        neutral=max(0,min(1,(52-(max(r,g,b)-min(r,g,b)))/35))
                        lift=neutral*max(0,min(1,(150-luma)/85))
                        pixels[i:i+3]=bytes(min(255,round(c+v*lift)) for c,v in ((r,22),(g,28),(b,16)))
                subprocess.run(['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',str(resolution)+'x'+str(resolution),'-i','-','-frames:v','1','-q:v','3','-pix_fmt','yuvj444p',str(target)],input=bytes(pixels),check=True)
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(temp/'model.gltf'),import_pack_images=True)
        meshes=[o for o in bpy.context.scene.objects if o.type=='MESH'];bpy.context.view_layer.update()
        pts=[o.matrix_world@v.co for o in meshes for v in o.data.vertices]
        lo=Vector([min(p[i] for p in pts) for i in range(3)]);hi=Vector([max(p[i] for p in pts) for i in range(3)])
        center=Vector(((lo.x+hi.x)/2,(lo.y+hi.y)/2,lo.z));source_tri=sum(len(o.data.polygons) for o in meshes)
        for o in meshes:
            o.data.transform(Matrix.Translation(-center)@o.matrix_world);o.matrix_world=Matrix.Identity(4);o.parent=None
            bpy.context.view_layer.objects.active=o
            if source_tri>limit:
                modifier=o.modifiers.new('Background silhouette budget','DECIMATE');modifier.ratio=limit/source_tri
                bpy.ops.object.modifier_apply(modifier=modifier.name)
            o.name=asset+(' · cushion' if 'seat' in o.name.lower() else ' · frame' if len(meshes)>1 else '')
            o.data.name=o.name+' mesh'
        for m in bpy.data.materials:
            if m.users:m.name='Refinished worn leather and timber' if asset.endswith('chair') else 'Tufted leather, walnut and linen'
        bpy.ops.object.select_all(action='DESELECT')
        for o in meshes:o.select_set(True)
        out=destination/(asset+'.glb')
        bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',use_selection=True,export_yup=True,export_apply=True,export_image_format='AUTO',export_texcoords=True,export_normals=True,export_tangents=False,export_animations=False)
        raw=out.read_bytes();chunk=struct.unpack_from('<I',raw,12)[0];doc=json.loads(raw[20:20+chunk])
        assert all('uri' not in t and t.get('bufferView') is not None for t in doc['images'])
        for m in doc['materials']:
            assert 'normalTexture' in m and m['pbrMetallicRoughness'].get('baseColorTexture') and m['pbrMetallicRoughness'].get('metallicRoughnessTexture')
            m['occlusionTexture']={'index':m['pbrMetallicRoughness']['metallicRoughnessTexture']['index'],'strength':.82}
        doc['asset']['extras']={'source':'https://polyhaven.com/a/'+source,'license':'CC0-1.0','axis':'Y up. Seat faces +Z. Origin centered on floor.'}
        chunk_json=json.dumps(doc,separators=(',',':')).encode();chunk_json+=b' '*((-len(chunk_json))%4);binary=raw[20+chunk:]
        raw=struct.pack('<4sIIII',b'glTF',2,20+len(chunk_json)+len(binary),len(chunk_json),0x4E4F534A)+chunk_json+binary;out.write_bytes(raw)
        # Independently reimport the actual final container and check floor alignment and geometry cost.
        bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.gltf(filepath=str(out),import_pack_images=True)
        loaded=[o for o in bpy.context.scene.objects if o.type=='MESH'];points=[o.matrix_world@v.co for o in loaded for v in o.data.vertices]
        low=[min(p[i] for p in points) for i in range(3)];high=[max(p[i] for p in points) for i in range(3)]
        assert abs(low[2])<.002 and abs(high[0]+low[0])<.005 and abs(high[1]+low[1])<.005
        faces=sum(len(o.data.polygons) for o in loaded);assert faces<=limit+2
        source_meta=json.loads((origin/'source.json').read_text())
        record={**source_meta,'file':'assets/'+out.name,'sourceTriangles':source_tri,'triangles':faces,'meshPrimitives':len(doc['meshes']),
                'dimensionsMetres':{'widthX':round(high[0]-low[0],4),'heightY':round(high[2]-low[2],4),'depthZ':round(high[1]-low[1],4)},
                'origin':'Floor center','front':'+Z in glTF / Babylon right-handed','materials':[m['name'] for m in doc['materials']],
                'licenseCopy':'authoring/licenses/CC0-1.0.txt','processing':'Blender 4.5.14; metric floor-centering, 768px color, 512px tangent normal and AO/roughness/metalness; lounge chair decimated to 4,500 triangles; settee preserves original scanned topology. Neutral low-albedo settee leather is lifted toward olive-charcoal; chair dielectric roughness is raised, preserving the metallic foot.',
                'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'verifiedStandaloneReimport':True}
        registry.append(record);print('ROOKIE PROP',asset,faces,record['dimensionsMetres'],len(raw))
registry_path=pathlib.Path(__file__).parent/'venue-props.json';registry_path.write_text(json.dumps(registry,indent=2)+'\n')
