import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Sport } from '../../domain'
import type {VenueId} from '../../domain/club-room'
import { TABLES } from '../../domain'
import poolField from '../assets/pool-pocket-light.json'
import snookerField from '../assets/snooker-pocket-light.json'

import arenaPool from '../assets/arena-pool-pocket-light.json'
import arenaSnooker from '../assets/arena-snooker-pocket-light.json'
import foundryPool from '../assets/foundry-pool-pocket-light.json'
import foundrySnooker from '../assets/foundry-snooker-pocket-light.json'

type Field = {origin:number[];shape:number[];step:number;samples:string}
function decode(field:Field){
  return {...field,bytes:Uint8Array.from(atob(field.samples),ch=>ch.charCodeAt(0))}
}
function tables(input:{corner:Field;side:Field}){
  return {corner:decode(input.corner),side:decode(input.side)}
}
const fields={club:{pool:poolField,snooker:snookerField},
  arena:{pool:arenaPool,snooker:arenaSnooker},foundry:{pool:foundryPool,snooker:foundrySnooker}}
const decoded=new WeakMap<object,ReturnType<typeof tables>>()
function fieldFor(venue:VenueId,sport:Sport){
  const source=fields[venue][sport]
  let result=decoded.get(source)
  if(!result){result=tables(source);decoded.set(source,result)}
  return result
}
const open={sky:1,lamp:1}

/** Metre-space light transport around the actual six mouths, reflected about table symmetry. */
export function pocketLight(sport:Sport,venue:VenueId,x:number,y:number,height:number){
  const table=TABLES[sport],u=Math.abs(x)-table.width/2,v=Math.abs(y)
  if(u<-.132||u>.151||height>.074)return open
  const corner=v>table.length/4,field=fieldFor(venue,sport)[corner?'corner':'side']
  const [nx,ny,nz]=field.shape,[ox,oy,oz]=field.origin
  const a=(u-ox)/field.step,b=(v-(corner?table.length/2:0)-oy)/field.step
  if(a<0||a>nx-1||b<0||b>ny-1)return open
  const c=Math.max(0,Math.min(nz-1,(height-oz)/field.step))
  const ix=Math.min(nx-2,Math.floor(a)),iy=Math.min(ny-2,Math.floor(b)),iz=Math.min(nz-2,Math.floor(c))
  const fx=a-ix,fy=b-iy,fz=c-iz
  let sky=0,lamp=0
  for(let k=0;k<2;k++)for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    const weight=(i?fx:1-fx)*(j?fy:1-fy)*(k?fz:1-fz)/15
    const packed=field.bytes[((iz+k)*ny+iy+j)*nx+ix+i]
    sky+=(packed>>4)*weight;lamp+=(packed&15)*weight
  }
  const edge=Math.min(a,nx-1-a,corner?b:Infinity,ny-1-b)
  const t=Math.min(1,edge/4),blend=t*t*(3-2*t)
  return {sky:1+(sky-1)*blend,lamp:1+(lamp-1)*blend}
}
const receivers=new Set(['upholstered cushion','oiled pocket leather','moulded rubber pocket boot','burnished saddle underside','matte pocket well','waxed pocket iron hide','brushed nickel rail casting'])
export function shadePocketSurface(mesh:Mesh,sport:Sport,venue:VenueId){
  if(!receivers.has(mesh.material?.name??''))return
  const points=mesh.getVerticesData('position'),normals=mesh.getVerticesData('normal')
  if(!points||!normals)return
  const old=mesh.getVerticesData('color'),colors=new Float32Array(points.length/3*4)
  let shaded=false
  const rolledCloth=mesh.name==='cloth wrapped slate nose'
  const underside=sport==='snooker'&&(mesh.name==='leather turnover to pocket receiver'||mesh.name==='return cheek behind cushion heel')
  for(let i=0,j=0;i<points.length;i+=3,j+=4){
    // Read just outside the receiver so a surface cannot shadow itself.
    const light=pocketLight(sport,venue,points[i]+normals[i]*.006,-points[i+2]-normals[i+2]*.006,points[i+1]+normals[i+1]*.006)
    const dye=old?.[j]??1
    const sky=Math.min(1,light.sky/Math.max(.20,(1+normals[i+1])*.5))
    const gain=(rolledCloth?dye:(.26+.74*dye))*(.28+.43*sky+.29*light.lamp)
    // The thin, waxed buff face turns under the iron into its darker, rough flesh side.
    // Follow the same continuous surface and let the upper roll retain its polished colour.
    const t=underside?Math.max(0,Math.min(1,(.050-points[i+1])/.058)):0
    const turn=t*t*(3-2*t)
    colors[j]=gain*(1-.91*turn);colors[j+1]=gain*(1-.94*turn);colors[j+2]=gain*(1-.95*turn);colors[j+3]=1
    shaded ||= gain<.995
  }
  if(shaded)mesh.setVerticesData('color',colors)
}
