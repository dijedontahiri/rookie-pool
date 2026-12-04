import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {TABLES,powerToSpeed} from '../../domain/index.ts'
import {loadBilliards} from '../../physics/solve.ts'
import {sampleShot} from '../../physics/sample.ts'
import {makeSetup} from '../../practice/drills.ts'

const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const browser=await chromium.launch({channel:'chrome'})
const rows=[]
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url))).buffer)
try{
  for(const sport of ['pool','snooker']){
    const page=await browser.newPage({reducedMotion:'reduce'})
    await page.goto(origin+'/packages/renderer/probe/?camera=overhead&backend=webgl2&sport='+sport)
    await page.waitForFunction(()=>window.rookieProbe)
    const results=await page.evaluate(pockets=>window.rookieInspectPockets(pockets),TABLES[sport].pockets)
    for(const result of results){
      assert.equal(result.clothHits,0,'Cloth across '+sport+' '+result.id)
      assert.equal(result.wellHits,result.samples,'No physical liner below '+sport+' '+result.id)
      assert.equal(result.enclosedRays,result.horizontalRays,'Gap below slate at '+sport+' '+result.id)
      assert.equal(result.cheekHits,result.cheekRays,'Open heel seam at '+sport+' '+result.id)
    }
    const setup=makeSetup(sport,sport==='pool'?'opening':'guided')
    const trace=await solve({sport,balls:setup.balls,shot:{aimRadians:setup.angle,cueSpeedMps:powerToSpeed(42),tipTop:0,tipSide:0}})
    const pot=trace.events.find(e=>e.type==='pocket'&&e.ball===1);assert.ok(pot)
    const sample=balls=>page.evaluate(b=>window.rookieInspectBall(b,1),balls)
    const bed=await sample(trace.initial),drop=await sample(sampleShot(trace,pot.time+.115)),stored=await sample(trace.settled)
    assert.ok(bed.visible&&drop.visible&&drop.position[2]<bed.position[2])
    assert.ok(drop.roomLight<bed.roomLight&&drop.lantern<bed.lantern)
    if(sport==='pool')assert.ok(stored.visible&&stored.position[1]<-TABLES.pool.length/2&&stored.position[2]<-.28)
    else assert.equal(stored.visible,false)
    const cueOut=trace.settled.map(b=>({...b,pocketed:b.id===0||b.pocketed}))
    assert.equal(await page.evaluate(b=>window.rookieInspectBall(b,0).visible,cueOut),false)
    assert.deepEqual(await sample(trace.initial),bed)
    rows.push({sport,pockets:results,ball:{before:bed,falling:drop,after:stored,restoredOnRetry:true}});await page.close()
  }
  await writeFile(process.env.ROOKIE_POCKET_REPORT??new URL('../../../docs/evidence/renderer/pocket-mouths.json',import.meta.url),JSON.stringify({browser:browser.version(),method:'Per opening: nine vertical rays, 48 grazing rays below the slate, 30 targeted rays through both heel joins between 45 mm below and 44 mm above the cloth.',rows},null,2)+'\n')
  console.log('All twelve wells are open through to their recessed liner.')
}finally{await browser.close()}
