import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright-core'
const output=process.env.ROOKIE_TOUR_TV_EVIDENCE
if(!output)throw new Error('Set ROOKIE_TOUR_TV_EVIDENCE to a capture directory')
await mkdir(output,{recursive:true})
const before=process.env.ROOKIE_PREVIOUS==='1'
const viewport=process.env.ROOKIE_PORTRAIT?{width:390,height:844}:{width:1440,height:900}
const browser=process.env.ROOKIE_WEBKIT?await webkit.launch({executablePath:process.env.ROOKIE_WEBKIT}):await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
try {
  const page=await browser.newPage({viewport,deviceScaleFactor:1,hasTouch:!!process.env.ROOKIE_PORTRAIT})
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  await page.goto(process.env.ROOKIE_URL??'http://127.0.0.1:4176/')
  await page.getByRole('button',{name:'Play snooker',exact:true}).waitFor()
  await page.screenshot({path:join(output,'clubhouse.jpg'),quality:94})
  await page.getByRole('button',{name:'Play snooker',exact:true}).click()
  const lens=page.locator('.world canvas').first()
  const settled=()=>page.waitForFunction(()=>document.querySelector('.strike:enabled')&&
    !document.querySelector('.venue-intro,.boot-screen,.title-screen,.recovery,canvas[data-travelling]'))
  const snapshot=async name=>{
    await settled();await page.screenshot({path:join(output,name+'.jpg'),quality:95})
  }
  await snapshot('cue')
  const ribbon=page.getByRole('region',{name:'Match scoreboard'})
  const box=await ribbon.boundingBox()
  const report={release:await page.evaluate(()=>document.querySelector('meta[name="rookie-build"]')?.content??'development'),browser:browser.version(),
    ribbon:box,visibleScore:await ribbon.innerText(),errors}
  assert.ok(box.width<900&&box.height<54)
  if(!before)assert.ok(box.y>viewport.height*.79,'match scoreboard sits at the foot of the picture')
  await page.keyboard.press('c')
  await page.waitForFunction(()=>document.querySelector('canvas[data-camera=broadcast]:not([data-travelling])'))
  await snapshot('television')
  await page.keyboard.press('e')
  await page.waitForFunction(()=>document.querySelector('canvas[data-camera=selection]:not([data-travelling])'))
  await page.screenshot({path:join(output,'overview.jpg'),quality:95})
  await page.keyboard.press('Enter')
  for (const mode of ['overhead','cue','stance']){
    await settled();await page.keyboard.press('c')
    await page.waitForFunction(m=>document.querySelector('canvas[data-camera="'+m+'"]:not([data-travelling])'),mode)
  }
  await page.keyboard.press('f');await settled()
  await snapshot('sighting')
  if(!before){
    assert.equal(await lens.getAttribute('data-sight'),'fine')
    const meter=page.getByRole('slider',{name:'Shot power',exact:true})
    const rail=await meter.boundingBox()
    assert.ok(rail.height>rail.width*2&&rail.x>=0&&rail.x<144)
    for(const selector of ['.stroke-fader input','.spinball','.strike']){
      assert.ok(await page.locator(selector).evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}),selector+' receives pointer')
    }
    await meter.click({position:{x:rail.width/2,y:rail.height*.77}})
    const low=Number(await meter.inputValue())
    await meter.click({position:{x:rail.width/2,y:rail.height*.22}})
    const high=Number(await meter.inputValue())
    assert.ok(low<36&&high>63,`vertical power ${low} to ${high}`)
    await lens.focus();await page.keyboard.press('f');await settled()
    assert.equal(await lens.getAttribute('data-sight'),null)
    report.verticalMeter={low,high,rect:rail};report.viewport=viewport
  }
  await lens.focus();await page.keyboard.press('Space')
  await page.locator('main.in-motion').waitFor()
  await page.waitForFunction(()=>!document.querySelector('main.in-motion'),null,{timeout:30000})
  assert.deepEqual(errors,[])
  await writeFile(join(output,'tour-tv.json'),JSON.stringify(report,null,2)+'\n')
  console.log(report.release,report.visibleScore.split('\n').join(' / '))
}finally{await browser.close()}
