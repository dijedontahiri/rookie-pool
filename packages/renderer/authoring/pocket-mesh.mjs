import {writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {TABLES} from '../../domain/index.ts'

const [sport,output]=process.argv.slice(2)
if(!Object.hasOwn(TABLES,sport)||!output)throw Error('Supply pool or snooker and a destination JSON file.')
const {width,length}=TABLES[sport]
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({reducedMotion:'reduce'})
  await page.goto(origin+'/packages/renderer/probe/?backend=webgl2&sport='+sport)
  await page.waitForFunction(()=>window.rookieProbe)
  const data=await page.evaluate(async({width,length})=>{
    const module=performance.getEntriesByType('resource').find(r=>r.name.includes('Engines_engineStore.js'))
    const scene=(await import(module.name)).EngineStore.LastCreatedScene
    const vertices=[],faces=[]
    for(const m of scene.meshes){
      // The static table batch is keyed by material. Exclude the room, cue, balls and decals.
      if(m.parent||m.name!==m.material?.name||m.metadata?.room||m.metadata?.venueProp||
        m.material.getClassName()!=='PBRMaterial')continue
      const pos=m.getVerticesData('position'),indices=m.getIndices(),matrix=m.getWorldMatrix().m
      if(!pos||!indices)continue
      const points=[]
      for(let i=0;i<pos.length;i+=3){
        const [x,y,z]=[pos[i],pos[i+1],pos[i+2]]
        points.push([x*matrix[0]+y*matrix[4]+z*matrix[8]+matrix[12],
          -(x*matrix[2]+y*matrix[6]+z*matrix[10]+matrix[14]),x*matrix[1]+y*matrix[5]+z*matrix[9]+matrix[13]])
      }
      const remap=new Map()
      for(let j=0;j<indices.length;j+=3){
        const tri=[indices[j],indices[j+1],indices[j+2]],v=tri.map(k=>points[k])
        if(v.every(([x])=>x<width/2-.45)||v.every(([x])=>x>width/2+.23)||
          v.every(([,y])=>Math.abs(y)>length/2+.23)||v.every(([, ,z])=>z<-.22)||v.every(([, ,z])=>z>.15))continue
        faces.push(tri.map(k=>{
          if(!remap.has(k)){remap.set(k,vertices.length);vertices.push(points[k])}
          return remap.get(k)
        }))
      }
    }
    return {width,length,vertices,faces}
  },{width,length})
  if(data.faces.length<2000)throw Error('Incomplete table geometry')
  await writeFile(output,JSON.stringify(data))
  console.log(sport,data.faces.length,'world-space triangles')
}finally{await browser.close()}
