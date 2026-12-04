import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import '@babylonjs/core/Meshes/thinInstanceMesh'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Material } from '@babylonjs/core/Materials/material'
import type { Scene } from '@babylonjs/core/scene'
import { box, face, rolledSection, tube, world, type Point } from './geometry'
import {worksStand} from './spectator-seat'
import {finish} from './materials'

/** Section of a flip-up seat, through its rolled lip, dished cushion and curved back. */
function auditoriumChair(scene:Scene,cloth:Material,shell:Material,
  at:(u:number,d:number)=>Point,u:number,d:number,level:number){
  // The individual seat pan and sprung back have a real gap at the hinge. Each upholstery
  // ring follows a horizontal rounded rectangle whose centre can rake back as it rises.
  type Section=[number,number,number,number]
  const pile=.94+.045*Math.sin(u*19.7+level*33.2)
  const cushion=(name:string,material:Material,sections:Section[],back:boolean)=>{
    const positions:number[]=[],colors:number[]=[],indices:number[]=[],uvs:number[]=[]
    const corners=24
    for(const [row,[z,centre,halfW,halfD]] of sections.entries()){
      for(let j=0;j<corners;j++){
        const a=j*Math.PI*2/corners,cos=Math.cos(a),sin=Math.sin(a)
        const width=Math.sign(cos)*Math.abs(cos)**.48,depth=Math.sign(sin)*Math.abs(sin)**.52
        // The forward face curves around the shoulders. The rear veneer shares the same bend.
        const wing=back?.051*width*width:0
        const [x,y]=at(u+halfW*width,d+centre+halfD*depth+wing)
        const crown=row===sections.length-1?(1-width*width)*(back?.016:.008):0
        positions.push(x,level+z+crown,-y)
        uvs.push((u+halfW*width)*6.5,(z+centre+halfD*depth)*6.5)
        const height=row/(sections.length-1)
        const ao=pile*((back?.58:.55)+(back?.39:.40)*height+.025*depth)
        colors.push(ao,ao,ao,1)
        if(row){
          const i=row*corners+j,k=row*corners+(j+1)%corners
          indices.push(i-corners,k-corners,k,i-corners,k,i)
        }
      }
    }
    for(let j=1;j<corners-1;j++){
      indices.push(0,j+1,j)
      const first=(sections.length-1)*corners
      indices.push(first,first+j,first+j+1)
    }
    const normals:number[]=[];VertexData.ComputeNormals(positions,indices,normals)
    const [ax,ay]=at(u+1,d),[bx,by]=at(u,d),j=corners*3
    if(normals[j]*(ax-bx)-normals[j+2]*(ay-by)<0){
      for(let k=0;k<indices.length;k+=3)[indices[k],indices[k+2]]=[indices[k+2],indices[k]]
      VertexData.ComputeNormals(positions,indices,normals)
    }
    const data=new VertexData();Object.assign(data,{positions,indices,uvs,normals,colors})
    const mesh=new Mesh(name,scene);data.applyToMesh(mesh);mesh.material=material;mesh.isPickable=false
  }
  cushion('curved timber seat pan',shell,[[.337,.046,.165,.154],[.350,.045,.202,.192],[.370,.045,.202,.190]],false)
  cushion('upholstered tip-up seat',cloth,[[.360,.047,.187,.174],[.376,.048,.201,.190],[.399,.051,.199,.186],[.416,.054,.179,.171]],false)
  cushion('bent plywood seat back',shell,[[.431,-.163,.161,.016],[.460,-.169,.194,.020],[.716,-.230,.185,.020],[.750,-.236,.162,.015]],true)
  cushion('shaped back cushion',cloth,[[.445,-.140,.157,.026],[.476,-.143,.184,.038],
    [.520,-.148,.193,.047],[.565,-.160,.191,.039],[.657,-.189,.182,.030],
    [.690,-.196,.193,.041],[.715,-.202,.185,.034],[.736,-.204,.172,.027],[.744,-.206,.155,.019]],true)
}

type Place=(u:number,d:number)=>Point
type SeatMount=[u:number,d:number,elevation:number]

// A milled board has a real edge highlight and an unbroken strip of grain along its length.
function board(scene:Scene,name:string,material:Material,at:Place,half:number,depth:number,bottom:number,thickness:number){
  const r=Math.min(.013,depth/2.2)
  function outline(inset:number):Point[]{
    const pts:Point[]=[]
    for(const [sx,sy,quarter] of [[1,1,0],[-1,1,1],[-1,-1,2],[1,-1,3]]){
      for(let j=0;j<=3;j++){
        const a=quarter*Math.PI/2+j*Math.PI/6
        pts.push(at(sx*(half-r)+(r-inset)*Math.cos(a),sy*(depth-r)+(r-inset)*Math.sin(a)))
      }
    }
    return pts
  }
  const edge=outline(0),top=outline(.0028)
  rolledSection(scene,name+' edge',material,[{p:top,h:bottom},{p:edge,h:bottom+.0028},
    {p:edge,h:bottom+thickness-.0032},{p:top,h:bottom+thickness}],false,true)
  const [ax,ay]=at(1,0),[ox,oy]=at(0,0)
  face(scene,name+' face',material,top,bottom+thickness,[],([x,y])=>[(x-ox)*(ay-oy)-(y-oy)*(ax-ox),.29+(x-ox)*(ax-ox)+(y-oy)*(ay-oy)])
}

/** The retaining beam, pivot and independent bent side standard are visible from the aisle. */
export function auditoriumBank(scene:Scene,seats:SeatMount[],at:Place,cloth:Material,wood:Material,frame:Material,bronze:Material){
  if(!seats.length)return
  const first=scene.meshes.length
  auditoriumChair(scene,cloth,wood,(x,y)=>[x,y],0,0,0)
  box(scene,'floor plate',frame,.167,.215,.020,0,-.014,.011)
  tube(scene,'cast tip-up seat standard',frame,[[0,-.036,.016],[0,-.048,.164],[0,-.111,.295],[0,-.098,.341]],.035,8)
  box(scene,'support beneath seat pivot',frame,.385,.053,.052,0,-.099,.329)
  for(const sign of [-1,1]){
    const x=sign*.191
    tube(scene,'side bracket',frame,[[x,-.068,.328],[x,-.098,.403],[x,-.158,.447],[x,-.200,.655]],.015,8)
    const pivot=CreateCylinder('flanged hinge pin',{height:.018,diameter:.055,tessellation:14},scene)
    pivot.material=bronze;pivot.rotation.z=Math.PI/2;pivot.position.copyFrom(world(x+sign*.008,-.111,.390));pivot.isPickable=false
  }
  tube(scene,'arm support',frame,[[.205,-.108,.365],[.212,-.142,.427],[.212,-.117,.513],[.212,.077,.513]],.012,8)
  board(scene,'timber arm cap',wood,(along,across)=>[.212+across,-.018+along],.153,.022,.511,.029)
  // The cord sits in the upper seam of the back, with the same curve as the cushion below it.
  const piping=Array.from({length:19},(_,i):[number,number,number]=>{
    const angle=i*Math.PI/18,across=.175*Math.cos(angle)
    return [across,-.203+.032*Math.sin(angle)+.051*(across/.175)**2,.718+.004*Math.sin(angle)]
  })
  tube(scene,'back cushion piping',cloth,piping,.0027,5)
  const parts=scene.meshes.slice(first).filter((mesh):mesh is Mesh=>mesh instanceof Mesh)
  const groups=new Map<Material,Mesh[]>()
  for(const part of parts){
    const group=groups.get(part.material!)??[];group.push(part);groups.set(part.material!,group)
  }
  const [ox,oy]=at(0,0),[fx,fy]=at(0,1)
  const angle=Math.atan2(ox-fx,fy-oy)
  const matrices=new Float32Array(seats.length*16)
  for(const [index,[u,d,h]] of seats.entries()){
    const [x,y]=at(u,d),pose=Matrix.RotationY(angle)
    pose.setTranslationFromFloats(x,h,-y);pose.copyToArray(matrices,index*16)
  }
  for(const [material,group] of groups){
    if(group.some(m=>m.isVerticesDataPresent('color'))){
      for(const part of group){
        if(!part.isVerticesDataPresent('color'))part.setVerticesData('color',new Float32Array(part.getTotalVertices()*4).fill(1))
      }
    }
    const batch=Mesh.MergeMeshes(group,true,true)!
    batch.name='grandstand '+material.name;batch.isPickable=false
    batch.thinInstanceSetBuffer('matrix',matrices,16,true)
    batch.thinInstanceRefreshBoundingInfo(true)
  }
}

// The viewing bench shares its steel-and-timber landing with the seated camera.
// Access runs parallel to the wall so the cueing aisle retains its full width.
function worksLanding(scene:Scene,at:Place,floor:number,wood:Material,steel:Material,trim:Material){
  const {deckHeight,station}=worksStand
  const place=(u:number,d:number)=>at(station+u,d)
  const point=(u:number,d:number,h:number):[number,number,number]=>[...place(u,d),floor+h]
  const stock=(name:string,material:Material,u:number,d:number,h:number,along:number,across:number,thick:number)=>{
    const [x,y]=place(u,d)
    return box(scene,name,material,across,along,thick,x,y,floor+h)
  }
  const planks=8,rear=.47,front=1.66,pitch=(front-rear)/planks
  for(let i=0;i<planks;i++){
    const d=rear+pitch*(i+.5)
    board(scene,'observation landing board',wood,(x,y)=>place(x,d+y),1.03,(pitch-.004)/2,floor+deckHeight-.038,.038)
  }
  for(const d of [rear+.06,front-.06]){
    stock('landing edge channel',steel,0,d,deckHeight-.083,2.06,.055,.09)
    for(const u of [-.96,.96]){
      stock('rolled angle support',steel,u,d,(deckHeight-.129)/2,.052,.052,deckHeight-.129)
      stock('landing anchor shoe',steel,u,d,.009,.11,.11,.018)
    }
    tube(scene,'landing diagonal brace',steel,[point(-.95,d,.052),point(.95,d,deckHeight-.092)],.014,6)
  }
  for(const u of [-.98,0,.98])stock('floor-board joist',steel,u,(front+rear)/2,deckHeight-.060,.038,front-rear-.08,.041)
  const rise=deckHeight/4,going=.271,stairWidth=.81,stairMid=front-stairWidth/2
  for(let i=1;i<4;i++){
    const u=-1.03-(3.5-i)*going,h=rise*i
    board(scene,'works stair tread',wood,(across,along)=>place(u+along,stairMid+across),stairWidth/2,going/2-.002,floor+h-.035,.035)
    stock('ribbed tread nosing',steel,u-going/2+.013,stairMid,h+.001,.028,stairWidth-.012,.004)
  }
  for(const d of [stairMid-stairWidth/2+.024,front-.024]){
    tube(scene,'welded stair stringer',steel,[point(-1.03-3*going,d,.031),point(-1.00,d,deckHeight-.08)],.032,4)
  }
  // A glass balustrade leaves the sightline to the cushion open. Each pane slots
  // into its own pair of deck shoes. Only the stair and the closed end have a steel handrail.
  const guard=.91,edge=front-.065
  const glass=finish(scene,'laminated observation glass','#bfdbd3',.15)
  glass.alpha=.047;glass.environmentIntensity=.31;glass.directIntensity=.43
  for(const mid of [-.51,.51]){
    stock('toughened viewing pane',glass,mid,edge,deckHeight+guard/2+.014,1.012,.011,guard)
    for(const u of [mid-.32,mid+.32]){
      stock('balustrade floor shoe',steel,u,edge,deckHeight+.039,.103,.057,.078)
      stock('clamping cover',trim,u,edge+.030,deckHeight+.043,.084,.005,.052)
    }
  }
  tube(scene,'observation rail at closed end',steel,[point(.975,edge,deckHeight),
    point(.975,edge,deckHeight+guard-.026),point(.975,edge-.026,deckHeight+guard),
    point(.975,rear+.07,deckHeight+guard),point(.975,rear+.047,deckHeight+guard-.026),
    point(.975,rear+.047,deckHeight)],.021,10)
  const inside=stairMid-stairWidth/2+.025
  tube(scene,'stair rail at wall',steel,[point(-1.03-2.7*going,inside,rise),point(-1.03-2.7*going,inside,rise+guard-.035),
    point(-1.03-2.6*going,inside,rise+guard),point(-1.03,inside,deckHeight+guard),
    point(-.97,inside,deckHeight+guard),point(-.97,inside,deckHeight)],.02,9)
  stock('landing front threshold',trim,0,front-.008,deckHeight-.023,2.05,.011,.047)
}

export function foundryBench(scene:Scene,wall:Place,roomFloor:number,wood:Material,frame:Material,metal:Material){
  worksLanding(scene,wall,roomFloor,wood,frame,metal)
  const floor=roomFloor+worksStand.deckHeight,centre=worksStand.station
  const at=(u:number,d:number)=>wall(u,worksStand.wallInset-.66+d)
  const v=(u:number,d:number,h:number):[number,number,number]=>[...at(centre+u,d),floor+h]
  const slat=(u:number,d:number)=>(x:number,y:number):Point=>at(centre+u+x,d+y)
  for(let i=0;i<5;i++)board(scene,'oiled works bench slat',wood,slat(0,.486+i*.087),.845,.0405,floor+.408,.031)
  for(const side of [-1,1]){
    const u=side*.618
    for(const d of [.505,.799]){
      const [x,y]=at(centre+u,d)
      box(scene,'steel bench shoe',frame,.102,.110,.018,x,y,floor+.009)
      for(const off of [-.03,.03]){
        const bolt=CreateCylinder('anchor bolt',{height:.007,diameter:.014,tessellation:6},scene)
        bolt.material=metal;bolt.position.copyFrom(world(...at(centre+u+off,d),floor+.020));bolt.isPickable=false
      }
    }
    tube(scene,'folded bench leg',frame,[v(u,.505,.023),v(u,.525,.384),v(u,.552,.406),v(u,.771,.406),v(u,.790,.383),v(u,.799,.023)],.018,8)
    tube(scene,'raked back upright',frame,[v(u,.529,.357),v(u,.472,.442),v(u,.389,.827)],.017,8)
  }
  for(const [d,h] of [[.52,.166],[.808,.381]])tube(scene,'bench cross stretcher',frame,[v(-.618,d,h),v(.618,d,h)],.012,8)
  for(let i=0;i<3;i++){
    const d=.468-.021*i,h=.563+.102*i
    const [x,y]=at(centre,d)
    const plank=box(scene,'solid backrest board',wood,.039,1.69,.085,x,y,floor+h)
    plank.rotation.z=-.198
    for(const side of [-1,1]){
      const p=v(side*.618,d+.022,h)
      tube(scene,'backrest carriage head',metal,[[p[0]-.002,p[1],p[2]],[p[0]+.003,p[1],p[2]]],.007,10)
    }
  }
}

export function televisionCamera(
  scene: Scene,
  x: number,
  y: number,
  floor: number,
  black: Material,
  steel: Material,
  glass: Material,
) {
  const length = Math.hypot(x, y),
    fx = -x / length,
    fy = -y / length
  function p(u: number, d: number, h: number): [number, number, number] {
    return [x + u * fy + d * fx, y - u * fx + d * fy, floor + h]
  }
  function block(
    name: string,
    mat: Material,
    u: number,
    d: number,
    z: number,
    w: number,
    l: number,
    h: number,
  ) {
    const [px, py, pz] = p(u, d, z),
      m = box(scene, name, mat, w, l, h, px, py, pz)
    m.rotation.y = -Math.atan2(fx, fy)
    return m
  }
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + 0.2,
      dx = Math.cos(a),
      dy = Math.sin(a)
    tube(
      scene,
      'camera tripod upper leg',
      black,
      [p(dx * 0.055, dy * 0.055, 1.25), p(dx * 0.285, dy * 0.285, 0.48)],
      0.021,
      8,
    )
    tube(
      scene,
      'camera tripod lower leg',
      steel,
      [p(dx * 0.28, dy * 0.28, 0.5), p(dx * 0.41, dy * 0.41, 0.045)],
      0.013,
      8,
    )
    tube(scene, 'tripod spreader', black, [p(0, 0, 0.29), p(dx * 0.34, dy * 0.34, 0.32)], 0.01, 6)
    block('rubber tripod shoe', black, dx * 0.41, dy * 0.41, 0.029, 0.07, 0.07, 0.042)
  }
  block('fluid pan head', steel, 0, 0, 1.258, 0.125, 0.142, 0.085)
  block('broadcast camera body', black, 0, -0.013, 1.406, 0.197, 0.322, 0.207)
  block('camera shoulder battery', black, 0, -0.22, 1.398, 0.161, 0.104, 0.168)
  block('flip-out viewfinder', steel, 0.148, -0.073, 1.565, 0.107, 0.078, 0.074)
  tube(
    scene,
    'top carry handle',
    steel,
    [p(0, -0.115, 1.512), p(0, -0.115, 1.572), p(0, 0.087, 1.572), p(0, 0.087, 1.512)],
    0.011,
    8,
  )
  tube(scene, 'pan handle', black, [p(0.085, -0.04, 1.25), p(0.13, -0.32, 1.12)], 0.013, 8)
  for (const [d, radius, depth, mat] of [
    [0.205, 0.078, 0.128, black],
    [0.263, 0.082, 0.027, steel],
    [0.301, 0.093, 0.06, black],
    [0.333, 0.079, 0.004, glass],
  ] as const) {
    const m = CreateCylinder(
      'zoom lens and front element',
      { height: depth, diameter: radius * 2, tessellation: 28 },
      scene,
    )
    m.material = mat
    m.position = world(...p(0, d, 1.41))
    m.rotationQuaternion = new Quaternion()
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), new Vector3(fx, 0, -fy), m.rotationQuaternion)
    m.isPickable = false
  }
}
