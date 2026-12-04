import path from 'node:path'
import {readFile,stat} from 'node:fs/promises'

/** Follow completed Vite builds on navigation. Concurrent misses share one bounded manifest read. */
export function webAssets(root){
  let id=null,files=new Set(),inFlight=null,checked=0
  const manifest=path.join(root,'offline.json')
  async function refresh(){
    if(inFlight)return inFlight
    const delay=Math.max(0,125-(performance.now()-checked))
    inFlight=(async()=>{
      if(delay>0)await new Promise(ok=>setTimeout(ok,delay))
      checked=performance.now()
      try{
        const info=await stat(manifest)
        if(!info.isFile()||info.size>2*1024*1024)return
        const data=JSON.parse(await readFile(manifest,'utf8'))
        if(!/^[a-f0-9]{16}$/.test(data.id)||!Array.isArray(data.entries)||data.entries.length>4096)return
        const next=new Set(['/index.html','/sw.js','/offline.json'])
        for(const e of data.entries){
          if(typeof e.url==='string'&&path.posix.normalize(e.url)===e.url&&!e.url.includes('..')&&!e.url.startsWith('/')&&!e.url.includes('\\'))next.add('/'+e.url)
        }
        files=next;id=data.id
      }catch{/* Vite may briefly remove or replace the manifest while rebuilding. */}
    })().finally(()=>{inFlight=null})
    return inFlight
  }
  async function has(file){
    if(!files.has(file)&&(file.startsWith('/assets/')||file.startsWith('/circuit/')))await refresh()
    return files.has(file)
  }
  async function shell(){
    // Only send a shell whose stamped generation's allowlist has already been installed.
    // A half-written build receives a retryable response, without serving references to unknown chunks.
    try{
      const html=await readFile(path.join(root,'index.html'))
      const generation=/<meta name="rookie-build" content="([a-f0-9]{16})">/.exec(html.toString('utf8'))?.[1]
      if(!generation)return null
      if(generation!==id)await refresh()
      return id===generation?html:null
    }catch{return null}
  }
  return {refresh,has,shell}
}
