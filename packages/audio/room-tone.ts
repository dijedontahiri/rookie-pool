import type {VenueId} from '../domain/club-room'

export type RoomRoute=VenueId|'lobby'
const rooms={arena:{cutoff:2750,rate:1,level:1},club:{cutoff:900,rate:.91,level:.66},foundry:{cutoff:2050,rate:.84,level:.84},lobby:{cutoff:1180,rate:.94,level:.44}}

/** One static room loop. The audio device clocks it without a JS timer or animation. */
export class RoomTone{
  private gain:GainNode
  private air:BiquadFilterNode
  private buffer?:Promise<AudioBuffer>
  private active?:AudioBufferSourceNode
  private playing:RoomRoute|null=null
  private quietAt=0
  private request=0
  constructor(private ctx:AudioContext,output:GainNode){
    this.gain=ctx.createGain();this.gain.gain.value=0
    this.air=ctx.createBiquadFilter();this.air.type='lowpass';this.air.Q.value=.45
    this.air.connect(this.gain);this.gain.connect(output)
  }
  set(venue:RoomRoute|null,gain:number,underSpeech:boolean){
    const seq=++this.request,ctx=this.ctx
    const audible=!!venue&&gain>0&&!document.hidden&&ctx.state==='running'
    if(this.active&&(!audible||this.playing!==venue)){
      const previous=this.active,now=ctx.currentTime
      this.quietAt=ctx.state==='running'?now+.024:now
      this.gain.gain.cancelScheduledValues(now)
      this.gain.gain.setValueAtTime(this.gain.gain.value,now)
      this.gain.gain.linearRampToValueAtTime(0,this.quietAt)
      previous.onended=()=>previous.disconnect()
      previous.stop(this.quietAt);this.active=undefined;this.playing=null
    }
    if(!audible||!venue)return
    const take=rooms[venue]
    this.gain.gain.setTargetAtTime(gain*take.level*(underSpeech?.42:1),Math.max(ctx.currentTime,this.quietAt),.12)
    this.air.frequency.setTargetAtTime(take.cutoff,ctx.currentTime,.12)
    if(this.active){this.active.playbackRate.setTargetAtTime(take.rate,ctx.currentTime,.15);return}
    this.buffer??=fetch(new URL('audio/room_tone.wav',document.baseURI)).then(async r=>{
      if(!r.ok)throw Error('Room tone unavailable')
      return ctx.decodeAudioData(await r.arrayBuffer())
    })
    void this.buffer.then(buffer=>{
      if(seq!==this.request||document.hidden||ctx.state!=='running')return
      const source=ctx.createBufferSource()
      source.buffer=buffer;source.loop=true;source.playbackRate.value=take.rate;source.connect(this.air)
      this.active=source;this.playing=venue;source.start(Math.max(ctx.currentTime,this.quietAt))
      performance.clearMarks('rookie:room-start')
      performance.mark('rookie:room-start',{detail:{venue}})
    }).catch(()=>{if(seq===this.request)this.buffer=undefined})
  }
  dispose(){this.set(null,0,false);this.air.disconnect();this.gain.disconnect()}
}
