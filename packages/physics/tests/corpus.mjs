import {makeSideBreak} from '../../practice/drills.ts';
import {createLayout, guidedAim, powerToSpeed, POOL_RACK_LEGACY, TABLES} from '../../domain/index.ts';
export const shot = (aimRadians=0,cueSpeedMps=1.55,tipSide=0,tipTop=0) => ({aimRadians,cueSpeedMps,tipSide,tipTop});
export const ball = (id,x,y) => ({id,x,y,pocketed:false});
export const scenario = (sport,balls,stroke) => ({sport,balls,shot:stroke});
export function corpus() {
  const cases = [];
  for (const sport of ['pool','snooker']) {
    cases.push([`${sport}/guided`,scenario(sport,createLayout(sport,'guided'),shot(guidedAim(sport)))],
      [`${sport}/maximum-rack`,scenario(sport,createLayout(sport,'rack'),shot(0,6.5))]);
  }
  const sideBreak=makeSideBreak();
  cases.push(['pool/tight-centre',scenario('pool',createLayout('pool','rack'),shot(0,powerToSpeed(82)))],
    ['pool/legacy-centre',scenario('pool',createLayout('pool','rack',POOL_RACK_LEGACY),shot(0,powerToSpeed(82)))],
    ['pool/side-break',scenario('pool',sideBreak.layout.balls,shot(sideBreak.layout.angle,powerToSpeed(sideBreak.power)))]);
  for(const spin of [-1,0,1]) {
    cases.push([`top/${spin}`,scenario('pool',[ball(0,0,0),ball(1,0,0.10)],shot(0,1,0,spin))],
      [`side/${spin}`,scenario('pool',[ball(0,0.3,0.3)],shot(-Math.PI/2,1.5,spin))]);
  }
  for(const speed of [0.65,4]) for(const y of [0.032,0.05]) cases.push([`side-jaw/${speed}/${y}`,scenario('pool',[ball(0,0.36,y)],shot(-Math.PI/2,speed))]);
  const r=TABLES.pool.radius;
  cases.push(['frozen pair',scenario('pool',[ball(0,0,0),ball(1,0,2*r)],shot(0,1.22))],
    ['simultaneous pair',scenario('pool',[ball(0,0,-0.5),ball(1,-r,0),ball(2,r,0)],shot())],
    ['grazing cut',scenario('pool',[ball(0,0,-0.5),ball(1,2*r-0.0001,0)],shot(0,6.5))]);
  return cases;
}
