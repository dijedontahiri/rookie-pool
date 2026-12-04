import {build} from 'vite'
import {completeGeometry} from './gltf_geometry.mjs'
import {chromium} from 'playwright-core'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,readdir,rename,rm,stat,writeFile} from 'node:fs/promises'
import {dirname,extname,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../../..')
const artRoot=resolve(process.env.ROOKIE_ART_DIR||'/Volumes/External SSD/ROOKIE/Art')
const venue=process.env.ROOKIE_ART_VENUE||'club'
if(!['club','foundry','arena'].includes(venue))throw Error('Unknown artist venue')
const prefix=venue==='club'?'':venue+'-'
const output=venue==='club'?artRoot:join(artRoot,'venues',venue)
if(output.startsWith('/Volumes/External SSD/'))await stat('/Volumes/External SSD/.') // Never create the volume mountpoint.
const serializer=process.env.ROOKIE_SERIALIZERS_TGZ||join(artRoot,'tools/serializers-9.37.1.tgz')
const blender=process.env.BLENDER_BIN||'/Volumes/External SSD/Apps/Blender-4.5.14/Blender.app/Contents/MacOS/Blender'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const tool=await readFile(serializer)
if(createHash('sha512').update(tool).digest('base64')!=='K6rmscgLFqHGn8Y3HA4tEOK9wd6eIVrhEL1TEmvMSADFwFIPgUlr8qt6LkglPumZwveYToMahlxf/gGCJRqacA==')throw Error('Unexpected Babylon serializer tarball')
await stat(blender);await mkdir(output,{recursive:true});const temp=await mkdtemp(join(output,'.artist-')),serial=join(temp,'serializer'),site=join(temp,'site')
const sourceIds=[...(await readdir(join(here,'../src'))).filter(n=>n.endsWith('.ts')).sort().map(n=>'src/'+n),...(await readdir(join(here,'../assets'))).sort().map(n=>'assets/'+n),'../domain/index.ts','../domain/club-room.ts','../club/finishes.json','../physics/pins.ts']
const sourceManifest=async()=>Object.fromEntries(await Promise.all(sourceIds.map(async path=>[path,sha(await readFile(join(here,'..',path)))])))
const sources=await sourceManifest()
const preserveLighting=process.env.ROOKIE_BAKE_PROBES==='preserve'
const priorLighting=preserveLighting?JSON.parse(await readFile(join(output,'manifest.json'),'utf8')):null
function exec(path,args,opts={}){
  const proc=spawnSync(path,args,{encoding:'utf8',maxBuffer:12*1024*1024,...opts})
  if(proc.status!==0)throw Error((proc.error?.message||path+' exited '+proc.status)+'\n'+(proc.stdout||'').slice(-2200)+'\n'+(proc.stderr||'').slice(-2200))
  return proc.stdout
}
// Apply author-only grouping before draw-call batching. Every vertex/material comes from the production constructors.
const plugin={name:'retain-artist-parts',enforce:'pre',transform(code,id){
  if(id.endsWith('/renderer/src/geometry.ts')){
    const needle='export function mergeStatic(scene: Scene, startIndex: number) {'
    if(!code.includes(needle))throw Error('Update the pre-batch artist adapter for the current geometry module')
    return code.replace(needle,needle+'\n  return scene.meshes.slice(startIndex) as Mesh[];')
  }
  if(id.endsWith('/renderer/src/table.ts')){
    const needle=code.match(/\bbuildRoom\(scene,w,l[^;]*?\);/)?.[0]
    if(!needle)throw Error('Update the room tagging adapter for the current venue')
    return code.replace(needle,'{const roomStart=scene.meshes.length;'+needle+' for(const mesh of scene.meshes.slice(roomStart))mesh.metadata={...mesh.metadata,artistRoom:true};}')
  }
}}
/** The serializer flips some procedural two-sided primitives for Babylon's material convention.
 * glTF uses CCW fronts. Align them to the already-authored vertex normals for path-traced interchange. */
function alignTriangleWinding(document,bin){
  const touched=new Set()
  let triangles=0,flipped=0
  function stream(index){
    const accessor=document.accessors[index],view=document.bufferViews[accessor.bufferView]
    const sizes={5121:1,5123:2,5125:4,5126:4},size=sizes[accessor.componentType]
    const dimensions={SCALAR:1,VEC3:3}[accessor.type],stride=view.byteStride??size*dimensions
    const start=(view.byteOffset??0)+(accessor.byteOffset??0)
    if(!size||!dimensions||accessor.sparse)throw Error('Unsupported geometry accessor')
    return {count:accessor.count,get(i,j=0){
      const at=start+i*stride+j*size
      return accessor.componentType===5126?bin.readFloatLE(at):bin.readUIntLE(at,size)
    },set(i,value){bin.writeUIntLE(value,start+i*stride,size)}}
  }
  for(const mesh of document.meshes)for(const primitive of mesh.primitives){
    const key=primitive.indices
    if(key===undefined||touched.has(key)||(primitive.mode??4)!==4||primitive.attributes.NORMAL===undefined)continue
    touched.add(key)
    const ids=stream(key),p=stream(primitive.attributes.POSITION),n=stream(primitive.attributes.NORMAL)
    for(let i=0;i<ids.count;i+=3){
      const a=ids.get(i),b=ids.get(i+1),c=ids.get(i+2)
      const u=[0,1,2].map(k=>p.get(b,k)-p.get(a,k)),v=[0,1,2].map(k=>p.get(c,k)-p.get(a,k))
      const cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
      const dot=cross.reduce((sum,term,k)=>sum+term*(n.get(a,k)+n.get(b,k)+n.get(c,k)),0)
      if(dot< -1e-12){ids.set(i+1,c);ids.set(i+2,b);flipped++}
      triangles++
    }
  }
  return {triangles,flipped}
}
function enrichGLB(data,meta){
  if(data.toString('ascii',0,4)!=='glTF'||data.readUInt32LE(4)!==2||data.readUInt32LE(8)!==data.length)throw Error('Invalid glTF container')
  const count=data.readUInt32LE(12),g=JSON.parse(data.subarray(20,20+count))
  g.asset.extras={...g.asset.extras,game:'ROOKIE — Snooker & Pool',venue:meta.venue,tableProfile:meta.profileId,geometrySha256:meta.geometrySha256,profileSha256:meta.profileSha256,units:'metres'}
  const binary=data.subarray(20+count+8)
  // glTF stores HDR emission above one in KHR_materials_emissive_strength.
  for(const material of g.materials??[]){
    const peak=Math.max(1,...(material.emissiveFactor??[]))
    if(peak===1)continue
    const extension='KHR_materials_emissive_strength'
    if(material.extensions?.KHR_materials_unlit){
      // An unlit glTF ignores emissive strength. Use a black diffuse lobe and pure
      // emission for HDR light fittings, keeping their source tint and texture.
      delete material.extensions.KHR_materials_unlit
      const base=material.pbrMetallicRoughness
      if(base?.baseColorTexture&&!material.emissiveTexture)material.emissiveTexture=base.baseColorTexture
      material.pbrMetallicRoughness={...base,baseColorFactor:[0,0,0,base?.baseColorFactor?.[3]??1],metallicFactor:0}
    }
    const existing=material.extensions?.[extension]?.emissiveStrength??1
    material.emissiveFactor=material.emissiveFactor.map(channel=>channel/peak)
    material.extensions={...material.extensions,[extension]:{emissiveStrength:existing*peak}}
    g.extensionsUsed=[...new Set([...(g.extensionsUsed??[]),extension])]
  }
  g.asset.extras.frontFaces=alignTriangleWinding(g,binary)
  const complete=completeGeometry(g,binary)
  g.asset.extras.interchangeNormals=complete.missingNormals;g.asset.extras.generatedTangentSets=complete.tangentSets
  for(const camera of meta.cameras){
    const n=g.nodes.find(n=>n.name==='QA.'+camera.name);if(n?.camera===undefined)throw Error('Missing '+camera.name+' camera')
    delete n.rotation;delete n.scale;delete n.translation;n.matrix=Object.values(camera.worldMatrix)
    const c=g.cameras[n.camera]
    if(camera.orthographic)c.orthographic={xmag:camera.orthoWidth/2,ymag:camera.orthoHeight/2,znear:camera.minZ,zfar:camera.maxZ}
    else c.perspective={aspectRatio:1440/900,yfov:camera.fovY,znear:camera.minZ,zfar:camera.maxZ}
  }
  const payload=Buffer.from(JSON.stringify(g)),aligned=(payload.length+3)&~3,bin=complete.binary
  const out=Buffer.alloc(28+aligned+bin.length,32)
  data.copy(out,0,0,20);out.writeUInt32LE(out.length,8);out.writeUInt32LE(aligned,12);payload.copy(out,20)
  out.writeUInt32LE(bin.length,20+aligned);out.writeUInt32LE(0x004e4942,24+aligned);bin.copy(out,28+aligned)
  return out
}
let browser,web
try{
  await mkdir(serial);exec('tar',['-xzf',serializer,'--strip-components=1','-C',serial])
  await build({root:repo,configFile:false,logLevel:'error',plugins:[plugin],base:'/',cacheDir:join(temp,'vite-cache'),publicDir:false,
    resolve:{alias:[{find:'@babylonjs/core',replacement:join(repo,'node_modules/@babylonjs/core')},{find:'@babylonjs/serializers',replacement:serial}]},
    build:{outDir:site,reportCompressedSize:false,target:'esnext',chunkSizeWarningLimit:10000,rollupOptions:{input:[join(here,'index.html'),join(here,'../tools/prefilter.html')]}}})
  if(JSON.stringify(sources)!==JSON.stringify(await sourceManifest()))throw Error('Renderer source changed during compilation; rerun to freeze one version')
  web=createServer(async(req,res)=>{try{
    const hdr=req.url?.match(/^\/artist-probe-(pool|snooker)-(venue-bounce|matched-room|matched-ball|ball-at-cloth)\.(hdr|env)$/)
    if(hdr){const bytes=await readFile(join(temp,hdr[1],hdr[2]+'.'+hdr[3]));res.writeHead(200,{'Content-Type':'application/octet-stream'});res.end(bytes);return}
    const file=resolve(site,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(site+sep))throw Error('Outside root')
    if(req.url==='/favicon.ico'){res.writeHead(204);res.end();return}
    const mime={'.js':'text/javascript','.html':'text/html','.jpg':'image/jpeg','.webp':'image/webp','.env':'application/octet-stream','.png':'image/png'}
    const data=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(data)
  }catch{res.writeHead(404);res.end()}})
  web.listen(0,'127.0.0.1');await once(web,'listening')
  browser=await chromium.launch({channel:process.env.ROOKIE_CHROME_CHANNEL||'chrome',headless:true})
  const artistManifest={authoringVersion:1,venue,engine:'@babylonjs/core + @babylonjs/serializers 9.37.1',runtimeConstructors:sources,tools:{blender:exec(blender,['--version']).split('\n')[0],chrome:browser.version()},sports:{}}
  for(const sport of ['pool','snooker']){
    const dir=join(temp,sport);await mkdir(dir);const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'})
    page.on('pageerror',e=>console.error('PAGE',e.message));page.on('console',m=>{if(m.type()==='error'||/^(Unready textures|Initial pending|Pending after load)/.test(m.text()))console.error(m.text().slice(0,2500))})
    await page.goto('http://127.0.0.1:'+web.address().port+'/packages/renderer/authoring/index.html?sport='+sport+'&venue='+venue)
    await page.waitForFunction(()=>window.artist,undefined,{timeout:55000})
    for(const mode of ['broadcast','overhead','cue']){await page.evaluate(mode=>window.artist.camera(mode),mode);await page.waitForTimeout(160);await page.screenshot({path:join(dir,'QA-'+mode+'.jpg'),type:'jpeg',quality:91})}
    const {data,manifest}=await page.evaluate(()=>window.artist.exportGLB());await page.close()
    const glb=enrichGLB(Buffer.from(data,'base64'),manifest);await writeFile(join(dir,'Velvet-'+sport+'.glb'),glb);await writeFile(join(dir,'profile.json'),JSON.stringify(manifest,null,2))
    console.log('Serialized',sport,glb.length,'bytes;',manifest.references.length,'profile points')
    const logs=exec(blender,['--background','--factory-startup','--threads','3','--python-exit-code','1','--python',join(here,'artist.py'),'--','assemble',dir,sport]);console.log(logs.split('\n').filter(l=>l.startsWith('ROOKIE ')).join('\n'))
    const checked=exec(blender,['--background','--factory-startup',join(dir,'Velvet-'+sport+'.blend'),'--threads','2','--python-exit-code','1','--python',join(here,'artist.py'),'--','verify',dir,sport]);console.log(checked.split('\n').filter(l=>l.startsWith('ROOKIE ')).join('\n'))
    if(!preserveLighting&&process.env.ROOKIE_BAKE_PROBES!=='0'){
      const bakeLog=exec(blender,['--background','--factory-startup',join(dir,'Velvet-'+sport+'.blend'),'--threads','4','--python-exit-code','1','--python',join(here,'artist.py'),'--','bounce',dir,sport])
      console.log(bakeLog.split('\n').filter(l=>l.startsWith('ROOKIE ')).join('\n'))
      const baker=await browser.newPage();await baker.goto('http://127.0.0.1:'+web.address().port+'/packages/renderer/tools/prefilter.html')
      await baker.waitForFunction(()=>typeof window.bake==='function')
      const studio=join(artRoot,'source/studio_small_08_1k.hdr'),ballSource=join(temp,'studio-for-balls.hdr')
      if(createHash('md5').update(await readFile(studio)).digest('hex')!=='de3ba64222895aca876b1d1c2e0cf81a')throw Error('Unverified studio HDR source')
      if(sport==='pool')exec('python3',[join(here,'../tools/bake_table_probe.py'),studio,ballSource])
      const mix=exec(blender,['--background','--factory-startup','--threads','1','--python-exit-code','1','--python',join(here,'mix_probes.py'),'--',dir,studio,ballSource])
      console.log(mix.split('\n').filter(l=>l.startsWith('ROOKIE ')).join('\n'))
      exec('python3',[join(here,'cloth_reflection.py'),dir,join(dir,'ball-at-cloth.hdr')])
      for(const name of ['venue-bounce','matched-room','matched-ball']){
        const url='/artist-probe-'+sport+'-'+(name==='matched-ball'?'ball-at-cloth':name)+'.hdr'
        const env=Buffer.from(await baker.evaluate(url=>window.bake(url),url),'base64')
        if(env.length<4096)throw Error('Incomplete baked environment')
        await writeFile(join(dir,name+'.env'),env)
      }
      await baker.close()
      const compare=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'})
      await compare.goto('http://127.0.0.1:'+web.address().port+'/packages/renderer/authoring/index.html?sport='+sport+'&venue='+venue)
      await compare.waitForFunction(()=>window.artist,undefined,{timeout:55000})
      await compare.evaluate(sport=>window.artist.compareBounce({room:'/artist-probe-'+sport+'-matched-room.env',balls:'/artist-probe-'+sport+'-matched-ball.env'}),sport)
      for(const mode of ['broadcast','cue']){await compare.evaluate(mode=>window.artist.camera(mode),mode);await compare.waitForTimeout(160);await compare.screenshot({path:join(dir,'QA-venue-probe-'+mode+'.jpg'),type:'jpeg',quality:91})}
      await compare.close()
    }
    const files=await readdir(dir);const artifacts={}
    for(const name of files.sort()){const bytes=await readFile(join(dir,name));artifacts[name]={bytes:bytes.length,sha256:sha(bytes)}}
    let lightingSource
    if(preserveLighting){
      const prior=priorLighting.sports[sport]
      lightingSource=prior.lightingSource??{runtimeConstructorsSha256:sha(Buffer.from(JSON.stringify(priorLighting.runtimeConstructors))),reason:'Previously calibrated physical venue capture; retained for the selected release environments.'}
      for(const [name,expected] of Object.entries(prior.artifacts)){
        if(!/\.(hdr|env)$/.test(name)&&name!=='probe-calibration.json')continue
        const data=await readFile(join(output,sport,name))
        if(sha(data)!==expected.sha256)throw Error('Lighting master disagrees with its reviewed receipt: '+name)
        artifacts[name]=expected
      }
      // A pre-ball-height master is still the reviewed radiance capture. Apply the
      // receiver correction to that capture and require an exact runtime match.
      const ballAsset=sources['assets/'+prefix+sport+'-phenolic.env']
      if(artifacts['matched-ball.env']?.sha256!==ballAsset){
        if(prior.profileSha256!==manifest.profileSha256||!artifacts['matched-ball.hdr'])throw Error('No verified radiance master for this table profile')
        const receiver=join(dir,'ball-at-cloth.hdr')
        exec('python3',[join(here,'cloth_reflection.py'),join(output,sport),receiver])
        const baker=await browser.newPage()
        await baker.goto('http://127.0.0.1:'+web.address().port+'/packages/renderer/tools/prefilter.html')
        await baker.waitForFunction(()=>typeof window.bake==='function')
        const cube=Buffer.from(await baker.evaluate(url=>window.bake(url),'/artist-probe-'+sport+'-ball-at-cloth.hdr'),'base64')
        await baker.close()
        if(sha(cube)!==ballAsset)throw Error('Ball-centre correction differs from the released environment')
        await writeFile(join(dir,'matched-ball.env'),cube)
        const hdr=await readFile(receiver)
        artifacts['ball-at-cloth.hdr']={bytes:hdr.length,sha256:sha(hdr)}
        artifacts['matched-ball.env']={bytes:cube.length,sha256:ballAsset}
      }
      for(const [kind,asset] of [['room','gallery'],['ball','phenolic']]){
        if(artifacts['matched-'+kind+'.env']?.sha256!==sources['assets/'+prefix+sport+'-'+asset+'.env'])throw Error('Released environment differs from the retained master')
      }
    }
    artistManifest.sports[sport]={...(lightingSource?{lightingSource}:{}),profileId:manifest.profileId,geometrySha256:manifest.geometrySha256,profileSha256:manifest.profileSha256,artifacts,validation:JSON.parse(await readFile(join(dir,'validation.json'),'utf8'))}
  }
  const latest=await sourceManifest()
  const changed=Object.keys(sources).filter(k=>latest[k]!==sources[k])
  if(changed.length)console.log('Live worktree advanced after the frozen author build:',changed.join(', '))
  for(const sport of ['pool','snooker']){await mkdir(join(output,sport),{recursive:true});for(const name of await readdir(join(temp,sport)))await rename(join(temp,sport,name),join(output,sport,name))}
  if(preserveLighting)for(const sport of ['pool','snooker'])for(const mode of ['broadcast','cue'])
    await rm(join(output,sport,'QA-venue-probe-'+mode+'.jpg'),{force:true})
  const receipt=JSON.stringify(artistManifest,null,2)+'\n'
  await writeFile(join(output,'manifest.json'),receipt);await writeFile(join(here,prefix+'manifest.json'),receipt)
  console.log('Verified artist sources in',output)
}finally{await browser?.close();if(web){web.closeAllConnections();await new Promise(ok=>web.close(ok))}await rm(temp,{recursive:true,force:true})}
