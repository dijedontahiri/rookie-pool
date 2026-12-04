import { TABLES, type Ball } from '../domain/index.ts'
import type { Declaration, Match } from '../rules/model.ts'

/** On a colour, a clearly addressed ball supplies the pre-stroke nomination. A close
 * simultaneous contact or an obstructing red leaves the choice with the player. */
export function addressedColour(m:Match,balls:readonly Ball[],d:Declaration,angle:number):Declaration {
  if(m.sport!=='snooker'||m.ballOn!=='colour'||d.nomination!==undefined||d.freeBall!==undefined)return d
  const white=balls.find(b=>!b.id&&!b.pocketed)
  if(!white)return d
  const dx=-Math.sin(angle),dy=Math.cos(angle),diameter=2*TABLES.snooker.radius
  const hits:{ball:number;distance:number}[]=[]
  for(const b of balls){
    if(!b.id||b.pocketed)continue
    const x=b.x-white.x,y=b.y-white.y,forward=x*dx+y*dy,side=Math.abs(x*dy-y*dx)
    if(forward>0&&side<diameter){
      hits.push({ball:b.id,distance:forward-Math.sqrt(diameter*diameter-side*side)})
    }
  }
  hits.sort((a,b)=>a.distance-b.distance)
  const first=hits[0]
  return first&&first.ball>=16&&(!hits[1]||hits[1].distance-first.distance>.002)?{...d,nomination:first.ball}:d
}
