import {TABLES, MAX_CUE_SPEED, type Ball, type Shot, type Sport, type ShotTrace, type ShotEvent, type TableProfile} from '../domain/index.ts';
import {PHYSICS_HASH, LEGACY_GROUNDED_HASH, PROFILE_HASHES, GEOMETRY_HASHES, PARAMETER_HASHES} from './pins.ts';
import {lastBall} from './sample.ts';
import {contentDigest as sha256} from '../domain/identifiers.ts';

export interface PhysicsRequest {sport:Sport; balls:Ball[]; shot:Shot}
interface BilliardsExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory; input_ptr():number; output_ptr():number; simulate(length:number):number;
}
const separation = (a:Ball,b:Ball) => Math.hypot(a.x-b.x,a.y-b.y);
function validPlacement(ball:Ball, table:TableProfile) {
  if(Math.abs(ball.x)>table.width/2+0.06 || Math.abs(ball.y)>table.length/2+0.06) return false;
  for(const {ax,ay,bx,by} of table.cushions) {
    const dx=bx-ax,dy=by-ay;
    const t=Math.max(0,Math.min(1,((ball.x-ax)*dx+(ball.y-ay)*dy)/(dx*dx+dy*dy)));
    if(Math.hypot(ball.x-(ax+t*dx),ball.y-(ay+t*dy))<table.radius-0.00003) return false;
  }
  for(const pocket of table.pockets) {
    const [ax,ay,bx,by]=pocket.drop;
    const originSide=(bx-ax)*(-ay)-(by-ay)*(-ax);
    const ballSide=(bx-ax)*(ball.y-ay)-(by-ay)*(ball.x-ax);
    if(originSide*ballSide<0) return false;
  }
  return true;
}
export function validateShot({sport,balls,shot}:PhysicsRequest) {
  if(sport!=='pool' && sport!=='snooker') throw Error('Unknown table profile.');
  const table=TABLES[sport], maxBalls=sport==='pool'?16:22;
  if(!Array.isArray(balls)||!balls.length||balls.length>maxBalls) throw Error('Invalid ball count.');
  if(!shot || ![shot.aimRadians,shot.cueSpeedMps,shot.tipSide,shot.tipTop].every(Number.isFinite) ||
     Math.abs(shot.aimRadians)>Math.PI+1e-12 ||
     shot.cueSpeedMps<=0 || shot.cueSpeedMps>MAX_CUE_SPEED || Math.hypot(shot.tipSide,shot.tipTop)>1.000000001) throw Error('Shot outside grounded practice limits.');
  if(shot.capability!==undefined || (shot.elevationRadians??0)!==0) {
    const angle=shot.elevationRadians;
    if(sport!=='pool'||shot.capability!=='pool-jump-practice-v1'||typeof angle!=='number'||!Number.isFinite(angle)||
      angle<Math.PI/6||angle>Math.PI/3||shot.tipSide!==0||shot.tipTop!==0) throw Error('Jump practice requires a centred pool stroke at 30–60 degrees.');
  }
  const ids=new Set<number>();
  for(const [i,ball] of balls.entries()) {
    if(!Number.isInteger(ball.id)||ball.id<0||ball.id>=maxBalls||ids.has(ball.id)||typeof ball.pocketed!=='boolean'||
       !Number.isFinite(ball.x)||!Number.isFinite(ball.y)|| (ball.z!==undefined&&!Number.isFinite(ball.z)) ||
       (ball.q&&(ball.q.length!==4|| !ball.q.every(Number.isFinite) || Math.abs(Math.hypot(...ball.q)-1)>0.0001))) throw Error('Invalid ball snapshot.');
    ids.add(ball.id);
    if(ball.pocketed) continue;
    if(!validPlacement(ball,table)) throw Error(`Ball ${ball.id} is outside the playable surface.`);
    for(let j=0;j<i;j++) if(!balls[j].pocketed && separation(ball,balls[j])<2*table.radius-0.00003) throw Error('Overlapping balls.');
  }
  if(!balls.some(b=>b.id===0 && !b.pocketed)) throw Error('Place the cue ball before striking.');
}
export async function loadBilliards(bytes:ArrayBuffer, expected:string=PHYSICS_HASH) {
  if((expected!==PHYSICS_HASH&&expected!==LEGACY_GROUNDED_HASH)||await sha256(bytes)!==expected) throw Error('The billiards module failed its integrity check.');
  const {instance}=await WebAssembly.instantiate(bytes,{});
  const engine=instance.exports as BilliardsExports;
  for (const sport of ['pool','snooker'] as const) {
    if(await sha256(new TextEncoder().encode(JSON.stringify(TABLES[sport])).buffer)!==PROFILE_HASHES[sport]) throw Error('Table profile failed its integrity check.');
  }
  return async function simulateShot(request:PhysicsRequest):Promise<ShotTrace> {
    validateShot(request);
    const {sport,shot}=request, t=TABLES[sport], initial=request.balls.slice().sort((a,b)=>a.id-b.id);
    const input=[initial.length,t.cushions.length,t.pockets.length,t.radius,t.slideFriction,t.rollDrag,t.spinDrag,t.ballRestitution,t.railRestitution,shot.aimRadians,shot.cueSpeedMps,shot.tipSide,shot.tipTop];
    for(const l of t.cushions) input.push(l.ax,l.ay,l.bx,l.by,Number(l.kind==='jaw'));
    for(const pocket of t.pockets) input.push(...pocket.drop);
    for(const ball of initial) input.push(ball.id,ball.x,ball.y,Number(ball.pocketed),...(ball.q??[0,0,0,1]));
    if(shot.capability){
      if(expected===LEGACY_GROUNDED_HASH)throw Error('This saved table uses grounded strokes.');
      input.push(shot.elevationRadians!);
    }
    new Float64Array(engine.memory.buffer,engine.input_ptr(),input.length).set(input);
    const length=engine.simulate(input.length);
    if(length===-4)throw Error('The jump crosses a rail before landing. Reduce power or change direction.');
    if(length<=0) throw Error(length<=-2?'The shot exceeded the simulation safety limit. The prior position is preserved.':'The billiards core rejected this shot.');
    const raw=new Float64Array(engine.memory.buffer,engine.output_ptr(),length);
    const tracks=new Map(initial.map(b=>[b.id,[] as number[]]));
    const events:ShotEvent[]=[];
    for(let i=0;i<raw.length;i+=11) {
      const kind=raw[i], time=raw[i+1], ball=raw[i+2];
      if(kind===0) {tracks.get(ball)!.push(time,...raw.subarray(i+3,i+11));continue;}
      const type=(['','cue','ball','cushion','pocket','settled','landing'] as const)[kind];
      if(!type) throw Error('Unrecognized trace event.');
      const event:ShotEvent={type,time,ball,x:raw[i+4],y:raw[i+5],speed:raw[i+6]};
      if(type==='ball'||type==='cushion') event.other=raw[i+3];
      if(type==='pocket') event.pocket=t.pockets[raw[i+3]].id;
      events.push(event);
    }
    const frames=Array.from(tracks,([id,data])=>({id,data:Float64Array.from(data)}));
    // Canonical little-endian IEEE754 fields, with a single representation for zero.
    const bytes=new ArrayBuffer(raw.length*8), view=new DataView(bytes);
    for(let i=0;i<raw.length;i++) view.setFloat64(i*8,raw[i]===0?0:raw[i],true);
    const resultHash=await sha256(bytes);
    const parametersHash=shot.capability?await sha256(new TextEncoder().encode(PARAMETER_HASHES.pool+'|pool-jump-practice-v1|gravity=9.80665|bedRestitution=0.47|bedFriction=0.16|lastBounce=0.115').buffer):PARAMETER_HASHES[sport];
    return {sport,initial,shot,duration:events[events.length-1].time,events,frames,settled:frames.map(lastBall),resultHash,physicsHash:expected,profileHash:PROFILE_HASHES[sport],geometryHash:GEOMETRY_HASHES[sport],parametersHash};
  };
}
