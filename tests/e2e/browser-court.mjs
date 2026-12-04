import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {firefox,webkit} from 'playwright-core'
import {trainingTable} from './entry.mjs'

const rows=[]
for(const [name,driver] of [['Firefox',firefox],['WebKit',webkit]]){
  const browser=await driver.launch()
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'})
    const errors=[];page.on('pageerror',e=>errors.push(e.message))
    const root=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
    await page.goto(root);await trainingTable(page,'pool','opening')
    const shot=page.locator('button.strike:enabled')
    await shot.waitFor({timeout:45_000});await shot.click()
    await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    await page.getByRole('button',{name:'Watch replay',exact:true}).click()
    await page.getByRole('button',{name:'Exit replay',exact:true}).click()
    assert.equal(await page.locator('.pot-count').textContent(),'01')
    assert.deepEqual(errors,[])
    rows.push({browser:name,version:browser.version(),backend:await page.locator('.world canvas').getAttribute('data-graphics'),
      release:await page.locator('meta[name=rookie-build]').getAttribute('content'),pot:true,replayed:true,errors})
  }catch(e){rows.push({browser:name,version:browser.version(),error:e.message});process.exitCode=1}
  finally{await browser.close()}
}
console.log(JSON.stringify(rows,null,2))
if(process.env.ROOKIE_COURT_REPORT)await writeFile(process.env.ROOKIE_COURT_REPORT,JSON.stringify(rows,null,2)+'\n')
