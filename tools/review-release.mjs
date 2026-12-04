import {readFile,readdir,realpath} from 'node:fs/promises'
import path from 'node:path'
import {boundedFile,digest} from './review-case.mjs'
import {PHYSICS_HASH,GEOMETRY_HASHES,PROFILE_HASHES} from '../packages/physics/pins.ts'

async function inventory(root,dir=''){
  const paths=[]
  for(const item of await readdir(path.join(root,dir),{withFileTypes:true})){
    const rel=dir?dir+'/'+item.name:item.name
    if(item.isDirectory())paths.push(...await inventory(root,rel))
    else if(item.isFile())paths.push(rel)
    else throw Error('Unexpected entry type in release: '+rel)
  }
  return paths.sort()
}
try {
  const [rootArg='apps/web/dist',flag,expected,...extra]=process.argv.slice(2)
  if(extra.length||flag!==undefined&&(flag!=='--manifest-sha256'||!/^[0-9a-f]{64}$/.test(expected??'')))throw Error('Usage: node tools/review-release.mjs ROOT [--manifest-sha256 HEX]')
  const root=await realpath(rootArg),bytes=await boundedFile(path.join(root,'offline.json'),1024*1024),manifest=JSON.parse(bytes),manifestSha256=digest(bytes)
  if(expected&&manifestSha256!==expected)throw Error('Independent release manifest digest mismatch')
  if(!/^[0-9a-f]{16}$/.test(manifest.id)||!Array.isArray(manifest.entries)||manifest.entries.length>4096)throw Error('Invalid release inventory')
  const files=await inventory(root)
  const listed=manifest.entries.map(a=>a.url)
  if(JSON.stringify(files.filter(n=>n!=='sw.js'&&n!=='offline.json'&&n!=='_headers'))!==JSON.stringify(listed))throw Error('Release inventory includes missing, duplicate, unordered or unlisted paths')
  const template=await readFile(new URL('./worker.template.js',import.meta.url),'utf8')
  const worker=await boundedFile(path.join(root,'sw.js'),1024*1024)
  if(worker.toString()!==template.replace('"__BUILD_ID__"',JSON.stringify(manifest.id)).replace('"__MANIFEST_HASH__"',JSON.stringify(manifestSha256)))throw Error('Service worker differs from the reviewed source and manifest pins')
  let size=0,hasPhysics=false
  const unsigned=[]
  for(const asset of manifest.entries){
    const data=await boundedFile(path.join(root,asset.url),32*1024*1024)
    if(data.length!==asset.size||digest(data)!==asset.hash)throw Error('Asset integrity mismatch: '+asset.url)
    size+=data.length;if(size>160*1024*1024)throw Error('Release exceeds review budget')
    if(asset.url.endsWith('.wasm')&&asset.hash===PHYSICS_HASH)hasPhysics=true
    if(asset.url==='index.html'){
      const marker='<meta name="rookie-build" content="'+manifest.id+'">',shell=data.toString()
      if(shell.split(marker).length!==2)throw Error('HTML build marker differs')
      const stripped=Buffer.from(shell.replace(marker,''));unsigned.push({url:asset.url,size:stripped.length,hash:digest(stripped)})
    }else unsigned.push(asset)
  }
  if(!hasPhysics||size!==manifest.size||digest(JSON.stringify(unsigned)).slice(0,16)!==manifest.id)throw Error('Release fingerprint, size or Wasm pin differs from the review build')
  console.log(JSON.stringify({release:manifest.id,manifestSha256,independentManifest:expected?'matched':'not supplied',assets:manifest.entries.length,bytes:size,wasm:PHYSICS_HASH,geometry:GEOMETRY_HASHES,profiles:PROFILE_HASHES,shotCapability:'grounded-training-v1',integrity:'MATCHED',eligibility:'REQUIRES_INDEPENDENT_REVIEW'},null,2))
} catch(error){console.error('Release review stopped:',error.message);process.exitCode=1}
