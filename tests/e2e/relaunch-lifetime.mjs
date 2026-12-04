import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {closeSync,openSync,writeSync} from 'node:fs'
import {cpus} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {enterRookie} from './entry.mjs'

async function geometryLookupBytes(file){
  const {snapshot,nodes,edges,strings}=JSON.parse(await readFile(file,'utf8'))
  const fields=snapshot.meta.node_fields,links=snapshot.meta.edge_fields
  const size=fields.indexOf('self_size'),count=fields.indexOf('edge_count'),kind=links.indexOf('type')
  const name=links.indexOf('name_or_index'),target=links.indexOf('to_node'),kinds=snapshot.meta.edge_types[kind]
  const indexes=new Set(),offsets=new Uint32Array(nodes.length/fields.length+1)
  let edge=0
  for(let n=0;n<nodes.length;n+=fields.length){
    offsets[n/fields.length]=edge
    const end=edge+links.length*nodes[n+count]
    for(;edge<end;edge+=links.length){
      if(kinds[edges[edge+kind]]==='property'&&strings[edges[edge+name]]==='_geometriesByUniqueId')indexes.add(edges[edge+target])
    }
  }
  offsets[offsets.length-1]=edge
  let bytes=0
  for(const n of indexes){
    const i=n/fields.length
    for(let e=offsets[i];e<offsets[i+1];e+=links.length){
      if(kinds[edges[e+kind]]==='internal'&&strings[edges[e+name]]==='elements')bytes+=nodes[edges[e+target]+size]
    }
  }
  return bytes
}

function verifyPreviews(previews){
  assert.equal(previews.length,12)
  for(const sport of ['pool','snooker']){
    const matches=previews.filter(row=>row.sport===sport)
    for(const kind of ['Buffer','Texture','BindGroup','RenderPipeline','ShaderModule']){
      const counts=matches.map(row=>row.gpu[kind].reachableActive)
      // Each preview has exactly the same camera, geometry and budget as the
      // last preview of this sport. The warm previews establish its live set.
      const warm=Math.max(...counts.slice(1,3))
      assert.ok(counts.slice(3).every(n=>n>0&&n<=warm),`${sport} ${kind} after rebuilding the same room: ${counts.join(', ')}`)
    }
  }
}
function verifyFixed(samples,backend){
  const fixed=samples.filter(row=>row.pass==='fixed').map(row=>row.lifetime)
  for(const row of fixed.slice(2)){
    assert.deepEqual(row.inputs,fixed[0].inputs)
    // A real local opening draw can use either seat. A previously seen allocation
    // count may return. A new high-water mark on a warmed fixed scene is a regression.
    if(backend==='webgl2'){
      for(const kind of Object.keys(row.gl))assert.ok(row.gl[kind]<=Math.max(fixed[0].gl[kind],fixed[1].gl[kind]),'New fixed-room allocation for '+kind)
    }else{
      assert.ok(row.webgpu?.Buffer.reachable>0&&row.webgpu.Texture.reachable>0,'Read WebGPU handles from the visible canvas device')
      for(const kind of ['Buffer','Texture','BindGroup','RenderPipeline','ShaderModule']){
        const count=item=>item.webgpu[kind].reachableActive
        assert.ok(count(row)<=Math.max(count(fixed[0]),count(fixed[1])),'New live GPU '+kind+' objects in an unchanged match venue')
      }
    }
  }
}
function verify(report){
  const {samples,passes,backend,problems}=report
  assert.deepEqual(problems,[]);assert.equal(samples.length,passes*6+5)
  for(const sample of samples){
    assert.equal(sample.idleExtraFrames,0);assert.equal(sample.idleJobs,0);assert.equal(sample.shotSubmissions,1)
    assert.equal(sample.lifetime.contexts,1);assert.equal(sample.lifetime.audioContexts,1)
  }
  for(let i=0;i<6;i++){
    const warm=samples[i+(passes-2)*6].lifetime,last=samples[i+(passes-1)*6].lifetime
    assert.equal(last.workers,warm.workers);assert.deepEqual(last.inputs,warm.inputs)
    if(backend==='webgl2')for(const kind of ['Buffer','Framebuffer','Renderbuffer'])assert.equal(last.gl[kind],warm.gl[kind],samples[i].venue+' '+kind)
    else{
      const available=row=>row.webgpu.Buffer.reachableActive??row.webgpu.Buffer.reachable
      assert.equal(available(last),available(warm),`${samples[i].sport} ${samples[i].venue} retained GPU buffers after venue changes`)
    }
  }
  verifyFixed(samples,backend)
  if(backend==='webgpu')verifyPreviews(report.previews)
  for(const snapshot of report.heapSnapshots??[])assert.equal(snapshot.venueIndexBytes,0,'Disposed venue geometry accumulated in the Babylon ID index')
}
if(process.argv[2]==='--geometry'){
  console.log(await geometryLookupBytes(process.argv[3]));process.exit(0)
}
if(process.argv[2]==='--verify'){
  const raw=JSON.parse(await readFile(process.argv[3],'utf8'));assert.deepEqual(raw.problems,[])
  if(raw.scope==='previews')verifyPreviews(raw.previews)
  else if(raw.scope==='fixed')verifyFixed(raw.samples,raw.backend)
  else verify(raw)
  console.log('PASS',raw.release,raw.backend,raw.samples.length,'measured matches',raw.previews?.length??0,'additional previews');process.exit(0)
}
const output=process.env.ROOKIE_ENDURANCE_EVIDENCE
assert(output,'Set ROOKIE_ENDURANCE_EVIDENCE to the receipt directory')
await mkdir(output,{recursive:true})
const backend=process.env.ROOKIE_ENDURANCE_BACKEND??'webgl2'
assert(['webgl2','webgpu'].includes(backend))
const passes=Number(process.env.ROOKIE_ENDURANCE_PASSES??4)
assert(Number.isInteger(passes)&&passes>=3)
const url=new URL(process.env.ROOKIE_URL??'http://127.0.0.1:4176/')
url.searchParams.set('backend',backend)
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']})
const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1})
const page=await context.newPage()
const cdp=await context.newCDPSession(page),audio=new Set(),problems=[],samples=[]
const canvas=page.locator('.world canvas')
page.on('pageerror',e=>problems.push(e.message))
page.setDefaultTimeout(45000)
cdp.on('WebAudio.contextCreated',e=>audio.add(e.context.contextId))
cdp.on('WebAudio.contextWillBeDestroyed',e=>audio.delete(e.contextId))
await cdp.send('WebAudio.enable')
await page.addInitScript(()=>{
  const frames=[],allocations={},handles={},contexts=[],observed=new WeakSet(),deviceHandles=new WeakMap()
  let worldDevice
  let capture=false,stamp,previous=-1,paints=0,jobs=0,archives=0,world
  const request=requestAnimationFrame.bind(window)
  window.requestAnimationFrame=fn=>request(t=>{const old=stamp;stamp=t;try{fn(t)}finally{stamp=old}})
  const getContext=HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=getContext.apply(this,args)
    if(ctx&&['webgpu','webgl2'].includes(args[0])&&!observed.has(ctx)){
      contexts.push(new WeakRef(ctx));observed.add(ctx)
      if(this.parentElement?.classList.contains('world'))world=this
    }
    return ctx
  }
  const paint=ctx=>{
    if(ctx.canvas!==world)return
    const t=stamp??performance.now()
    if(t===previous)return
    previous=t;paints++
    if(capture)frames.push(t)
  }
  const gl=WebGL2RenderingContext.prototype,clear=gl.clear
  gl.clear=function(...args){paint(this);return clear.apply(this,args)}
  if(typeof GPUCanvasContext!=='undefined'){
    const tex=GPUCanvasContext.prototype.getCurrentTexture,configure=GPUCanvasContext.prototype.configure
    GPUCanvasContext.prototype.configure=function(options){
      if(this.canvas===world)worldDevice=new WeakRef(options.device)
      return configure.call(this,options)
    }
    GPUCanvasContext.prototype.getCurrentTexture=function(){paint(this);return tex.call(this)}
    for(const kind of ['Buffer','Texture','BindGroup','RenderPipeline','ShaderModule']){
      const make=GPUDevice.prototype['create'+kind],type=kind==='Buffer'?GPUBuffer:kind==='Texture'?GPUTexture:null,owners=new WeakMap()
      GPUDevice.prototype['create'+kind]=function(desc){
        const item=make.call(this,desc),counts=deviceHandles.get(this)??{}
        deviceHandles.set(this,counts);const k=counts[kind]??={refs:[],live:0,retired:new WeakSet()}
        k.refs.push(new WeakRef(item));k.live++;owners.set(item,k);return item
      }
      if(type){
        const drop=type.prototype.destroy
        type.prototype.destroy=function(){const k=owners.get(this);if(k){k.live--;k.retired.add(this);owners.delete(this)}return drop.call(this)}
      }
    }
  }
  for(const kind of ['Buffer','Texture','Framebuffer','VertexArray','Program','Renderbuffer']){
    const create=gl['create'+kind],del=gl['delete'+kind],live=new WeakSet()
    allocations[kind]=0;handles[kind]=[]
    gl['create'+kind]=function(...args){const item=create.apply(this,args);if(item){live.add(item);handles[kind].push(new WeakRef(item));allocations[kind]++}return item}
    gl['delete'+kind]=function(item){if(item&&live.delete(item))allocations[kind]--;return del.call(this,item)}
  }
  const post=Worker.prototype.postMessage,put=IDBObjectStore.prototype.put
  Worker.prototype.postMessage=function(msg,...rest){if(msg?.shot&&msg?.balls)jobs++;return post.call(this,msg,...rest)}
  IDBObjectStore.prototype.put=function(value,...rest){if(this.name==='replays'&&value?.run)archives++;return put.call(this,value,...rest)}
  window.endurance={
    counts:()=>({paints,jobs,archives,contexts:contexts.reduce((n,ref)=>n+Number(!!ref.deref()),0),gl:{...allocations}}),
    reachable:()=>Object.fromEntries(Object.entries(handles).map(([name,list])=>{handles[name]=list.filter(ref=>ref.deref());return [name,handles[name].length]})),
    webgpu:()=>{
      const active=worldDevice?.deref(),data=active&&deviceHandles.get(active)
      if(!data)return null
      return Object.fromEntries(Object.entries(data).map(([kind,k])=>{
        k.refs=k.refs.filter(ref=>ref.deref());const reachableActive=k.refs.filter(ref=>!k.retired.has(ref.deref())).length
        return [kind,{...(kind==='Buffer'||kind==='Texture'?{explicitlyLive:k.live}:{}),reachable:k.refs.length,reachableActive}]
      }))
    },
    start:()=>{frames.length=0;capture=true},
    stop:()=>{capture=false;return frames.splice(0)},
  }
})
const cmd=id=>page.locator('[data-cue-command="'+id+'"]')
const stable=()=>page.waitForFunction(()=>!document.querySelector('canvas[data-travelling],.venue-intro,.boot-screen'))
const count=()=>page.evaluate(()=>window.endurance.counts())
async function listeners(expression){
  const {result}=await cdp.send('Runtime.evaluate',{expression,objectGroup:'endurance-listeners'})
  const {listeners}=await cdp.send('DOMDebugger.getEventListeners',{objectId:result.objectId})
  const tallies={}
  for(const {type} of listeners)if(/^(key|pointer|touch|mouse|wheel|visibility|resize|blur|contextmenu)/.test(type))tallies[type]=(tallies[type]??0)+1
  await cdp.send('Runtime.releaseObjectGroup',{objectGroup:'endurance-listeners'})
  return tallies
}
async function snapshot(){
  await cdp.send('HeapProfiler.collectGarbage')
  const heap=await cdp.send('Runtime.getHeapUsage'),dom=await cdp.send('Memory.getDOMCounters')
  const local=await count(),mib=bytes=>+(bytes/1048576).toFixed(2)
  return {...local,reachable:await page.evaluate(()=>window.endurance.reachable()),webgpu:await page.evaluate(()=>window.endurance.webgpu()),audioContexts:audio.size,workers:page.workers().length,jsHeapMiB:mib(heap.usedSize),backingStorageMiB:mib(heap.backingStorageSize),
    dom,inputs:{window:await listeners('window'),document:await listeners('document'),canvas:await listeners('document.querySelector(".world canvas")')}}
}
async function heapSnapshot(pass){
  const file=join(output,backend+'-pass-'+pass+'.heapsnapshot'),dest=openSync(file,'w')
  const collect=({chunk})=>writeSync(dest,chunk)
  cdp.on('HeapProfiler.addHeapSnapshotChunk',collect)
  try{await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false})}
  finally{cdp.off('HeapProfiler.addHeapSnapshotChunk',collect);closeSync(dest)}
  details.heapSnapshots.push({pass,venueIndexBytes:await geometryLookupBytes(file)})
}
const combinations=[['pool','arena','performance'],['snooker','foundry','balanced'],['pool','club','high'],
  ['snooker','arena','performance'],['pool','foundry','balanced'],['snooker','club','high']]
const matrix=Array.from({length:passes},(_,index)=>combinations.map(c=>({pass:index+1,c}))).flat()
// Finish on one fixed scene. Shader variants for different venues, budgets and rack
// appearances legitimately warm their shared cache during the rotating matrix.
const fixed=Array.from({length:5},()=>({pass:'fixed',c:combinations.at(-1)}))
const previewsOnly=process.argv.includes('--venues'),fixedOnly=process.argv.includes('--same-room')
if(previewsOnly)assert.equal(backend,'webgpu')
const details={release:'',browser:browser.version(),device:cpus()[0].model,backend,viewport:[1440,900],dpr:1,scope:previewsOnly?'previews':fixedOnly?'fixed':'all',previews:[],heapSnapshots:[],
  passes,method:'One isolated Chrome process and one persistent tab. Every setup, match, quality change, stroke and exit uses player controls. Counts use native context weak references after Chrome GC, CDP WebAudio, live workers, CDP DOM listeners and WebGL create/delete calls. Frame times are display submission intervals of the actual world canvas during a 1100 ms section of a break. They exclude physical display latency and GPU driver-internal memory.',samples,problems}
try{
  await page.goto(url.href);await enterRookie(page);await cmd('play').waitFor()
  details.release=await page.locator('meta[name=rookie-build]').getAttribute('content')
  const actual=await canvas.getAttribute('data-graphics');assert.equal(actual,backend==='webgl2'?'WebGL 2':'WebGPU')
  for(const {pass,c:[sport,venue,preset]} of (previewsOnly?[]:fixedOnly?fixed:[...matrix,...fixed])){
    await cmd('settings').click();await cmd('tab-system').click()
    const quality=cmd('settings-quality')
    for(let i=0;i<4&&(await quality.innerText()).toLowerCase()!==preset;i++)await quality.click()
    assert.equal((await quality.innerText()).toLowerCase(),preset)
    await page.getByRole('button',{name:'Close dialog'}).click();const setupAt=performance.now();await cmd('play').click()
    await cmd('sport-'+sport).click();await cmd('venue-'+venue).click();await cmd('opponent-local').click()
    await page.locator('.start-match:enabled').waitFor();const setupMs=Math.round(performance.now()-setupAt);await cmd('start-match').click()
    const intro=page.locator('.venue-intro');if(await intro.isVisible())await intro.getByRole('button',{name:/Skip/}).click()
    await cmd('take-turn').click();await canvas.focus();await stable();await page.waitForTimeout(900)
    const resolution=await canvas.evaluate(c=>[c.width,c.height]);assert.equal(await canvas.getAttribute('data-quality'),preset)
    const still=await count();await page.waitForTimeout(1100);const after=await count()
    assert.equal(after.paints,still.paints,'Idle frame submission');assert.equal(after.jobs,still.jobs,'Idle solver job')
    await page.keyboard.press('Space');await page.locator('.game.in-motion').waitFor()
    // Repeated impact while balls are in flight must not enqueue a second solver command.
    await page.keyboard.press('Space');await page.evaluate(()=>window.endurance.start());await page.waitForTimeout(1100)
    const times=await page.evaluate(()=>window.endurance.stop())
    const intervals=times.slice(1).map((t,i)=>t-times[i]).filter(t=>t>.5).sort((a,b)=>a-b)
    assert.ok(intervals.length>5,'Actual GPU table output during the shot')
    await page.waitForFunction(()=>!document.querySelector('.game.in-motion'))
    await page.waitForFunction(n=>window.endurance.counts().archives===n+1,still.archives)
    const shot=await count();assert.equal(shot.jobs,still.jobs+1,'One accepted solve per stroke')
    await page.getByRole('button',{name:'Pause menu'}).click();await cmd('title').click();await cmd('play').waitFor();await stable()
    await page.waitForTimeout(700)
    const lifetime=await snapshot(),qt=q=>+intervals[Math.floor((intervals.length-1)*q)].toFixed(1)
    const sample={pass,sport,venue,preset,resolution,setupMs,idleExtraFrames:after.paints-still.paints,idleJobs:after.jobs-still.jobs,
      shotSubmissions:shot.jobs-still.jobs,shotFrames:intervals.length+1,frameMs:{p50:qt(.5),p95:qt(.95),p99:qt(.99),max:qt(1)},lifetime}
    samples.push(sample);console.log('cycle',backend,pass,sport,venue,preset,lifetime.jsHeapMiB,lifetime.gl.Texture,lifetime.dom.jsEventListeners,lifetime.contexts,lifetime.audioContexts,sample.frameMs.p95)
    if(process.env.ROOKIE_ENDURANCE_RETAINERS&&sport==='snooker'&&venue==='club'&&typeof pass==='number'&&pass>=passes-1)await heapSnapshot(pass)
  }
  if(backend==='webgpu'&&!fixedOnly){
    await cmd('play').click();await cmd('venue-arena').click()
    for(let i=0;i<12;i++){
      const sport=i%2?'snooker':'pool';await cmd('sport-'+sport).click();await page.locator('.start-match:enabled').waitFor()
      await page.waitForTimeout(250);await cdp.send('HeapProfiler.collectGarbage')
      const gpu=await page.evaluate(()=>window.endurance.webgpu());details.previews.push({sport,gpu})
      console.log('preview',sport,Object.fromEntries(Object.entries(gpu).map(([k,v])=>[k,v.reachableActive])))
    }
  }
  if(previewsOnly){assert.deepEqual(problems,[]);verifyPreviews(details.previews)}
  else if(fixedOnly){assert.deepEqual(problems,[]);verifyFixed(samples,backend)}
  else verify(details)
  details.passed=true
}catch(e){details.failure=String(e);console.error(await page.locator('body').innerText().catch(()=>''));throw e}
finally{await writeFile(join(output,backend+(previewsOnly?'-previews':fixedOnly?'-same-room':'-cycles')+'.json'),JSON.stringify(details,null,2)+'\n');await browser.close()}
