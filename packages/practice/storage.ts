import type { Ball, Sport } from '../domain/index.ts'
import { TABLES } from '../domain/index.ts'
export type Layout={version:1;sport:Sport;name:string;balls:Ball[];angle:number}
const database = ():Promise<IDBDatabase> => new Promise((resolve,reject)=>{
  const req=indexedDB.open('rookie-practice-v1',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('practice')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
export async function stored<T>(key:string):Promise<T|undefined>{
  const db=await database()
  try { return await new Promise((resolve,reject)=>{const req=db.transaction('practice').objectStore('practice').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)}) }
  finally{db.close()}
}
export async function save(key:string,value:unknown){
  const db=await database()
  try { await new Promise<void>((resolve,reject)=>{const tx=db.transaction('practice','readwrite');tx.objectStore('practice').put(value,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)}) }
  finally{db.close()}
}
// Tangent balls form a legal rack. Allow one picometre for computed centre coordinates.
const separationEpsilon = 1e-12
export function legalPosition(sport:Sport,balls:Ball[],id:number,x:number,y:number){
  const {width,length,radius}=TABLES[sport]
  return Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<width/2-radius&&Math.abs(y)<length/2-radius&&balls.every(b=>b.id===id||b.pocketed||Math.hypot(x-b.x,y-b.y)>=2*radius-separationEpsilon)
}
export function readLayout(input:unknown):Layout{
  if(!input||typeof input!=='object')throw Error('A layout must be a JSON object.')
  const l=input as Layout
  if(l.version!==1||!['pool','snooker'].includes(l.sport)||typeof l.name!=='string'||!l.name.trim()||l.name.length>60||!Array.isArray(l.balls)||!Number.isFinite(l.angle))throw Error('Unknown layout format or invalid name, sport or angle.')
  const max=l.sport==='pool'?16:22
  if(l.balls.length<1||l.balls.length>max||new Set(l.balls.map(b=>b?.id)).size!==l.balls.length||!l.balls.some(b=>b?.id===0&&!b.pocketed))throw Error('A layout needs unique balls and a playable white.')
  for(const b of l.balls)if(!b||!Number.isInteger(b.id)||b.id<0||b.id>=max||typeof b.pocketed!=='boolean'||!Number.isFinite(b.x)||!Number.isFinite(b.y)||(!b.pocketed&&!legalPosition(l.sport,l.balls,b.id,b.x,b.y)))throw Error('Balls must fit on the table without overlapping.')
  return {...l,balls:l.balls.map(({id,x,y,pocketed})=>({id,x,y,pocketed}))}
}

/** Read and commit under a single write lock, including across windows and tabs. */
export async function updateStored<T>(key:string, update:(value:T|undefined)=>T):Promise<T>{
  const db=await database()
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('practice','readwrite'), store=tx.objectStore('practice'), read=store.get(key)
      let result:T, failure:unknown
      read.onsuccess=()=>{
        try{result=update(read.result);store.put(result,key)}
        catch(error){failure=error;tx.abort()}
      }
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(failure??tx.error??Error('Could not save on this device.'))
      tx.onerror=()=>reject(failure??tx.error)
    })
  }finally{db.close()}
}
