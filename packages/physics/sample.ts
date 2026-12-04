import {TABLES,type Ball,type Quaternion,type ShotTrace,type ShotTrack} from '../domain/index.ts';
const stride=9;
function pose(track:ShotTrack,i:number):Ball {
  const a=track.data;
  return {id:track.id,x:a[i+1],y:a[i+2],z:a[i+3],q:[a[i+4],a[i+5],a[i+6],a[i+7]],pocketed:Boolean(a[i+8])};
}
export const lastBall=(track:ShotTrack)=>pose(track,track.data.length-stride);
function interval(track:ShotTrack,time:number):[number,number,number] {
  const a=track.data;
  let lo=0,hi=a.length/stride-1;
  if(time<=a[0])return [0,0,0];
  if(time>=a[hi*stride])return [hi*stride,hi*stride,0];
  while(lo+1<hi){const m=(lo+hi)>>>1;if(a[m*stride]<=time)lo=m;else hi=m;}
  const i=lo*stride,j=hi*stride;
  return [i,j,(time-a[i])/(a[j]-a[i])];
}

/** An optical tracking point from the very same event-split samples used to draw the ball. */
export function trackPosition(track:ShotTrack,time:number) {
  const [i,j,f]=interval(track,time),a=track.data;
  return {x:a[i+1]+f*(a[j+1]-a[i+1]),y:a[i+2]+f*(a[j+2]-a[i+2]),z:a[i+3]+f*(a[j+3]-a[i+3])};
}
export function trackPoint(track:ShotTrack,time:number){
  const {x,y}=trackPosition(track,time)
  return {x,y}
}
type FallSpin={start:number;end:number;halfRate:number;axis:number[]}
const falls=new WeakMap<ShotTrack,FallSpin|null>();
function multiply([x,y,z,w]:Quaternion,[a,b,c,d]:Quaternion):Quaternion {
  return [w*a+d*x+y*c-z*b,w*b+d*y+z*a-x*c,w*c+d*z+x*b-y*a,w*d-x*a-y*b-z*c];
}
/** Both pinned solvers hold the recorded orientation at capture. Carry the last measured
 * rotation through the exposed fall. Future tracks that retain rotation play as recorded. */
function measuredFall(trace:ShotTrace,track:ShotTrack):FallSpin|null {
  const event=trace.events.find(e=>e.type==='pocket'&&e.ball===track.id);
  if(!event)return null;
  const a=track.data,[at]=interval(track,event.time);
  let before=at-stride;
  while(before>=0&&a[at]-a[before]<1e-6)before-=stride;
  if(before<0||Math.abs(a[at]-event.time)>1e-6)return null;
  const q=pose(track,at).q!,p=pose(track,before).q!;
  const [x,y,z,w]=multiply(q,[-p[0],-p[1],-p[2],p[3]]);
  const sine=Math.hypot(x,y,z);
  if(sine<1e-9)return null;
  for(let i=at+stride;i<a.length;i+=stride){
    const dot=q[0]*a[i+4]+q[1]*a[i+5]+q[2]*a[i+6]+q[3]*a[i+7];
    if(Math.abs(dot)<1-1e-9)return null;
    if(a[i+8])return {start:event.time,end:a[i],axis:[x/sine,y/sine,z/sine],halfRate:Math.atan2(sine,w)/(a[at]-a[before])};
  }
  return null;
}
function rotateInPocket(trace:ShotTrace,track:ShotTrack,time:number,b:Ball){
  if(b.pocketed||b.z! >= TABLES[trace.sport].radius-1e-9)return b;
  if(!falls.has(track))falls.set(track,measuredFall(trace,track));
  const fall=falls.get(track);
  if(!fall||time<=fall.start||time>=fall.end)return b;
  // Once the iron completely hides the ball, meet the archived collector pose with
  // zero angular correction at both ends, including for a backwards seek.
  const u=Math.min(1,(fall.end-time)/Math.min(.006,(fall.end-fall.start)*.06));
  const angle=fall.halfRate*(time-fall.start)*u*u*(3-2*u),s=Math.sin(angle);
  const [x,y,z]=fall.axis;
  b.q=multiply([s*x,s*y,s*z,Math.cos(angle)],b.q!);
  return b;
}
export function sampleShot(trace:ShotTrace,time:number):Ball[] {
  return trace.frames.map(track=>{
    const a=track.data,[i,j,f]=interval(track,time);
    if(i===j)return rotateInPocket(trace,track,time,pose(track,i));
    const lerp=(offset:number)=>a[i+offset]+f*(a[j+offset]-a[i+offset]);
    const dot=a[i+4]*a[j+4]+a[i+5]*a[j+5]+a[i+6]*a[j+6]+a[i+7]*a[j+7];
    // The core integrates a continuous quaternion and retains its sign. At maximum
    // snooker spin an 8.3 ms interval can exceed half a turn. Flipping the sign
    // here would reverse that recorded turn. Sampling keeps each arc below 2π.
    const halfAngle=Math.acos(Math.min(1,Math.max(-1,dot)));
    const sine=Math.sin(halfAngle);
    const left=sine>1e-7?Math.sin((1-f)*halfAngle)/sine:1-f;
    const right=sine>1e-7?Math.sin(f*halfAngle)/sine:f;
    const q=[4,5,6,7].map(k=>left*a[i+k]+right*a[j+k]) as Quaternion;
    const mag=Math.hypot(...q);for(let k=0;k<4;k++)q[k]/=mag;
    return rotateInPocket(trace,track,time,{id:track.id,x:lerp(1),y:lerp(2),z:lerp(3),q,pocketed:Boolean(a[i+8])});
  });
}
