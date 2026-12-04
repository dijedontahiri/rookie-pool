import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const built=await build({
  stdin:{contents:"export {RoomClient} from './apps/web/src/room.ts';export {TableAudio} from './packages/audio/index.ts';export {playSchedule} from './packages/practice/play-schedule.ts';",
    resolveDir:fileURLToPath(new URL('../../',import.meta.url))},
  format:'esm',platform:'node',bundle:true,write:false,
})
const {RoomClient,TableAudio,playSchedule}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'))

function stall(ms) {
  const start = performance.now()
  while (performance.now() - start < ms) {}
  return performance.now() - start
}

function installBrowser(t) {
  const document = new EventTarget()
  document.hidden = false
  document.baseURI = 'https://rookie.test/'
  const values = new Map()
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([1, 2, 3])))
  const previous = new Map()
  for (const [name, value] of Object.entries({
    document,
    sessionStorage: {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, {configurable:true, value})
  }
  t.after(() => {
    for (const [name, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
  })
}

test('room ignores the one-way bind and rejects a 110ms late first sync in favour of a lower RTT', async t => {
  let room
  t.after(()=>room?.dispose(true))
  installBrowser(t)
  const original = globalThis.WebSocket
  t.after(() => { globalThis.WebSocket = original })
  const serverSkew = 850
  let socket, count = 0
  const returned = []
  class LocalSocket {
    static OPEN = 1
    readyState = 1
    constructor() {socket=this}
    send(body) {
      const m=JSON.parse(body)
      if(m.type!=='time.sync') return
      const i=++count
      // The server timestamps the midpoint of an 8ms symmetrical trip.
      // Stall only the first return path, before the message is dispatched in this client.
      setTimeout(() => {
        if(i===1) stall(110)
        returned.push(i)
        this.deliver({type:'time.sync',clientTime:m.clientTime,serverTime:m.clientTime+4+serverSkew})
      },8)
    }
    deliver(message) {this.onmessage({data:JSON.stringify(message),timeStamp:performance.now()})}
    close() {}
  }
  globalThis.WebSocket = LocalSocket
  room = new RoomClient({server:'https://rookie.test',matchId:'study',seat:'A1',reconnectToken:'initial'})
  socket.onopen()
  socket.deliver({type:'session.bound',matchId:'study',seat:'A1',serverTime:1,reconnectToken:'bound'})
  assert.equal(room.get().serverOffset,0,'one-way bootstrap must never set the clock')
  // Unknown and duplicated response timestamps cannot confirm a session.
  socket.deliver({type:'time.sync',clientTime:performance.timeOrigin,serverTime:123})
  const end=performance.now()+2500
  while(returned.length<4&&performance.now()<end)await wait(20)
  assert.equal(returned.length,4)
  const evidence=performance.getEntriesByName('rookie:clock-sync').at(-1).detail
  assert.equal(evidence.sampleCount,4)
  assert(evidence.confirmed)
  assert(evidence.bestRttMs<30,JSON.stringify(evidence))
  assert(Math.abs(room.get().serverOffset-serverSkew)<12,JSON.stringify(evidence))
  assert(Math.abs(room.serverNow()-(performance.timeOrigin+performance.now()+serverSkew))<12)
  await wait(120)
  assert.equal(count,4,'the finite probe burst stops while idle')
})

test('future cue is queued before a deadline-crossing task, cancel stops it and late rejoin skips it', async t => {
  let audio
  t.after(()=>audio?.dispose())
  installBrowser(t)
  const original = globalThis.AudioContext
  t.after(()=>{ if(original)globalThis.AudioContext=original;else delete globalThis.AudioContext })
  const voices=[]
  class LocalAudioContext {
    state='running'; baseLatency=.005; destination={}
    get currentTime(){return performance.now()/1000}
    createGain(){return {gain:{value:0,setTargetAtTime(){}},connect(){},disconnect(){}}}
    createStereoPanner(){return {pan:{value:0},connect(){},disconnect(){}}}
    createDynamicsCompressor(){return {threshold:{},knee:{},ratio:{},attack:{},release:{},connect(){}}}
    decodeAudioData(){return Promise.resolve({duration:.04})}
    createBufferSource(){
      const source={playbackRate:{value:1},connect(){},disconnect(){},start(at){voices.push({source,at,submitted:performance.now()})},stop(){source.stopped=true}}
      return source
    }
    close(){this.state='closed';return Promise.resolve()}
  }
  globalThis.AudioContext=LocalAudioContext
  audio=new TableAudio()
  await audio.unlock()
  assert(audio.ready)
  const events=[{kind:'cue',timeMs:0,id:0},{kind:'cue',timeMs:0,id:0},{kind:'ball',timeMs:450,id:1}]
  const first=performance.now()+180
  audio.schedule(events,0,1,180,first)
  assert.equal(voices.length,1,'future cue queued immediately, before any pumping callback')
  assert(Math.abs(voices[0].at*1000-first)<3)
  assert(voices[0].submitted<first-120)
  audio.stop()
  assert(voices[0].source.stopped,'pre-impact cancellation must stop this scheduled source')
  const second=performance.now()+120
  audio.schedule(events,0,1,120,second)
  const waitBeforeDeadline=Math.max(0,second-60-performance.now())
  await wait(waitBeforeDeadline)
  const blocked=stall(125)
  assert(blocked>=125)
  assert.equal(voices.length,2)
  assert(voices[1].submitted<second-90)
  assert(Math.abs(voices[1].at*1000-second)<3)
  assert.equal(performance.getEntriesByName('rookie:sound-scheduled').at(-1).detail.deadlinePerformanceMs,second)
  audio.finishSegment()
  assert(!voices[1].source.stopped,'natural settlement preserves the audible one-shot tail')
  audio.stop()
  assert(voices[1].source.stopped,'an explicit interruption still silences the tail')
  const elapsed=performance.now()-second
  audio.schedule(events,elapsed,1,0,second)
  assert.equal(voices.length,2,'past cue omitted when rejoining a trace in progress')
})

test('a clock correction during an accepted playback cannot move the picture away from the queued cue',async t=>{
  let stop
  t.after(()=>stop?.())
  installBrowser(t)
  const previous=[globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,globalThis.matchMedia]
  globalThis.requestAnimationFrame=callback=>setTimeout(()=>callback(performance.now()),8)
  globalThis.cancelAnimationFrame=clearTimeout
  globalThis.matchMedia=()=>({matches:true})
  t.after(()=>{
    ;[globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,globalThis.matchMedia]=previous
  })
  const white={id:0,x:0,y:-.5,pocketed:false}
  const end={...white,y:.5}
  const trace={sport:'pool',duration:.3,initial:[white],settled:[end],events:[],
    frames:[{id:0,data:new Float64Array([0,0,-.5,.028575,0,0,0,1,0,.3,0,.5,.028575,0,0,0,1,0])}],
    shot:{aimRadians:0,cueSpeedMps:2,tipSide:0,tipTop:0}}
  let deadline,firstMovingAt,skew=340
  let cleared=false
  const view={setAim(){},presentFrame(){},clearExposure(){cleared=true},setBalls(balls){
    if(balls[0].y>white.y&&firstMovingAt===undefined)firstMovingAt=performance.now()
  }}
  const audio={stop(){},schedule(events,offset,rate,delay,at){deadline=at}}
  const serverNow=()=>performance.now()+skew
  stop=playSchedule(view,audio,trace,serverNow()+170,serverNow)
  skew+=490
  await wait(75)
  assert.equal(firstMovingAt,undefined,'later server offset must not jump the shot forward')
  await wait(145)
  assert(firstMovingAt>=deadline&&firstMovingAt-deadline<45,JSON.stringify({firstMovingAt,deadline}))
  stop();stop=undefined;assert.equal(cleared,true)
})
