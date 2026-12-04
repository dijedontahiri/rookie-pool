import { EngineStore } from '@babylonjs/core/Engines/engineStore'
import { Ray } from '@babylonjs/core/Culling/ray'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { TABLES, type Sport } from '../../domain'
import { returnStation } from '../src/ball-return'

export function returnPorts(){
  const scene=EngineStore.LastCreatedScene!,table=TABLES.pool
  const station=returnStation(table.length/2,table.radius,14),half=station.x+table.radius+.023
  const port=half-.079
  const hits=(x:number,h:number)=>{
    const ray=new Ray(new Vector3(x,h,-station.y-.045),new Vector3(0,0,-1),.061,1e-7)
    return !!scene.pickWithRay(ray,m=>m.material?.name==='graphite enamel on table iron')?.hit
  }
  let unobstructed=0,solid=0
  for(const sign of [-1,1])for(const h of [-.344,-.324,-.304]){
    for(const u of [-.023,0,.023])if(!hits(sign*port+u,h))unobstructed++
    if(hits(sign*(port+.047),h))solid++
  }
  return {unobstructed,solid}
}

/** Horizontal rays from a spectator into the active side and corner cabinet, below the casting. */
export function receiverExterior(sport:Sport) {
  const scene = EngineStore.LastCreatedScene!, table = TABLES[sport]
  return ['middle','corner'].map(part => {
    const corner = part==='corner'
    const n = new Vector3(1,0,corner?-1:0).normalize(), s = Vector3.Cross(n,Vector3.Up())
    const at = new Vector3(table.width/2,0,corner?-table.length/2:0)
    let rays=0,linerOutside=0
    const surfaces:Record<string,number>={}
    for (const h of [-.085,-.105,-.125,-.145,-.165,-.185]) for(const offset of [-.018,0,.018]) {
      const eye=at.add(n.scale(.44)).addInPlace(s.scale(offset))
      eye.y=h
      const ray=new Ray(eye,n.scale(-1),.60,1e-7)
      const hit=scene.pickWithRay(ray,m=>m.isEnabled()&&m.isVisible&&m.material?.getClassName()==='PBRMaterial')
      const material=hit?.pickedMesh?.material?.name??'uncovered'
      surfaces[material]=(surfaces[material]??0)+1
      if(material==='matte pocket well')linerOutside++
      rays++
    }
    return {part,rays,linerOutside,surfaces}
  })
}
