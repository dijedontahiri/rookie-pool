import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

const artRoot=process.env.ROOKIE_ART_DIR||'/Volumes/External SSD/ROOKIE/Art'
const venue=process.env.ROOKIE_ART_VENUE||'club'
if(!['club','foundry','arena'].includes(venue))throw Error('Unknown venue')
const prefix=venue==='club'?'':venue+'-'
const art=venue==='club'?artRoot:join(artRoot,'venues',venue)
const release='2.0.0-dev.3.10',file=join(artRoot,'tools','gltf-validator-'+release+'.tgz')
const tar=await readFile(file)
const integrity='odJ4k0tRkGXiDGn78yDBg+fBbAIvBnXxh3RwAta0emSxGtyagFE8B4xELB1oYe3S5RD8Ci3uZAsZaascH2LAEQ=='
if(createHash('sha512').update(tar).digest('base64')!==integrity)throw Error('Unexpected Khronos validator archive')
const temp=await mkdtemp(join(art,'.validation-'))
try{
  execFileSync('tar',['-xzf',file,'--strip-components=1','-C',temp])
  const validator=createRequire(import.meta.url)(temp)
  const sports={}
  await mkdir(join(art,'lighting'),{recursive:true})
  for(const sport of ['pool','snooker']){
    const bytes=await readFile(join(art,sport,'Velvet-'+sport+'.glb'))
    const result=await validator.validateBytes(bytes,{maxIssues:30000})
    const counts={},examples={}
    for(const m of result.issues.messages){
      counts[m.code]=(counts[m.code]??0)+1;examples[m.code]??={severity:m.severity,example:m.message,pointer:m.pointer}
    }
    const report={validator:result.validatorVersion,sha256:createHash('sha256').update(bytes).digest('hex'),
      errors:result.issues.numErrors,warnings:result.issues.numWarnings,infos:result.issues.numInfos,counts,examples}
    await writeFile(join(art,'lighting',sport+'-gltf-conformance.json'),JSON.stringify(report,null,2)+'\n')
    const evidence={sha256:report.sha256,errors:report.errors,warnings:report.warnings,infos:report.infos,counts}
    for(const [kind,role] of [['room','gallery'],['ball','phenolic']]){
      const shippingFile='assets/'+prefix+sport+'-'+role+'.env'
      const released=await readFile(new URL('../'+shippingFile,import.meta.url))
      const local=await readFile(join(art,sport,'matched-'+kind+'.env'))
      if(!released.equals(local))throw Error('Lighting master differs from the runtime release')
      evidence['matched-'+kind]={shippingFile,bytes:released.length,sha256:createHash('sha256').update(released).digest('hex'),reproducedFromOriginalStudioHDR:true}
    }
    sports[sport]=evidence
    console.log(sport,report.errors,'errors',report.warnings,'warnings',JSON.stringify(counts))
    if(report.errors||report.warnings)process.exitCode=1
  }
  if(!process.exitCode){
    await writeFile(new URL('./'+prefix+'conformance.json',import.meta.url),JSON.stringify({validator:'Khronos glTF Validator '+release,sports},null,2)+'\n')
    const inventoryPath=new URL('../assets-manifest.json',import.meta.url)
    const inventory=JSON.parse(await readFile(inventoryPath,'utf8'))
    for(const sport of Object.values(sports))for(const role of ['matched-room','matched-ball']){
      const measurement=sport[role],entry=inventory.shipped.find(item=>item.file===measurement.shippingFile)
      if(!entry)throw Error('Missing reflection map in the release inventory: '+measurement.shippingFile)
      entry.bytes=measurement.bytes;entry.sha256=measurement.sha256
    }
    await writeFile(inventoryPath,JSON.stringify(inventory,null,2)+'\n')
  }
}finally{await rm(temp,{recursive:true,force:true})}
