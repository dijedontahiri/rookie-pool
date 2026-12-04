import type { Sport } from '../domain'
import type { Replay } from './session'

export type ReplaySummary={id:string;name:string;sport:Sport;createdAt:number;duration:number;mode:'practice'|'hotseat';bytes:number}
type Entry={schema:1;summary:ReplaySummary;run:Replay}
const STORE='replays',INDEX='catalog',MAX_BYTES=8*1024*1024,MAX_ENTRIES=16
const open=():Promise<IDBDatabase>=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('rookie-replays-v1',2)
  req.onupgradeneeded=()=>{
    const db=req.result
    if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'summary.id'})
    const catalog=db.createObjectStore(INDEX,{keyPath:'id'})
    const cursor=req.transaction!.objectStore(STORE).openCursor()
    cursor.onsuccess=()=>{const item=cursor.result;if(item){catalog.put((item.value as Entry).summary);item.continue()}}
  }
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
const request=<T>(req:IDBRequest<T>):Promise<T>=>new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
})
export async function archiveShot(run:Replay):Promise<void>{
  const trace=run.trace
  const bytes=trace.frames.reduce((n,t)=>n+t.data.byteLength,0)+
    new Blob([JSON.stringify({...run,trace:{...trace,frames:[]}})]).size
  if(bytes>MAX_BYTES)throw new Error('This shot exceeds the local replay archive limit.')
  const summary:ReplaySummary={id:run.id,name:run.name,sport:run.sport,createdAt:run.createdAt,duration:trace.duration,mode:run.before.match?'hotseat':'practice',bytes}
  const db=await open()
  try{await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction([STORE,INDEX],'readwrite'),store=tx.objectStore(STORE),catalog=tx.objectStore(INDEX)
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)
    // The index lives inside this read/write transaction with the traces. Concurrent tabs serialize eviction.
    const all=catalog.getAll()
    all.onsuccess=()=>{
      const previous:ReplaySummary[]=(all.result as ReplaySummary[]).filter(e=>e.id!==run.id).sort((a,b)=>a.createdAt-b.createdAt)
      let total=previous.reduce((n,e)=>n+e.bytes,bytes)
      while(previous.length&&(previous.length>=MAX_ENTRIES||total>MAX_BYTES)){const old=previous.shift()!;store.delete(old.id);catalog.delete(old.id);total-=old.bytes}
      store.put({schema:1,summary,run} satisfies Entry);catalog.put(summary)
    }
  })}finally{db.close()}
}
export async function listArchived():Promise<ReplaySummary[]>{
  const db=await open()
  try{const rows=await request(db.transaction(INDEX).objectStore(INDEX).getAll()) as ReplaySummary[]
    return rows.sort((a,b)=>b.createdAt-a.createdAt)
  }finally{db.close()}
}
export async function loadArchived(id:string):Promise<Replay|null>{
  const db=await open()
  try{const entry=await request(db.transaction(STORE).objectStore(STORE).get(id)) as Entry|undefined
    return entry?.schema===1?entry.run:null
  }finally{db.close()}
}
