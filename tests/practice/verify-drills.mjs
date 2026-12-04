import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {drills,makeSetup,evaluate} from '../../packages/practice/drills.ts'
import {TABLES} from '../../packages/domain/index.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
const artifact=await fs.readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))
const solve=await loadBilliards(Uint8Array.from(artifact).buffer)
const file=new URL('./verified-solutions.json',import.meta.url)
const find=process.argv.includes('--search')
const verified=find?{}:JSON.parse(await fs.readFile(file))
const angles=(a,n,step)=>Array.from({length:n},(_,i)=>a+(i===0?0:Math.ceil(i/2)*(i%2?-1:1))*step)
function potAngles(sport,balls,obj){
  const r=TABLES[sport].radius,b=balls.find(b=>!b.pocketed&&b.id===obj),c=balls.find(b=>!b.id)
  if(!b)return []
  return TABLES[sport].pockets.map(p=>{const dx=p.x-b.x,dy=p.y-b.y,d=Math.hypot(dx,dy)
    return Math.atan2(c.x-(b.x-2*r*dx/d),b.y-2*r*dy/d-c.y)})
}
const speeds=[1.5,1.1,1.8,.9,2.1,1.3,2.5,3,3.5,4,4.5,5,.7,5.5,6]
function* attempts(sport,id,balls,aim){
  if(id==='jump'){for(const v of speeds)yield {capability:'pool-jump-practice-v1',elevationRadians:Math.PI/4,aimRadians:aim,cueSpeedMps:v,tipTop:0,tipSide:0};return}
  const objects=balls.filter(b=>b.id&&!b.pocketed)
  if(['pair','sequence'].includes(id)){
    for(const b of objects)for(const a of potAngles(sport,balls,b.id))for(const speed of speeds.slice(0,7))
      yield {aimRadians:a,cueSpeedMps:speed,tipTop:0,tipSide:0}
  } else if(['rail','escape','safety'].includes(id)){
    for(const angle of angles(id==='safety'?aim:0,id==='safety'?500:180,id==='safety'?.001:Math.PI/90))for(const speed of speeds)
      yield {aimRadians:angle,cueSpeedMps:speed,tipTop:0,tipSide:0}
  } else {
    for(const a of angles(aim,7,.0018))for(const top of [0,-.78,.78,-.6,.6,-.3,.3])for(const speed of speeds)
      yield {aimRadians:a,cueSpeedMps:speed,tipTop:top,tipSide:0}
  }
}
async function search(sport,id,balls,angle,zone,path=[]){
  for(const shot of attempts(sport,id,balls,angle)){
    const trace=await solve({sport,balls,shot})
    if(evaluate(id,trace,zone).complete)return [...path,shot]
    if(['pair','sequence'].includes(id)&&!trace.settled.find(b=>!b.id).pocketed&&trace.events.some(e=>e.type==='pocket'&&e.ball)){
      const result=await search(sport,id,trace.settled,angle,zone,[...path,shot])
      if(result)return result
    }
  }
}
const failed=[]
for(const sport of ['pool','snooker'])for(const d of drills){
  if(d.sport&&d.sport!==sport)continue
  const key=sport+'/'+d.id;const {balls,angle,zone}=makeSetup(sport,d.id)
  if(find)verified[key]=await search(sport,d.id,balls,angle,zone)
  const commands=verified[key]
  if(!commands){failed.push(key);continue}
  let layout=balls,outcome
  for(const shot of commands){const trace=await solve({sport,balls:layout,shot});layout=trace.settled;outcome=evaluate(d.id,trace,zone)}
  assert(outcome.complete,key);console.log('PASS',key,commands.length)
}
if(find)await fs.writeFile(file,JSON.stringify(verified,null,2)+'\n')
assert.deepEqual(failed,[],'No verified solution for these drill configurations')
