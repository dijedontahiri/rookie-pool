import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const root = process.env.ROOKIE_RENDER_EVIDENCE
assert(root, 'Choose an external evidence directory')
const origin = process.env.ROOKIE_PROBE_ORIGIN ?? 'http://127.0.0.1:5194'
await mkdir(root, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const measures = []
try {
  for (const backend of process.env.ROOKIE_BACKENDS?.split(',') ?? ['webgpu','webgl2']) {
    for (const quality of process.env.ROOKIE_QUALITIES?.split(',') ?? ['high','performance']) {
      for (const sport of process.env.ROOKIE_SPORTS?.split(',') ?? ['pool','snooker']) {
        const page = await browser.newPage({viewport:{width:1280,height:800}, reducedMotion:'reduce'})
        try {
          await page.addInitScript(q => localStorage.setItem('rookie-picture-quality',q), quality)
          await page.goto(origin + '/packages/renderer/probe/?guided=1&backend=' + backend + '&sport=' + sport)
          await page.waitForFunction(() => window.rookieProbe)
          const result = await page.evaluate(async ({backend,quality,sport}) => {
            const { venueFrame } = await import('/packages/renderer/probe/venue-frames.ts')
            const { receiverExterior,returnPorts } = await import('/packages/renderer/probe/receiver-exterior.ts')
            const view = window.rookieProbe
            await view.setVenue('arena')
            view.dressTable(quality === 'high' ? {timber:'honey',cloth:'petrol'} : {timber:'espresso',cloth:'sage'})
            const images = {}
            const diagnostics = {}
            const canvas = document.querySelector('canvas')
            for (const part of ['middle','corner','middleReceiver','cornerReceiver','seated']) {
              const shot = await venueFrame(view,sport,'arena',part)
              diagnostics[part] = {triangles:shot.diagnostics.triangles,draws:shot.diagnostics.draws}
              images[part] = canvas.toDataURL('image/jpeg',.88)
            }
            view.setCamera('overhead')
            await view.whenPresented()
            view.presentFrame()
            images.overhead = canvas.toDataURL('image/jpeg',.87)
            const outside = receiverExterior(sport)
            await venueFrame(view,sport,'arena','rail')
            let previous
            const intervals = [], renderTimes = []
            for (let i=0;i<100;i++) {
              const time = await new Promise(requestAnimationFrame)
              view.presentFrame()
              if (i>=10) { intervals.push(time-previous); renderTimes.push(view.diagnostics().mainRenderMs) }
              previous = time
            }
            const initial = view.diagnostics()
            await new Promise(resolve => setTimeout(resolve,400))
            const idle = view.diagnostics().frames - initial.frames
            const distribution = values => {
              values.sort((a,b)=>a-b)
              return [.5,.95].map(q=>Number(values[Math.floor(values.length*q)].toFixed(2)))
            }
            return {backend:initial.backend,quality:initial.quality,sport,renderer:initial.renderer,images,diagnostics,outside,
              ...(sport==='pool'?{returnTray:returnPorts()}:{}),
              idle,intervalMs:distribution(intervals),mainMs:distribution(renderTimes)}
          }, {backend,quality,sport})
          assert.equal(result.backend.toLowerCase().replaceAll(' ',''),backend)
          assert.equal(result.quality,quality)
          assert.equal(result.idle,0)
          if(sport==='pool')assert.deepEqual(result.returnTray,{unobstructed:18,solid:6},'The rear gully ports must clear the ball and retain both casting jambs')
          for (const section of result.outside) {
            assert.equal(section.linerOutside,0,'The inner boot is exposed outside the '+sport+' '+section.part+' apron')
            if (sport==='snooker') {
              assert(section.surfaces['waxed pocket iron hide']>0 && section.surfaces['waxed linen pocket net']>0,
                'Both the finished leather boot and the attached net must be visible from the gallery')
            }
          }
          const {images,...record} = result
          for (const [part,url] of Object.entries(images))
            await writeFile(join(root,[backend,quality,sport,part].join('-')+'.jpg'),Buffer.from(url.split(',')[1],'base64'))
          measures.push(record)
          console.log(backend,quality,sport,result.outside.map(p=>p.part+':'+p.linerOutside+'/'+p.rays),record.mainMs)
        } finally { await page.close() }
      }
    }
  }
} finally {
  await browser.close()
  await writeFile(join(root,'measurements.json'),JSON.stringify({browser:browser.version(),measures},null,2)+'\n')
}
