import {parentPort} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import {loadBilliards} from './solve.ts';
import {LEGACY_GROUNDED_HASH,PHYSICS_HASH} from './pins.ts';
const engine=readFile(new URL('./rookie-billiards.wasm',import.meta.url)).then(b=>loadBilliards(Uint8Array.from(b).buffer));
let legacy;
// An owner dispatches a new job only after receiving the previous result. No timer or idle tick.
parentPort.on('message',async ({id,request})=>{
  try {
    const hash=request.physicsHash??PHYSICS_HASH;
    if(hash!==PHYSICS_HASH&&hash!==LEGACY_GROUNDED_HASH)throw Error('Unsupported physics version.');
    if(hash===LEGACY_GROUNDED_HASH)legacy??=readFile(new URL('./legacy-grounded.wasm',import.meta.url)).then(b=>loadBilliards(Uint8Array.from(b).buffer,LEGACY_GROUNDED_HASH));
    const simulate=await (hash===PHYSICS_HASH?engine:legacy);
    const result=await simulate(request);parentPort.postMessage({id,result},result.frames.map(f=>f.data.buffer));
  }
  catch(e){parentPort.postMessage({id,error:e instanceof Error?e.message:String(e)});}
});
