import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {cpus} from 'node:os'
import {chromium} from 'playwright-core'
import {enterRookie} from './entry.mjs'

const out=process.env.ROOKIE_ENDURANCE_EVIDENCE
assert(out,'Set ROOKIE_ENDURANCE_EVIDENCE for the gameplay frame profile')
await mkdir(out,{recursive:true})
const venue=process.env.ROOKIE_PROFILE_VENUE??'club'
assert(['club','arena','foundry'].includes(venue),'Choose a known snooker venue')
const result={device:cpus()[0].model,viewport:[1440,900],venue,sport:'snooker',preset:'high',runs:[]}
const percentile=(list,q)=>+list.toSorted((a,b)=>a-b)[Math.floor((list.length-1)*q)].toFixed(1)
const cpu=process.argv.includes('--cpu'),cold=cpu||process.argv.includes('--cold')
for(const backend of ['webgpu','webgl2']){
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']})
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1}),errors=[]
    const cdp=cpu?await page.context().newCDPSession(page):null
    if(cdp){await cdp.send('Performance.enable');await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:500})}
    page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(cold=>{
      let measuring=false,currentStamp,frames=new Map(),settled,world
      const long=[],compilation=[]
      if(cold&&PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')){
        new PerformanceObserver(list=>{for(const frame of list.getEntries())long.push(frame.toJSON())}).observe({type:'long-animation-frame',buffered:true})
      }
      if(cold){
        const watch=(prototype,name)=>{
          const original=prototype[name]
          prototype[name]=function(...args){if(measuring)compilation.push({name,at:performance.now()});return original.apply(this,args)}
        }
        watch(WebGL2RenderingContext.prototype,'compileShader')
        if(typeof GPUDevice!=='undefined')watch(GPUDevice.prototype,'createShaderModule')
      }
      window.coldFrames=(start,end)=>({long:long.filter(e=>e.startTime+e.duration>start&&e.startTime<end),
        compilation,
        resources:performance.getEntriesByType('resource').filter(e=>e.responseEnd>start&&e.startTime<end).map(e=>({file:new URL(e.name).pathname,start:e.startTime,end:e.responseEnd})),
        marks:performance.getEntriesByType('mark').filter(e=>e.startTime>=start-15&&e.startTime<=end).map(e=>({name:e.name,at:e.startTime}))})
      const request=requestAnimationFrame.bind(window)
      const row=t=>{if(!frames.has(t))frames.set(t,{stamp:t,busy:0,paint:false});return frames.get(t)}
      window.requestAnimationFrame=callback=>request(t=>{
        currentStamp=t;const start=measuring?performance.now():0
        try{callback(t)}finally{if(start&&measuring)row(t).busy+=performance.now()-start;currentStamp=undefined}
      })
      const mark=ctx=>{if(measuring&&currentStamp!==undefined&&ctx.canvas===world)row(currentStamp).paint=true}
      const gl=WebGL2RenderingContext.prototype.clear
      WebGL2RenderingContext.prototype.clear=function(...args){mark(this);return gl.apply(this,args)}
      if(typeof GPUCanvasContext!=='undefined'){
        const tex=GPUCanvasContext.prototype.getCurrentTexture
        GPUCanvasContext.prototype.getCurrentTexture=function(){mark(this);return tex.call(this)}
      }
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function(value,...rest){
        if(this.name==='replays'&&value?.run)window.profileTrace=value.run.trace.resultHash
        return put.call(this,value,...rest)
      }
      window.recordBreak=()=>{
        world=document.querySelector('.world canvas');const game=world.closest('main.game');frames=new Map();measuring=false;window.profileTrace=null
        window.recordedBreak=new Promise(ok=>{settled=ok})
        const observer=new MutationObserver(()=>{
          if(game.classList.contains('in-motion')){measuring=true;return}
          if(!measuring)return
          measuring=false;observer.disconnect();settled([...frames.values()].filter(r=>r.paint));settled=undefined
        })
        observer.observe(game,{attributes:true,attributeFilter:['class']})
      }
    },cold)
    const cmd=id=>page.locator('[data-cue-command="'+id+'"]')
    const url=new URL(process.env.ROOKIE_URL??'http://127.0.0.1:4176/');url.searchParams.set('backend',backend)
    await page.goto(url.href);await enterRookie(page);await cmd('settings').click();await cmd('tab-system').click()
    const setting=cmd('settings-quality');for(let i=0;i<4&&(await setting.innerText()).toLowerCase()!=='high';i++)await setting.click()
    await page.getByRole('button',{name:'Close dialog'}).click()
    const canvas=page.locator('.world canvas'),samples=[]
    for(let trial=1;trial<=(cold?1:4);trial++){
      await cmd('play').click();await cmd('sport-snooker').click();await cmd('venue-'+venue).click();await cmd('opponent-local').click();await cmd('start-match').click()
      const intro=page.locator('.venue-intro');if(await intro.isVisible())await intro.getByRole('button',{name:/Skip/}).click()
      await cmd('take-turn').click();await page.locator('.strike:enabled').waitFor()
      await page.waitForFunction(()=>!document.querySelector('canvas[data-travelling]'));await canvas.focus();await page.waitForTimeout(700)
      assert.equal(await canvas.getAttribute('data-quality'),'high')
      assert.equal(await canvas.getAttribute('data-graphics'),backend==='webgpu'?'WebGPU':'WebGL 2')
      await page.evaluate(()=>window.recordBreak());if(cdp)await cdp.send('Profiler.start');await page.keyboard.press('Space')
      // The page resolves the complete sample. No automation polls the main thread during the stroke.
      const frames=await page.evaluate(()=>Promise.race([window.recordedBreak,new Promise((_,reject)=>setTimeout(()=>reject(new Error('The full measured stroke did not settle')),18000))]))
      const times=frames.slice(1).map((f,i)=>f.stamp-frames[i].stamp)
      assert.ok(times.length>80)
      await page.waitForFunction(()=>!!window.profileTrace)
      const trace=await page.evaluate(()=>window.profileTrace),row={trial,hash:trace,frames:frames.length,
        seconds:+((frames.at(-1).stamp-frames[0].stamp)/1000).toFixed(3),intervalMs:{p50:percentile(times,.5),p95:percentile(times,.95),p99:percentile(times,.99),max:percentile(times,1)},
        rafCallbackMs95:percentile(frames.map(f=>f.busy),.95),intervalsOver25Ms:times.filter(t=>t>25).length}
      if(cold){
        row.stalls=times.flatMap((t,i)=>t>25?[{seconds:+((frames[i].stamp-frames[0].stamp)/1000).toFixed(3),frame:i,ms:+t.toFixed(2),
          callbackBeforeMs:+frames[i].busy.toFixed(2),callbackAfterMs:+frames[i+1].busy.toFixed(2)}]:[])
        row.origin=frames[0].stamp
        row.trace=await page.evaluate(([start,end])=>window.coldFrames(start,end),[frames[0].stamp,frames.at(-1).stamp])
        const from=row.trace.marks.find(m=>m.name==='rookie:cue-withdraw'),to=row.trace.marks.find(m=>m.name==='rookie:cue-clear')
        assert.ok(from&&to,'The recorded cold stroke must include the real withdrawal')
        assert.deepEqual(row.trace.compilation.filter(job=>job.at>=from.at&&job.at<=to.at),[],'Gameplay compiled a shader during the first cue withdrawal')
      }
      if(cdp){
        const {profile}=await cdp.send('Profiler.stop'),{metrics}=await cdp.send('Performance.getMetrics')
        const origin=metrics.find(m=>m.name==='NavigationStart').value*1e6,byId=new Map(profile.nodes.map(n=>[n.id,n])),parents=new Map()
        for(const n of profile.nodes)for(const child of n.children??[])parents.set(child,n.id)
        for(const stall of row.stalls){
          let now=profile.startTime;const n=new Map(),start=row.origin+stall.seconds*1000
          for(let i=0;i<profile.samples.length;i++){
            now+=profile.timeDeltas[i];const ms=(now-origin)/1000
            if(ms>=start&&ms<start+stall.ms)n.set(profile.samples[i],(n.get(profile.samples[i])??0)+profile.timeDeltas[i]/1000)
          }
          stall.sampledStacks=[...n].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([id,time])=>{
            const stack=[];for(let k=id;k&&stack.length<10;k=parents.get(k)){const f=byId.get(k).callFrame;stack.push((f.functionName||'(anonymous)')+' '+(f.url.split('/').at(-1)??'')+':'+(f.lineNumber+1)+':'+(f.columnNumber+1))}
            return {ms:+time.toFixed(1),stack}
          })
        }
      }
      assert.match(trace,/^[a-f\d]{64}$/);samples.push(row);console.log(backend,trial,row.frames,row.intervalMs,'RAF p95',row.rafCallbackMs95)
      await page.getByRole('button',{name:'Pause menu'}).click();await cmd('title').click();await cmd('play').waitFor()
    }
    assert.deepEqual(errors,[]);assert.equal(new Set(samples.map(r=>r.hash)).size,1)
    result.runs.push({backend,browser:browser.version(),release:await page.locator('meta[name=rookie-build]').getAttribute('content'),samples,errors})
  }finally{await browser.close()}
}
result.method='One fresh browser process per backend, in sequence. Full snooker breaks on High in '+venue+'. The measured scene starts and stops capture on actual play. Statistics include the opening contacts and the last moving frame.'
await writeFile(join(out,cpu?'cold-cpu-frame-diagnostic.json':cold?'cold-frame-diagnostic.json':venue+'-high-frames.json'),JSON.stringify(result,null,2)+'\n')
