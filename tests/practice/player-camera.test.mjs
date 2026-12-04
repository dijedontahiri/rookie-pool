import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {TABLES,createLayout,powerToSpeed} from '../../packages/domain/index.ts'
import {makeSetup} from '../../packages/practice/drills.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {atAddress,planPlayerShot} from '../../packages/renderer/src/player-camera.ts'
import {backswing} from '../../packages/practice/measured-stroke.ts'

const wasm=await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))
const solve=await loadBilliards(Uint8Array.from(wasm).buffer)
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.h-b.h)
function shot(sport,balls,pace) {
  const white=balls.find(b=>!b.id),object=balls.find(b=>b.id===1)
  return solve({sport,balls,shot:{aimRadians:Math.atan2(white.x-object.x,object.y-white.y),cueSpeedMps:pace,tipSide:0,tipTop:0}})
}

for(const sport of ['pool','snooker']){
  test(sport+' transfers at measured contact, holds the drop and follows the white into position',async()=>{
    const trace=await shot(sport,makeSetup(sport,'stop').balls,powerToSpeed(48))
    const first=trace.events.find(e=>e.type==='ball'),drop=trace.events.find(e=>e.type==='pocket'&&e.ball===1)
    assert.ok(first&&drop)
    const plan=planPlayerShot(trace),aspect=16/10
    const launch=atAddress(sport,trace.initial[0],trace.shot.aimRadians,aspect,trace.initial[1])
    assert.equal(plan.at(0,aspect,launch).phase,'impact')
    assert.deepEqual(plan.at(.12,aspect,launch).pose,launch)
    assert.equal(plan.at(first.time-.0001,aspect,launch).subject,0)
    assert.equal(plan.at(first.time+.018,aspect,launch).subject,1)
    assert.equal(plan.at(drop.time+.2,aspect,launch).subject,1)
    const pocketLens=plan.at(drop.time+.12,aspect,launch)
    assert.equal(pocketLens.phase,'pocket')
    assert.ok(pocketLens.pose.eye.h<.24&&pocketLens.pose.focus<.85)
    assert.equal(plan.at(drop.time+.32,aspect,launch).subject,0)
    const sampled=[.25,1,1.43,2.21].map(t=>plan.at(t,aspect,launch))
    for(const t of [1.8,.18,trace.duration+.3,-.1])plan.at(t,.52,launch)
    assert.deepEqual([.25,1,1.43,2.21].map(t=>plan.at(t,aspect,launch)),sampled)
    let previous=launch
    for(let t=1/120;t<trace.duration;t+=1/120){
      const {pose}=plan.at(t,aspect,launch)
      assert.ok(distance(previous.eye,pose.eye)<.10,'tracking jumped between rendered samples')
      assert.ok(pose.focus>.1&&pose.focus<10)
      previous=pose
    }
  })
}

test('a breaking pack resolves to a shot that contains all four pockets in both screen orientations',async()=>{
  const trace=await shot('pool',createLayout('pool','rack'),5.9)
  const plan=planPlayerShot(trace),{width,length}=TABLES.pool
  for(const aspect of [16/10,390/844]){
    const {phase,pose}=plan.at(Math.min(trace.duration,3.6),aspect)
    assert.equal(phase,'pack')
    const {eye,look,fov}=pose,range=distance(eye,look)
    const bx=(eye.x-look.x)/range,by=(eye.y-look.y)/range,bh=(eye.h-look.h)/range
    const flat=Math.hypot(bx,by),rx=-by/flat,ry=bx/flat,tan=Math.tan(fov/2)
    for(const x of [-width/2,width/2])for(const y of [-length/2,length/2]){
      const u=x-eye.x,v=y-eye.y,h=-eye.h,depth=-(bx*u+by*v+bh*h)
      assert.ok(depth>0)
      assert.ok(Math.abs(u*rx+v*ry)/(depth*tan*aspect)<.95)
      assert.ok(Math.abs(-bh*ry*u+bh*rx*v+flat*h)/(depth*tan)<.9)
    }
  }
})

test('a combination transfers a second time after the object ball takes the stroke',async()=>{
  const balls=[[-.53,0],[-.03,1],[.40,2]].map(([y,id])=>({id,x:0,y,pocketed:false}))
  const trace=await shot('pool',balls,2.65)
  const second=trace.events.find(e=>e.type==='ball'&&[e.ball,e.other].includes(2))
  assert.ok(second)
  const plan=planPlayerShot(trace)
  assert.equal(plan.at(second.time-.001,1.6).subject,1)
  assert.equal(plan.at(second.time+.060,1.6).subject,2)
})

test('fine sight lowers the lens and brings the selected object onto its focal plane',()=>{
  const white={x:-.16,y:-.93},target={x:.41,y:.82}
  const angle=Math.atan2(white.x-target.x,target.y-white.y)
  for(const sport of ['pool','snooker'])for(const aspect of [.48,1.6,2.15]){
    const regular=atAddress(sport,white,angle,aspect,target)
    const sight=atAddress(sport,white,angle,aspect,target,true)
    assert.ok(sight.eye.h<regular.eye.h&&sight.fov<regular.fov)
    assert.ok(Math.abs(sight.focus-distance(sight.eye,{...target,h:TABLES[sport].radius}))<1e-6)
    assert.deepEqual(regular,atAddress(sport,white,angle,aspect,target,false))
  }
})

test('the whole cue ball stays above the score strip when aiming along the table or into a nearby cushion',()=>{
  for(const sport of ['pool','snooker']){
    const {radius,length}=TABLES[sport]
    for(const y of [-length/2+radius,0,length/2-radius])for(const aspect of [.46,1.6,2.3])for(const fine of [false,true]){
      const {eye,look,fov}=atAddress(sport,{x:0,y},0,aspect,undefined,fine)
      const pitch=Math.atan2(eye.h-look.h,Math.hypot(eye.x-look.x,eye.y-look.y))
      const range=Math.hypot(eye.x,eye.y-y)
      const whiteAngle=Math.atan2(eye.h-radius,range)
      const angularRadius=Math.asin(radius/Math.hypot(range,eye.h-radius))
      const row=angle=>.5+.5*Math.tan(angle-pitch)/Math.tan(fov/2)
      assert.ok(row(whiteAngle-angularRadius)>.55)
      assert.ok(row(whiteAngle+angularRadius)<.872)
    }
  }
})

test('a raised bridge clears the dominant eye while keeping the white and the far nose inside the address and cue lenses',()=>{
  for(const sport of ['pool','snooker']){
    const {width,length,radius}=TABLES[sport]
    for(const [white,angle,reach] of [[{x:0,y:-length/2+.049},0,length-.049],[{x:0,y:length/2-.049},Math.PI,length-.049],
      [{x:-width/2+.049,y:0},-Math.PI/2,width-.049],[{x:width/2-.049,y:0},Math.PI/2,width-.049]]){
      const dx=-Math.sin(angle),dy=Math.cos(angle),target={x:white.x+dx*reach,y:white.y+dy*reach}
      for(const aspect of [.46,1.6,2.3])for(const slope of [.048,.42,.91,1.9,2.9])for(const [fine,downCue] of [[false,false],[true,false],[false,true]]){
        const {eye,look,fov}=atAddress(sport,white,angle,aspect,target,fine,0,slope,downCue)
        const behind=(white.x-eye.x)*dx+(white.y-eye.y)*dy
        assert.ok(Math.abs((white.x-eye.x)*dy-(white.y-eye.y)*dx)<1e-8,'lens must stay on the shot line')
        assert.ok(eye.h-(radius+(behind-radius)*slope)>.070,'lens must clear the raised shaft')
        const pitch=Math.atan2(eye.h-look.h,Math.hypot(look.x-eye.x,look.y-eye.y))
        const row=d=>.5+.5*Math.tan(Math.atan2(eye.h-radius,d)-pitch)/Math.tan(fov/2)
        assert.ok(row(behind+reach)>.15,'far cushion left the picture')
        assert.ok(row(behind)>.55&&row(behind)<.81,'white entered the score strip')
      }
    }
  }
})

test('a full local match draw keeps the tip and its gap above the score from each rail',()=>{
  const draw=backswing(100)
  for(const sport of ['pool','snooker']){
    const {radius,length,width}=TABLES[sport]
    for(const [white,angle,reach] of [[{x:0,y:-length/2+.049},0,length-.049],
      [{x:0,y:length/2-.049},Math.PI,length-.049],[{x:-width/2+.049,y:0},-Math.PI/2,width-.049],
      [{x:width/2-.049,y:0},Math.PI/2,width-.049]]){
      for(const aspect of [.46,1.33,1.6,2.3])for(const slope of [.05,.42,.91,1.9,2.9]){
        const {eye,look,fov}=atAddress(sport,white,angle,aspect,undefined,false,0,slope,false,draw)
        const behind=Math.hypot(white.x-eye.x,white.y-eye.y)
        const pitch=Math.atan2(eye.h-look.h,Math.hypot(look.x-eye.x,look.y-eye.y))
        const row=(distance,height)=>.5+.5*Math.tan(Math.atan2(eye.h-height,distance)-pitch)/Math.tan(fov/2)
        assert.ok(row(behind+reach,radius)>.15,'far cushion must remain in frame')
        for(const top of [-.82,0,.82]){
          const tipHeight=radius*(1+top)+draw*slope
          const tipDepth=behind-radius*Math.sqrt(1-top*top)-draw
          assert.ok(row(tipDepth,tipHeight)<=.851,'cue cap must clear the lower score region')
        }
      }
    }
  }
})
