import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { freshState,packageShot } from '../../../apps/server/match.mjs'
import { decodeTrace } from '../../protocol/index.ts'
import { LEGACY_GROUNDED_HASH, PHYSICS_HASH } from '../pins.ts'
import { sampleShot } from '../sample.ts'
import { loadBilliards } from '../solve.ts'
import { corpus } from './corpus.mjs'

const hashTrack=t=>createHash('sha256').update(new Uint8Array(t.data.buffer,t.data.byteOffset,t.data.byteLength)).digest('hex')
const angle=(a,b)=>2*Math.acos(Math.min(1,Math.abs(a.reduce((dot,n,i)=>dot+n*b[i],0))))
for(const [file,pin] of [['rookie-billiards',PHYSICS_HASH],['legacy-grounded',LEGACY_GROUNDED_HASH]]){
  test(file+' fall carries the incoming rotation through replay seeks and the authority wire format',async()=>{
    const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../'+file+'.wasm',import.meta.url))).buffer,pin)
    const input=corpus().find(([name])=>name==='pool/guided')[1],t=await solve(input)
    const event=t.events.find(e=>e.type==='pocket'&&e.ball===1),track=t.frames.find(b=>b.id===1)
    const hash=hashTrack(track),data=track.data,at=event.time
    let removed=0
    for(let i=0;i<data.length;i+=9)if(data[i+8]){removed=data[i];break}
    assert(removed>at+.12)
    const sample=(trace,time)=>sampleShot(trace,time).find(b=>b.id===1)
    const entry=sample(t,at).q,last=sample(t,at-.004).q
    const incoming=angle(last,entry)/.004
    assert(incoming>8)
    const sixty=sample(t,at+.060)
    assert(Math.abs(angle(sixty.q,entry)-incoming*.060)<.01)
    assert(angle(sample(t,at-.000001).q,sample(t,at+.000001).q)<.0002)
    assert(angle(sample(t,removed-.000001).q,sample(t,removed+.000001).q)<.0002)
    const times=[at+.11,at+.060,removed-.0001,at-.040,at+.025]
    const forward=times.map(time=>sample(t,time))
    assert.deepEqual([...times].reverse().map(time=>sample(t,time)).reverse(),forward)
    assert.equal(hashTrack(track),hash)
    assert.deepEqual(sampleShot(t,t.duration),t.settled)
    const room=freshState('25b842cb-e2fc-43bd-a43b-2c9d065268da','pool')
    Object.assign(room.rulesState,{isBreak:false,inHand:null})
    const wire=await packageShot(room,{...input,rules:room.rulesState,declaration:{call:{ball:1,pocket:event.pocket}}},t)
    const returned=await decodeTrace(wire.bytes,wire.hash)
    assert.equal(returned.physicsHash,pin)
    assert.deepEqual(times.map(time=>sample(returned,time)),forward)
    assert.equal(hashTrack(returned.frames.find(b=>b.id===1)),hash)
  })
}
