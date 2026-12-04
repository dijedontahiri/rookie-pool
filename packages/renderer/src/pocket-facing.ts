import type { Material } from '@babylonjs/core/Materials/material'
import type { Scene } from '@babylonjs/core/scene'
import { rolledSection, tube, type Point } from './geometry'

/** The folded outer lip and punched saddle stitches are seen from a player's chair.
 * The cut edge of the hide sits ahead of the iron and overlaps the net ferrule. */
export function stitchedFacing(scene:Scene,back:(inset:number,trim?:number)=>Point[],side:boolean,
  reverse:boolean,hide:Material,binding:Material,cord:Material){
  const spans=side?8:16,steps=spans*8
  function resample(inset:number,trim:number){
    const curve=back(inset,trim),lengths=[0]
    for(let i=1;i<curve.length;i++){
      lengths.push(lengths[i-1]+Math.hypot(curve[i][0]-curve[i-1][0],curve[i][1]-curve[i-1][1]))
    }
    const total=lengths.at(-1)!
    return Array.from({length:steps+1},(_,i):Point=>{
      const d=total*i/steps
      let next=1
      while(next<curve.length-1 && d>lengths[next])next++
      const t=(d-lengths[next-1])/(lengths[next]-lengths[next-1])
      return [curve[next-1][0]+(curve[next][0]-curve[next-1][0])*t,
        curve[next-1][1]+(curve[next][1]-curve[next-1][1])*t]
    })
  }
  const bottom=Array.from({length:steps+1},(_,i)=>{
    const u=i/steps
    return -.040+.006*Math.abs(2*u-1)**6+.0013*Math.cos(2*Math.PI*spans*u)
  })
  const rows=[{p:resample(-.0015,0),h:.035},{p:resample(-.0035,.0015),h:.019},
    {p:resample(-.0041,.002),h:.015},{p:resample(-.0036,.0025),h:.010},
    {p:resample(-.0017,.005),h:-.012},{p:resample(.0011,.007),h:-.031},
    {p:resample(.0025,.008),h:-.040,heights:bottom}]
  rolledSection(scene,'cut hide skirt over the pocket iron',hide,rows,reverse)
  rolledSection(scene,'burnished cut edge of the iron cover',binding,[rows.at(-1)!,
    {p:resample(.0050,.008),h:-.040,heights:bottom.map(h=>h+.0007)}],reverse)
  const entry=resample(-.0038,.0037),raised=resample(-.00555,.0037)
  for(let i=0;i<steps;i+=8){
    tube(scene,'saddle stitch through pocket leather',cord,[[...entry[i],.0158],
      [...raised[i+2],.0153],[...raised[i+4],.0150],[...entry[i+6],.0154]],.00092,6)
  }
}
