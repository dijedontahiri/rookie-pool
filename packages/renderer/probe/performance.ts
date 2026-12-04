import { PhysicsClient, sampleShot } from '../../physics';
import { createLayout, type Sport } from '../../domain';
import type { TableView } from '../src';
import { liveFraming } from '../src/live-framing';

export async function denseBreak(view:TableView,sport:Sport) {
  const physics=new PhysicsClient();
  try{
    const initial=createLayout(sport,'rack');
    const object=initial.find(b=>b.id===1)!,cue=initial.find(b=>b.id===0)!;
    const angle=Math.atan2(cue.x-object.x,object.y-cue.y);
    const trace=await physics.simulate(sport,initial,{aimRadians:angle,cueSpeedMps:5.9,tipSide:.01,tipTop:.07});
    view.setBalls(initial);
    view.setAim({angle,side:0,top:0,power:.9,guide:false,visible:true});
    view.presentFrame();
    view.setAim({angle,side:0,top:0,power:.9,guide:false,visible:false});
    const sideline=liveFraming(trace);
    const phases=new Set<string>();
    const intervals:number[]=[],renderCost:number[]=[];let previous=0,first=0;
    await new Promise<void>((resolve)=>{
      function update(timestamp:number){
        if(!first)first=timestamp;
        const t=(timestamp-first)/1000;
        view.setBalls(sampleShot(trace,t),{trace,seconds:t,rate:1,live:true});view.followPlay(sideline(t));view.presentFrame();
        const frame=view.diagnostics();phases.add(frame.camera.phase??'');
        if(t>.25&&previous){intervals.push(timestamp-previous);renderCost.push(frame.mainRenderMs);}
        previous=timestamp;
        if(t<trace.duration)requestAnimationFrame(update);else resolve();
      }
      requestAnimationFrame(update);
    });
    const stats=(values:number[])=>{const v=values.slice().sort((a,b)=>a-b);const q=(n:number)=>Number(v[Math.min(v.length-1,Math.floor(n*v.length))].toFixed(2));return {p50:q(.5),p95:q(.95),p99:q(.99)};};
    view.followPlay(null);view.setBalls(trace.settled);
    return {hash:trace.resultHash,traceDuration:trace.duration,measuredAfterSeconds:.25,measuredThroughSeconds:trace.duration,eventCount:trace.events.length,framesSampled:intervals.length,phases:[...phases],frameIntervalMs:stats(intervals),mainRenderMs:stats(renderCost)};
  }finally{physics.dispose();}
}

/** A repeatable shutter exposure of the struck white before first contact. */
export async function shutterFrame(view:TableView,sport:Sport){
  const physics=new PhysicsClient()
  try{
    const initial=createLayout(sport,'rack'),white=initial.find(b=>b.id===0)!
    const trace=await physics.simulate(sport,initial,{aimRadians:.46,cueSpeedMps:5.4,tipSide:0,tipTop:.05})
    const seconds=.072,balls=sampleShot(trace,seconds),cue=balls.find(b=>b.id===0)!
    view.setAim({angle:.46,side:0,top:.05,power:.90,guide:false,visible:false})
    return (enabled:boolean)=>{
      view.setBalls(balls,enabled?{trace,seconds,rate:1}:undefined);view.presentFrame()
      return {cue:view.project(cue.x,cue.y,cue.z!),initial:white,hash:trace.resultHash,diagnostics:view.diagnostics()}
    }
  }finally{physics.dispose()}
}
