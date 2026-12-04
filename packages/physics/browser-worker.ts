import {loadBilliards, type PhysicsRequest} from './solve.ts';
const wasmUrl = new URL('./rookie-billiards.wasm',import.meta.url);
let engine:ReturnType<typeof loadBilliards> | undefined;
self.onmessage=async function({data}:{data:PhysicsRequest & {id:number}}) {
  try {
    engine ??= fetch(wasmUrl).then(r=>{if(!r.ok)throw Error('The billiards module could not be loaded.');return r.arrayBuffer();}).then(bytes=>loadBilliards(bytes)).catch(error=>{engine=undefined;throw error});
    const result=await (await engine)(data);
    self.postMessage({id:data.id,result}, {transfer:result.frames.map(f=>f.data.buffer)});
  } catch(e) {self.postMessage({id:data.id,error:e instanceof Error?e.message:'The simulation worker failed.'});}
};
