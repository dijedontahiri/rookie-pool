import {Worker} from 'node:worker_threads'
import {randomUUID} from 'node:crypto'

export class ShotWorkers{
  slots=[];queue=[];reserved=0;closed=false
  constructor(size=2,queueLimit=4){this.size=size;this.capacity=size+queueLimit}
  reserve(){
    if(this.closed||this.reserved>=this.capacity)return null
    this.reserved++;let used=false
    return {
      release:()=>{if(!used){used=true;this.reserved--}},
      run:(request)=>new Promise((resolve,reject)=>{
        if(used||this.closed){if(!used){used=true;this.reserved--}reject(Error('WORKER_UNAVAILABLE'));return}
        used=true;this.queue.push({id:randomUUID(),request,resolve,reject});this.pump()
      })
    }
  }
  makeSlot(){
    const worker=new Worker(new URL('../../packages/physics/node-worker.mjs',import.meta.url),{resourceLimits:{maxOldGenerationSizeMb:128}})
    const slot={worker,job:null,timer:null,failed:false}
    this.slots.push(slot)
    const fail=()=>{
      if(slot.failed)return;slot.failed=true
      clearTimeout(slot.timer)
      if(slot.job){slot.job.reject(Error('SIMULATION_FAILED'));this.reserved--;slot.job=null}
      this.slots=this.slots.filter(s=>s!==slot);void worker.terminate();if(!this.closed)this.pump()
    }
    worker.on('error',fail);worker.on('exit',fail)
    worker.on('message',m=>{
      if(!slot.job||m.id!==slot.job.id){fail();return}
      const job=slot.job;slot.job=null;clearTimeout(slot.timer);this.reserved--
      if(m.error)job.reject(Error('SIMULATION_FAILED'));else job.resolve(m.result)
      this.pump()
    })
    slot.fail=fail;return slot
  }
  pump(){
    while(this.queue.length&&!this.closed){
      const slot=this.slots.find(s=>!s.job)??(this.slots.length<this.size?this.makeSlot():null)
      if(!slot)return
      slot.job=this.queue.shift();slot.timer=setTimeout(slot.fail,8000)
      slot.worker.postMessage({id:slot.job.id,request:slot.job.request})
    }
  }
  async close(){this.closed=true;for(const job of this.queue){this.reserved--;job.reject(Error('WORKER_UNAVAILABLE'))}this.queue=[]
    await Promise.allSettled(this.slots.map(s=>s.worker.terminate()))}
}
