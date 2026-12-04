import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {TABLES,createLayout,powerToSpeed} from '../../packages/domain/index.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {enterRookie} from './entry.mjs'

const output=process.env.ROOKIE_PLACEMENT_EVIDENCE
assert.ok(output,'Set ROOKIE_PLACEMENT_EVIDENCE to a destination for screenshots and the receipt')
const origin=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer)
const results=[],errors=[]
const cmd=(page,id)=>page.locator('[data-cue-command="'+id+'"]')
const canvas=page=>page.locator('.world canvas')
const camera=(page,name)=>page.waitForFunction(name=>{
  const lens=document.querySelector('.world canvas')
  return lens?.dataset.camera===name&&!lens.dataset.travelling
},name)

async function whiteArchives(page){
  // Observe the normal archive write; the simulation, keyboard and referee use their public inputs.
  await page.addInitScript(()=>{
    window.placedShots=[]
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,...args){
      if(this.name==='replays'&&value?.run){
        const run=value.run,white=balls=>balls.find(ball=>ball.id===0)
        window.lastRest=run.trace.settled
        window.placedShots.push({
          id:run.id,hash:run.trace.resultHash,initial:white(run.trace.initial),settled:white(run.trace.settled),
          pocket:run.trace.events.find(event=>event.type==='pocket'&&event.ball===0)?.pocket,
          before:run.before.match?.active,region:run.before.match?.inHand,
        })
      }
      return put.call(this,value,...args)
    }
  })
}

// This test drives a landscape orthographic camera. The long axis runs left to right.
async function clothPoint(page,sport,point,selection=false){
  const box=await canvas(page).boundingBox(),table=TABLES[sport]
  const aspect=box.width/box.height
  const half=Math.max(table.width/2+.18,(table.length/2+.18)/aspect)*(selection?1.21:1.065)
  const scale=box.height/(2*half)
  return [box.x+box.width/2+point.y*scale,box.y+box.height/2+point.x*scale]
}

async function ordinaryScratch(page){
  const take=cmd(page,'take-turn'),aim=cmd(page,'target')
  await take.or(aim).first().waitFor()
  if(await take.isVisible())await take.click()
  await camera(page,'stance')
  const balls=await page.evaluate(()=>window.lastRest),white=balls.find(b=>!b.id)
  const pockets=[...TABLES.pool.pockets].sort((a,b)=>
    Math.hypot(a.x-white.x,a.y-white.y)-Math.hypot(b.x-white.x,b.y-white.y))
  let destination
  for(const pocket of pockets){
    const angle=Math.atan2(white.x-pocket.x,pocket.y-white.y)
    const trace=await solve({sport:'pool',balls,shot:{aimRadians:angle,cueSpeedMps:powerToSpeed(42),tipSide:0,tipTop:0}})
    if(trace.events.some(e=>e.ball===0&&e.type==='pocket')){destination=pocket;break}
  }
  assert.ok(destination,'A clear ordinary scratch must exist on this recorded board')
  await canvas(page).focus()
  await page.keyboard.press('c')
  await camera(page,'broadcast')
  await page.keyboard.press('c')
  await camera(page,'overhead')
  await page.mouse.click(...await clothPoint(page,'pool',{x:(white.x+destination.x)/2,y:(white.y+destination.y)/2}))
  await page.keyboard.press('Space')
  await page.waitForFunction(()=>window.placedShots.length===3)
  await take.waitFor()
  const result={
    scratch:(await page.evaluate(()=>window.placedShots[2])).pocket,
    handoverCamera:await canvas(page).getAttribute('data-camera'),
    handoverPlacement:await page.locator('.placement').isVisible(),
    focus:await page.evaluate(()=>document.activeElement?.dataset.cueCommand??document.activeElement?.tagName),
  }
  await page.screenshot({path:join(output,'pool-handover.jpg'),type:'jpeg',quality:84})
  await writeFile(join(output,'pool-handover.json'),JSON.stringify(result,null,2)+'\n')
  assert.ok(result.scratch)
  assert.equal(result.handoverCamera,'broadcast')
  assert.equal(result.handoverPlacement,false)
  await take.click()
  await camera(page,'selection')
  await page.locator('.placement[data-fit="clear"]').waitFor()
}

async function play(sport){
  const page=await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block'})
  page.setDefaultTimeout(18000)
  page.on('pageerror',e=>errors.push(e.message))
  await whiteArchives(page)
  try{
    await page.goto(origin)
    await enterRookie(page)
    for(const option of ['play','sport-'+sport,'opponent-local','venue-arena','start-match'])
      await cmd(page,option).click()
    await page.locator('.venue-intro').waitFor({state:'hidden'})
    await cmd(page,'take-turn').click()
    await camera(page,'stance')

    const table=TABLES[sport],opening=createLayout(sport,'rack')[0]
    const region=sport==='pool'?'kitchen':'D'
    const prompt=page.locator('.placement')
    await cmd(page,'place').click()
    await camera(page,'selection')
    await canvas(page).focus()
    await page.mouse.move(5,130)
    await prompt.and(page.locator('[data-fit="off"]')).waitFor()
    await page.keyboard.press('Enter')
    assert.ok(await prompt.isVisible(),'Enter must not place an unseen ball')
    await page.keyboard.press('ArrowRight')
    await prompt.and(page.locator('[data-fit="clear"]')).waitFor()
    await page.keyboard.press('Escape')
    await camera(page,'stance')

    await canvas(page).focus()
    await page.keyboard.press('c')
    await camera(page,'broadcast')
    await page.keyboard.press('c')
    await camera(page,'overhead')
    const pocket=table.pockets.find(pocket=>pocket.id==='head-left')
    const path={x:(opening.x+pocket.x)/2,y:(opening.y+pocket.y)/2}
    await page.mouse.click(...await clothPoint(page,sport,path))
    await page.keyboard.press('Space')
    await page.waitForFunction(()=>window.placedShots.length===1)
    await cmd(page,'take-turn').click()
    await page.locator('[data-decision="'+(sport==='pool'?'BALL_IN_HAND_KITCHEN':'TAKE_TABLE')+'"]').click()
    await camera(page,'selection')
    assert.equal(await cmd(page,'place-cancel').count(),0)

    const blocked=sport==='snooker'?createLayout('snooker','rack').find(b=>b.id===18):pocket
    const invalid=await clothPoint(page,sport,blocked,true)
    await page.mouse.move(...invalid)
    await prompt.and(page.locator('[data-fit="blocked"]')).waitFor()
    await page.mouse.click(...invalid)
    await page.keyboard.press('Enter')
    assert.ok(await prompt.isVisible(),'The pocket or an occupied spot cannot accept the white')
    await page.screenshot({path:join(output,sport+'-local-blocked.jpg'),type:'jpeg',quality:84})

    const legal={x:-.11,y:sport==='snooker'?-table.length/2+.605:-table.length*.36}
    const target=await clothPoint(page,sport,legal,true)
    await page.mouse.move(...target)
    await prompt.and(page.locator('[data-fit="clear"]')).waitFor()
    await page.mouse.click(...target)
    await camera(page,'overhead')
    await canvas(page).focus()
    await page.keyboard.press('c')
    await camera(page,'cue')
    await page.keyboard.press('c')
    await camera(page,'stance')

    await page.keyboard.press('e')
    await camera(page,'selection')
    await page.keyboard.press('Escape')
    await camera(page,'stance')
    await page.keyboard.press('e')
    await camera(page,'selection')
    await page.locator('[data-target="ball-1"]').click()
    await camera(page,'stance')
    await page.screenshot({path:join(output,sport+'-local-restored.jpg'),type:'jpeg',quality:84})
    await canvas(page).focus()
    await page.keyboard.press('Space')
    await page.waitForFunction(()=>window.placedShots.length===2)
    const [first,second]=await page.evaluate(()=>window.placedShots)
    assert.equal(first.pocket,'head-left')
    assert.equal(first.settled.pocketed,true)
    assert.ok(first.settled.z<0)
    assert.deepEqual([first.initial.x,first.initial.y],[opening.x,opening.y])
    assert.equal(second.region,region)
    assert.equal(second.initial.z,table.radius)
    assert.ok(Math.hypot(second.initial.x-legal.x,second.initial.y-legal.y)<.004)
    assert.deepEqual(second.initial.q,first.settled.q)
    assert.notEqual(first.before,second.before)
    results.push({sport,region,blocked:sport==='snooker'?'brown overlap':'head-left pocket',first,second})
    if(sport==='pool')await ordinaryScratch(page)
  }catch(error){
    await page.screenshot({path:join(output,sport+'-local-failure.jpg'),type:'jpeg',quality:84})
    throw error
  }finally{await page.close()}
}

try{
  await mkdir(output,{recursive:true})
  for(const sport of ['pool','snooker'])await play(sport)
  assert.deepEqual(errors,[])
  console.log('Both local matches returned the scratched white to cloth height and settled the next real stroke.')
}finally{
  await writeFile(join(output,'local-scratches.json'),JSON.stringify({browser:browser.version(),results,errors},null,2)+'\n')
  await browser.close()
}
