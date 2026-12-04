"""Assemble and re-open the editable source from the exported production geometry."""
import json
import math
import pathlib
import sys
import bpy
from mathutils import Vector, Matrix
from mathutils.kdtree import KDTree

action, folder, sport = sys.argv[sys.argv.index('--') + 1:]
folder = pathlib.Path(folder)
meta = json.loads((folder / 'profile.json').read_text())
asset = folder / ('Velvet-' + sport)
roles = {'room': 'RoomStatic', 'table': 'TableVisual', 'balls': 'BallVisuals', 'cue': 'CueVisual', 'references': 'TableCollisionDebug', 'cameras': 'Cameras', 'lights': 'Lighting'}

def canonical(values):
    x, h, z = values
    return Vector((x, -z, h))

def classify(o):
    if o.type == 'CAMERA': return 'cameras'
    if o.type == 'LIGHT': return 'lights'
    if o.name in roles.values(): return next(key for key, value in roles.items() if value == o.name)
    return o.get('category') or (classify(o.parent) if o.parent else 'room')

def camera_matrix(snapshot):
    flat = snapshot['worldMatrix']
    if isinstance(flat, dict): flat = [flat[str(i)] for i in range(16)]
    # Source matrix transforms camera axes into Y-up world space. Blender camera axes
    # are also +X right, +Y up, -Z forward. Change the world basis only.
    gltf = Matrix([[flat[c*4+r] for c in range(4)] for r in range(4)])
    return Matrix(((1,0,0,0),(0,0,-1,0),(0,1,0,0),(0,0,0,1))) @ gltf

def assemble():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = {'club':'ROOKIE Club','foundry':'Foundry Hall','arena':'Meridian Arena'}[meta.get('venue','club')] + ' · ' + sport.title()
    scene['venue']=meta.get('venue','club')
    bpy.ops.import_scene.gltf(filepath=str(asset.with_suffix('.glb')),import_pack_images=True)
    scene.unit_settings.system='METRIC'
    scene.unit_settings.length_unit='METERS'
    scene.unit_settings.scale_length=1.0
    for key in ('profileId','geometrySha256','profileSha256','widthM','lengthM','radiusM'): scene[key]=meta[key]
    collections={}
    for group in roles.values():
        collection=bpy.data.collections.new(group)
        scene.collection.children.link(collection);collections[group]=collection
    for o in list(scene.objects):
        role=classify(o);dest=collections[roles[role]]
        for c in list(o.users_collection): c.objects.unlink(o)
        dest.objects.link(o)
        if role=='references':
            o.empty_display_type='PLAIN_AXES';o.empty_display_size=.016; o.hide_select=True
        if o.type=='EMPTY' and role!='references': o.empty_display_size=.02
    collections['TableCollisionDebug'].hide_viewport=True
    collections['TableCollisionDebug'].hide_render=True
    scene.render.engine='CYCLES';scene.cycles.samples=32;scene.cycles.use_denoising=True
    scene.render.resolution_x=1440;scene.render.resolution_y=900;scene.render.resolution_percentage=100
    # Blender receives the portable metallic/roughness materials and direct lighting.
    # The game also uses two receiver-specific reflection probes; bind no approximate
    # probe to the physical materials. The neutral world is editable for look development.
    world=bpy.data.worlds.new('Studio fill');scene.world=world;world.use_nodes=True
    world.node_tree.nodes['Background'].inputs[0].default_value=(.29,.32,.35,1)
    world.node_tree.nodes['Background'].inputs[1].default_value=.46
    # Core glTF has no rectangular light. Reconstruct the game's actual mounts, widths,
    # directions and colors as editable Blender emitters. Power is authored for Cycles.
    for lamp in meta.get('areaLights',[]):
        light=bpy.data.lights.new(lamp['name']+' area','AREA');light.shape='RECTANGLE'
        light.size=lamp['width'];light.size_y=lamp['height'];light.color=lamp['color'];light.energy=lamp['intensity']*37
        o=bpy.data.objects.new(lamp['name']+' area',light);collections['Lighting'].objects.link(o)
        o.location=canonical(lamp['position']);o['runtimePosition']=list(o.location);o['runtimeIntensity']=lamp['intensity']
        # Real transport sees the metal housing. Put the emitting surface 1 mm below its opal face.
        glass=[v for glass in scene.objects if glass.get('sourcePart') in ('opal diffuser','opal match diffuser') for v in [glass.matrix_world@p.co for p in glass.data.vertices]]
        if lamp.get('axes'):
            o.rotation_euler=Matrix([canonical(axis) for axis in lamp['axes']]).transposed().to_euler()
        if 'diffuser' in lamp['name']:o.location.z=min(p.z for p in glass)-.001
    scene.frame_start=1;scene.frame_end=3
    for frame,snap in enumerate(meta['cameras'],1):
        obj=next(o for o in scene.objects if o.type=='CAMERA' and o.get('cameraPreset')==snap['name'])
        obj.name='QA.'+snap['name'];obj.matrix_world=camera_matrix(snap)
        cam=obj.data;cam.clip_start=snap['minZ'];cam.clip_end=snap['maxZ']
        cam.sensor_fit='VERTICAL'
        if snap['orthographic']:
            cam.type='ORTHO';cam.ortho_scale=snap['orthoHeight']
        else:
            cam.type='PERSP';cam.sensor_height=24;cam.lens=12/math.tan(snap['fovY']/2)
        marker=scene.timeline_markers.new(snap['name'].title(),frame=frame);marker.camera=obj
        if frame==1: scene.camera=obj
    # The runtime cuts the foreground long wall for overhead and broadcast in this landscape review.
    for o in scene.objects:
        if o.get('cutaway'):
            for frame,snap in enumerate(meta['cameras'],1):
                o.hide_render=o['cutaway'] in snap['hiddenCutaways'];o.keyframe_insert(data_path='hide_render',frame=frame)
    scene.frame_set(1)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                area.spaces.active.region_3d.view_perspective='CAMERA'
                area.spaces.active.overlay.show_overlays=False
                area.spaces.active.shading.color_type='MATERIAL'
    text=bpy.data.texts.new('ARTIST NOTES')
    text.write('ROOKIE27 / '+scene.name.upper()+'\n'+meta['profileId']+'\nMetres. Origin = playing surface centre. X across, +Y toward foot, Z above cloth.\nCamera markers 1 broadcast, 2 overhead, 3 cue.\nEnable TableCollisionDebug to inspect profile points.\nFixed QA JPEGs use the production Babylon lighting/probes.\nOriginal procedural material sources and regeneration steps are in packages/renderer/authoring.\n')
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(asset.with_suffix('.blend')),compress=True)
    print('ROOKIE saved',len(scene.objects),'editable objects')

def verify():
    scene=bpy.context.scene
    assert scene['profileId']==meta['profileId']
    assert all(bpy.data.collections.get(n) for n in roles.values())
    bpy.data.collections['TableCollisionDebug'].hide_viewport=False
    bpy.context.view_layer.update()
    actual_refs={o.name:o for o in scene.objects if o.get('kind') is not None and classify(o)=='references'}
    assert len(actual_refs)==len(meta['references']),(len(actual_refs),len(meta['references']))
    for ref in meta['references']:
        xyz=Vector(ref['canonical']);point=actual_refs[ref['name']].matrix_world.translation
        assert (point-xyz).length<1e-5,(ref['name'],xyz,point)
    rails=[o.matrix_world.translation for o in actual_refs.values() if o.get('kind')=='cushion-rail']
    across=max(p.x for p in rails)-min(p.x for p in rails);along=max(p.y for p in rails)-min(p.y for p in rails)
    assert abs(across-meta['widthM'])<1e-5 and abs(along-meta['lengthM'])<1e-5
    table=[o for o in scene.objects if o.type=='MESH' and classify(o)=='table']
    ball_names={f"ball {b['id']}" for b in meta['rack']}
    spheres=[o for o in scene.objects if o.type=='MESH' and o.get('sourcePart') in ball_names and classify(o)=='balls']
    assert len(spheres)==len(meta['rack']),(len(spheres),len(meta['rack']))
    measured=[o.name for o in scene.objects if o.name.endswith('measured cue')]
    assert measured==[sport+' measured cue'],measured
    expected_centres={b['id']:Vector((b['x'],b['y'],meta['radiusM'])) for b in meta['rack']}
    actual_centres={int(o['sourcePart'].split()[-1]):o.matrix_world.translation.copy() for o in spheres}
    assert actual_centres.keys()==expected_centres.keys()
    rack_error=max((actual_centres[i]-pos).length for i,pos in expected_centres.items())
    assert rack_error<.000001,('exported rack centre drift in metres',rack_error)
    # A triangular five-row pack has 30 adjacent pairs. Check physical GLB/Blend
    # translations as reopened, including the distinct snooker red setup.
    diameter=2*meta['radiusM']
    pairs=[(i,j) for i in range(1,16) for j in range(i+1,16)
           if (expected_centres[i]-expected_centres[j]).length<diameter*1.01]
    assert len(pairs)==30,len(pairs)
    gaps=[(actual_centres[i]-actual_centres[j]).length-diameter for i,j in pairs]
    expected_gap=0 if sport=='pool' else .00008
    assert max(abs(v-expected_gap) for v in gaps)<.000001,(sport,min(gaps),max(gaps))
    max_error=0
    for o in spheres:
        centre=o.matrix_world.translation
        for v in o.data.vertices:max_error=max(max_error,abs((o.matrix_world@v.co-centre).length-meta['radiusM']))
    assert max_error<.0001,max_error
    points=[o.matrix_world @ v.co for o in table for v in o.data.vertices]
    tree=KDTree(len(points))
    for i,p in enumerate(points):tree.insert(p,i)
    tree.balance()
    noses=[o.matrix_world.translation for o in actual_refs.values() if str(o.get('kind')).startswith('cushion-')]
    worst=max(tree.find(p)[2] for p in noses)
    assert worst<.001,('art nose does not match physical profile',worst)
    assert len(scene.timeline_markers)==3
    presets={c['name']:c for c in meta['cameras']}
    assert presets['overhead']['orthographic'] and not presets['cue']['orthographic'] and not presets['broadcast']['orthographic']
    assert presets['overhead']['position'][1]>4.9 and presets['cue']['position'][1]<.5
    for snap in meta['cameras']:
        o=bpy.data.objects['QA.'+snap['name']]
        position=(o.matrix_world.translation-canonical(snap['position'])).length
        assert position<.0001,(snap['name'],position)
        direction=(o.matrix_world.to_quaternion()@Vector((0,0,-1))).normalized()
        target=(canonical(snap['target'])-canonical(snap['position'])).normalized()
        assert direction.dot(target)>.9999,(snap['name'],direction,target)
    for surface in (('playing surface','fitted wool rug','herringbone parquet') if meta.get('venue','club')=='club' else ('playing surface','continuous playing floor')):
        o=next(o for o in scene.objects if o.get('sourcePart')==surface)
        normal=o.matrix_world.to_3x3().inverted().transposed()
        assert all((normal@face.normal).z>.999 for face in o.data.polygons),surface+' front winding'
    def centres(part):
        result=[]
        for obj in scene.objects:
            if obj.type!='MESH' or obj.get('sourcePart')!=part:continue
            pts=[obj.matrix_world@v.co for v in obj.data.vertices]
            result.append(Vector(tuple((min(p[i] for p in pts)+max(p[i] for p in pts))*.5 for i in (0,1))))
        return result
    contacts=centres('floor contact at table foot')
    shoe='loaded rubber pad beneath leveler' if sport=='pool' else 'turned cabinet leg'
    if contacts:
        covering=next(o for o in scene.objects if o.get('sourcePart')==('fitted wool rug' if meta.get('venue','club')=='club' else 'continuous playing floor'))
        floor_z=max((covering.matrix_world@v.co).z for v in covering.data.vertices)
        for obj in scene.objects:
            if obj.get('sourcePart')==shoe:
                base=min((obj.matrix_world@v.co).z for v in obj.data.vertices)
                assert abs(base-floor_z)<.0001,(shoe,base,floor_z)
    else:
        contacts=centres('table foot on wool')
        shoe='polished leveling foot' if sport=='pool' else 'turned cabinet leg'
    feet=centres(shoe)
    assert len(feet)==len(contacts)==(4 if sport=='pool' else 8),(len(feet),len(contacts))
    contact_alignment=max(min((f-c).length for c in contacts) for f in feet)
    assert contact_alignment<.0001,contact_alignment
    images=[img for img in bpy.data.images if img.source=='FILE' and img.users>0]
    assert images and all(img.packed_file is not None for img in images),[(i.name,bool(i.packed_file)) for i in images]
    report={'adjacentRackPairs':len(pairs),'rackCentreMaxErrorMicrons':rack_error*1e6,'adjacentRackGapMicrons':[min(gaps)*1e6,max(gaps)*1e6],'floorContactPatches':len(contacts),'maxFootContactCentreErrorMm':contact_alignment*1000,'blender':bpy.app.version_string,'objects':len(scene.objects),'editableTableParts':len(table),'materials':len(bpy.data.materials),'packedImageTextures':len(images),'profileReferences':len(actual_refs),
            'playingWidthM':across,'playingLengthM':along,'balls':len(spheres),'maxSphereRadialErrorMm':max_error*1000,'maxColliderNoseVertexDistanceMm':worst*1000,'fixedCameraPresets':[m.name for m in scene.timeline_markers],
            'glbBytes':asset.with_suffix('.glb').stat().st_size,'blendBytes':asset.with_suffix('.blend').stat().st_size,'independentBlendReopen':True}
    (folder/'validation.json').write_text(json.dumps(report,indent=2)+'\n')
    print('ROOKIE verified',json.dumps(report))
def bounce():
    scene=bpy.context.scene
    # The capture represents the room seen from the cloth, including its furniture and light fittings.
    # Use the live cue-view cutaway policy to re-enable the complete architecture and lamp housings.
    scene.frame_set(3)
    for group in ('BallVisuals','CueVisual','TableCollisionDebug'):bpy.data.collections[group].hide_render=True
    for obj in scene.objects:
        if obj.type=='MESH' and ('shadow' in obj.name.lower() or 'contact' in obj.name.lower() or 'floor occlusion' in obj.name.lower() or obj.get('sourcePart')=='table foot on wool'):obj.hide_render=True
        if obj.get('cutaway'):obj.animation_data_clear();obj.hide_render=False
    # The opal under-sides are camera-visible emitters in the capture. The physical area
    # emitters stay in place for the room's diffuse and indirect transport.
    for mat in bpy.data.materials:
        if ('opal' in mat.name.lower() or 'frosted linear luminaire' in mat.name.lower()) and mat.use_nodes:
            bs=next((n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED'),None)
            if bs:
                bs.inputs['Emission Color'].default_value=(.85,.93,1,1) if meta.get('venue')=='arena' else (1,.89,.72,1)
                bs.inputs['Emission Strength'].default_value=4.4
    cam=bpy.data.cameras.new('Diffuse light probe');ob=bpy.data.objects.new('Diffuse light probe',cam);scene.collection.objects.link(ob)
    ob.location=(.09,.04,.18);ob.rotation_euler=(math.pi/2,0,-math.pi/2);cam.type='PANO';cam.panorama_type='EQUIRECTANGULAR'
    # Unbinding a timeline marker reselects a prior QA camera in Blender. Assign the capture camera last.
    scene.timeline_markers.clear();scene.camera=ob
    bpy.context.view_layer.update();assert scene.camera==ob and scene.camera.data.type=='PANO'
    scene.render.engine='CYCLES';scene.cycles.samples=20;scene.cycles.use_denoising=True;scene.cycles.max_bounces=5
    scene.render.resolution_x=640;scene.render.resolution_y=320;scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='HDR';scene.render.image_settings.color_mode='RGB'
    for name,position in [('venue-bounce',(.09,.04,.18)),('gallery-bounce',(meta['widthM']/2+.97,.27,.56))]:
        ob.location=position
        scene.render.filepath=str(folder/(name+'.hdr'))
        bpy.ops.render.render(write_still=True)
        assert scene.camera==ob
        print('ROOKIE rendered room radiance',name,position,scene.render.filepath)
if action=='assemble':assemble()
elif action=='verify':verify()
elif action=='bounce':bounce()
else:raise ValueError('Unknown command')
