import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium, devices, webkit } from 'playwright-core'
import { trainingTable } from './entry.mjs'

const folder = process.env.ROOKIE_MOBILE_EVIDENCE
assert.ok(folder, 'Set ROOKIE_MOBILE_EVIDENCE to an evidence directory')
const resources = join(process.env.ROOKIE_MAC_APP ?? '/Volumes/External SSD/ROOKIE/ROOKIE.app', 'Contents/Resources')
const pg = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg')
const database = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname))
const name = 'rookie_mobile_shell_' + randomUUID().replaceAll('-', '')
const admin = new pg.Client({connectionString: database.href})
const report = {released: null, profiles: [], errors: []}
let child, exited

async function play(origin, mainEngine, controllerEngine, mainDevice, controllerDevice) {
  const launch = engine => engine === chromium ? engine.launch({channel:'chrome'}) : engine.launch()
  const main = await launch(mainEngine)
  let remote
  try {
    remote = await launch(controllerEngine)
    const game = await main.newPage({...devices[mainDevice], reducedMotion:'reduce'})
    const phone = await remote.newPage({...devices[controllerDevice], reducedMotion:'reduce'})
    for (const page of [game, phone]) {
      page.setDefaultTimeout(25000)
      page.on('pageerror', e => report.errors.push(e.message))
    }
    const button = (page, label) => page.getByRole('button', {name:label,exact:true})
    await game.goto(origin)
    await trainingTable(game)
    await game.locator('.world canvas[data-stage="table"]').waitFor()
    await button(game, 'Pause menu').tap()
    await button(game, 'Phone cue').tap()
    const invitation = await game.getByRole('link', {name:'Open phone controller link'}).getAttribute('href')
    await phone.goto(invitation)
    await game.getByText('Phone connected', {exact:true}).waitFor()
    await button(game, 'Return to game').tap()
    if (await button(phone, 'Resume play').isVisible()) await button(phone, 'Resume play').tap()
    await phone.locator('#shoot:enabled').waitFor()
    const controls = await phone.evaluate(() => {
      const box = id => {
        const r = document.querySelector(id).getBoundingClientRect()
        return {x:r.x, y:r.y, width:r.width, height:r.height}
      }
      return {viewport:[innerWidth,innerHeight],brand:box('svg[aria-label="ROOKIE27"]'),
        aim:box('#aim'),shoot:box('#shoot'),horizontalOverflow:document.documentElement.scrollWidth-innerWidth,
        canvases:document.querySelectorAll('canvas').length}
    })
    assert.equal(controls.canvases, 0)
    assert(controls.horizontalOverflow <= 1 && controls.brand.width >= 90 && controls.aim.width > 185)
    assert(controls.shoot.height >= 44 && controls.shoot.y + controls.shoot.height <= controls.viewport[1] + 1)
    const shotBearing = await phone.locator('#bearing').textContent()
    await phone.locator('#nudge-right').tap()
    await phone.waitForFunction(angle => document.querySelector('#bearing').textContent !== angle, shotBearing)
    await phone.locator('#nudge-left').tap()
    await phone.waitForFunction(angle => document.querySelector('#bearing').textContent === angle, shotBearing)
    await phone.screenshot({path:join(folder,controllerDevice.replaceAll(' ','-')+'-controller.jpg'),quality:82})
    await phone.locator('#shoot').tap()
    await game.waitForFunction(() => Number(document.querySelector('.pot-count')?.textContent) === 1)
    const canvas = game.locator('.world canvas')
    const host = await game.evaluate(() => ({viewport:[innerWidth,innerHeight],width:document.documentElement.scrollWidth}))
    assert.ok(host.width <= host.viewport[0]+1)
    await game.screenshot({path:join(folder,mainDevice.replaceAll(' ','-')+'-pot.jpg'),quality:82})
    const backend = await canvas.getAttribute('data-graphics')
    assert.ok(backend)
    await phone.locator('#options').tap()
    await button(phone,'Disconnect').tap()
    await phone.getByText('Disconnected',{exact:true}).waitFor()
    return {mainProfile:mainDevice,mainBrowser:main.version(),controllerProfile:controllerDevice,
      controllerBrowser:remote.version(),backend,mainViewport:host.viewport,controls,paired:true,
      thumbAimRoundTrip:true,pots:1,disconnected:true}
  } finally {
    await remote?.close()
    await main.close()
  }
}

await mkdir(folder, {recursive:true})
await admin.connect()
await admin.query('CREATE DATABASE '+name)
database.pathname = '/'+name
try {
  const probe = createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const port = probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  const origin = 'http://127.0.0.1:'+port
  child = spawn(process.execPath,[join(resources,'Server/apps/server/native.mjs')],{env:{...process.env,
    ROOKIE_PORT:String(port),ROOKIE_NATIVE_ORIGIN:origin,ROOKIE_DATABASE_URL:database.href,ROOKIE_GAME_RESOURCES:join(resources,'Game')},
    stdio:['pipe','pipe','ignore']})
  exited = once(child,'exit')
  const [startup] = await once(child.stdout,'data')
  assert.equal(startup.toString().trim(),'READY')
  report.released = (await (await fetch(origin+'/offline.json')).json()).id
  for (const args of [[webkit,chromium,'iPhone 13','Pixel 7'],[chromium,webkit,'Pixel 7','iPhone 13']])
    report.profiles.push(await play(origin,...args))
  assert.deepEqual(report.errors,[])
} catch (err) {
  report.failure = err.message.replace(/https?:\/\/[^\s"']+/g,'[private endpoint]')
  throw err
} finally {
  await writeFile(join(folder,'mobile-shells.json'),JSON.stringify(report,null,2)+'\n')
  if (child) {
    child.stdin.end()
    const timer = setTimeout(()=>child.kill('SIGTERM'),4500)
    try { await exited } finally { clearTimeout(timer) }
  }
  await admin.query('DROP DATABASE '+name)
  await admin.end()
}
