import { createLayout, TABLES } from '../domain/index.ts';
import type { Ball, Sport } from '../domain/index.ts';
import type { Region } from './model.ts';

type Point = { x: number; y: number };
const epsilon = 1e-7;
export function canPlace(sport: Sport, balls: readonly Ball[], at: Point, region: Region, id = 0): boolean {
  const t = TABLES[sport], r = t.radius;
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y) ||
      Math.abs(at.x) > t.width/2-r || Math.abs(at.y) > t.length/2-r) return false;
  if (region === 'kitchen' && at.y >= -t.length / 4) return false;
  const baulk = -t.length/2 + .737;
  if (region === 'D' && (at.y > baulk + epsilon || Math.hypot(at.x,at.y-baulk) > .292 + epsilon)) return false;
  return balls.every(b => b.id === id || b.pocketed || Math.hypot(at.x-b.x,at.y-b.y) >= 2*r - epsilon);
}

function dist2ToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x-a.x, dy = b.y-a.y, dp = dx*dx+dy*dy;
  const t = dp ? Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/dp)) : 0;
  return (a.x+dx*t-p.x)**2 + (a.y+dy*t-p.y)**2;
}
/** Paths for the centre of a cue ball grazing the two extreme edges of a legal target.
 * Other balls on and cushions cannot constitute the snookering obstruction. */
export function snookerObstruction(at:Point,balls:readonly Ball[],legal:readonly number[],radius=TABLES.snooker.radius){
  const blockers=balls.filter(b=>b.id && !b.pocketed && !legal.includes(b.id))
  const on=balls.filter(b=>!b.pocketed && legal.includes(b.id))
  const clearance=2*radius
  let common:number[]|null=null
  for(const target of on){
    const dx=target.x-at.x,dy=target.y-at.y,distance=Math.hypot(dx,dy)
    if(distance<=clearance+epsilon)return {snookered:false,effective:[]}
    const axis=Math.atan2(dy,dx),spread=Math.asin(clearance/distance)
    const length=Math.sqrt(distance*distance-clearance*clearance)
    const ends=[-1,1].map(sign=>({x:at.x+length*Math.cos(axis+sign*spread),y:at.y+length*Math.sin(axis+sign*spread)}))
    const obstructions=blockers.filter(b=>ends.some(end=>dist2ToSegment(b,at,end)<(clearance-epsilon)**2))
    if(!obstructions.length)return {snookered:false,effective:[]}
    const nearest=Math.min(...obstructions.map(b=>Math.hypot(at.x-b.x,at.y-b.y)))
    const effective=obstructions.filter(b=>Math.hypot(at.x-b.x,at.y-b.y)<=nearest+epsilon).map(b=>b.id)
    common=common===null?effective:common.filter((id:number)=>effective.includes(id))
  }
  return {snookered:on.length>0,effective:common??[]}
}
export function snookeredFrom(at: Point, balls: readonly Ball[], legal: readonly number[], radius = TABLES.snooker.radius): boolean {
  return snookerObstruction(at,balls,legal,radius).snookered
}
/** A single verifiably clear D position disproves a free ball. Lack of a sampled
 * witness goes to the local referee, since a narrow unsampled opening may exist. */
export function clearWitnessInD(balls:readonly Ball[],legal:readonly number[]):Point|null {
  const baulk=-TABLES.snooker.length/2+.737
  for(let ring=0;ring<=20;ring++){
    const radius=.292*ring/20,segments=Math.max(1,ring*3)
    for(let step=0;step<=segments;step++){
      const angle=Math.PI*step/segments
      const at={x:Math.cos(angle)*radius,y:baulk-Math.sin(angle)*radius}
      if(canPlace('snooker',balls,at,'D')&&!snookeredFrom(at,balls,legal))return at
    }
  }
  return null
}

/** Exclude circular ball footprints on the spotting line, then select the nearest free point. */
function onLine(sport: Sport, spot: Point, occupied: readonly Ball[], sign: number): Point | null {
  const t = TABLES[sport], separation = 2*t.radius + epsilon;
  const intervals: [number, number][] = [];
  for (const b of occupied) {
    const dx = Math.abs(spot.x-b.x);
    if (dx >= separation) continue;
    const dy = Math.sqrt(separation**2-dx**2);
    const middle=(b.y-spot.y)*sign;
    intervals.push([middle-dy, middle+dy]);
  }
  let distance = 0;
  for (const [low,high] of intervals.sort((a,b) => a[0]-b[0])) {
    if (low > distance) break;
    distance=Math.max(distance,high);
  }
  const y=spot.y+distance*sign;
  return Math.abs(y)<=t.length/2-t.radius ? {x:spot.x,y} : null;
}
export function respotBalls(sport: Sport, balls: readonly Ball[], ids: readonly number[]): Ball[] {
  const result=balls.map(b => ({...b}));
  const spots=createLayout(sport,'rack').filter(b => sport==='pool' ? b.id===1 : b.id>=16);
  const ordered=[...new Set(ids)].sort((a,b) => b-a);
  for (const id of ordered) {
    const own = sport==='pool' ? spots[0] : spots.find(b=>b.id===id);
    if (!own) throw new Error('INVALID_RESPOT');
    let ball=result.find(b=>b.id===id);
    if (!ball) { ball={id,x:own.x,y:own.y,pocketed:true}; result.push(ball); }
    const occupied=result.filter(b=>b.id!==id && !b.pocketed);
    const candidates=sport==='pool' ? [own] : [own,...[...spots].sort((a,b)=>b.id-a.id).filter(b=>b.id!==id)];
    let pos: Point | null | undefined=candidates.find(p=>occupied.every(b=>Math.hypot(b.x-p.x,b.y-p.y)>2*TABLES[sport].radius+epsilon));
    pos ??= onLine(sport,own,occupied,1);
    if (!pos && (sport==='pool'||id>=20)) pos=onLine(sport,own,occupied,-1);
    if (!pos) throw new Error('RESPOT_REQUIRES_REVIEW');
    Object.assign(ball,{x:pos.x,y:pos.y,z:TABLES[sport].radius,pocketed:false});
  }
  return result;
}
