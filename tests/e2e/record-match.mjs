import {enterRookie,trainingTable} from './entry.mjs'
import { chromium } from 'playwright-core'
import { mkdir, open, stat } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const base = process.env.ROOKIE_URL || 'http://127.0.0.1:4176/'
const volume = '/Volumes/External SSD'
if (!execFileSync('/sbin/mount', { encoding: 'utf8' }).includes(' on ' + volume + ' ('))
  throw Error('Reconnect the external SSD to record gameplay.')
const relaunchFilm=process.argv.includes('--relaunch')
const broadcastFilm=process.argv.includes('--broadcast-match')
const jumpFilm=process.argv.includes('--table-and-jump')
const identityFilm=process.argv.includes('--match-identity')
const playerFilm=process.argv.includes('--player-camera')
const hudFilm=process.argv.includes('--hud-flow')
const venueFilm=process.argv.includes('--venue-tour')
const tourFilm=process.argv.includes('--cup-tour')
const courtyardFilm = process.argv.includes('--courtyard')
const tableStudy = process.argv.includes('--table-study')
const matchplay = process.argv.includes('--matchplay')
const recordings = path.join(volume, 'GeneratedVideos', relaunchFilm?'ROOKIE27':'ROOKIE')
const target = process.env.ROOKIE_RECORD_DIR
  ? path.resolve(recordings, process.env.ROOKIE_RECORD_DIR)
  : path.join(recordings, ...(hudFilm?['HUD-and-screen-flow','work']:broadcastFilm?['Broadcast-match','work']:matchplay?['Matchplay-rework','work']:tableStudy ? ['Table-study'] : []))
await mkdir(target, { recursive: true })
const file = path.join(target, relaunchFilm?'ROOKIE27-opening-visit.webm':jumpFilm?'ROOKIE-table-and-jump.webm':identityFilm?'ROOKIE-match-desk.webm':playerFilm?'ROOKIE-player-view.webm':hudFilm?'match-hud.webm':broadcastFilm?'Meridian-frame.webm':matchplay?'ROOKIE-Matchplay.webm':tableStudy?'ROOKIE-Table-Film.webm':venueFilm?'ROOKIE-Broadcast-Venues.webm':tourFilm?'ROOKIE-Cup-Tour.webm':courtyardFilm?'ROOKIE-Courtyard-Matchplay.webm':'Velvet-Club-gameplay.webm'),
  out = await open(file, 'w')
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--screen-info={1920x1200 devicePixelRatio=1.0}',
    '--window-size=1440,1000',
    '--force-device-scale-factor=1',
    '--enable-usermedia-screen-capturing',
    '--auto-select-tab-capture-source-by-title=ROOKIE',
    '--auto-accept-this-tab-capture',
    '--allow-http-screen-capture',
    '--autoplay-policy=no-user-gesture-required',
  ],
})
try {
  const page = await browser.newPage({ viewport: null })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(20000)
  await page.exposeFunction('writeRecording', async (data) => {
    await out.write(Buffer.from(data, 'base64'))
  })
  // Headless Chrome can mute tab loopback audio. Tap the actual post-limiter game mix.
  await page.addInitScript(() => {
    const original = window.AudioContext,
      ctx = new original({ latencyHint: 'interactive' }),
      bus = ctx.createMediaStreamDestination()
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest === ctx.destination) connect.call(this, bus, ...args)
      return connect.call(this, dest, ...args)
    }
    window.AudioContext = new Proxy(original, { construct: () => ctx })
    window.recordTap = { ctx, bus }
  })
  await page.goto(base)
  const button = (name) => page.getByRole('button', { name, exact: true }),
    pause = () => button('Pause menu').click()
  if(!relaunchFilm)await enterRookie(page)
  const take = page.locator('[data-cue-command=play]')
  if(relaunchFilm)await page.locator('#enter-rookie:enabled').waitFor()
  else await take.waitFor()
  if(tourFilm||venueFilm){
    await button('My player').click();await page.getByLabel('Display name').fill('Alex Vale')
    await page.locator('.country-current').click();await page.getByLabel('Search countries').fill('North Macedonia')
    await page.locator('.countries button').filter({hasText:'North Macedonia'}).click()
    await button('Save player').click();await button('Player saved').waitFor();await button('Back to clubhouse').click()
  }
  // Capture the same full screen before and after entering the table.
  await page.evaluate(() => addEventListener('keydown', e => { e.preventDefault(); void document.documentElement.requestFullscreen() }, { once: true }))
  if(!await page.evaluate(()=>!!document.fullscreenElement))await page.keyboard.press('F7')
  await page.waitForFunction(() => !!document.fullscreenElement)
  const devtools = await page.context().newCDPSession(page)
  const { windowId } = await devtools.send('Browser.getWindowForTarget')
  const bounds = await page.evaluate(() => ({ width: 1440 + outerWidth - innerWidth, height: 900 + outerHeight - innerHeight }))
  await devtools.send('Browser.setWindowBounds', { windowId, bounds })
  await page.waitForFunction(() => innerWidth === 1440 && innerHeight === 900)
  await devtools.detach()
  await page.evaluate(() => {
    addEventListener('keydown', async function record(e) {
      if (e.key !== 'F8') return
      removeEventListener('keydown', record)
      try {
        await window.recordTap.ctx.resume()
        const screen = await navigator.mediaDevices.getDisplayMedia({
          preferCurrentTab: true,
          video: { frameRate: 60, width: 1440, height: 900 },
          audio: false,
        })
        const stream = new MediaStream([
          ...screen.getVideoTracks(),
          ...window.recordTap.bus.stream.getAudioTracks(),
        ])
        if (
          !stream.getAudioTracks().length ||
          stream.getVideoTracks()[0].getSettings().displaySurface !== 'browser'
        )
          throw Error('Expected game tab and its audio')
        // A tab track can report the right size while clipping the bottom and right of an emulated viewport.
        // Inspect the actual video pixels before recording, then wait until the markers have cleared.
        const chart = document.createElement('div')
        chart.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none'
        for (const position of ['top:0;left:0', 'top:0;right:0', 'bottom:0;left:0', 'bottom:0;right:0']) {
          const marker = document.createElement('i')
          marker.style.cssText = `position:absolute;width:32px;height:32px;background:#ff00ff;${position}`
          chart.append(marker)
        }
        document.documentElement.append(chart)
        const monitor = document.createElement('video')
        monitor.muted = true
        monitor.srcObject = new MediaStream(screen.getVideoTracks())
        const sample = document.createElement('canvas'); sample.width = 144; sample.height = 90
        const pixels = sample.getContext('2d', { willReadFrequently: true })
        async function waitForCorners(expected) {
          for (let i = 0; i < 60; i++) {
            await new Promise(resolve => setTimeout(resolve, 50))
            pixels.drawImage(monitor, 0, 0, sample.width, sample.height)
            const image = pixels.getImageData(0, 0, sample.width, sample.height).data
            const count = [[1,1],[142,1],[1,88],[142,88]].filter(([x,y]) => {
              const n = 4 * (y * sample.width + x)
              return image[n] > 180 && image[n + 1] < 75 && image[n + 2] > 180
            }).length
            if (count === expected) return
          }
          throw Error(`Could not verify the ${expected} registration marks on the tab capture`)
        }
        try {
          await monitor.play()
          await waitForCorners(4)
          chart.remove()
          await waitForCorners(0)
        } finally {
          chart.remove(); monitor.pause(); monitor.srcObject = null
        }
        const rec = new MediaRecorder(stream, {
          mimeType: 'video/webm;codecs=vp9,opus',
          videoBitsPerSecond: 8500000,
          audioBitsPerSecond: 128000,
        })
        let writes = Promise.resolve()
        rec.ondataavailable = (e) => {
          writes = writes.then(async () => {
            if (!e.data.size) return
            const reader = new FileReader()
            const data = await new Promise((resolve, reject) => {
              reader.onload = () => resolve(reader.result)
              reader.onerror = () => reject(reader.error)
              reader.readAsDataURL(e.data)
            })
            await window.writeRecording(data.slice(data.indexOf(';base64,') + 8))
          })
        }
        window.finishCapture = () =>
          new Promise((resolve) => {
            rec.onstop = async () => {
              await writes
              stream.getTracks().forEach((t) => t.stop())
              resolve()
            }
            rec.stop()
          })
        rec.start(600)
        window.captureReady = true
      } catch (err) {
        window.captureError = err.message
      }
    })
  })
  await page.keyboard.press('F8')
  await page.waitForFunction(() => window.captureReady || window.captureError)
  const fail = await page.evaluate(() => window.captureError)
  if (fail) throw Error(fail)
  const delay = (ms) => page.waitForTimeout(ms)
  if(relaunchFilm){
    const command=id=>page.locator('[data-cue-command="'+id+'"]')
    await delay(1200);await page.locator('#enter-rookie').click()
    await page.locator('#arrival').waitFor({state:'detached'})
    await take.waitFor();await delay(2400);await take.click()
    await command('start-match').waitFor();await delay(1500)
    await command('start-match').click()
    await page.locator('.venue-intro').waitFor()
    await page.locator('.venue-intro').waitFor({state:'detached'})
    await page.locator('.strike:enabled').waitFor();await delay(650)
    await page.locator('.world canvas').focus();await page.keyboard.press('Space')
    await page.locator('main.in-motion').waitFor()
    await command('watch-angle').waitFor({timeout:18000})
    await delay(650);await command('watch-angle').click()
    await page.locator('canvas[data-camera=seated]').waitFor()
    await delay(4900)
  }else if(jumpFilm){
    const atTable=()=>page.waitForFunction(()=>document.querySelector('main:not(.front-end):not(.introducing) .strike:enabled')&&!document.querySelector('dialog[open]'))
    const keys=async key=>{await page.locator('canvas').first().focus();await page.keyboard.press(key)}
    await delay(650);await button('Venues').click();await page.locator('[data-swatch=honey]').click()
    await page.waitForFunction(()=>document.querySelector('canvas[data-rail-inspection=true]:not([data-travelling])'))
    await delay(1300);await button('Use venue').click()
    await trainingTable(page,'pool','half',true);await atTable();await delay(800)
    await keys('c');await delay(370);await keys('c')
    await page.waitForFunction(()=>document.querySelector('canvas[data-camera=overhead]:not([data-travelling])'))
    await delay(1550);await keys('Space');await page.locator('main.in-motion').waitFor()
    await page.locator('main.in-motion').waitFor({state:'detached'});await delay(680)
    await keys('Escape');await button('Title screen').click();await trainingTable(page,'pool','jump',true);await atTable()
    for(let i=0;i<4&&await page.locator('canvas').getAttribute('data-camera')!=='stance';i++){await keys('c');await delay(390)}
    await page.getByRole('slider',{name:'Cue elevation'}).fill('48');await delay(950)
    await keys('Space');await page.locator('main.in-motion').waitFor();await page.locator('main.in-motion').waitFor({state:'detached'})
    await page.getByText('Clean jump. First contact on the one.',{exact:true}).waitFor({state:'attached'});await delay(600)
    await keys('p');await button('Exit replay').waitFor();await button('Exit replay').waitFor({state:'detached'});await delay(400)
  }else if(identityFilm){
    await delay(1200)
    await button('Settings').click();await page.getByRole('button',{name:'Next HUD layout'}).click();await delay(720)
    await page.getByRole('button',{name:'Next HUD layout'}).click();await delay(720)
    await page.getByRole('tab',{name:'Audio',exact:true}).click();await button('Play audio preview').click();await delay(4100)
    await button('Close dialog').click();await delay(650);await take.click()
    await page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.title-screen,.venue-intro'))
    await page.locator('.striker-marker').waitFor();await delay(1000)
    await page.locator('canvas').focus();await page.keyboard.press('h');await delay(750);await page.keyboard.press('h')
    await page.keyboard.press('e');await page.waitForFunction(()=>document.querySelector('canvas[data-camera=selection]:not([data-travelling])'))
    await page.keyboard.press('ArrowRight');await delay(500);await page.keyboard.press('Enter')
    await page.waitForFunction(()=>document.querySelector('canvas[data-camera=stance]:not([data-travelling])'));await delay(620)
    await page.keyboard.press('Space');await page.locator('main.in-motion').waitFor()
    await page.locator('main.in-motion').waitFor({state:'detached'});await delay(420)
    await page.keyboard.press('Escape');await page.locator('.match-tiles').waitFor();await delay(1000)
    await button('Title screen').click();await trainingTable(page,'pool','stop',true)
    await page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.venue-intro,.title-screen'))
    await page.getByRole('slider',{name:'Shot power',exact:true}).fill('48')
    await page.locator('canvas').focus();await delay(600);await page.keyboard.press('Space')
    await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    await page.keyboard.press('p');await button('Exit replay').waitFor()
    await button('Exit replay').waitFor({state:'detached'});await delay(450)
  }else if(playerFilm){
    const settle=phase=>page.waitForFunction(phase=>document.querySelector('canvas[data-camera="'+phase+'"]:not([data-travelling])'),phase)
    const atTable=()=>page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.venue-intro,.title-screen,.boot-screen'))
    await delay(500);await take.click();await atTable();await settle('stance');await delay(750)
    await page.keyboard.press('e');await settle('selection');await delay(480)
    await page.keyboard.press('ArrowRight');await delay(590);await page.keyboard.press('Enter')
    await settle('stance');await delay(800);await page.keyboard.press('Space')
    await page.locator('main.in-motion').waitFor();await page.locator('main.in-motion').waitFor({state:'detached'})
    await page.keyboard.press('Escape');await button('Title screen').click()
    await trainingTable(page,'pool','stop',true);await atTable();await settle('stance')
    await page.keyboard.press('e');await settle('selection');await delay(500)
    await page.keyboard.press('Enter');await settle('stance')
    await page.getByRole('slider',{name:'Shot power',exact:true}).fill('48');await page.locator('canvas').focus();await delay(850)
    await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    await settle('stance');await delay(500);await page.keyboard.press('p');await button('Exit replay').waitFor()
    await button('Exit replay').waitFor({state:'detached'});await delay(350)
  }else if(hudFilm){
    async function homeMatch(sport) {
      await button('Multiplayer').click()
      await button('Pass and play').click()
      await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name:sport,exact:true})})
        .getByRole('button',{name:/Four players/}).click()
      await page.waitForFunction(()=>document.querySelector('.strike:enabled') && !document.querySelector('.venue-intro,.title-screen,.boot-screen'))
    }
    await delay(1150)
    await homeMatch('Snooker')
    await page.keyboard.press('ArrowLeft')
    await delay(1200)
    await page.keyboard.press('ArrowUp')
    await delay(720)
    await button('Score and table controls').click()
    await page.locator('#power').focus()
    await page.keyboard.press('Home')
    await page.locator('canvas').focus()
    await page.keyboard.press('h')
    await page.keyboard.press('Space')
    await page.locator('.referee-card').waitFor()
    await delay(1450)
    await button('Play as left').click()
    await page.keyboard.press('p')
    await page.locator('.replay-bar').getByRole('button',{name:'Pause',exact:true}).click()
    await page.getByRole('slider',{name:'Replay timeline'}).fill('.4')
    await button('Replay speed').click()
    await page.locator('.replay-bar').getByRole('button',{name:/Replay camera/}).click()
    await delay(1200)
    await button('Exit replay').click()
    await page.keyboard.press('Escape')
    await homeMatch('American 8-ball')
    await delay(900)
    await page.keyboard.press('Space')
    await page.locator('main.in-motion').waitFor()
    await page.locator('main.in-motion').waitFor({state:'detached'})
    await delay(900)
  }else if(broadcastFilm){
    await page.evaluate(()=>{
      window.recordedImpacts=0
      new PerformanceObserver(entries=>{window.recordedImpacts+=entries.getEntriesByName('rookie:impact').length}).observe({type:'mark'})
    })
    await delay(350)
    await take.click()
    await page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.venue-intro,.title-screen'))
    await delay(620)
    await page.keyboard.press('e')
    await page.waitForFunction(()=>document.querySelector('canvas[data-camera=selection]:not([data-travelling])'))
    await delay(880);await page.keyboard.press('Escape')
    await page.waitForFunction(()=>document.querySelector('canvas[data-camera=stance]:not([data-travelling])'))
    await page.keyboard.press('f');await delay(940);await page.keyboard.press('f');await delay(520)
    await page.keyboard.down('z');await delay(1050);await page.keyboard.up('z')
    await delay(450);await page.keyboard.press('Space')
    await page.waitForFunction(()=>performance.getEntriesByName('rookie:computer-address').length>0)
    await page.waitForFunction(()=>window.recordedImpacts>=2)
    await page.waitForFunction(()=>performance.getEntriesByName('rookie:commentary').length>0)
    await page.waitForFunction(()=>!document.querySelector('main.in-motion'))
    await delay(850);await page.keyboard.press('c')
    await page.waitForFunction(()=>document.querySelector('canvas[data-camera=broadcast]:not([data-travelling])'))
    await delay(1500)
  }else if(matchplay){
    const still=name=>page.screenshot({path:path.join(target,'..',name+'.jpg'),type:'jpeg',quality:93})
    await delay(750)
    await still('Clubhouse')
    await trainingTable(page,'pool','opening',true)
    await page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.title-screen,.venue-intro,.boot-screen'))
    await delay(900)
    await still('Opening-visit')
    await page.keyboard.down('z');await delay(950)
    await still('Cue-address')
    await page.keyboard.press('Shift+ArrowRight');await delay(320);await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.down('Space')
    await page.waitForFunction(()=>Number(document.querySelector('.draw-meter')?.getAttribute('aria-valuenow'))>=41)
    await page.keyboard.up('Space')
    await page.waitForFunction(()=>performance.getEntriesByName('rookie:first-motion').length)
    await delay(240);await page.keyboard.up('z')
    await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    await still('Second-position')
    await delay(630);await page.keyboard.press('p')
    await button('Exit replay').waitFor();await button('Exit replay').waitFor({state:'detached'})
    await page.keyboard.press('h');await delay(430);await button('Break a full rack').click()
    await page.locator('canvas').focus();await page.keyboard.press('h');await delay(1200)
    await page.keyboard.press('Space')
    await page.locator('main.in-motion').waitFor();await page.locator('main.in-motion').waitFor({state:'detached'})
    await delay(700)
  }else if(tableStudy){
    await delay(650)
    await trainingTable(page,'pool','opening',true)
    const ready=()=>page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.title-screen,.venue-intro,.boot-screen'))
    await ready()
    await delay(800)
    await page.keyboard.press('Space')
    await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01'&&document.querySelector('[data-cue-command=continue]'))
    await delay(550)
    await page.keyboard.press('p')
    await button('Exit replay').waitFor()
    await button('Exit replay').waitFor({state:'detached'})
    await page.keyboard.press('h')
    await button('Break a full rack').click()
    await page.locator('canvas').focus();await page.keyboard.press('h')
    await page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('[data-cue-command=continue]'))
    await delay(760)
    await page.keyboard.press('c')
    await delay(1150)
    await page.keyboard.press('c')
    await delay(1200)
    await page.keyboard.press('c')
    await delay(1050)
    await page.keyboard.press('Space')
    await page.locator('main.in-motion').waitFor()
    await page.locator('main.in-motion').waitFor({state:'detached'})
    await delay(850)
  }else if(venueFilm){
    const room=async(name,live)=>{
      if(live)await pause()
      await button('Venues').click();await delay(750)
      await button('Preview '+name).click();await button('Use venue').waitFor();await delay(1550)
      await button('Use venue').click()
    }
    const play=async(name,live)=>{
      if(live)await pause()
      await button('Multiplayer').click();await button('Pass and play').click()
      await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name})}).getByRole('button',{name:/Two players/}).click()
      await page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.venue-intro,.recovery'))
    }
    await delay(900);await room('Foundry Hall',false);await play('American 8-ball',false);await delay(1350)
    await page.mouse.move(690,465);await page.mouse.down({button:'right'});await page.mouse.move(785,481,{steps:19})
    await delay(450);await page.mouse.up({button:'right'});await delay(550)
    await button('Shoot').click();await page.locator('main.in-motion').waitFor()
    await page.locator('main.in-motion').waitFor({state:'detached'});await delay(950)
    await room('Meridian Arena',true);await play('Snooker',true);await delay(1400)
    await button('Camera: Broadcast').click();await delay(1000);await button('Camera: Overhead').click();await delay(1450)
    await button('Camera: Cue view').click();await delay(900)
    await page.locator('#power').focus();await page.keyboard.press('Home');await delay(550);await button('Shoot').click()
    await page.locator('main.in-motion').waitFor();await page.locator('main.in-motion').waitFor({state:'detached'})
    await page.locator('.referee-call').waitFor();await delay(1350)
    await pause();await button('Venues').click();await button('Use venue').waitFor();await delay(2200)
  }else if(tourFilm){
    await delay(900);await button('Cup Tour').click();await delay(1100)
    for(const name of ['Sheffield Invitational','Osaka Masters','Skopje 8-Ball Open']){
      await page.locator('.event-strip button').filter({hasText:name}).click();await delay(900)
    }
    await button('Enter solo cup').click()
    for(let station=1;station<=3;station++){
      await page.locator('button.strike:not(:disabled)').waitFor();await page.locator('.venue-intro').waitFor({state:'detached'})
      await delay(430);await page.locator('button.strike').click();await page.locator('.cup-result[open]').waitFor()
      if(station===3){
        await page.locator('.award-film video[data-motion=complete]').waitFor();await delay(700)
      }else await delay(600)
      await page.locator('[data-cue-command="cup-advance"]').click()
    }
    await page.locator('.trophy-shelf img').evaluateAll(images=>Promise.all(images.map(i=>i.decode())))
    await delay(1050);await button('Back to clubhouse').click();await button('Cue shop').click()
    await page.locator('.cue-strip button').filter({hasText:'Meridian'}).click();await delay(830)
    await button('Buy & equip · 90 CR').click();await delay(1100)
  }else{
    await delay(1300)
    await trainingTable(page)
    await page.waitForFunction(() => document.querySelector('button.strike')?.disabled === false)
    await delay(1150)
    await page.locator('.strike').click()
    await page.waitForFunction(() => document.querySelector('.pot-count')?.textContent === '01')
    await delay(450)
    await button('Watch replay').click()
    await button('Exit replay').waitFor()
    await button('Exit replay').waitFor({ state: 'detached' })
    await pause()
    await button('Multiplayer').click();await button('Pass and play').click()
    await page.getByLabel('Tournament pool calls').check()
    await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name:'American 8-ball'})})
      .getByRole('button',{name:/Two players/}).click()
    await page.waitForFunction(()=>document.querySelector('.strike:not(:disabled)')&&!document.querySelector('.venue-intro,.recovery'))
    await delay(450)
    await page.mouse.move(660,485);await page.mouse.down({button:'right'})
    await page.mouse.move(780,501,{steps:16});await delay(450);await page.mouse.up({button:'right'})
    await delay(460)
    await page.locator('.strike').click()
    await button('Call shot').waitFor()
    await delay(650)
    if (courtyardFilm) {
      await button('Watch replay').click()
      await button('Exit replay').waitFor()
      await button('Exit replay').waitFor({ state: 'detached' })
    }
    await button('Call shot').click()
    const ball=page.locator('.table-target').first()
    await ball.hover();await delay(920);await ball.click()
    const pocket=page.locator('[data-target="side-left"]')
    await pocket.hover();await delay(900);await pocket.click()
    await delay(950)
    await pause()
    await button('Practice & drills').click()
    await button('Snooker').click()
    await page.getByRole('button', { name: /Free rack/i }).click()
    await delay(1000)
    await button('Camera: Broadcast').click()
    await delay(950)
    await button('Camera: Overhead').click()
    await delay(1450)
    if (courtyardFilm) {
      await page.locator('.strike').click()
      await page.locator('main.in-motion').waitFor()
      await button('Watch replay').waitFor()
      await delay(550)
      await button('Watch replay').click()
      await button('Exit replay').waitFor()
      await button('Exit replay').waitFor({ state: 'detached' })
      await delay(480)
    }
  }
  await page.evaluate(() => window.finishCapture())
  if (errors.length) throw Error(errors.join('\n'))
} finally {
  await browser.close()
  await out.close()
}
console.log(file, (await stat(file)).size + ' bytes')
