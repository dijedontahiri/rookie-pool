import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { TABLES } from '../../domain/index.ts'
import { loadBilliards } from '../../physics/solve.ts'
import { LEGACY_GROUNDED_HASH } from '../../physics/pins.ts'
import { sampleShot } from '../../physics/sample.ts'
import { freshState,packageShot } from '../../../apps/server/match.mjs'

const out=process.env.ROOKIE_RENDER_EVIDENCE
if(!out)throw Error('Set ROOKIE_RENDER_EVIDENCE for the pocket playback captures.')
await mkdir(out,{recursive:true})
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url))).buffer)
const historic=await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/legacy-grounded.wasm',import.meta.url))).buffer,LEGACY_GROUNDED_HASH)
// Object-ball line relative to the physical drop chord. The white starts 33 mm off the collision point.
const fixtures=[
  ['pool','foot-right','rattle',14,-.024,.95],['pool','foot-right','reject',14,-.036,.95],
  ['pool','side-right','rattle',-50,-.069,.85],['pool','side-right','reject',-58,-.048,.95],
  ['pool','foot-right','shallow',-45,-.048,.95],['pool','side-right','shallow',-52,-.036,.95],
  ['snooker','foot-right','rattle',-27,.012,.95],['snooker','foot-right','reject',0,.036,.95],
  ['snooker','side-right','rattle',-52,-.048,.95],['snooker','side-right','reject',-58,-.039,.95],
  ['snooker','foot-right','shallow',-36,0,.95],['snooker','side-right','shallow',-58,-.042,.95],
]
function fixture(sport,id,degrees,offset,speed){
  const t=TABLES[sport],p=t.pockets.find(p=>p.id===id)
  const a=degrees*Math.PI/180,f=id.startsWith('side')?[1,0]:[Math.SQRT1_2,Math.SQRT1_2],cross=[-f[1],f[0]]
  const dx=f[0]*Math.cos(a)+cross[0]*Math.sin(a),dy=f[1]*Math.cos(a)+cross[1]*Math.sin(a)
  const x=(p.drop[0]+p.drop[2])/2+offset*cross[0]-.20*dx,y=(p.drop[1]+p.drop[3])/2+offset*cross[1]-.20*dy
  const gap=2*t.radius+.033
  return {sport,balls:[{id:0,x:x-gap*dx,y:y-gap*dy,pocketed:false},{id:1,x,y,pocketed:false}],
    shot:{aimRadians:-Math.atan2(dx,dy),cueSpeedMps:speed,tipSide:0,tipTop:0}}
}
const imageBytes=url=>Buffer.from(url.split(',')[1],'base64')
const rows=[]
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
try{
  for(const sport of ['pool','snooker']){
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(origin+'/packages/renderer/probe/?backend='+(process.env.ROOKIE_BACKEND??'webgpu')+'&sport='+sport)
    await page.waitForFunction(()=>window.rookieProbe||document.querySelector('output')?.textContent!=='Loading venue',null,{timeout:45000})
    assert.ok(await page.evaluate(()=>!!window.rookieProbe),await page.locator('output').textContent())
    for(const [game,id,kind,degrees,offset,speed] of fixtures.filter(f=>f[0]===sport)){
      const input=fixture(game,id,degrees,offset,speed),trace=await solve(input)
      const table=TABLES[sport],pocket=table.pockets.find(p=>p.id===id),events=trace.events.filter(e=>e.ball===1)
      const jaws=events.filter(e=>e.type==='cushion'&&table.cushions[e.other].kind==='jaw')
      const pot=events.find(e=>e.type==='pocket')
      assert(jaws.length>0)
      assert.equal(Boolean(pot),kind!=='reject')
      if(pot)assert.equal(pot.pocket,id)
      if(kind==='rattle')assert(new Set(jaws.map(e=>e.other)).size>=2)
      const poses=trace.frames.find(b=>b.id===1).data
      let hidden
      for(let i=0;i<poses.length;i+=9)if(poses[i+8]){hidden=poses[i];break}
      const film=[['approach',Math.max(0,jaws[0].time-.08)],...jaws.map((e,i)=>['jaw '+(i+1),e.time])]
      if(pot)film.push(['approach lip',pot.time-.15],['before lip',pot.time-.035],['crossing',pot.time],
        ['fall 60 ms',pot.time+.060],['fall 95 ms',pot.time+.095],['fall 125 ms',pot.time+.125],
        ['last live',hidden-.000001],['removed',hidden+.000001])
      else film.push(['leaving jaw',jaws.at(-1).time+.08],['return to bed',jaws.at(-1).time+.25],['settled',trace.duration])
      const frames=film.sort((a,b)=>a[1]-b[1]).map(([label,time])=>({label,time,balls:sampleShot(trace,time)}))
      const row={sport,id,kind,degrees,offset,speed,hash:trace.resultHash,firstContact:trace.events.find(e=>e.type==='ball')?.time,
        jaws:jaws.map(e=>({time:e.time,speed:e.speed,segment:e.other})),capture:pot?{time:pot.time,speed:pot.speed,removed:hidden}:null,lenses:{}}
      const path=[]
      for(let time=Math.max(0,jaws[0].time-.10);time<=(hidden??trace.duration);time+=1/120)path.push(sampleShot(trace,time).find(b=>b.id===1))
      const contacts=jaws.map(e=>({ball:sampleShot(trace,e.time).find(b=>b.id===1),segment:e.other}))
      row.clearance=await page.evaluate(async opts=>{
        const {inspectFlight}=await import('/packages/renderer/probe/pocket-playback.ts')
        return inspectFlight(window.rookieProbe,opts.sport,opts.path,opts.contacts)
      },{sport,path,contacts})
      console.log('geometry',sport,id,kind,row.clearance)
      for(const lens of ['low','seated','overhead']){
        const result=await page.evaluate(async opts=>{
          const {inspectPassage}=await import('/packages/renderer/probe/pocket-playback.ts')
          return inspectPassage(window.rookieProbe,opts.sport,opts.lens,opts.pocket,opts.aim,opts.frames)
        },{sport,lens,pocket,aim:input.shot.aimRadians,frames})
        const name=sport+'-'+id+'-'+kind+'-'+lens
        await writeFile(join(out,name+'.jpg'),imageBytes(result.strip))
        if(kind==='rattle'&&(id==='foot-right'||lens==='low'))await writeFile(join(out,name+'-full.jpg'),imageBytes(result.overview))
        row.lenses[lens]={backend:result.graphics,frames:result.frames}
        const record=process.env.ROOKIE_POCKET_FILM==='1'&&kind==='rattle'&&lens!=='overhead'
        if(record||kind==='shallow'&&id==='side-right'&&lens==='seated'){
          const room=freshState('25b842cb-e2fc-43bd-a43b-2c9d065268da',sport)
          Object.assign(room.rulesState,{isBreak:false,inHand:null})
          const wire=await packageShot(room,{...input,rules:room.rulesState,declaration:sport==='pool'?{call:{ball:1,pocket:id}}:{}},trace)
          const live=await page.evaluate(async({data,hash,record})=>{
            const {decodeTrace}=await import('/packages/protocol/index.ts')
            const {sampleShot}=await import('/packages/physics/sample.ts')
            const {playSchedule}=await import('/packages/practice/play-schedule.ts')
            const trace=await decodeTrace(Uint8Array.from(atob(data),c=>c.charCodeAt(0)),hash)
            const table=window.rookieProbe,canvas=document.querySelector('canvas')
            const stream=record?canvas.captureStream(60):null
            const recorder=stream?new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp9',videoBitsPerSecond:2600000}):null
            const chunks=[]
            const completed=recorder?new Promise(resolve=>{recorder.ondataavailable=e=>chunks.push(e.data);recorder.onstop=resolve}):null
            recorder?.start()
            let finish,frames=0,fallFrames=0,wrong=0
            const finished=new Promise(resolve=>finish=resolve)
            const view={...table,setBalls(balls,exposure){
              if(exposure){
                frames++
                const b=balls.find(b=>b.id===1),expected=sampleShot(trace,exposure.seconds).find(b=>b.id===1)
                if(b.q.some((x,i)=>x!==expected.q[i]))wrong++
                if(!b.pocketed&&b.z<trace.frames[1].data[3])fallFrames++
              }else if(balls===trace.settled)finish()
              table.setBalls(balls,exposure)
            }}
            const silent={schedule(){},stop(){},finishSegment(){}}
            const start=performance.now(),stop=playSchedule(view,silent,trace,start,()=>performance.now())
            await finished;stop()
            recorder?.stop();if(completed)await completed
            stream?.getTracks().forEach(t=>t.stop())
            let video
            if(record){const bytes=new Uint8Array(await new Blob(chunks).arrayBuffer());video=await new Promise(resolve=>{
              const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(new Blob([bytes]))
            })}
            return {frames,fallFrames,wrong,hash,video}
          },{data:wire.bytes.toString('base64'),hash:wire.hash,record})
          const {video,...measurement}=live
          if(video)await writeFile(join(out,name+'.webm'),imageBytes(video))
          assert.equal(measurement.wrong,0);assert(measurement.frames>5&&measurement.fallFrames>=2)
          row.lenses[lens].scheduled=measurement
        }
      }
      if(kind==='shallow'&&id==='side-right'){
        row.seeks=[]
        const old=await historic(input)
        for(const resolved of [trace,old]){
          const room=freshState('25b842cb-e2fc-43bd-a43b-2c9d065268da',sport)
          Object.assign(room.rulesState,{isBreak:false,inHand:null})
          const wire=await packageShot(room,{...input,rules:room.rulesState,declaration:sport==='pool'?{call:{ball:1,pocket:id}}:{}},resolved)
          const samples=await page.evaluate(async({bytes,hash})=>{
            const {decodeTrace}=await import('/packages/protocol/index.ts'),{inspectSeek}=await import('/packages/renderer/probe/pocket-playback.ts')
            const decoded=await decodeTrace(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)),hash)
            return inspectSeek(window.rookieProbe,decoded)
          },{bytes:wire.bytes.toString('base64'),hash:wire.hash})
          assert.deepEqual(samples.fromEntry,samples.fromLater,'Rendered backwards seek across the collector')
          row.seeks.push({physicsHash:resolved.physicsHash,pixels:samples.fromEntry.pixels})
        }
      }
      rows.push(row)
      console.log(sport,id,kind,Object.fromEntries(Object.entries(row.lenses).map(([lens,{frames}])=>[lens,frames.map(f=>f.ballPixels)])))
    }
    assert.deepEqual(errors,[]);await page.close()
  }
}finally{await browser.close()}
await writeFile(join(out,'samples.json'),JSON.stringify({browser:browser.version(),rows},null,2)+'\n')
for(const row of rows){
  const description=row.sport+' '+row.id+' '+row.kind
  assert.equal(row.clearance.bedPoses,row.clearance.supported,'Unsupported centre on '+description)
  assert(row.clearance.jawDelta.every(v=>Math.abs(v)<.0013),'Jaw tangent at '+description)
  if(row.clearance.falls)assert(row.clearance.minFallClearance>-.0005,'Sphere crosses the collector at '+description)
  for(const [lens,data] of Object.entries(row.lenses)){
    const f=data.frames
    assert(f.find(v=>v.label==='jaw 1').ballPixels>0,'Missing jaw contact '+description+' '+lens)
    if(row.capture){
      assert.equal(f.find(v=>v.label==='last live').ballPixels,0,'Object disappeared on trace removal '+description+' '+lens)
      assert.equal(f.find(v=>v.label==='removed').ballPixels,0)
    }else assert(f.at(-1).ballPixels>0,'Rejected object disappeared '+description+' '+lens)
  }
}
