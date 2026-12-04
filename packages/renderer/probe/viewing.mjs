import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {TABLES} from '../../domain/index.ts'
import {loadBilliards} from '../../physics/solve.ts'

const out=process.env.ROOKIE_RENDER_EVIDENCE
if(!out)throw Error('Set ROOKIE_RENDER_EVIDENCE to the comparison folder')
await mkdir(out,{recursive:true})
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url))).buffer)
const subset=process.env.ROOKIE_VENUES?.split(',')??['arena','club','foundry']
const [width,height]=(process.env.ROOKIE_VIEWPORT??'1440x900').split('x').map(Number)
assert([width,height].every(n=>Number.isSafeInteger(n)&&n>0))
const records=[]
const imageBytes=url=>Buffer.from(url.split(',')[1],'base64')

async function railStroke(sport,rail){
  const {width,length,radius}=TABLES[sport],nearX=width/2-radius-.002,nearY=length/2-radius-.002
  const id=sport==='snooker'?21:8,dist=.24+2*radius
  const [x,y,dx,dy]={
    near:[nearX,-.10*length,0,1],far:[-nearX,-.10*length,0,1],
    head:[.20*width,-nearY,-1,0],foot:[-.20*width,nearY,1,0]
  }[rail]
  const balls=[{id:0,x:x-dist*dx,y:y-dist*dy,pocketed:false},{id,x,y,pocketed:false},
    {id:1,x:-.14*width,y:.19*length,pocketed:false},{id:2,x:-.29*width,y:-.15*length,pocketed:false}]
  const trace=await solve({sport,balls,shot:{aimRadians:-Math.atan2(dx,dy),cueSpeedMps:1.62,tipSide:0,tipTop:0}})
  const event=trace.events.find(e=>e.type==='ball'&&(e.ball===id||e.other===id))
  assert(event,'Missing contact on '+rail)
  const pot=trace.events.find(e=>e.type==='pocket'&&e.ball===id)
  assert(!pot||pot.time>event.time+.48,'The rail fixture reaches the pocket before its last on-bed exposure')
  return {input:{...trace,frames:trace.frames.map(track=>({...track,data:Array.from(track.data)}))},
    times:[0,event.time+.045,event.time+.26,event.time+.48]}
}

const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
try{
  for(const backend of process.env.ROOKIE_BACKENDS?.split(',')??['webgpu','webgl2'])for(const sport of ['pool','snooker']){
    const page=await browser.newPage({viewport:{width,height}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(origin+'/packages/renderer/probe/?backend='+backend+'&sport='+sport)
    await page.waitForFunction(()=>window.rookieProbe||document.querySelector('output')?.textContent!=='Loading venue',null,{timeout:60000})
    assert.ok(await page.evaluate(()=>!!window.rookieProbe),await page.locator('output').textContent())
    for(const venue of subset){
      await page.evaluate(id=>window.rookieProbe.setVenue(id),venue)
      for(const rail of process.env.ROOKIE_RAILS?.split(',')??(venue==='foundry'?['near','far','head','foot']:['near'])){
        const {input,times}=await railStroke(sport,rail)
        for(const lens of rail==='near'?['seated','broadcast','cue']:['seated']){
          const measure=rail==='near'&&venue==='foundry'&&lens==='seated'
          const result=await page.evaluate(async opts=>{
            const {viewRail}=await import('/packages/renderer/probe/viewing.ts')
            return viewRail(window.rookieProbe,opts.input,opts.lens,opts.times,opts.measure)
          },{input,lens,times,measure})
          const {full,detail,...data}=result
          assert.equal(data.backend.toLowerCase().replaceAll(' ',''),backend)
          assert.equal(data.sightlines.roomOcclusions,0,'Room hardware blocks the seated bed in '+sport+' '+venue)
          if(lens==='seated'&&venue==='foundry'){
            assert(data.rows.every(r=>r.occluder===null&&r.coverage>.51),'Black at '+rail+' rail in '+sport+': '+JSON.stringify(data.rows.map(({coverage,occluder,time})=>({coverage,occluder,time}))))
            assert(data.rows.every(r=>r.eye.every((v,i)=>v===data.rows[0].eye[i])),'Chosen seat moved during the stroke')
            assert.equal(data.idle,0)
          }
          const base=join(out,[backend,sport,venue,lens,...(rail==='near'?[]:[rail])].join('-'))
          await writeFile(base+'.jpg',imageBytes(full))
          await writeFile(base+'-ball.png',imageBytes(detail))
          records.push({...data,browser:browser.version(),venue,sport,lens,rail,hash:input.resultHash})
          console.log(backend,sport,venue,lens,rail,data.rows.map(b=>b.coverage))
          if(measure&&backend==='webgpu'&&process.env.ROOKIE_VIEWING_FILM==='1'){
            const film=await page.evaluate(async raw=>{
              const {playSchedule}=await import('/packages/practice/play-schedule.ts')
              const trace={...raw,frames:raw.frames.map(track=>({...track,data:new Float64Array(track.data)}))}
              const view=window.rookieProbe,recorder=new MediaRecorder(document.querySelector('canvas').captureStream(60),
                {mimeType:'video/webm;codecs=vp9',videoBitsPerSecond:3800000})
              const chunks=[],finished=new Promise(resolve=>{recorder.onstop=resolve})
              recorder.ondataavailable=e=>chunks.push(e.data)
              view.setBalls(trace.initial)
              view.setAim({angle:trace.shot.aimRadians,side:0,top:0,power:.32,visible:true,guide:false})
              view.presentFrame()
              let done
              const played=new Promise(resolve=>{done=resolve})
              const adapter={...view,setBalls(balls,exposure){view.setBalls(balls,exposure);if(balls===trace.settled)done()}}
              recorder.start()
              const stop=playSchedule(adapter,{schedule(){},stop(){},finishSegment(){}},trace,performance.now()+250,()=>performance.now())
              await played
              stop();recorder.stop()
              await finished
              recorder.stream.getTracks().forEach(track=>track.stop())
              return await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(new Blob(chunks))})
            },input)
            await writeFile(base+'.webm',imageBytes(film))
          }
        }
      }
    }
    assert.deepEqual(errors,[])
    await page.close()
    await writeFile(join(out,'viewing.json'),JSON.stringify(records,null,1)+'\n')
  }
}finally{await browser.close()}
