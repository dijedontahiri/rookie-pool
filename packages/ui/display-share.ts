import {openDisplayMix} from '../audio/display-mix'
type Status=(message:string,sharing:boolean)=>void
/** One peer, local ICE only. Tracks, including the screen capture indicator, stop with the session. */
export class DisplayShare{
  private mix?:ReturnType<typeof openDisplayMix>
  private peer?:RTCPeerConnection
  private media?:MediaStream
  private generation=0
  private playback:'waiting'|'playing'|'paused'='waiting'
  private remoteMuted=false
  private remoteAudio=false
  private onTV=false
  constructor(private post:(packet:unknown)=>void,private status:Status,private interrupt:()=>void){}
  private report(){
    if(!this.media||!this.peer)return
    const connected=this.peer.connectionState==='connected',playing=connected&&this.playback==='playing'
    const sound=this.media.getAudioTracks().length>0&&this.remoteAudio
    this.mix?.routeToTV(playing&&sound)
    if(this.onTV&&!playing)this.interrupt()
    this.onTV=playing
    if(playing)this.status(!sound?'Picture on TV · sound on computer':this.remoteMuted?'Picture on TV · TV muted':'Picture and sound on TV',true)
    else if(this.playback==='paused')this.status('TV playback paused. Resume on the TV. Game sound is on this computer.',true)
    else this.status(connected?'Waiting for playback on the TV.':'Connecting the picture to your TV…',true)
  }
  receiverPlayback(playing:boolean,muted:boolean,audio:boolean,share?:number){
    if(!this.peer||(share!==undefined&&share!==this.generation))return
    this.playback=playing?'playing':'paused';this.remoteMuted=muted;this.remoteAudio=audio;this.report()
  }
  async start(){
    this.stop(false)
    const gen=this.generation
    if(!navigator.mediaDevices?.getDisplayMedia||typeof RTCPeerConnection==='undefined'){
      this.status('This browser cannot share the game tab. Use screen mirroring or an attached display.',false);return
    }
    this.status('Choose the ROOKIE tab to share.',false)
    try{
      this.mix=openDisplayMix()
      const stream=await navigator.mediaDevices.getDisplayMedia({video:{width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:60,max:60}},audio:!this.mix,preferCurrentTab:true} as DisplayMediaStreamOptions)
      if(gen!==this.generation){stream.getTracks().forEach(t=>t.stop());return}
      if(this.mix)stream.addTrack(this.mix.track)
      this.media=stream
      const pc=new RTCPeerConnection({iceServers:[]});this.peer=pc
      for(const track of stream.getTracks()){
        const sender=pc.addTrack(track,stream)
        if(track.kind==='video'){
          const params=sender.getParameters()
          if(params.encodings?.length){params.encodings[0].maxBitrate=9_000_000;params.degradationPreference='maintain-resolution';void sender.setParameters(params).catch(()=>{})}
        }
      }
      const video=stream.getVideoTracks()[0];video.contentHint='motion';video.onended=()=>this.stop()
      pc.onicecandidate=e=>{if(!e.candidate&&pc===this.peer)this.post({t:'display-offer',share:gen,sdp:pc.localDescription?.sdp})}
      pc.onconnectionstatechange=()=>{
        if(this.peer!==pc)return
        if(pc.connectionState==='failed'){this.stop();this.status('The TV connection was interrupted. Share the game again.',false);return}
        this.report()
      }
      await pc.setLocalDescription(await pc.createOffer())
      if(pc===this.peer)this.report()
    }catch(e){
      if(gen!==this.generation)return
      this.stop()
      this.status(e instanceof DOMException&&e.name==='NotAllowedError'?'Sharing was cancelled. Choose Share game when ready.':'Could not share this display. Try the ROOKIE tab or use screen mirroring.',false)
    }
  }
  async answer(sdp:string,share?:number){const pc=this.peer;if(!pc||pc.signalingState!=='have-local-offer'||share!==undefined&&share!==this.generation)return;try{await pc.setRemoteDescription({type:'answer',sdp})}catch{if(pc===this.peer)this.stop()}}
  stop(signal=true){
    if(this.onTV)this.interrupt()
    this.onTV=false;this.playback='waiting';this.remoteMuted=false;this.remoteAudio=false
    this.generation++;const pc=this.peer;this.peer=undefined;pc?.close()
    this.mix?.stop();this.mix=undefined
    this.media?.getTracks().forEach(t=>{t.onended=null;t.stop()});this.media=undefined
    if(signal)this.post({t:'display-stop'})
    this.status('',false)
  }
}
