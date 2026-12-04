import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import { bands, box, rolledSection, roundedRect, tube, type Point } from './geometry'

export function gullyStation(w:number,l:number,x:number,y:number){
  const along=Math.max(-l+.075,Math.min(l-.075,y))
  return {x:Math.sign(x)*(w-.060),y:along,h:-.297+.047*along/(l-.075)}
}

/** Gravity-fed return beneath the head rail. The two neoprene runners are tangent to the ball. */
export function returnStation(halfLength:number,radius:number,slot:number){
  const x=(slot-7)*(2*radius+.00065),y=-halfLength-.091
  const height=-.368+x*.018
  return {x,y,height:height+Math.sqrt((radius+.005)**2-.014**2)}
}
export function buildReturn(scene:Scene,w:number,l:number,r:number,iron:Material,rubber:Material,metal:Material){
  const first=returnStation(l,r,0),last=returnStation(l,r,14),half=last.x+r+.023,y=first.y
  const port=half-.079,portHalf=r+.011
  for(const sign of [-1,1]){
    const far=gullyStation(w,l,sign,l),near=gullyStation(w,l,sign,-l),radius=r+.006
    const stations=[far,near,{x:sign*(w-.118),y:-l+.048,h:-.348},
      {x:sign*port,y:-l+.020,h:-.351},{x:sign*port,y:y+.062,h:-.355},{x:sign*port,y:y+.014,h:-.363}]
    // The six boots discharge into two open, pitched channels inside the
    // cabinet. The last radius leads the balls into the head-end retrieval tray.
    const trough=Array.from({length:13},(_,i)=>{
      const a=(i/12-.5)*Math.PI,offset=radius*Math.sin(a)
      const contour=stations.map((point,j):Point=>{
        const prev=stations[Math.max(0,j-1)],next=stations[Math.min(stations.length-1,j+1)]
        const dx=next.x-prev.x,dy=next.y-prev.y,length=Math.hypot(dx,dy)
        return [point.x-dy*offset/length,point.y+dx*offset/length]
      })
      return {p:contour,h:far.h,heights:stations.map(s=>s.h+radius*(1-Math.cos(a)))}
    })
    rolledSection(scene,'gravity gully inside cabinet',rubber,trough,false)
    const cy=y+sign*.014
    tube(scene,'return tray running rail',rubber,[[-half,cy,-.368-half*.018],[half,cy,-.368+half*.018]],.005,12)
    const x=sign*(half+.007)
    const cheek=(rad:number):Point[]=>roundedRect(.012+rad,.073+rad,.010+rad).map(([u,v])=>[x+u,y+.026+v])
    bands(scene,'ball return end casting',metal,[{p:cheek(-.003),h:-.387},{p:cheek(0),h:-.38},{p:cheek(0),h:-.226}])
  }
  box(scene,'return trough base',iron,2*half,.135,.014,0,y+.019,-.384)
  // Open discharge ports pass through the back of the tray. Its end castings
  // stay solid, and the ball clears the bridge above each port.
  const sideWidth=half-port-portHalf
  box(scene,'back of collection trough',iron,2*(port-portHalf),.012,.145,0,y+.082,-.31)
  for(const sign of [-1,1]){
    box(scene,'return port outer jamb',iron,sideWidth,.012,.145,sign*(half-sideWidth/2),y+.082,-.31)
    box(scene,'return port bridge',iron,2*portHalf,.012,.047,sign*port,y+.082,-.261)
  }
  tube(scene,'return tray rolled front',metal,[[-half,y-.049,-.378],[half,y-.049,-.378]],.007,16)
  for(const x of [-half*.72,half*.72]){
    box(scene,'return tray mounting strap',iron,.027,.125,.009,x,y+.012,-.396)
    box(scene,'return tray cabinet bracket',iron,.027,.015,.160,x,y+.073,-.317)
  }
}
