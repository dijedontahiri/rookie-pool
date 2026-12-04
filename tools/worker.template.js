const version = "__BUILD_ID__"
const manifestHash = "__MANIFEST_HASH__"
const absolute = key => new URL(key,self.registration.scope).href
const prefix = 'rookie-venue:' + encodeURIComponent(new URL(self.registration.scope).pathname) + ':'
const metadata = prefix + 'clients'
const packKey = id => prefix + id
const validId = id => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id)
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
const leases = new Map()
let activeSave
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
const leaseKey = client => absolute('.rookie-client/'+client)
async function pin(client,id) {
  if(!client || !validId(id)) return
  leases.set(client,id)
  // Quota failure here must leave already-downloaded files and existing user layouts available.
  try { await (await caches.open(metadata)).put(leaseKey(client),new Response(id)) } catch {}
}
async function pinned(client) {
  if(!client) return undefined
  if(leases.has(client)) return leases.get(client)
  const result=await (await caches.open(metadata)).match(leaseKey(client))
  const id=result && await result.text()
  if(validId(id)){leases.set(client,id);return id}
}
async function completed(id,verifyEntries=false) {
  if(!validId(id)) return undefined
  for(const name of [packKey(id),'rookie-venue-'+id]) {
    if(!await caches.has(name))continue
    const cache=await caches.open(name), marker=await cache.match(absolute('offline.json'))
    if(!marker)continue
    if(verifyEntries){
      const manifest=await marker.json(), urls=new Set((await cache.keys()).map(k=>k.url))
      if(manifest.id!==id||!manifest.entries.every(e=>urls.has(absolute(e.url))))continue
    }
    return cache
  }
}
async function knownReleases() {
  return (await caches.keys()).reverse().map(name=>name.startsWith(prefix)?name.slice(prefix.length):name.match(/^rookie-venue-([0-9a-f]{16})$/)?.[1]).filter(validId)
}
async function prune() {
  const windows=await self.clients.matchAll({includeUncontrolled:true,type:'window'}), live=new Set(windows.map(c=>c.id))
  const meta=await caches.open(metadata), protectedIds=new Set([version])
  for(const key of await meta.keys()){
    const id=new URL(key.url).pathname.split('/').pop()
    if(live.has(id)){const v=await pinned(id);if(v)protectedIds.add(v)}
    else {leases.delete(id);await meta.delete(key)}
  }
  const completeIds=[]
  for(const id of await knownReleases()) if(await completed(id))completeIds.push(id)
  // Keep a previous working release and every version still leased by a live table.
  for(const id of completeIds.slice(0,2))protectedIds.add(id)
  for(const name of await caches.keys()){
    if(!name.startsWith(prefix))continue
    const id=name.slice(prefix.length)
    if(validId(id)&&!protectedIds.has(id))await caches.delete(name)
  }
}
async function save(id,port) {
  const reply=data=>{try{port.postMessage(data)}catch{}}
  if(await completed(id,true)){reply({done:true});return}
  if(id!==version)throw Error('A newer version is available. Reopen the table online to download its files.')
  const response=await fetch(absolute('offline.json'),{cache:'no-store'})
  if(!response.ok)throw Error('Download index unavailable. Check the connection and try again.')
  const bytes=await response.arrayBuffer()
  if(await hash(bytes)!==manifestHash)throw Error('The game updated during download. Reload to save the new version.')
  const manifest=JSON.parse(new TextDecoder().decode(bytes))
  if(manifest.id!==id)throw Error('The game updated. Reopen the table online to save again.')
  const cache=await caches.open(packKey(id))
  // The manifest is written last. This also repairs a cache whose content was partly evicted.
  await cache.delete(absolute('offline.json'))
  try {
    let received=0
    for(const item of manifest.entries){
      const key=absolute(item.url)
      if(!await cache.match(key)){
        const file=await fetch(key,{cache:'no-store'})
        if(!file.ok)throw Error('Download interrupted. Retry to resume saving the table.')
        const body=await file.clone().arrayBuffer()
        if(body.byteLength!==item.size||await hash(body)!==item.hash)throw Error('An asset changed during download. Reload and try again.')
        await cache.put(key,file)
      }
      received+=item.size;reply({received,total:manifest.size})
    }
    await cache.put(absolute('offline.json'),new Response(bytes,{headers:{'Content-Type':'application/json'}}))
  } catch(error) {
    if(error.name==='QuotaExceededError'){
      await caches.delete(packKey(id));throw Error('Browser storage is full. Your existing layouts are safe. Free space and retry.')
    }
    throw error
  }
  try{await prune()}catch{}
  reply({done:true})
}
self.addEventListener('message',event=>{
  const port=event.ports[0];if(!port)return
  const action=typeof event.data==='string'?event.data:event.data?.action
  const id=validId(event.data?.version)?event.data.version:version
  event.waitUntil((async()=>{
    await pin(event.source?.id,id)
    if(action==='status'){port.postMessage({done:!!await completed(id,true)});return}
    if(action!=='save')return
    if(activeSave){port.postMessage({error:'Another window is saving the table. Try again when it finishes.'});return}
    activeSave=save(id,port).finally(()=>{activeSave=null});await activeSave
  })().catch(e=>port.postMessage({error:e.message||'Could not save the table.'})))
})
async function navigation(event){
  let live
  try {
    live=await fetch(event.request)
    if(live.ok){
      const html=await live.clone().text(), id=html.match(/<meta name="rookie-build" content="([0-9a-f]{16})">/)?.[1]
      await pin(event.resultingClientId,id??version);return live
    }
  }catch{}
  for(const id of [await pinned(event.clientId),...await knownReleases()]){
    const cache=await completed(id,true), shell=cache && await cache.match(absolute('index.html'))
    if (shell) {
      await pin(event.resultingClientId, id)
      // Static hosts can redirect /index.html to /. A navigation request with
      // manual redirect handling cannot consume that redirected response offline.
      if (!shell.redirected) return shell
      const headers = new Headers(shell.headers)
      headers.delete('Content-Encoding')
      headers.delete('Content-Length')
      return new Response(shell.body, { status: shell.status, headers })
    }
  }
  return live || Response.error()
}
self.addEventListener('fetch',event=>{
  const request=event.request
  if(request.method!=='GET'||!request.url.startsWith(self.registration.scope))return
  if(request.mode==='navigate'){event.respondWith(navigation(event));return}
  event.respondWith((async()=>{
    const clientVersion=await pinned(event.clientId)
    const cache=await completed(clientVersion||version)
    const hit=cache && await cache.match(request.url)
    if(hit)return hit
    // Dedicated workers have their own client ID. Their revisioned URLs identify the exact artifact.
    if(!clientVersion && /\/assets\/[^/]+-[\w-]{8,}\.\w+$/.test(new URL(request.url).pathname)){
      for(const id of await knownReleases()){
        const candidate=await completed(id), previous=candidate && await candidate.match(request.url)
        if(previous)return previous
      }
    }
    return fetch(request)
  })())
})
