"""Render one studio plate of the two shipping prop GLBs for material and silhouette inspection."""
import bpy, math, pathlib, sys
from mathutils import Vector
source=pathlib.Path(sys.argv[-2]);output=sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
for name,x,turn in [('club-settee',-1.03,math.radians(8)),('club-lounge-chair',.98,math.radians(-16))]:
    bpy.ops.import_scene.gltf(filepath=str(source/(name+'.glb')))
    group=bpy.data.objects.new(name+' positioning',None);bpy.context.scene.collection.objects.link(group)
    for o in list(bpy.context.selected_objects):
        if not o.parent:o.parent=group
    group.location.x=x;group.rotation_euler.z=turn
bpy.ops.mesh.primitive_plane_add(size=200);floor=bpy.context.object;floor.name='Studio sweep'
m=bpy.data.materials.new('Graphite green studio');m.use_nodes=True;m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.084,.097,.079,1);m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value=.69;floor.data.materials.append(m)
scene=bpy.context.scene;world=bpy.data.worlds.new('Diffuse skylight');scene.world=world;world.use_nodes=True
world.node_tree.nodes['Background'].inputs['Color'].default_value=(.45,.50,.56,1);world.node_tree.nodes['Background'].inputs['Strength'].default_value=.36
def area(pos,target,size,power,color):
    light=bpy.data.lights.new('Photo softbox','AREA');light.energy=power;light.shape='DISK';light.size=size;light.color=color
    o=bpy.data.objects.new('Photo softbox',light);scene.collection.objects.link(o);o.location=pos;o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
area((-2,-2.9,3.4),(0,0,.35),3.2,500,(1,.91,.78));area((1.9,2.0,2.8),(0,0,.5),2.7,420,(.75,.87,1));area((2.9,-2,1.7),(0,0,.55),2,190,(1,.94,.84))
bpy.ops.object.camera_add(location=(2.25,-5.8,2.3));cam=bpy.context.object;cam.rotation_euler=(Vector((-.15,0,.49))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.lens=53;scene.camera=cam
scene.render.engine='CYCLES';scene.cycles.samples=12;scene.cycles.use_denoising=True;scene.render.resolution_x=1216;scene.render.resolution_y=720;scene.render.resolution_percentage=100
scene.render.image_settings.file_format='JPEG';scene.render.image_settings.quality=88;scene.render.filepath=output
bpy.ops.render.render(write_still=True)
