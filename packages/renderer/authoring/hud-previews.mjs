/** Fixed broadcast cameras in all six playable venue/discipline pairs, without HUD overlays. */
import {chromium} from 'playwright-core'
import {execFileSync} from 'node:child_process'
import {mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {TABLES,createLayout} from '../../domain/index.ts'
const dir=fileURLToPath(new URL('../../../apps/web/public/presentation/',import.meta.url))
await mkdir(dir,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const anchors={}
try{
  for(const venue of ['arena','club','foundry']){
    anchors[venue]={}
    const context=await browser.newContext({viewport:{width:960,height:480},deviceScaleFactor:1})
    await context.addInitScript(venue=>{localStorage.setItem('rookie-venue',venue);localStorage.setItem('rookie-picture-quality','high')},venue)
    for(const sport of ['snooker','pool']){
      const page=await context.newPage()
      const root=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
      await page.goto(root+'/packages/renderer/probe/?sport='+sport+'&camera=broadcast')
      await page.waitForFunction(()=>!!window.rookieProbe)
      await page.evaluate(()=>window.rookieProbe.whenPresented())
      const actual=await page.evaluate(()=>window.rookieProbe.diagnostics().venue)
      if(actual!==venue)throw Error('Unexpected preview venue '+actual)
      const white=createLayout(sport,'rack').find(b=>b.id===0)
      const pin=await page.evaluate(({white,r})=>window.rookieProbe.project(white.x,white.y,r),{white,r:TABLES[sport].radius})
      anchors[venue][sport]={x:+(100*pin.x/960).toFixed(3),y:+(100*pin.y/480).toFixed(3)}
      const pixels=await page.locator('canvas').screenshot({type:'png'})
      execFileSync('cwebp',['-quiet','-resize','800','400','-q','83','-o',join(dir,venue+'-'+sport+'.webp'),'--','-'],{input:pixels})
      await page.close()
    }
    await context.close()
  }
  await writeFile(new URL('../../ui/hud-preview-points.json',import.meta.url),JSON.stringify(anchors,null,2)+'\n')
}finally{await browser.close()}
