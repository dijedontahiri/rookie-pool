export type Sport = 'pool' | 'snooker';
export type Quaternion = [number, number, number, number];
export interface Ball { id: number; x: number; y: number; z?: number; q?: Quaternion; pocketed: boolean }
export interface Shot { aimRadians: number; cueSpeedMps: number; tipSide: number; tipTop: number; capability?:'pool-jump-practice-v1'; elevationRadians?:number }
export type PocketId = 'head-left' | 'head-right' | 'side-left' | 'side-right' | 'foot-left' | 'foot-right';
export interface Cushion { ax: number; ay: number; bx: number; by: number; kind: 'rail' | 'jaw' }
export interface Pocket { id: PocketId; x: number; y: number; drop: [number,number,number,number] }
export interface PracticeZone {
  x:number; y:number; radius:number; pocket?:boolean
  previousLine?:{x:number; y:number; dx:number; dy:number}
}
export interface TableProfile {
  id: string; width: number; length: number; radius: number; mass: number;
  cushions: Cushion[]; pockets: Pocket[];
  slideFriction: number; rollDrag: number; spinDrag: number; ballRestitution: number; railRestitution: number;
}
function makeTable(sport: Sport): TableProfile {
  const pool = sport === 'pool';
  const width = pool ? 1.270 : 1.778, length = pool ? 2.540 : 3.569;
  const w = width / 2, l = length / 2;
  const corner = pool ? 0.086 : 0.078, side = pool ? 0.066 : 0.062;
  const cushions: Cushion[] = [], pockets: Pocket[] = [];
  function segment(ax: number, ay: number, bx: number, by: number, kind: Cushion['kind'], interiorX = 0, interiorY = 0) {
    // All lips face the playing bed, giving the renderer a consistent outward extrusion.
    if ((bx - ax) * (interiorY-ay) - (by - ay) * (interiorX-ax) < 0) [ax,ay,bx,by] = [bx,by,ax,ay];
    cushions.push({ ax, ay, bx, by, kind });
  }
  function jaw(x: number, y: number, ex: number, ey: number, cx: number, cy: number, interiorX: number, interiorY: number) {
    const count = pool ? 1 : 5;
    let ax = x, ay = y;
    for (let i = 1; i <= count; i++) {
      const t = i / count, u = 1 - t;
      const bx = u*u*x + 2*u*t*cx + t*t*ex, by = u*u*y + 2*u*t*cy + t*t*ey;
      segment(ax, ay, bx, by, 'jaw', interiorX, interiorY); ax = bx; ay = by;
    }
  }
  for (const sx of [-1, 1]) {
    const label = sx < 0 ? 'left' : 'right';
    pockets.push({ id: `side-${label}`, x: sx*(w+0.037), y: 0, drop: [sx*(w+0.031), -0.056, sx*(w+0.031), 0.056] });
    for (const sy of [-1, 1]) {
      segment(sx*w, sy*side, sx*w, sy*(l-corner), 'rail');
      jaw(sx*w, sy*side, sx*(w+0.06), sy*0.047, sx*w, sy*0.043, sx*w, 0);
      jaw(sx*w, sy*(l-corner), sx*(w+0.042), sy*(l-0.042), sx*w, sy*(l-0.058), sx*(w-0.02), sy*(l-0.02));
      jaw(sx*(w-corner), sy*l, sx*(w-0.042), sy*(l+0.042), sx*(w-0.058), sy*l, sx*(w-0.02), sy*(l-0.02));
      pockets.push({ id: `${sy < 0 ? 'head' : 'foot'}-${label}`,
        x: sx*(w+0.014), y: sy*(l+0.014), drop: [sx*(w+0.042), sy*(l-0.042), sx*(w-0.042), sy*(l+0.042)] });
    }
  }
  for (const sy of [-1, 1]) segment(-w+corner, sy*l, w-corner, sy*l, 'rail');
  return { id: pool ? 'pool-american-9ft-v1' : 'snooker-fullsize-v1', width, length,
    radius: pool ? 0.028575 : 0.02625, mass: pool ? 0.17 : 0.142, cushions, pockets,
    slideFriction: pool ? 0.205 : 0.18, rollDrag: pool ? 0.20 : 0.165,
    spinDrag: pool ? 28 : 23, ballRestitution: pool ? 0.955 : 0.945, railRestitution: pool ? 0.81 : 0.78 };
}
function freezeProfile(table: TableProfile) {
  for (const pocket of table.pockets) { Object.freeze(pocket.drop); Object.freeze(pocket); }
  for (const cushion of table.cushions) Object.freeze(cushion);
  Object.freeze(table.cushions); Object.freeze(table.pockets); return Object.freeze(table);
}
export const TABLES = Object.freeze({pool: freezeProfile(makeTable('pool')), snooker: freezeProfile(makeTable('snooker'))});

export function ballOnCloth(sport:Sport, ball:Ball, at:Pick<Ball,'x'|'y'>):Ball {
  return {...ball,x:at.x,y:at.y,z:TABLES[sport].radius,pocketed:false};
}

/** Earlier saves could retain the collector height when a player replaced a pocketed ball. */
export function restorePlacedBalls(sport:Sport, balls:Ball[]):Ball[] {
  return balls.map(ball=>!ball.pocketed&&ball.z!==undefined&&ball.z<0 ? ballOnCloth(sport,ball,ball) : ball);
}
export const SHOT_CAPABILITY = 'grounded-training-v1';
export const MAX_CUE_SPEED = 6.5;
export const powerToSpeed = (percent: number) => 0.15 + 6.35 * (Math.max(0, Math.min(100, percent)) / 100) ** 1.45;
const ball = (id: number, x: number, y: number): Ball => ({id, x, y, pocketed: false});
export function guidedAim(sport: Sport) {
  const {width, length} = TABLES[sport]; return -Math.atan2(width, length) + 8 * Math.PI / 180;
}
export const POOL_RACK_LEGACY = 'rookie-pool-80um-rack-v1';
export const POOL_RACK_CURRENT = 'rookie-pool-tight-rack-v2';
export type PoolRackProfile = typeof POOL_RACK_LEGACY | typeof POOL_RACK_CURRENT;
export function createLayout(sport: Sport, layout: 'guided' | 'rack', poolRackProfile: PoolRackProfile = POOL_RACK_CURRENT): Ball[] {
  const {width, length, radius:r} = TABLES[sport];
  if (layout === 'guided') {
    const target = ball(1, 0.315*width, 0.315*length);
    const line = -Math.atan2(width, length), aim = guidedAim(sport);
    // A slight cut separates the cue ball from the object ball's path into the corner.
    const ghostX = target.x + 2*r*Math.sin(line), ghostY = target.y - 2*r*Math.cos(line);
    return [ball(0, ghostX + 0.39*length*Math.sin(aim), ghostY - 0.39*length*Math.cos(aim)), target];
  }
  const pool = sport === 'pool'; const baulk = -length/2 + 0.737;
  const balls = [pool ? ball(0, 0, -length*0.30) : ball(0, -0.105, baulk-0.11)];
  const ids = pool ? [1,9,2,3,8,10,11,4,12,5,6,13,7,14,15] : Array.from({length:15}, (_,i)=>i+1);
  const gap = pool && poolRackProfile === POOL_RACK_CURRENT ? 0 : 0.00008;
  const step = 2*r+gap; const apex = pool ? length/4 : length/4+step+0.003;
  for (let row=0, i=0; row<5; row++) for (let col=0; col<=row; col++,i++) {
    balls.push(ball(ids[i], (col-row/2)*step, apex+row*step*Math.sqrt(3)/2));
  }
  if (!pool) balls.push(ball(16, 0.292, baulk), ball(17, -0.292, baulk), ball(18, 0, baulk),
    ball(19, 0, 0), ball(20, 0, length/4), ball(21, 0, length/2-0.324));
  return balls.sort((a,b)=>a.id-b.id);
}
export type EventKind = 'cue' | 'ball' | 'cushion' | 'pocket' | 'landing' | 'settled';
export interface ShotEvent {type: EventKind; time: number; ball: number; other?: number; pocket?: PocketId; x: number; y: number; speed: number}
/** Per-ball, event-split track, packed as time,x,y,z,qx,qy,qz,qw,removed. */
export interface ShotTrack {id:number; data:Float64Array}
export interface ShotTrace {duration:number; events:ShotEvent[]; frames:ShotTrack[]; settled:Ball[]; resultHash:string; physicsHash:string; profileHash:string; geometryHash:string; parametersHash:string; sport:Sport; initial:Ball[]; shot:Shot}
