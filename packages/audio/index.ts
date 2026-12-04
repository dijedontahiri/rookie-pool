import {takeEntryAudio} from './entry'
import {registerTableOutput} from './display-mix'
import { roomPath, wetVoice, type ListenFrom } from './room'
import { commentaryEnabled, commentaryLevel, type CommentaryLine } from './commentary'
import {readControls,DEFAULT_GAME_VOLUME} from '../domain/control-preferences'
import {cueCaption,readMix,subscribeMix} from './mix'
import {RoomTone,type RoomRoute} from './room-tone'
import lines from './commentary-lines.json'

/** Static, offline event audio. The simulation's playback clock owns all timings. */
export type SoundKind = 'cue' | 'ball' | 'cushion' | 'jaw' | 'pocket' | 'landing' | 'rack' | 'ui';
export type MenuSound = 'move'|'confirm'|'back'
export type SoundEvent = {
  timeMs: number;
  kind: SoundKind;
  strength?: number;
  pan?: number;
  x?: number;
  y?: number;
  sport?: 'pool' | 'snooker';
  tipOffset?: number;
  menu?: MenuSound;
  id?: number | string;
};

const files = [
  'cue_soft', 'cue_medium', 'cue_firm', 'ball_light', 'ball_medium', 'ball_hard',
  'cushion_soft', 'cushion_firm', 'pocket_jaw', 'pocket_pool', 'pocket_snooker', 'snooker_feather', 'snooker_net', 'ui_select','ui_confirm','ui_back','cloth_landing','rack_cluster',
] as const;
type Sample = typeof files[number];
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const commentaryMark='rookie:commentary',previewMark='rookie:audio-preview';

function choose(e: SoundEvent, strength: number): Sample {
  switch (e.kind) {
    case 'cue': return strength < .27 ? 'cue_soft' : strength > .78 ? 'cue_firm' : 'cue_medium';
    case 'ball':
      if(e.sport==='snooker'&&strength<.095)return 'snooker_feather'
      return strength < .22 ? 'ball_light' : strength > .71 ? 'ball_hard' : 'ball_medium';
    case 'cushion': return strength < .46 ? 'cushion_soft' : 'cushion_firm';
    case 'pocket': return e.sport === 'snooker' ? (strength < .29 ? 'snooker_net' : 'pocket_snooker') : 'pocket_pool';
    case 'jaw': return 'pocket_jaw';
    case 'landing': return 'cloth_landing';
    case 'rack': return 'rack_cluster';
    case 'ui': return e.menu==='confirm'?'ui_confirm':e.menu==='back'?'ui_back':'ui_select';
  }
}

export class TableAudio {
  private context?: AudioContext;
  private masterGain?: GainNode;
  private tableGain?:GainNode;
  private menuGain?:GainNode;
  private tone?:RoomTone;
  private venue:RoomRoute|null=null;
  private releaseMix?:()=>void;
  private releaseCaption?:()=>void;
  private detachOutput?:()=>void;
  private wallReturns=new Map<number,BiquadFilterNode>();
  private wetPaths = new Set<() => void>();
  private samples = new Map<Sample, AudioBuffer>();
  private voices = new Set<AudioBufferSourceNode>();
  private loading?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private muted:boolean;
  private volume:number;
  constructor(){
    const preferences=readControls()
    this.muted=preferences.muted
    this.volume=preferences.volume
  }
  get isMuted(){return this.muted}
  room(venue:RoomRoute|null){
    if(venue==='lobby'&&this.venue!=='lobby'){
      performance.clearMarks(commentaryMark)
      performance.clearMarks(previewMark)
    }
    this.venue=venue;this.mixRoom()
  }
  private mixRoom(){
    const mix=readMix(),lobby=this.venue==='lobby'
    this.tone?.set(this.muted||this.volume<=0||lobby&&!mix.lobby?null:this.venue,mix.room*(lobby?mix.ui:1),!!this.announcer)
  }
  private mixBuses(){
    const ctx=this.context,mix=readMix()
    if(ctx){
      this.tableGain?.gain.setTargetAtTime(mix.table,ctx.currentTime,.012)
      this.menuGain?.gain.setTargetAtTime(mix.ui,ctx.currentTime,.012)
      this.mixRoom()
    }
  }
  private disposed = false;
  private voiceTicket=0;
  private announcer?:AudioBufferSourceNode;
  private speechGain?:GainNode;
  private clips=new Map<CommentaryLine,AudioBuffer>();
  private lastSaid=new Map<CommentaryLine,number>();
  private voiceAt=-Infinity;
  silenceVoice(){
    this.voiceTicket++;
    this.releaseCaption?.();this.releaseCaption=undefined;
    if(this.announcer){try{this.announcer.stop()}catch{}this.announcer=undefined}
    this.mixRoom()
  }
  updateVoiceLevel(){
    const ctx=this.context
    if(ctx&&this.speechGain){
      this.speechGain.gain.cancelScheduledValues(ctx.currentTime)
      this.speechGain.gain.setTargetAtTime(commentaryLevel(),ctx.currentTime,.012)
    }
  }
  async comment(line:CommentaryLine|null,source:'match'|'preview'|'entrance'='match'){
    const ctx=this.context,now=performance.now()
    if(!line||this.disposed||document.hidden)return
    const heard=!!ctx&&!!this.masterGain&&ctx.state==='running'&&!this.muted&&this.volume>0&&commentaryEnabled()&&commentaryLevel()>0
    if(!heard&&!readMix().subtitles)return
    const result=['won','rack','match_win','foul_finish','fifty','century'].includes(line)
    const ruling=line==='scratch'||line==='foul'
    if(source==='match'&&!result&&(now-this.voiceAt<(ruling?1700:11500)||now-(this.lastSaid.get(line)??-Infinity)<(ruling?10000:76000)))return
    this.silenceVoice()
    const ticket=this.voiceTicket
    const delay=source==='preview'?460:190
    const note=()=>{if(source!=='preview'){this.voiceAt=now;this.lastSaid.set(line,now)}}
    if(!heard||!ctx||!this.masterGain){
      this.releaseCaption=cueCaption(lines[line],delay,Math.max(1650,lines[line].length*63))
      note();return
    }
    try{
      let clip=this.clips.get(line)
      if(!clip){
        const response=await fetch(new URL('audio/commentary/'+line+'.wav',document.baseURI))
        if(!response.ok)return
        clip=await ctx.decodeAudioData(await response.arrayBuffer());this.clips.set(line,clip)
      }
      if(ticket!==this.voiceTicket||this.disposed||document.hidden||this.muted||!commentaryEnabled()||performance.now()-now>1600)return
      this.speechGain??=ctx.createGain()
      this.speechGain.disconnect()
      this.speechGain.connect(this.masterGain)
      this.speechGain.gain.cancelScheduledValues(ctx.currentTime)
      this.speechGain.gain.setValueAtTime(commentaryLevel(),ctx.currentTime)
      const voice=ctx.createBufferSource();voice.buffer=clip;voice.connect(this.speechGain)
      this.announcer=voice
      voice.onended=()=>{voice.disconnect();if(this.announcer===voice){this.announcer=undefined;this.mixRoom()}}
      note();this.mixRoom()
      this.releaseCaption=cueCaption(lines[line],delay,Math.max(1450,clip.duration*1000))
      voice.start(ctx.currentTime+delay/1000)
      const mark=source==='preview'?previewMark:commentaryMark
      if(performance.getEntriesByName(mark,'mark').length>=32)performance.clearMarks(mark)
      performance.mark(mark,{detail:{line,source}})
    }catch{/* The table remains playable if a local audio file is unavailable. */}
  }
  private readonly visibility = () => {
    if (document.hidden) {this.silenceVoice();this.stop();}
    this.mixRoom()
  };

  /** Call synchronously in a pointer/key handler; sound failure never blocks a shot. */
  async unlock(): Promise<void> {
    if (this.disposed) return;
    try {
      if (!this.context) {
        const ctx = takeEntryAudio() ?? new AudioContext({ latencyHint: 'interactive' });
        const output = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -8;
        limiter.knee.value = 7;
        limiter.ratio.value = 14;
        limiter.attack.value = .002;
        limiter.release.value = .085;
        output.connect(limiter);
        limiter.connect(ctx.destination);
        this.detachOutput=registerTableOutput(ctx,limiter);
        this.context = ctx;
        this.masterGain = output;
        this.tableGain=ctx.createGain();this.tableGain.connect(output)
        this.menuGain=ctx.createGain();this.menuGain.connect(output)
        this.tone=new RoomTone(ctx,output)
        this.releaseMix=subscribeMix(()=>this.mixBuses());this.mixBuses()
        this.setVolume(this.volume);
        document.addEventListener('visibilitychange', this.visibility);
      }
      const ctx = this.context;
      const resumed = ctx.state === 'running' ? Promise.resolve() : ctx.resume();
      if (!this.loading) {
        const base = new URL('audio/', document.baseURI);
        this.loading = Promise.allSettled(files.filter(k => !this.samples.has(k)).map(async name => {
          const res = await fetch(new URL(name + '.wav', base));
          if (!res.ok) throw new Error('Missing sample ' + name);
          const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
          if (!this.disposed) this.samples.set(name, buffer);
        })).then(() => { this.loading = undefined; });
      }
      await Promise.all([resumed, this.loading]);
      this.mixRoom()
    } catch { /* Settings and physics remain available with audio disabled. */ }
  }

  setVolume(value: number): void {
    this.volume = Number.isFinite(value) ? clamp(value, 0, 1) : DEFAULT_GAME_VOLUME;
    if (this.masterGain && this.context) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, .008);
    }
    this.mixRoom()
  }

  setMuted(value: boolean): void { this.muted = value; if(value)this.silenceVoice();this.setVolume(this.volume); }
  get ready(): boolean { return this.samples.size === files.length && this.context?.state === 'running'; }

  play(kind: SoundKind, strength = .5, pan = 0, sport: 'pool' | 'snooker' = 'pool'): void {
    if (this.context && !document.hidden) this.sound({ kind, strength, pan, sport, timeMs: 0 }, this.context.currentTime, 0);
  }
  menu(kind:MenuSound){
    const ctx=this.context
    if(ctx&&!document.hidden)this.sound({kind:'ui',menu:kind,strength:kind==='move'?.09:.26,timeMs:0},ctx.currentTime,0)
  }
  audition(sport:'pool'|'snooker'){
    const ctx=this.context
    if(!ctx||this.muted||document.hidden)return
    this.stop();this.silenceVoice()
    this.sound({kind:'cue',strength:.48,timeMs:0,sport},ctx.currentTime+.025,0)
    this.sound({kind:'ball',strength:.36,timeMs:180,sport,pan:.22},ctx.currentTime+.18,1)
    void this.comment(sport==='pool'?'opening_pool':'opening_snooker','preview')
  }

  /** Begin a fresh playback segment; skip sounds preceding a seek, resume, or reconnect. */
  schedule(events: readonly SoundEvent[], offsetMs = 0, rate = 1, delayMs = 0, deadlinePerformanceMs?: number, listen?: ListenFrom): void {
    this.stop();
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running' || document.hidden || !(rate > 0)) return;
    const clockAt = performance.now(), contextAt = ctx.currentTime;
    const deadline = deadlinePerformanceMs ?? clockAt + Math.max(0, delayMs) - offsetMs / rate;
    const origin = contextAt + (deadline - clockAt) / 1000;
    const seen = new Set<string | number>();
    const upcoming = events.filter(e => {
      if (!Number.isFinite(e.timeMs) || e.timeMs < offsetMs) return false;
      if (e.id === undefined) return true;
      if (seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    }).sort((a, b) => a.timeMs - b.timeMs);
    // The audio thread can hit the cue deadline even if a later paint or timer stalls.
    // A positive seek/rejoin offset excluded this attack above. Its source is owned by stop().
    const cue = upcoming.findIndex(e => e.kind === 'cue' && e.timeMs === 0);
    if (cue >= 0) {
      if(!this.announcer)this.voiceTicket++
      this.sound(upcoming[cue], origin, cue, deadline, listen);
      if(this.announcer && this.speechGain) {
        const at=Math.max(ctx.currentTime,origin),gain=this.speechGain.gain
        gain.cancelScheduledValues(at)
        const level=commentaryLevel()
        gain.setTargetAtTime(level*.49,at,.012)
        gain.setTargetAtTime(level,at+.18,.085)
      }
    }
    let cursor = 0;
    const pump = () => {
      if (this.disposed || document.hidden || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      while (cursor < upcoming.length) {
        if (cursor === cue) { cursor++; continue; }
        const e = upcoming[cursor];
        const at = origin + e.timeMs / (1000 * rate);
        if (at > now + .08) {
          // Sleep across long silent gaps. There is no permanent polling loop.
          this.timer = setTimeout(pump, Math.max(15, (at - now - .06) * 1000));
          break;
        }
        if (at >= now - .04) this.sound(e, Math.max(now, at), cursor, undefined, listen);
        cursor++;
      }
    };
    pump();
  }

  private sound(e: SoundEvent, requested: number, index: number, deadlinePerformanceMs?: number, listen?: ListenFrom): void {
    const ctx = this.context;
    if (!ctx || !this.masterGain || this.muted || this.volume <= 0 || ctx.state !== 'running') return;
    const mix=readMix()
    if((e.kind==='ui'?mix.ui:mix.table)<=0)return
    const s = clamp(e.strength ?? .5, 0, 1);
    if (e.kind === 'ball' && s < .007) return;
    const sample = this.samples.get(choose(e, s));
    if (!sample || this.voices.size >= (e.kind === 'ui' ? 17 : 16)) return;
    const voice = ctx.createBufferSource();
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    voice.buffer = sample;
    const seed = (Math.imul(index + 31, 2654435761) ^ Math.round(e.timeMs * 11)) >>> 0;
    voice.playbackRate.value = (.985 + (seed % 1000) * .00003)*(e.kind==='ball'&&e.sport==='snooker'?1.067:1);
    const level = { cue: .79, ball: .7, cushion: .62, jaw: .51, pocket: .74, ui: .33, landing:.54, rack:.87 }[e.kind];
    const path=listen && e.x!==undefined && e.y!==undefined && e.kind!=='ui'
      ? roomPath(e.sport??'pool',{x:e.x,y:e.y},listen(e.x,e.y)) : undefined;
    gain.gain.value = level * (.16 + .84 * Math.sqrt(s)) * (path?.level??1);
    pan.pan.value = clamp(path?.pan ?? e.pan ?? 0, -1, 1) * .64;
    let wallReturn=path&&this.wallReturns.get(path.bandwidth);
    if(path&&!wallReturn){
      wallReturn=ctx.createBiquadFilter();
      wallReturn.type='lowpass';wallReturn.frequency.value=path.bandwidth;wallReturn.Q.value=.57;
      wallReturn.connect(this.tableGain!);this.wallReturns.set(path.bandwidth,wallReturn);
    }
    const wet=path && wallReturn ? wetVoice(ctx,gain,wallReturn,path.reflections) : undefined;
    let tail:ReturnType<typeof setTimeout>|undefined;
    const release=()=>{clearTimeout(tail);wet?.disconnect();this.wetPaths.delete(release)};
    if(wet)this.wetPaths.add(release);
    const edge=e.kind==='cue'&&(e.tipOffset??0)>.12?ctx.createBiquadFilter():null;
    if(edge){
      edge.type='highshelf';edge.frequency.value=2400;edge.gain.value=3.2*(e.tipOffset??0);
      voice.connect(edge);edge.connect(gain);
    }else voice.connect(gain);
    gain.connect(pan);
    pan.connect(e.kind==='ui'?this.menuGain!:this.tableGain!);
    this.voices.add(voice);
    voice.onended = () => {
      this.voices.delete(voice);
      voice.disconnect();
      edge?.disconnect();
      gain.disconnect();
      pan.disconnect();
      if(wet && this.wetPaths.has(release))tail=setTimeout(release,wet.tailMs);
    };
    const enqueueAt = performance.now(), contextTime = ctx.currentTime;
    const at = Math.max(contextTime, requested);
    voice.start(at);
    if(e.kind==='cue' && e.timeMs===0){
      performance.clearMarks('rookie:sound-scheduled');
      performance.mark('rookie:sound-scheduled', {startTime:enqueueAt,detail:{
        audioTime:at, contextTime, requestedAudioTime:requested, enqueueLeadMs:(at-contextTime)*1000,
        deadlinePerformanceMs:deadlinePerformanceMs??enqueueAt, baseLatency:ctx.baseLatency,
      }});
    }
  }

  /** The trace has naturally settled. Let already audible contacts and room returns decay. */
  finishSegment(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  stop(): void {
    this.finishSegment();
    for (const voice of this.voices) {
      try { voice.stop(); } catch { /* Already stopped. */ }
    }
    this.voices.clear();
    for(const release of this.wetPaths)release();
  }

  dispose(): void {
    this.room(null);this.silenceVoice();this.clips.clear();this.tone?.dispose();this.releaseMix?.()
    performance.clearMarks(commentaryMark);performance.clearMarks(previewMark)
    this.tableGain?.disconnect();this.menuGain?.disconnect();this.speechGain?.disconnect()
    this.disposed = true;
    this.stop();
    document.removeEventListener('visibilitychange', this.visibility);
    this.samples.clear();
    for(const filter of this.wallReturns.values())filter.disconnect();this.wallReturns.clear();
    this.detachOutput?.();this.detachOutput=undefined;
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => {});
  }
}
