import {Texture} from '@babylonjs/core/Materials/Textures/texture'
import {yardGantry} from './terrace'
import {diffuserGlare,stageDisplay,tournamentEnd} from './theatre'
import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder'
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import {VertexData} from '@babylonjs/core/Meshes/mesh.vertexData'
import { roomBounds, type VenueId } from '../../domain/club-room'
import { box, face, roundedRect, tube, world, type Point } from './geometry'
import { finish, painted, shadow } from './materials'
import { surfaceResponse, tiledMap } from './surfaces'
import { auditoriumBank, foundryBench, televisionCamera } from './hall-fittings'
import { ambientBounce, floorUV, receiveBounce } from './bounce'
import { counterCase } from './club-counter'
import {drawWorldMark} from './world-mark'

type Hall = Exclude<VenueId, 'club'>
type Wall = 'gallery' | 'front' | 'head' | 'foot'
type V3 = [number, number, number]
function stageDrape(scene:Scene,material:Material,at:(u:number,d:number)=>Point,from:number,to:number,lower:number,upper:number){
  const mesh=new Mesh('pleated velvet stage drape',scene)
  const positions:number[]=[],uvs:number[]=[],indices:number[]=[],colors:number[]=[]
  const columns=144,rows=12
  for(let r=0;r<=rows;r++)for(let i=0;i<=columns;i++){
    const t=i/columns,v=r/rows,u=from+(to-from)*t
    const hem=1-v
    const phase=t*Math.PI*31+.91*Math.sin(5.7*Math.PI*t)+.39*Math.sin(13.3*Math.PI*t)+hem*.83*Math.sin(12.5*t+v)
    const fold=(.5+.5*Math.cos(phase))**.73
    const weight=hem**2
    const [x,y]=at(u,.167+(.087+.060*weight)*fold+.018*weight*Math.sin(phase*2+.4))
    const height=lower+(upper-lower)*v+weight*(.037*Math.cos(phase)-.018*Math.sin(t*17))
    positions.push(x,height,-y);uvs.push(u/.44,height/.44)
    // The practical footlights illuminate a wider fan as the beam climbs the drape.
    const beam=Math.exp(-((t-.35)**2)/(.012+.028*v))+Math.exp(-((t-.81)**2)/(.011+.023*v))
    const wash=(.07+.66*beam)*Math.exp(-1.65*v)*(.20+.80*fold**1.5)
    const occlusion=.25+.45*fold**.65;
    colors.push(Math.min(1,occlusion*.68+wash*.58),Math.min(1,occlusion*.83+wash*.56),Math.min(1,occlusion+wash*.54),1)
    if(r&&i){const b=r*(columns+1)+i;indices.push(b-columns-2,b-1,b,b-columns-2,b,b-columns-1)}
  }
  const normals:number[]=[];VertexData.ComputeNormals(positions,indices,normals)
  const data=new VertexData();Object.assign(data,{positions,indices,normals,uvs,colors});data.applyToMesh(mesh)
  mesh.material=material;mesh.isPickable=false
}
const walls: Wall[] = ['gallery', 'front', 'head', 'foot']
const scans = {
  brick: [
    new URL('../assets/foundry-brick-color.webp', import.meta.url).href,
    new URL('../assets/foundry-brick-normal.webp', import.meta.url).href,
    new URL('../assets/foundry-brick-orm.webp', import.meta.url).href,
  ],
  slab: [
    new URL('../assets/foundry-slab-color.webp', import.meta.url).href,
    new URL('../assets/foundry-slab-normal.webp', import.meta.url).href,
    new URL('../assets/foundry-slab-orm.webp', import.meta.url).href,
  ],
  wool: [
    new URL('../assets/arena-wool-color.webp', import.meta.url).href,
    new URL('../assets/arena-wool-normal.webp', import.meta.url).href,
    new URL('../assets/arena-wool-orm.webp', import.meta.url).href,
  ],
}
function scanned(scene: Scene, key: keyof typeof scans, name: string, tint: string, depth: number) {
  const m = finish(scene, name, tint, 0.97),
    [color, normal, orm] = scans[key]
  m.albedoTexture = tiledMap(scene, color)
  surfaceResponse(scene, m, orm, normal, depth)
  return m
}
function luminous(scene: Scene, name: string, hex: string, level = 1) {
  const m = new StandardMaterial(name, scene)
  m.disableLighting = true
  m.emissiveColor = Color3.FromHexString(hex).scale(level)
  m.backFaceCulling = false
  return m
}
function letterpress(
  scene: Scene,
  name: string,
  line: string,
  sub: string,
  ground: string,
  ink: string,
  lit = false,
) {
  const inkMap = painted(scene, name + ' artwork', 1024, 256, (c) => {
    c.fillStyle = ground
    c.fillRect(0, 0, 1024, 256)
    c.fillStyle = ink
    if(line==='ROOKIE27'){
      drawWorldMark(c,512,128,708,ink,'#d2c58c')
      return
    }
    c.fillRect(45, 47, 6, 162)
    c.textAlign = 'left'
    c.textBaseline = 'middle'
    c.font = '700 99px "Instrument Sans", Arial'
    c.fillText(line, 79, 102, 890)
    c.font = '600 32px "Instrument Sans", Arial'
    c.fillText(sub, 84, 187, 875)
  })
  const m = finish(scene, name, '#ffffff', 0.5, 0)
  m.albedoTexture = inkMap
  if (lit) {
    m.emissiveTexture = inkMap
    m.emissiveColor = Color3.White().scale(0.36)
  }
  return m
}
function baysBetween(a: number, b: number, limit: number) {
  const count = Math.max(1, Math.round((b - a) / limit)),
    pitch = (b - a) / count
  return Array.from({ length: count }, (_, i) => a + (i + 0.5) * pitch)
}

/** Room meshes use canonical metres. UVs continue across the piers, lintels and recessed reveals. */
export function buildMatchHall(scene: Scene, w: number, l: number, venue: Hall, snooker: boolean) {
  const first = scene.meshes.length,
    { width: rw, length: rl, floor, ceiling } = roomBounds(w, l, venue)
  const arena = venue === 'arena'
  const black = finish(scene, 'graphite powder coated steel', '#242c31', 0.37, 0.55)
  const metal = finish(
    scene,
    arena ? 'anodised truss aluminium' : 'worn blue mill steel',
    arena ? '#9ca8b1' : '#4b6261',
    0.38,
    arena ? 0.74 : 0.53,
  )
  const trim = finish(scene, 'satin fasteners', '#a3a6a1', 0.34, 0.63)
  const boxLight = luminous(scene, 'frosted linear luminaire', arena ? '#e1f1ff' : '#ffedcb', 1.05)
  const accent = luminous(
    scene,
    arena ? 'arena aisle light' : 'brass utility lamps',
    arena ? '#b3cbfc' : '#f9c385',
    0.88,
  )
  const casting = finish(scene, 'cast housing', '#353b3c', 0.56, 0.43)
  const velvet=arena?finish(scene,'midnight wool stage drape','#252635',.98):null
  if(velvet){
    velvet.metallicF0Factor=.08;velvet.directIntensity=.59;velvet.environmentIntensity=.46
    velvet.bumpTexture=tiledMap(scene,scans.wool[1],true);velvet.bumpTexture.level=.22
    velvet.sheen.isEnabled=true;velvet.sheen.color=Color3.FromHexString('#737f91').toLinearSpace();velvet.sheen.intensity=.16
  }
  const mediaWall=arena?stageDisplay(scene):null,glare=arena?diffuserGlare(scene):null
  const wallMat = arena
    ? finish(scene, 'charcoal acoustic wall', '#202230', 0.95)
    : scanned(scene, 'brick', 'weathered factory facebrick', '#dbc3b3', 0.63)
  const floorMat = arena
    ? scanned(scene, 'wool', snooker?'indigo arena carpet':'claret arena carpet', snooker?'#575679':'#8d4c51', 0.31)
    : scanned(scene, 'slab', 'burnished concrete floor', '#d2cfc2', 0.48)
  floorMat.metallicF0Factor = arena ? 0.29 : 0.83
  const metre = arena ? 2.4 : 3.0
  if(arena){
    floorMat.albedoTexture=tiledMap(scene,new URL('../assets/tournament-pile.webp',import.meta.url).href)
    for(const map of [floorMat.bumpTexture,floorMat.metallicTexture]){
      if(map instanceof Texture){map.uScale=metre/.274;map.vScale=metre/.274}
    }
  }
  const playingFloor = face(
    scene,
    'continuous playing floor',
    floorMat,
    [
      [-rw - 0.15, -rl - 0.15],
      [rw + 0.15, -rl - 0.15],
      [rw + 0.15, rl + 0.15],
      [-rw - 0.15, rl + 0.15],
    ],
    floor,
    [],
    ([x, y]) => [x / metre, y / metre],
  )
  receiveBounce(floorMat, ambientBounce(scene, snooker, 'floor', venue))
  floorUV(playingFloor, 2 * rw + 0.3, 2 * rl + 0.3)
  if(arena){
    const binding=finish(scene,'championship carpet inlay','#b2a182',.97)
    for(const [outside,stripe] of [[0,.019],[.064,.007]]){
      const x=w+1.09-outside,y=l+.94-outside
      face(scene,'woven court perimeter',binding,roundedRect(x,y,.24),floor+.002,
        [roundedRect(x-stripe,y-stripe,.24-stripe)])
    }
  }else{
    const ochre=finish(scene,'worn ochre bay markings','#ae8c4c',.97)
    for(const end of [-1,1])for(const side of [-1,1]){
      const x=side*(w+1.1),y=end*(l+.88)
      box(scene,'painted machine bay corner',ochre,.40,.024,.001,x-side*.188,y,floor+.003)
      box(scene,'painted machine bay return',ochre,.024,.28,.001,x,y-end*.152,floor+.003)
    }
  }
  const contact = shadow(scene, 'cabinet cast contact', arena ? 0.4 : 0.33, true),
    a = w + 0.49,
    b = l + 0.44
  face(
    scene,
    'slate base contact patch',
    contact,
    [
      [-a, -b],
      [a, -b],
      [a, b],
      [-a, b],
    ],
    floor + 0.001,
    [],
    ([x, y]) => [0.5 + x / (2 * a), 0.5 + y / (2 * b)],
  )
  const sign = arena
    ? letterpress(
        scene,
        'arena illuminated fascia',
        'MERIDIAN',
        'SNOOKER  /  POOL',
        '#202f46',
        '#e1eff2',
        true,
      )
    : letterpress(
        scene,
        'foundry enamel nameplate',
        'FOUNDRY HALL',
        'MACHINE  WORKS',
        '#263f40',
        '#f0d9ad',
      )
  const fascia = finish(scene,'acoustic barrier textile','#576779',.92)
  if(arena){
    const weave=tiledMap(scene,new URL('../assets/worsted-wool.webp',import.meta.url).href)
    weave.uScale=7;weave.vScale=2;fascia.albedoTexture=weave
    surfaceResponse(scene,fascia,scans.wool[2],scans.wool[1],.23)
    fascia.metallicF0Factor=.17
  }
  const house = letterpress(
    scene,
    'house event fascia',
    'ROOKIE27',
    'CUE  SPORTS',
    '#26323b',
    '#c9e3e7',
    arena,
  )
  const brickTone = arena ? undefined : scanned(scene, 'slab', 'precast column plinth', '#888881', 0.39)
  const seat = arena ? finish(scene,'upholstered arena seating','#586b83',.91) : null
  if (seat) {
    seat.albedoTexture=tiledMap(scene,new URL('../assets/worsted-wool.webp',import.meta.url).href)
    surfaceResponse(scene,seat,scans.wool[2],scans.wool[1],.29)
    seat.backFaceCulling = false
    seat.sheen.isEnabled = true
    seat.directIntensity=.90;seat.environmentIntensity=.68;seat.metallicF0Factor=.23
    seat.sheen.intensity = 0.13
    seat.sheen.color = Color3.FromHexString('#7386a2').toLinearSpace()
  }
  const seatWood=finish(scene,arena?'moulded walnut chair shells':'oiled works bench timber',arena?'#c6b59d':'#cebe9d',.54)
  seatWood.albedoTexture=tiledMap(scene,new URL('../assets/tournament-wood-color.webp',import.meta.url).href)
  surfaceResponse(scene,seatWood,new URL('../assets/tournament-wood-orm.webp',import.meta.url).href,new URL('../assets/tournament-wood-normal.webp',import.meta.url).href,.19)
  const tunnel=arena?finish(scene,'blackened oak entrance doors','#323131',.83):null
  if(tunnel){
    tunnel.albedoTexture=tiledMap(scene,new URL('../assets/walnut-veneer-color.webp',import.meta.url).href)
    tunnel.albedoColor=Color3.FromHexString('#89694f').toLinearSpace()
    tunnel.metallicF0Factor=.24
  }
  const lining=arena?finish(scene,'black wool crossover masking','#101321',.98):null
  const anodised=arena?finish(scene,'dark anodised entrance rail','#353c47',.46,.18):null
  if(lining){lining.metallicF0Factor=.10;lining.environmentIntensity=.11;lining.directIntensity=.46}
  if(anodised){anodised.metallicF0Factor=.26;anodised.environmentIntensity=.30}
  const threshold=arena?luminous(scene,'hooded stair practical','#ffc68c',.91):null
  const doorFace=arena?finish(scene,'smoked oak crossover doors','#514941',.70):null
  if(doorFace){doorFace.albedoTexture=tunnel!.albedoTexture;doorFace.directIntensity=.46;doorFace.environmentIntensity=.39}
  const doorGlass=arena?finish(scene,'backstage wired vision glass','#535954',.42,.10):null
  if(doorGlass){doorGlass.emissiveColor=Color3.FromHexString('#414338').toLinearSpace();doorGlass.directIntensity=.41}
  const bronzed=arena?finish(scene,'patinated theatre bronze','#ac8b64',.36,.67):null
  const tread = arena ? finish(scene, 'non-slip grandstand decking', '#3b4551', 0.84) : null
  const pale = arena ? finish(scene, 'brushed aisle nosing', '#685c48', 0.66) : null
  const glass = arena ? null : finish(scene, 'milled wire glass', '#c5d5d8', 0.29)
  if (glass) {
    glass.alpha = 0.13
    glass.backFaceCulling = false
    glass.metallicF0Factor = 0.63
  }
  function group(start: number, wall: Wall | 'roof') {
    const cut = wall === 'front' ? 'x' : wall === 'head' ? 'z' : wall === 'roof' ? 'ceiling' : undefined
    if (cut)
      for (const mesh of scene.meshes.slice(start)) mesh.metadata = { ...mesh.metadata, cutaway: cut }
  }
  for (const wall of walls) {
    const start = scene.meshes.length,
      long = wall === 'gallery' || wall === 'front'
    const signum = wall === 'gallery' || wall === 'head' ? -1 : 1,
      extent = long ? rl : rw
    const at = (u: number, d: number): Point => (long ? [signum * (rw - d), u] : [u, signum * (rl - d)])
    function beam(
      name: string,
      mat: Material,
      u: number,
      d: number,
      h: number,
      width: number,
      depth: number,
      height: number,
    ) {
      const [x, y] = at(u, d)
      const m = box(scene, name, mat, long ? depth : width, long ? width : depth, height, x, y, h)
      if ((mat === wallMat && !arena) || mat === brickTone) {
        const pos = m.getVerticesData(VertexBuffer.PositionKind)!,
          norm = m.getVerticesData(VertexBuffer.NormalKind)!,
          uv = []
        for (let i = 0; i < pos.length; i += 3) {
          const wx = x + pos[i],
            wy = y - pos[i + 2],
            z = h + pos[i + 1]
          const tile = mat === brickTone ? 3 : 1.5
          uv.push(
            (Math.abs(norm[i]) > 0.7 ? wy : wx) / tile,
            (Math.abs(norm[i + 1]) > 0.7 ? wy : z) / tile,
          )
        }
        m.setVerticesData(VertexBuffer.UVKind, uv)
      }
      return m
    }
    function rod(name: string, mat: Material, points: V3[], radius: number) {
      tube(
        scene,
        name,
        mat,
        points.map(([u, d, h]) => [...at(u, d), h]),
        radius,
        8,
      )
    }
    function plaque(mat: Material, u: number, d: number, h: number, width: number, height: number) {
      const m = CreatePlane(mat.name + ' lettering', { width, height }, scene)
      const [x, y] = at(u, d)
      m.position = world(x, y, h)
      m.rotation.y = long ? (signum < 0 ? Math.PI / 2 : -Math.PI / 2) : signum < 0 ? Math.PI : 0
      m.material = mat
      m.isPickable = false
    }
    if (!arena) {
      const sill = 0.65,
        head = 2.43
      const divisions = long ? 4 : 3,
        span = (2 * extent) / divisions
      beam('brick dwarf wall', wallMat, 0, 0, (floor + sill) / 2, 2 * extent + 0.16, 0.24, sill - floor)
      beam(
        'brick wall above lights',
        wallMat,
        0,
        0,
        (ceiling + head) / 2,
        2 * extent + 0.16,
        0.24,
        ceiling - head + 0.08,
      )
      for (let i = 0; i < divisions; i++) {
        const mid = -extent + (i + 0.5) * span,
          ww = span - 0.39
        if (i === 0)
          beam('brick end pier', wallMat, -extent, 0, (sill + head) / 2, 0.4, 0.25, head - sill)
        beam('brick window pier', wallMat, mid + span / 2, 0, (sill + head) / 2, 0.4, 0.25, head - sill)
        beam('carved stone sill', brickTone!, mid, 0.07, sill - 0.018, ww + 0.23, 0.35, 0.11)
        beam('rusted angle lintel', metal, mid, 0.116, head, ww + 0.28, 0.06, 0.074)
        beam('wire window pane', glass!, mid, -0.032, (sill + head) / 2, ww, 0.011, head - sill)
        for (const u of [-0.5, -0.25, 0, 0.25, 0.5])
          beam(
            'steel glazing mullion',
            black,
            mid + u * ww,
            -0.014,
            (sill + head) / 2,
            0.025,
            0.056,
            head - sill,
          )
        for (const t of [0, 0.34, 0.68, 1])
          beam('steel glazing transom', black, mid, -0.007, sill + t * (head - sill), ww, 0.055, 0.023)
        const pier = mid + span / 2
        beam(
          'structural I column web',
          metal,
          pier,
          0.2,
          (floor + ceiling) / 2,
          0.046,
          0.16,
          ceiling - floor,
        )
        for (const z of [0.13, 0.28])
          beam(
            'structural I column flange',
            metal,
            pier,
            z,
            (floor + ceiling) / 2,
            0.17,
            0.022,
            ceiling - floor,
          )
        beam('column base plate', black, pier, 0.2, floor + 0.025, 0.29, 0.32, 0.048)
        for (const delta of [-0.109, 0.109])
          beam('anchor nut', trim, pier + delta, 0.3, floor + 0.06, 0.03, 0.03, 0.024)
      }
      beam('cast iron wall kickplate', casting, 0, 0.133, floor + 0.088, 2 * extent, 0.038, 0.17)
      for (const h of [0.548, 0.586])
        rod(
          'galvanised conduit',
          trim,
          [
            [-extent, 0.15, h],
            [extent, 0.15, h],
          ],
          0.011,
        )
      if (wall === 'gallery' || wall === 'foot') {
        const u = wall === 'gallery' ? -span/2 : 0
        beam('enamel sign bevel', black, u, 0.175, 0.13, 1.53, 0.05, 0.438)
        plaque(sign, u, 0.202, 0.13, 1.48, 0.4)
      }
      if(wall==='front')foundryBench(scene,at,floor,seatWood,metal,trim)
      if (wall === 'gallery') counterCase(scene, -rw + 0.18, metal, trim, rl/4)
      if (wall === 'gallery' || wall === 'foot') {
        const centre = wall === 'gallery' ? 0.15 : -1.25
        for (const h of [floor + 0.18, floor + 0.56])
          rod(
            'heating manifold',
            casting,
            [
              [centre - 0.72, 0.23, h],
              [centre + 0.72, 0.23, h],
            ],
            0.03,
          )
        for (let j = 0; j < 23; j++) {
          const u = centre - 0.66 + j * 0.06
          rod(
            'cast radiator column',
            metal,
            [
              [u, 0.24, floor + 0.16],
              [u, 0.3, floor + 0.19],
              [u, 0.3, floor + 0.55],
              [u, 0.24, floor + 0.59],
            ],
            0.021,
          )
        }
        for (const u of [centre - 0.48, centre + 0.48])
          beam('radiator foot', black, u, 0.28, floor + 0.08, 0.093, 0.13, 0.16)
        rod(
          'radiator valve return',
          trim,
          [
            [centre + 0.69, 0.23, floor + 0.18],
            [centre + 0.79, 0.23, floor + 0.18],
            [centre + 0.79, 0.23, floor],
          ],
          0.014,
        )
      }
    } else {
      const barrier = 2.52
      if(long)beam('acoustic shell',wallMat,0,-.04,(floor+ceiling)/2,2*extent+.12,.17,ceiling-floor)
      else{
        const span=extent-.96,header=floor+2.99
        for(const side of [-1,1])beam('end gallery shell',wallMat,side*(.96+span/2),-.04,(floor+ceiling)/2,span+.02,.17,ceiling-floor)
        beam('walk-on opening header',wallMat,0,-.04,(header+ceiling)/2,1.94,.17,ceiling-header)
      }
      for (const u of baysBetween(-extent, extent, 0.39)) {
        if(!long&&Math.abs(u)<1.04)continue
        beam('faceted acoustic baffle', wallMat, u, 0.07, 2.67, 0.29, 0.145, 2.58)
        beam('baffle return', black, u - 0.145, 0.126, 2.67, 0.016, 0.075, 2.58)
      }
      if(!long&&velvet){
        for(const side of [-1,1]){
          const edge=extent-.25
          stageDrape(scene,velvet,at,side<0?-edge:1.00,side<0?-1.00:edge,.36,ceiling-.67)
        }
        tournamentEnd(scene,at,beam,extent,floor,lining!,anodised!,mediaWall!,boxLight,glare!,doorFace!,doorGlass!,threshold!)
      }
      const bays = baysBetween(-extent + 0.48, extent - 0.48, 2.02),
        pitch = (2 * extent - 0.96) / bays.length
      for (const [i, u] of bays.entries()) {
        beam('barrier plinth', black, u, barrier, floor + 0.33, pitch - 0.026, 0.145, 0.66)
        beam('barrier cap extrusion', anodised!, u, barrier, floor + 0.663, pitch - 0.018, 0.148, 0.027)
        rod('rounded aluminium handrail edge',trim,[[u-pitch/2+.010,barrier+.064,floor+.672],[u+pitch/2-.010,barrier+.064,floor+.672]],.012)
        for(const edge of [-1,1]){
          const anchor=u+edge*(pitch/2-.059)
          rod('panel corner fixing',trim,[[anchor,barrier+.078,floor+.597],[anchor,barrier+.081,floor+.597]],.005)
        }
        if (i % 2 === 0)
          plaque(i % 4 === 0 ? sign : house, u, barrier + 0.076, floor + 0.34, pitch - 0.077, 0.48)
        else {
          beam(
            'recessed barrier panel',
            fascia,
            u,
            barrier + 0.08,
            floor + 0.32,
            pitch - 0.072,
            0.012,
            0.48,
          )
          beam(
            'extruded barrier kick strip',
            anodised!,
            u,
            barrier + 0.092,
            floor + 0.139,
            pitch - 0.17,
            0.014,
            0.01,
          )
        }
      }
      // From the wall to the rear shell of the third chair is more than 0.55 m.
      // This clears the drape, footlights and pilasters at their maximum projection.
      const frontRow=2.12,rowPitch=.61
      for(const side of [-1,1]){
        const u=side*.375,rail:V3[]=[]
        for(let row=0;row<3;row++){
          const d=frontRow-row*rowPitch,z=floor+.22+row*.32
          beam('aisle stanchion shoe',bronzed!,u,d+.10,z+.012,.070,.085,.024)
          rod('anchored handrail upright',anodised!,[[u,d+.10,z+.018],[u,d+.10,z+.79]],.014)
          rail.push([u,d+.10,z+.79])
        }
        const [first,last]=[rail[0],rail[2]]
        rod('continuous return of aisle rail',anodised!,[[u,first[1]+.13,first[2]-.065],
          [u,first[1]+.13,first[2]-.018],[u,first[1]+.10,first[2]],...rail,
          [u,last[1]-.13,last[2]],[u,last[1]-.16,last[2]-.025],[u,last[1]-.16,last[2]-.085]],.019)
      }
      const seats:[number,number,number][]=[]
      for (let row = 0; row < 3; row++) {
        const d = frontRow - row * rowPitch,
          level = floor + 0.22 + row * 0.32
        const reach = extent - (long ? .95 : 2.55)
        beam(
          'raked seating platform',
          tread!,
          0,
          d - 0.27,
          (floor + level) / 2,
          reach * 2,
          0.72,
          level - floor,
        )
        // Split the 320 mm gallery rise into two walkable steps at the aisle.
        beam('carpeted aisle half-step',tread!,0,d+.22,level-.238,.69,.29,.16)
        for(const [edge,top] of [[d+.079,level],[d+.358,level-.158]]){
          beam('inset anti-slip nosing',metal,0,edge,top+.004,.68,.034,.008)
          beam('hooded step light',black,0,edge+.003,top-.052,.19,.023,.046)
          beam('warm aisle guide lens',threshold!,0,edge+.016,top-.055,.122,.005,.014)
        }
        for (const u of baysBetween(-reach + 0.22, reach - 0.22, 0.47)) {
          if (Math.abs(u) < 0.57) continue
          seats.push([u,d-.09,level])
        }
      }
      auditoriumBank(scene,seats,at,seat!,seatWood,anodised!,bronzed!)
      if (wall === 'gallery') {
        for (const u of [-0.72, 1.94]) {
          beam('monitor wall bracket', metal, u, 0.21, 1.8, 0.061, 0.28, 0.92)
          for (const h of [1.37, 2.22]) beam('bracket anchor', trim, u, 0.3, h, 0.1, 0.045, 0.055)
        }
        beam('hung arena scoreboard housing', black, 0.62, 0.295, 1.78, 3.24, 0.175, 1.19)
        for (const h of [1.2, 2.36])
          beam('display bezel edge', metal, 0.62, 0.365, h, 3.23, 0.033, 0.022)
      }
    }
    group(start, wall)
  }
  if (arena) {
    const lens = finish(scene, 'coated camera optics', '#253c44', 0.11, 0.51)
    televisionCamera(scene, -rw + 2.6, rl - 2.46, floor, black, trim, lens)
    televisionCamera(scene, rw - 2.47, -rl + 2.52, floor, black, trim, lens)
  } else {
    const seam = finish(scene, 'recessed slab joint', '#59554c', 0.9)
    for (let x = -rw + 0.53; x < rw; x += 2.94)
      box(scene, 'concrete expansion joint', seam, 0.005, 2 * rl, 0.001, x, 0, floor + 0.0005)
    for (let y = -rl + 0.76; y < rl; y += 3.14)
      box(scene, 'concrete cross joint', seam, 2 * rw, 0.005, 0.001, 0, y, floor + 0.0005)
    for (const y of [-rl * 0.48, rl * 0.48]) {
      const x = -rw + 0.79
      box(scene, 'floor register rim', black, 0.18, 0.73, 0.014, x, y, floor + 0.004)
      for (let j = 0; j < 22; j++)
        box(
          scene,
          'steel grate vanes',
          trim,
          0.157,
          0.014,
          0.01,
          x,
          y - 0.33 + j * 0.031,
          floor + 0.014,
        )
    }
  }
  if(!arena)yardGantry(scene,-rw,rl,metal,trim)
  const roofStart = scene.meshes.length
  if (!arena) {
    const sky = luminous(scene, 'overcast factory yard', '#ffffff', 1)
    const yard = tiledMap(scene, new URL('../assets/foundry-yard.webp', import.meta.url).href)
    yard.vScale = -1
    yard.vOffset = 1
    sky.diffuseTexture = yard
    const horizon = CreateSphere(
      'overcast outside the works',
      { diameter: 40, segments: 16, sideOrientation: Mesh.BACKSIDE },
      scene,
    )
    horizon.rotation.y = 1.78
    horizon.position.y = -1.05
    horizon.material = sky
    horizon.isPickable = false
    // Exterior remains visible from a broadcast lens looking through the retained wall.
    horizon.metadata = { permanentSky: true }
  }
  box(scene, 'high roof deck', casting, 2 * rw + 0.2, 2 * rl + 0.2, 0.1, 0, 0, ceiling + 0.1)
  for (const y of baysBetween(-rl, rl, arena ? 2.55 : 1.95)) {
    const low = ceiling - (arena ? 0.66 : 0.54),
      high = ceiling + 0.01
    for (const h of [low, high])
      box(scene, 'lattice top and bottom chord', metal, 2 * rw, 0.071, 0.057, 0, y, h)
    const count = Math.ceil((2 * rw) / 0.79)
    for (let i = 0; i < count; i++) {
      const x = -rw + (2 * rw * i) / count,
        next = -rw + (2 * rw * (i + 1)) / count
      tube(
        scene,
        'triangulated roof truss',
        metal,
        [
          [x, y, i % 2 ? high : low],
          [next, y, i % 2 ? low : high],
        ],
        0.025,
        6,
      )
    }
  }
  const lampZ = arena&&snooker?1.67:1.48
  const spacing=arena&&snooker?w*.60:.30,emitter=arena&&snooker?2*l*.90:2.72
  for (const x of [-spacing, spacing]) {
    box(scene, 'extruded downlight rail', black, arena&&snooker?.21:.071, emitter+.12, 0.078, x, 0, lampZ + 0.041)
    box(scene, 'opal match diffuser', boxLight, arena&&snooker?.19:.062, emitter, 0.009, x, 0, lampZ - 0.002)
    for(const side of [-1,1]){
      const width=arena&&snooker?.21:.071
      box(scene,'rolled downlight extrusion',metal,.009,emitter+.10,.035,x+side*width*.5,0,lampZ+.018)
    }
    const modules=Math.ceil(emitter/.42)
    for(let j=1;j<modules;j++){
      const y=emitter*(j/modules-.5)
      box(scene,'recess between luminaire modules',metal,arena&&snooker?.192:.066,.009,.008,x,y,lampZ-.005)
    }
    for (const y of [-emitter*.39, emitter*.39])
      tube(
        scene,
        'suspension wire',
        trim,
        [
          [x, y, lampZ + 0.079],
          [x, y, ceiling],
        ],
        0.004,
        6,
      )
  }
  for (const y of [-(emitter+.053)/2,(emitter+.053)/2]) {
    box(scene, 'lighting end bridge', black, spacing*2+.08, 0.065, 0.066, 0, y, lampZ + 0.041)
    box(scene, 'lighting end diffuser', boxLight, spacing*2-.025, 0.048, 0.009, 0, y, lampZ)
  }
  if(arena){
    const unit=emitter/5
    for(let i=0;i<5;i++){
      const y=unit*(i-2)
      box(scene,'suspended aluminium lamp cassette',black,spacing*2-.07,unit-.012,.056,0,y,lampZ+.075)
      for(const side of [-1,1]){
        const x=side*spacing*.47
        box(scene,'recessed broadcast softbox panel',boxLight,spacing*.75,unit-.068,.012,x,y,lampZ+.047)
        for(let slat=1;slat<6;slat++)
          box(scene,'anti-glare softbox louvre',metal,spacing*.76,.004,.025,x,y+unit*(slat/6-.5),lampZ+.032)
      }
    }
  }
  group(roofStart, 'roof')
  for (const m of scene.meshes.slice(first)) {
    m.metadata = { ...m.metadata, room: true }
    if (m.metadata.permanentSky) delete m.metadata.cutaway
  }
}
