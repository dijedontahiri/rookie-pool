import {readMix} from './mix'
import {readControls} from '../domain/control-preferences'

let unlocked:AudioContext|undefined

/** The gesture that opens the game also unlocks the context used by the table. */
export function takeEntryAudio(){
  const context=unlocked
  unlocked=undefined
  return context?.state==='closed'?undefined:context
}
export function enterAudio(withReveal:boolean){
  const cancel=new AbortController()
  let source:AudioBufferSourceNode|undefined,gain:GainNode|undefined
  const stop=()=>{
    cancel.abort()
    if(source){try{source.stop()}catch{};source.disconnect()}
    gain?.disconnect()
  }
  try{
    const ctx=unlocked??new AudioContext({latencyHint:'interactive'})
    unlocked=ctx
    const resumed=ctx.state==='running'?Promise.resolve():ctx.resume()
    const mix=readControls()
    if(withReveal&&!mix.muted&&mix.volume>0&&readMix().ui>0){
      const clip=fetch(new URL('audio/brand_reveal.wav',document.baseURI),{signal:cancel.signal}).then(r=>{
        if(!r.ok)throw Error('Opening sound unavailable')
        return r.arrayBuffer()
      }).then(buffer=>ctx.decodeAudioData(buffer))
      void Promise.all([resumed,clip]).then(([,buffer])=>{
        if(cancel.signal.aborted||document.hidden)return
        source=ctx.createBufferSource();gain=ctx.createGain();gain.gain.value=mix.volume*readMix().ui*.76
        source.buffer=buffer;source.connect(gain);gain.connect(ctx.destination);source.start()
      }).catch(()=>{})
    }else void resumed.catch(()=>{})
  }catch{/* The entry and menu work on a device with audio blocked. */}
  return stop
}
