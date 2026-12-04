import type {Ball, Sport, Shot, ShotTrace} from '../domain/index.ts';
export {sampleShot} from './sample.ts';
export {PHYSICS_HASH,PROFILE_HASHES} from './pins.ts';
export type {Ball, Shot, ShotEvent, ShotTrace, Sport} from '../domain/index.ts';
export class PhysicsClient {
  private worker?:Worker;
  private sequence=0;
  private pending?:{resolve:(trace:ShotTrace)=>void; reject:(reason:Error)=>void};
  simulate(sport:Sport,balls:Ball[],shot:Shot):Promise<ShotTrace> {
    if(this.pending)return Promise.reject(Error('A shot is already being calculated.'));
    if(!this.worker) {
      this.worker=new Worker(new URL('./browser-worker.ts',import.meta.url),{type:'module',name:'rookie-billiards'});
      this.worker.onmessage=({data})=>{
        if(data.id!==this.sequence)return;
        const pending=this.pending;this.pending=undefined;
        if(data.error)pending?.reject(Error(data.error));else pending?.resolve(data.result);
      };
      this.worker.onerror=()=>this.dispose(); this.worker.onmessageerror=()=>this.dispose();
    }
    const id=++this.sequence;
    return new Promise((resolve,reject)=>{this.pending={resolve,reject};this.worker!.postMessage({id,sport,balls,shot});});
  }
  dispose(){this.worker?.terminate();this.worker=undefined;this.pending?.reject(Error('The billiards worker stopped.'));this.pending=undefined;}
}
