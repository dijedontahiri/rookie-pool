/** Record the authored home camera from the shipping scene. Frames pass straight to FFmpeg. */
import {chromium} from 'playwright-core'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const scratch=process.env.ROOKIE_FILM_DIR
if(!scratch)throw Error('Set ROOKIE_FILM_DIR to the render folder on the external volume')
await stat('/Volumes/External SSD/.')
await mkdir(scratch,{recursive:true})
const assets=fileURLToPath(new URL('../../../apps/web/public/',import.meta.url))
const master=join(scratch,'Meridian-home.mkv'),fps=30,frames=91
const encoder=spawn('ffmpeg',['-v','error','-y','-f','image2pipe','-framerate',String(fps),'-c:v','mjpeg','-i','pipe:0',
  '-an','-c:v','libx264','-preset','fast','-crf','14','-pix_fmt','yuv420p','-threads','3',master],{stdio:['pipe','ignore','inherit']})
const completion=once(encoder,'exit')
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
try{
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1})
  await page.addInitScript(()=>{localStorage.setItem('rookie-venue','arena');localStorage.setItem('rookie-picture-quality','high')})
  await page.goto((process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194')+'/packages/renderer/probe/?sport=snooker&backend=webgpu')
  await page.waitForFunction(()=>!!window.rookieHomeExposure,null,{timeout:90000})
  await page.evaluate(()=>window.rookieProbe.whenPresented())
  for(let frame=0;frame<frames;frame++){
    await page.evaluate(t=>window.rookieHomeExposure(t),frame/(frames-1))
    const photo=await page.locator('canvas').screenshot({type:'jpeg',quality:94})
    if(!encoder.stdin.write(photo))await once(encoder.stdin,'drain')
    if(frame===frames-1)await writeFile(join(scratch,'Meridian-home.jpg'),photo)
  }
  encoder.stdin.end()
  const [code]=await completion
  if(code!==0)throw Error('Master encode failed')
  for(const h of [720,1080])execFileSync('ffmpeg',['-v','error','-y','-i',master,'-an','-vf','scale=-2:'+h,
    '-c:v','libx264','-preset','slow','-crf','23','-threads','3','-pix_fmt','yuv420p','-movflags','+faststart',join(assets,'films/velvet-'+h+'.mp4')])
  execFileSync('cwebp',['-quiet','-q','86',join(scratch,'Meridian-home.jpg'),'-o',join(assets,'club-keyart.webp')])
}finally{encoder.stdin.destroy();if(encoder.exitCode===null)encoder.kill();await browser.close()}
