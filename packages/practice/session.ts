import {club} from '../club/store'
import {localScorePlayers} from '../club/career'
import {isVenue,savedVenue,type VenueId} from '../domain/club-room'
import {advanceBroadcast,displayedWins,matchReels,startBroadcastSeries,type BroadcastRecord} from '../domain/match-broadcast'
import { openingDraft } from './opening'
import { readControls, rememberControls } from '../domain/control-preferences'
import { strokeId } from '../domain/identifiers'
import {arrangePoolNumbers} from '../domain/pool-order.ts'
import {replayDirector} from '../renderer/src/replay-director'
import {liveFraming} from '../renderer/src/live-framing'
import { ballOnCloth, powerToSpeed, restorePlacedBalls, type Ball, type Sport } from '../domain'
import { PhysicsClient, sampleShot, type ShotTrace } from '../physics'
import { tableSounds } from '../audio/room'
import { TableAudio, type MenuSound } from '../audio'
import { matchComment, openingComment, practiceComment } from '../audio/commentary'
import { createTableView } from '../renderer/src'
import { drills, drillById, evaluate, makeSetup, makeSideBreak, type Zone } from './drills'
import { cueStroke } from './cue-stroke'
import {backswing,deliveryGap,deliveryMs,type MeasuredStroke} from './measured-stroke'
import { legalPosition, stored, updateStored, type Layout } from './storage'
import { newPocketRun, nextRunStation, runFinished, runPoints, runSetup, runStations, scoreRunStroke, type PocketRun } from './pocket-run'
import { archiveShot, listArchived, loadArchived } from './replay-library'
import { canPlace, respotBalls, setSeat,
  type Choice, type Declaration, type Match } from '../rules'
import { explainRule, matchTitle, seatName } from './sport-text'
import { checkStroke, clubDecision } from '../rules/club'
import { adjudicateStroke, canClaimFrame, claimFrame, createPlayingMatch, nextPlayingFrame } from '../rules/snooker-frame'
import { chooseComputerRuling, computerPlacement, planComputer, type Difficulty } from './opponent'
import {CameraDirector,type CameraRole} from '../domain/camera-director'
import {addressedColour} from './nomination'

type View = Awaited<ReturnType<typeof createTableView>>
export type Camera = import('../renderer/src').CameraMode
export type Phase = 'loading'|'ready'|'preparing'|'playing'|'replay'|'error'
export type Draft = {angle:number;side:number;top:number;power:number;elevation?:number}
type Snapshot = {players?:ReturnType<typeof localScorePlayers>;venue?:VenueId;broadcast?:BroadcastRecord;balls:Ball[];draft:Draft;shots:number;pots:number;completed:boolean;camera:Camera;result:string;match:Match|null;declaration:Declaration;layout:string;customName:string;zone:Zone|null}
export type Replay = {id:string;createdAt:number;sport:Sport;trace:ShotTrace;before:Snapshot;name:string}
type State = {
  run?: PocketRun; bestRun?: number;
  handover:boolean;fastPlay:boolean;difficulty:Difficulty;computerStage:'assessing'|'addressing'|null;
  computer:boolean;
  broadcast?:BroadcastRecord;
  loadingStep:number;sport:Sport;layout:string;customName:string;phase:Phase;camera:Camera;draft:Draft;shots:number;pots:number;
  completed:boolean;result:string;error:string;paused:boolean;placing:number|null;fine:boolean;guide:boolean;
  match:Match|null;declaration:Declaration;muted:boolean;volume:number;backend:string;replay:Replay|null;rate:number;canUndo:boolean;contextLost:boolean;
}
const defaultDraft=(angle:number,power=42):Draft=>({angle,side:0,top:0,power})
const cap=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n))
const cloneBalls=(balls:Ball[])=>balls.map(b=>({...b}))
export class PracticeSession {
  private targetWins=1
  private hasWelcomed=false
  private roomVenue:VenueId=savedVenue()
  private frontRoom=false
  private state:State
  private signals=new Set<()=>void>()
  view:View|null=null
  balls:Ball[]
  private poolRackSeed=0
  private zone:Zone|null
  private sim=new PhysicsClient()
  private opponentSim=new PhysicsClient()
  private director=new CameraDirector()
  private computerTicket=0
  private stopAddress?:()=>void
  private acting=false
  private audio=new TableAudio()
  private preparation:{elapsed:number;lastTick:number|null;stage:'draw'|'hold'|'release';drawMs:number;releaseMs:number;distance:number;run:Replay|null}|null=null
  private prepareFrame=0
  private animation=0
  private time=0
  private since=0
  private active:Replay|null=null
  private undo:Snapshot[]=[]
  private directReplay:ReturnType<typeof replayDirector>|null=null
  private waitingForReplay:Replay|null=null
  private replayReturn:{venue:VenueId;state:State;balls:Ball[];zone:Zone|null}|null=null
  private writing:Promise<void>=Promise.resolve()
  private pausedBy=new Set<string>()
  private generation=0
  private disposed=false
  private markFirstMotion=false
  private requestBuild=0
  onPracticeSettlement?: (shot:Replay, outcome:{complete:boolean;text:string})=>void
  timeline:((seconds:number,duration:number)=>void)|null=null
  constructor(sport:Sport='snooker'){
    const {balls,angle,zone}=makeSetup(sport,'rack');this.balls=balls;this.zone=zone
    let fastPlay=false;try{fastPlay=localStorage.getItem('rookie-fast-play')==='on'}catch{}
    this.state={handover:false,fastPlay,difficulty:'league',computerStage:null,computer:false,loadingStep:0,match:null,declaration:{},sport,layout:'rack',customName:'',phase:'loading',camera:'player',draft:defaultDraft(angle),shots:0,pots:0,completed:false,result:'',error:'',paused:false,placing:null,fine:false,...readControls(),backend:'',replay:null,rate:1,canUndo:false,contextLost:false}
  }
  get=()=>this.state
  subscribe=(signal:()=>void)=>{this.signals.add(signal);return ()=>{this.signals.delete(signal)}}
  private patch(next:Partial<State>){this.state={...this.state,...next};for(const fn of this.signals)fn()}
  get title(){if(this.state.match)return matchTitle(this.state.match);return this.state.customName||(this.state.layout==='opening'?'Opening visit':drillById(this.state.layout)?.name)||'Free rack'}
  get continuation(){
    const s=this.state
    if(s.phase==='ready'&&s.run?.feedback){
      const run=s.run
      const label=runFinished(run)?'Play again':run.scores.length===run.station?'Try again':'Next shot'
      return {layout:'pocket-run',label}
    }
    if(s.phase!=='ready'||!s.completed||s.match)return null
    if(s.layout==='opening')return {layout:'rack',label:'Break a full rack'}
    const stations=drills.filter(d=>!d.sport||s.sport===d.sport)
    const index=stations.findIndex(d=>d.id===s.layout)
    if(index<0)return null
    if(s.layout==='guided'||index===stations.length-1)return {layout:'rack',label:s.sport==='pool'?'Break a full rack':'Open a full frame'}
    const next=stations[index+1];return {layout:next.id,label:'Next drill · '+next.name}
  }
  continuePractice(){
    const choice=this.continuation??(this.canOpenRack?{layout:'rack'}:null);if(!choice||this.state.paused)return
    this.uiSound()
    if(this.state.run){
      const next=nextRunStation(this.state.run)
      const previousAim=next.attempt===2?this.state.draft:null
      this.change('pool','pocket-run',undefined,42,undefined,next)
      if(previousAim)this.draft(previousAim)
      this.view?.focusTable()
      return
    }
    if(this.state.sport==='pool'&&['opening','guided'].includes(this.state.layout)&&choice.layout==='rack'){
      const sideBreak=makeSideBreak()
      this.change('pool','rack',sideBreak.layout,sideBreak.power)
    }else this.change(this.state.sport,choice.layout)
  }
  get canOpenRack(){const s=this.state;return s.layout==='opening'&&s.pots>0&&s.phase==='ready'&&!s.paused&&!s.completed&&!s.match&&s.placing===null}
  get duration(){return this.active?.trace.duration||0}
  get elapsed(){return this.time}
  async mount(canvas:HTMLCanvasElement,backend:'auto'|'webgl2'|'webgpu'='auto',recovering=false,venue=savedVenue()){
    const build=++this.requestBuild
    try{
      const initial={balls:this.renderBalls(),aim:{...this.state.draft,power:this.state.draft.power/100,visible:!this.active,guide:this.state.guide},
        camera:this.state.camera,zone:this.zone}
      const options={sport:this.state.sport,venue,backend,initial,matchDraw:backswing(100),onProgress:(loadingStep:number)=>{if(!this.disposed&&build===this.requestBuild&&this.state.phase==='loading')this.patch({loadingStep})},onContext:(status:'lost'|'restored')=>{
        if(this.disposed||build!==this.requestBuild)return
        const lost=status==='lost'
        this.patch({contextLost:lost});this.pause('graphics',lost)
        if(!lost)this.paint()
      }}
      const view=await createTableView(canvas,options)
      if(this.disposed||build!==this.requestBuild){view.dispose();return}
      this.view=view
      if(this.active&&this.directReplay)this.directReplay=replayDirector(this.active.trace,view)
      const phase=this.preparation?'preparing':this.active?(this.replayReturn?'replay':'playing'):'ready'
      this.patch({phase,backend:view.diagnostics().backend,error:''});this.paint()
      if(recovering)this.pause('graphics',false)
    }catch(e){if(!this.disposed&&build===this.requestBuild)this.patch({phase:'error',error:e instanceof Error?e.message:'Could not start the graphics device.'})}
  }
  retryGraphics(freshCanvas:HTMLCanvasElement){
    // Keep the accepted worker job, sampled trace, replay cursor and logical match while rebuilding the GPU.
    this.pause('graphics',true);this.requestBuild++
    const venue=this.view?.diagnostics().venue??savedVenue()
    this.view?.dispose();this.view=null
    this.patch({phase:'loading',loadingStep:0,error:'',contextLost:false})
    void this.mount(freshCanvas,'webgl2',true,venue)
  }
  private renderBalls(){return this.active?sampleShot(this.active.trace,this.time):this.balls}
  private paint(venue?:VenueId){if(!this.view)return;this.view.setSport(this.state.sport,venue);
    const s=this.state,review=s.phase==='replay'?this.active?.before:undefined,m=review?review.match:s.match
    this.view.setClubScore(m?matchReels(m,review?review.broadcast:s.broadcast,(review?review.players:localScorePlayers(club.get().player,s.computer))??{}):{mode:'practice',left:review?.shots??s.shots,right:review?.pots??s.pots},!review)
    this.view.setBalls(this.renderBalls());this.view.setCamera(this.state.camera);this.view.setZone(this.zone);this.aimVisual()}
  private aimVisual(pullback?:number,d=this.state.draft){
    const s=this.state
    const visible=['ready','preparing'].includes(s.phase)&&!this.pausedBy.has('intro')&&!s.handover&&!this.continuation&&s.placing===null&&!s.match?.winner&&!s.match?.pending.length
    const opponentAddress=!this.computerTurn||s.computerStage==='addressing'||s.phase==='preparing'
    this.view?.setAim({angle:d.angle,elevation:d.elevation,side:d.side,top:d.top,power:d.power/100,visible:visible&&opponentAddress,precision:s.fine,guide:s.guide&&!this.computerTurn&&!d.elevation,longGuide:!s.match||s.match.sport==='snooker'||s.match.poolCalls==='black',pullback})
  }
  arm(){void this.audio.unlock().catch(()=>{})}
  lobbyRoom(visible:boolean){
    if(this.frontRoom===visible)return
    this.frontRoom=visible;this.syncRoom()
    // The title's real Enter gesture has already unlocked the shared browser context.
    if(visible&&(!navigator.userActivation||navigator.userActivation.hasBeenActive))this.arm()
  }
  private syncRoom(){
    const paused=this.pausedBy
    if(this.disposed||document.hidden||this.state.phase==='replay'||paused.has('hidden')||paused.has('graphics')||paused.has('phone-pairing')){
      this.audio.room(null);return
    }
    if(this.frontRoom||paused.has('title')){this.audio.room(this.frontRoom?'lobby':null);return}
    const entrance=paused.size===1&&paused.has('intro')&&this.state.match
    this.audio.room(!paused.size||entrance?this.roomVenue:null)
  }
  private audioPreviewTicket=0
  private lastMenuMove=-Infinity
  silenceCommentary(){this.audioPreviewTicket++;this.audio.silenceVoice()}
  voiceLevelChanged(){this.audio.updateVoiceLevel()}
  endMixPreview(){this.silenceCommentary();this.audio.stop()}
  previewMix(){
    const ticket=++this.audioPreviewTicket
    void this.audio.unlock().then(()=>{if(ticket===this.audioPreviewTicket&&!this.disposed)this.audio.audition(this.state.sport)})
  }
  entranceVoice(){
    const ticket=++this.audioPreviewTicket
    void this.audio.unlock().then(()=>{
      if(ticket===this.audioPreviewTicket&&!this.disposed&&!document.hidden&&this.state.match?.isBreak){
        const welcome=!this.hasWelcomed&&this.state.computer&&!this.computerTurn
        this.hasWelcomed=true
        void this.audio.comment(welcome?'introduction':openingComment(this.state.sport,this.state.match.frame),'entrance')
      }
    })
  }
  uiSound(kind:MenuSound='confirm'){
    const now=performance.now()
    if(kind==='move'&&(now-this.lastMenuMove<100||!navigator.userActivation?.hasBeenActive))return
    this.lastMenuMove=now
    void this.audio.unlock().then(()=>{if(!this.disposed&&!document.hidden&&performance.now()-now<200)this.audio.menu(kind)}).catch(()=>{})
  }
  mute(){this.arm();const muted=!this.state.muted;this.audio.setMuted(muted);this.patch({muted});rememberControls({muted})}
  volume(v:number){this.audio.setVolume(v);this.patch({volume:v});rememberControls({volume:v})}
  guide(){const guide=!this.state.guide;this.patch({guide});this.aimVisual();rememberControls({guide})}
  fine(){this.patch({fine:!this.state.fine});this.aimVisual()}
  draft(delta:Partial<Draft>){
    if(!this.canAim())return
    const d={...this.state.draft,...delta};d.power=cap(d.power,1,100)
    if(!this.canElevate)d.elevation=undefined
    if(d.elevation){d.side=0;d.top=0;d.elevation=cap(d.elevation,Math.PI/6,Math.PI/3)}
    const r=Math.hypot(d.side,d.top);if(r>.82){d.side*=.82/r;d.top*=.82/r}
    d.angle=Math.atan2(Math.sin(d.angle),Math.cos(d.angle));this.patch({draft:d});this.aimVisual()
  }
  get canElevate(){const s=this.state;return s.sport==='pool'&&(!s.match||s.match.poolCalls==='black')&&!this.computerTurn}
  get computerTurn(){return this.state.computer&&this.state.match?.side==='B'&&!this.state.match.winner}
  canAim(){const s=this.state;return !s.handover&&(!this.computerTurn||this.acting)&&s.phase==='ready'&&!this.continuation&&!s.paused&&s.placing===null&&!s.contextLost&&!s.match?.winner&&!s.match?.pending.length}
  get declaration(){const s=this.state;return s.match?addressedColour(s.match,this.balls,s.declaration,s.draft.angle):s.declaration}
  get shotIssue(){return this.state.match?checkStroke(this.state.match,this.balls,this.declaration):null}
  startMatch(sport:Sport,doubles=false,options:{computer?:boolean;casual?:boolean;difficulty?:Difficulty;venue?:VenueId;targetWins?:number}={}){
    this.targetWins=options.targetWins??1
    const computer=!!options.computer&&!doubles
    const m=createPlayingMatch(sport,doubles,options.casual??true,true)
    const draw=computer?'A':crypto.getRandomValues(new Uint8Array(1))[0]&1?'A':'B'
    m.openingSide=draw;setSeat(m,m.nextSeats[draw])
    this.change(sport,'rack',undefined,42,options.venue)
    if(sport==='pool'){
      this.poolRackSeed=crypto.getRandomValues(new Uint32Array(1))[0]
      this.balls=arrangePoolNumbers(this.balls,this.poolRackSeed,m.frame)
    }
    this.patch({computer,difficulty:options.difficulty??'league',handover:!computer,camera:this.director.view(computer?'striker':'handover'),match:m,broadcast:startBroadcastSeries(m),declaration:{},draft:openingDraft(sport,this.balls),result:computer?'You break.':seatName(m)+' won the opening draw.'})
    this.paint()
    this.syncRoom()
  }
  declare(declaration:Declaration){
    if(this.state.handover||this.computerTurn&&!this.acting)return
    if(!this.state.match||this.state.phase!=='ready'||this.state.paused||this.state.match.pending.length||this.state.match.winner)return
    this.patch({declaration,error:''})
    this.audio.play('ui',.24)
  }
  decide(choice:Choice){
    if(this.state.handover||this.computerTurn&&!this.acting)return
    const m=this.state.match
    if(!m||this.state.phase!=='ready'||this.state.paused)return
    try{this.applyMatch(clubDecision(m,choice));this.audio.play('ui',.32)}
    catch(e){this.patch({error:explainRule((e as Error).message)})}
  }
  rematch(){
    const m=this.state.match;if(!m?.winner||this.state.phase!=='ready'||this.state.paused)return
    const fresh=nextPlayingFrame(m),computer=this.state.computer
    const broadcast=advanceBroadcast(m,fresh,this.state.broadcast)
    this.change(m.sport,'rack')
    this.patch({computer,handover:!computer})
    this.applyMatch(fresh,broadcast)
    this.patch({draft:openingDraft(fresh.sport,this.balls)})
    this.aimVisual()
  }
  claimFrame(){
    const m=this.state.match
    if(m && this.canAim() && canClaimFrame(m)) this.applyMatch(claimFrame(m))
  }
  private roleForMatch(m:Match):CameraRole{
    if(m.winner||this.state.computer&&m.side==='B')return 'watching'
    if(!this.state.computer&&(this.state.handover||this.state.match&&this.state.match.active!==m.active))return 'handover'
    return 'striker'
  }
  private needsCuePlacement(m:Match){
    if(m.winner||m.pending.length||!m.inHand)return false
    const cue=this.balls.find(b=>b.id===0)
    return !cue||cue.pocketed||!canPlace(m.sport,this.balls,cue,m.inHand)
  }
  private applyMatch(m:Match,broadcast=this.state.match?advanceBroadcast(this.state.match,m,this.state.broadcast,this.state.declaration):undefined){
    if(m.reasons.includes('RESPOTTED_BLACK_DRAW') && m.pending.length){
      const winningSide=crypto.getRandomValues(new Uint8Array(1))[0]&1?'A':'B'
      const drawSeat=m.ring.find(seat=>seat[0]===winningSide)!
      m={...m};setSeat(m,drawSeat)
    }
    if(m.resetLayout){
      const rack=makeSetup(m.sport,'rack').balls
      this.balls=m.sport==='pool'?arrangePoolNumbers(rack,this.poolRackSeed,m.frame):rack
    }
    else if(m.restoreLayout)this.balls=cloneBalls(m.restoreLayout)
    if(m.respots.length)this.balls=respotBalls(m.sport,this.balls,m.respots)
    const draft=m.isBreak&&m.resetLayout?openingDraft(m.sport,this.balls):{...this.state.draft,elevation:undefined,...(this.state.match?.isBreak&&!m.isBreak?{power:42}:{})}
    const role=this.roleForMatch(m)
    this.patch({match:m,handover:role==='handover',computerStage:null,camera:this.director.view(role),broadcast,declaration:{},draft,completed:!!m.winner,placing:role==='striker'&&this.needsCuePlacement(m)?0:null,
      result:(m.penaltyPoints?'Foul +'+m.penaltyPoints+' · ':'')+m.reasons.map(explainRule).join(' · ')||seatName(m)+' to play.',error:''})
    this.paint()
  }
  aimPoint(x:number,y:number){const cue=this.balls.find(b=>b.id===0);if(cue&&Math.hypot(x-cue.x,y-cue.y)>.025)this.draft({angle:Math.atan2(cue.x-x,y-cue.y)})}
  private cameraRole():CameraRole{
    if(this.state.phase==='replay')return 'replay'
    if(this.state.handover)return 'handover'
    return this.computerTurn||this.state.match?.winner?'watching':'striker'
  }
  private applyCamera(camera:Camera){
    if(this.directReplay){this.directReplay(null);this.directReplay=null}
    this.patch({camera});this.view?.setCamera(camera)
  }
  camera(camera:Camera){this.applyCamera(this.director.select(this.cameraRole(),camera))}
  cycleCamera(){this.applyCamera(this.director.next(this.cameraRole()))}
  acceptHandover(){
    if(!this.state.handover||this.state.paused||this.state.phase!=='ready')return
    this.patch({handover:false,camera:this.director.view('striker'),placing:this.state.match&&this.needsCuePlacement(this.state.match)?0:null})
    this.paint()
  }
  fastPlay(on:boolean){this.patch({fastPlay:on});try{localStorage.setItem('rookie-fast-play',on?'on':'off')}catch{}}
  change(sport:Sport,id:string,layout?:Layout,power=42,venue?:VenueId,nextRun?:PocketRun){
    this.roomVenue=venue??this.roomVenue
    this.audio.room(null)
    this.audio.silenceVoice()
    this.cancelComputer()
    const needsPresentation=!!this.view&&(this.state.sport!==sport||this.state.phase==='loading'||(!!venue&&this.view.diagnostics().venue!==venue))
    this.generation++;this.cancelPreparation();this.stopPlayback();this.directReplay?.(null);this.directReplay=null;this.active=null;this.replayReturn=null;this.undo=[]
    this.view?.followPlay(null)
    const run=id==='pocket-run'&&sport==='pool'?(nextRun??newPocketRun()):undefined
    const setup=run?runSetup(run):makeSetup(sport,id);this.balls=cloneBalls(layout?.balls||setup.balls);this.zone=layout?null:setup.zone
    if(run&&!nextRun)void stored<number>('pocket-run-best-v1').then(best=>{
      if(!this.disposed&&best!==undefined)this.patch({bestRun:Math.max(this.state.bestRun??0,best)})
    }).catch(()=>{})
    const draft=defaultDraft(layout?.angle??setup.angle,power)
    if(sport==='pool'&&id==='jump'){draft.elevation=Math.PI/4;draft.power=53}
    this.patch({run,handover:false,computerStage:null,camera:this.director.view('striker'),computer:false,match:null,broadcast:undefined,declaration:{},sport,layout:id,customName:run?runStations[run.station].name:layout?.name||'',draft,shots:0,pots:0,completed:false,result:'',error:'',phase:needsPresentation?'loading':this.view?'ready':this.state.phase,loadingStep:needsPresentation?1:this.state.loadingStep,replay:null,canUndo:false,placing:null,rate:1})
    this.paint(venue)
    this.syncRoom()
    if(needsPresentation&&this.view){
      const generation=this.generation
      void this.view.whenPresented().then(()=>{
        if(!this.disposed&&generation===this.generation){this.patch({phase:'ready'});this.aimVisual()}
      }).catch(e=>{if(!this.disposed&&generation===this.generation)this.patch({phase:'error',error:(e as Error).message})})
    }
  }
  layout(name:string):Layout{return {version:1,sport:this.state.sport,name,balls:cloneBalls(this.balls),angle:this.state.draft.angle}}
  canCancelPlacement(){
    const s=this.state;if(s.placing===null)return false
    const ball=this.balls.find(b=>b.id===s.placing)
    if(!ball||ball.pocketed)return false
    return !s.match||!!s.match.inHand&&canPlace(s.sport,this.balls,ball,s.match.inHand)
  }
  place(id:number|null){const m=this.state.match
    if(this.state.run)return
    if(this.state.handover||this.computerTurn&&!this.acting)return
    if(id===null && this.state.placing!==null && !this.canCancelPlacement())return
    if(m && id!==null && (id!==0||!m.inHand||m.pending.length||m.winner))return
    if(this.state.phase==='ready'){this.patch({placing:id,error:''});this.aimVisual()}}
  canPlaceAt(x:number,y:number){
    const {placing:id,match,sport}=this.state
    if(id===null)return false
    return match ? !!match.inHand&&canPlace(sport,this.balls,{x,y},match.inHand,id)
      : legalPosition(sport,this.balls,id,x,y)
  }
  move(x:number,y:number){
    if(this.state.handover||this.computerTurn&&!this.acting)return false
    const id=this.state.placing
    if(id===null||this.state.paused)return false
    const m=this.state.match
    if(!this.canPlaceAt(x,y)){
      this.patch({error:'Choose a clear position '+({D:'inside the D',kitchen:'behind the head string',playing_surface:'on the playing surface'}[m?.inHand??'playing_surface'])+'.'})
      return false
    }
    this.balls=this.balls.map(b=>b.id===id?ballOnCloth(this.state.sport,b,{x,y}):b)
    this.patch({placing:null,result:'Ball placed.',error:''});this.paint();return true
  }
  private snapshot():Snapshot{const {draft,shots,pots,completed,camera,result,match,declaration,layout,customName}=this.state;return {players:match?localScorePlayers(club.get().player,this.state.computer):undefined,venue:this.view?.diagnostics().venue??savedVenue(),broadcast:this.state.broadcast,layout,customName,zone:this.zone,balls:cloneBalls(this.balls),draft:{...draft},shots,pots,completed,camera,result,match,declaration:{...declaration}}}
  async strike(stroke?:MeasuredStroke){
    if(!this.canAim())return
    const issue=this.shotIssue;if(issue){this.patch({error:explainRule(issue)});return}
    if(stroke)this.draft({power:stroke.power})
    for(const label of ['stroke-input','impact','first-motion','sound-scheduled','cue-follow','cue-withdraw','cue-clear'])performance.clearMarks('rookie:'+label)
    performance.mark('rookie:stroke-input')
    // Resume on the gesture, then decode in parallel with the accepted simulation.
    void this.audio.unlock()
    const before={...this.snapshot(),declaration:{...this.declaration}},key=++this.generation,d=before.draft
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
    const distance=stroke?.gap??backswing(d.power)
    this.preparation={elapsed:0,lastTick:null,stage:'draw',drawMs:reduced||stroke?0:135+75*d.power/100,
      releaseMs:reduced?0:deliveryMs(distance,powerToSpeed(d.power)),distance,run:null}
    this.patch({phase:'preparing',error:''})
    this.stepPreparation(performance.now())
    try{
      const trace=await this.sim.simulate(this.state.sport,before.balls,{aimRadians:d.angle,cueSpeedMps:powerToSpeed(d.power),tipSide:d.side,tipTop:d.top,
        ...(d.elevation?{capability:'pool-jump-practice-v1',elevationRadians:d.elevation}:{})})
      if(this.disposed||key!==this.generation||!this.preparation)return
      this.preparation.run={id:strokeId(),createdAt:Date.now(),sport:this.state.sport,trace,before,name:this.title}
      if(!this.prepareFrame)this.stepPreparation(performance.now())
    }catch(e){if(key===this.generation){this.cancelPreparation();this.patch({phase:'ready',error:e instanceof Error?e.message:'The shot could not be simulated.'});this.aimVisual()}}
  }
  private cancelPreparation(){
    cancelAnimationFrame(this.prepareFrame);this.prepareFrame=0;this.preparation=null
  }
  private stepPreparation=(now:number)=>{
    this.prepareFrame=0
    const prep=this.preparation;if(!prep||this.state.paused||document.hidden)return
    if(prep.lastTick!==null)prep.elapsed+=Math.max(0,now-prep.lastTick)
    prep.lastTick=now
    if(prep.stage==='draw'){
      const t=prep.drawMs===0?1:Math.min(1,prep.elapsed/prep.drawMs)
      this.aimVisual(.028+(prep.distance-.028)*t*t*(3-2*t))
      if(t>=1)prep.stage='hold'
    }
    if(prep.stage==='hold'){
      if(!prep.run){prep.lastTick=null;return}
      prep.stage='release';prep.elapsed=0
    }
    if(prep.stage==='release'){
      const t=prep.releaseMs===0?1:Math.min(1,prep.elapsed/prep.releaseMs)
      this.aimVisual(t===1?0:deliveryGap(prep.distance,prep.run!.trace.shot.cueSpeedMps,prep.elapsed))
      if(t>=1&&prep.run){
        this.active=prep.run;this.preparation=null;this.time=0;this.markFirstMotion=true
        performance.mark('rookie:impact');this.patch({phase:'playing',rate:1})
        this.startClock();return
      }
    }
    this.prepareFrame=requestAnimationFrame(this.stepPreparation)
  }
  private startClock(){
    if(this.waitingForReplay&&this.waitingForReplay===this.active)return
    const a=this.active;if(!a||this.animation)return
    const origin=performance.now()
    this.since=origin-this.time*1000/this.state.rate
    this.audio.schedule(tableSounds(a.trace),this.time*1000,this.state.rate,0,undefined,this.view?.microphone)
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
    const stroke=cueStroke(a.trace,reduced)
    const sideline=!reduced&&this.state.phase==='playing'?liveFraming(a.trace):null
    let cueHidden=false,markedFollow=false,markedWithdrawal=false
    const draw=(now:number)=>{
      this.animation=0
      if(this.state.paused||!this.active)return
      this.time=cap((now-this.since)/1000*this.state.rate,0,a.trace.duration)
      const balls=sampleShot(a.trace,this.time)
      this.view?.setBalls(balls,{trace:a.trace,seconds:this.time,rate:this.state.rate,live:this.state.phase==='playing'})
      if(!cueHidden){
        const pose=stroke.pose(this.time,balls)
        this.view?.setAim(pose);cueHidden=!pose.visible
        if(this.state.phase==='playing'){
          if(!markedFollow&&pose.pullback!==undefined&&pose.pullback<-.001){
            markedFollow=true;performance.mark('rookie:cue-follow',{detail:{timeMs:this.time*1000,travelMm:-pose.pullback*1000}})
          }
          if(!markedWithdrawal&&pose.visible&&this.time>stroke.retract){
            markedWithdrawal=true;performance.mark('rookie:cue-withdraw',{detail:{timeMs:this.time*1000}})
          }
          if(cueHidden)performance.mark('rookie:cue-clear',{detail:{timeMs:this.time*1000}})
        }
      }
      if(sideline)this.view?.followPlay(sideline(this.time))
      this.directReplay?.(this.time)
      this.view?.presentFrame()
      if(this.markFirstMotion&&this.time>0&&this.state.phase==='playing'){
        this.markFirstMotion=false;performance.mark('rookie:first-motion')
      }
      this.timeline?.(this.time,a.trace.duration)
      if(this.time>=a.trace.duration){this.finish();return}
      this.animation=requestAnimationFrame(draw)
    }
    draw(origin)
  }
  private stopPlayback(settled=false){
    this.view?.clearExposure();cancelAnimationFrame(this.animation);this.animation=0
    if(settled)this.audio.finishSegment();else this.audio.stop()
  }
  finishRoll(){
    if(this.state.phase!=='playing'||this.state.paused||!this.active)return
    this.stopPlayback()
    this.finish()
  }
  private finish(){
    const a=this.active;if(!a)return
    this.view?.followPlay(null)
    if(this.state.phase==='replay'){this.exitReplay(true);return}
    this.stopPlayback(true)
    let match:Match|null=null
    if(a.before.match){
      try{match=adjudicateStroke(a.before.match,a.trace,a.before.declaration)}
      catch(e){this.active=null;this.balls=cloneBalls(a.before.balls);this.patch({phase:'ready',error:explainRule((e as Error).message)});this.paint();return}
    }
    this.balls=cloneBalls(a.trace.settled);this.undo.push(a.before);if(this.undo.length>24)this.undo.shift()
    const outcome=evaluate(this.state.layout,a.trace,this.zone)
    const run=this.state.run&&scoreRunStroke(this.state.run,a.trace)
    if(run&&runFinished(run)){
      const points=runPoints(run)
      void updateStored<number>('pocket-run-best-v1',previous=>Math.max(previous??0,points))
        .then(best=>{if(!this.disposed)this.patch({bestRun:Math.max(this.state.bestRun??0,best)})})
        .catch(()=>{if(!this.disposed&&this.state.run===run)this.patch({error:'Your score could not be saved on this device.'})})
    }
    const scratch=this.balls.some(b=>!b.id&&b.pocketed)
    this.active=null
    this.patch({phase:'ready',replay:a,shots:this.state.shots+1,pots:this.state.pots+a.trace.events.filter(e=>e.type==='pocket'&&e.ball!==0).length,
      run,canUndo:!run,completed:run?runFinished(run):this.state.completed||outcome.complete,result:run?.feedback??outcome.text,placing:!run&&!match&&scratch?0:null})
    this.writing=this.writing.then(()=>archiveShot(a)).catch(()=>{if(this.state.replay?.id===a.id)this.patch({error:'Replay is available for this session. Browser storage could not save it.'})})
    if(match&&a.before.match){
      this.applyMatch(match,advanceBroadcast(a.before.match,match,a.before.broadcast,a.before.declaration,'stroke'))
      const wins=displayedWins(match,this.state.broadcast)
      const won=!!match.winner&&!!wins&&wins[match.winner]>=this.targetWins
      void this.audio.comment(matchComment(a.before.match,match,a.trace,won));return
    }
    void this.audio.comment(practiceComment(a.trace,run?run.scores[run.station]>0:outcome.complete))
    this.onPracticeSettlement?.(a,outcome)
    this.paint()
  }
  pause(reason:string,on:boolean){
    if(reason==='title'&&!on)this.frontRoom=false
    if(on)this.pausedBy.add(reason);else this.pausedBy.delete(reason)
    if(reason==='intro')this.aimVisual()
    const paused=this.pausedBy.size>0
    this.syncRoom()
    if(paused===this.state.paused)return
    if(paused)this.audio.silenceVoice()
    if(paused&&this.preparation){cancelAnimationFrame(this.prepareFrame);this.prepareFrame=0;this.preparation.lastTick=null}
    if(paused&&this.animation){this.time=cap((performance.now()-this.since)/1000*this.state.rate,0,this.duration);this.stopPlayback()}
    this.patch({paused})
    if(!paused&&this.preparation)this.stepPreparation(performance.now())
    if(!paused&&(this.state.phase==='playing'||this.state.phase==='replay'))this.startClock()
  }
  retry(){
    if(this.state.phase!=='ready'||this.state.run)return
    const previous=this.undo.pop();if(!previous)return
    if(this.state.computer)this.cancelComputer()
    this.silenceCommentary()
    const role=previous.match?this.roleForMatch(previous.match):'striker'
    if(role!=='watching')this.director.select('striker',previous.camera)
    const camera=this.director.view(role)
    this.balls=cloneBalls(previous.balls)
    this.patch({broadcast:previous.broadcast,match:previous.match,declaration:previous.declaration,error:'',draft:{...previous.draft},camera,handover:role==='handover',computerStage:null,shots:previous.shots,pots:previous.pots,completed:previous.completed,result:previous.result,placing:null,canUndo:!!this.undo.length})
    this.paint()
  }
  async replayArchive(){await this.writing;return listArchived()}
  private beginReplay(a:Replay){
    if(this.state.phase!=='ready')return false
    this.audio.room(null)
    this.audio.silenceVoice()
    const venue=this.view?.diagnostics().venue??savedVenue()
    this.arm();this.replayReturn={venue,state:this.state,balls:cloneBalls(this.balls),zone:this.zone}
    this.active=a;this.time=0;this.balls=cloneBalls(a.trace.initial);this.zone=null
    const restorePresentation=this.view&&(a.sport!==this.state.sport||(isVenue(a.before.venue)&&a.before.venue!==venue))
    if(this.view&&isVenue(a.before.venue))void this.view.setVenue(a.before.venue).catch(()=>{})
    this.directReplay=this.view?replayDirector(a.trace,this.view):null
    this.patch({run:undefined,sport:a.sport,layout:a.before.layout,customName:a.name,match:null,declaration:{},draft:a.before.draft,
      replay:a,phase:'replay',placing:null,rate:1});this.paint()
    if(restorePresentation&&this.view){
      this.waitingForReplay=a
      void this.view.whenPresented().then(()=>{
        if(this.disposed||this.waitingForReplay!==a||this.active!==a)return
        this.waitingForReplay=null
        if(!this.state.paused)this.startClock()
      }).catch(()=>{
        if(this.disposed||this.active!==a)return
        this.exitReplay();this.patch({error:'The replay room could not open.'})
      })
    }else if(!this.state.paused)this.startClock()
    return true
  }
  replay(){const a=this.state.replay;if(a)this.beginReplay(a)}
  async watchSaved(id:string){
    const gen=this.generation;await this.writing
    const run=await loadArchived(id)
    return !!run&&gen===this.generation&&this.beginReplay(run)
  }
  async retrySaved(id:string){
    const gen=this.generation;await this.writing
    const run=await loadArchived(id)
    if(!run||this.state.phase!=='ready'||gen!==this.generation)return false
    const b=run.before;this.change(run.sport,b.layout==='pocket-run'?'custom':b.layout)
    this.balls=restorePlacedBalls(run.sport,cloneBalls(b.balls));this.zone=b.zone
    this.patch({broadcast:b.broadcast,match:b.match,declaration:b.declaration,draft:{...b.draft},shots:b.shots,pots:b.pots,completed:b.completed,
      camera:this.director.select('striker',b.camera),customName:b.customName,result:b.result,placing:null,error:'',replay:run})
    this.paint();return true
  }
  seek(fraction:number){
    if(this.state.phase!=='replay'||!this.active)return
    this.stopPlayback();this.time=cap(fraction,0,1)*this.duration
    const trace=this.active.trace,balls=sampleShot(trace,this.time)
    this.view?.setBalls(balls);this.view?.setAim(cueStroke(trace,matchMedia('(prefers-reduced-motion: reduce)').matches).pose(this.time,balls))
    this.directReplay?.(this.time);this.view?.presentFrame();this.timeline?.(this.time,this.duration)
    if(!this.state.paused)this.startClock()
  }
  rate(rate:number){if(this.state.phase==='replay'){this.stopPlayback();this.patch({rate});if(!this.state.paused)this.startClock()}}
  exitReplay(settled=false){
    if(this.state.phase!=='replay')return
    this.stopPlayback(settled);this.waitingForReplay=null;this.directReplay?.(null);this.directReplay=null;this.active=null
    const ret=this.replayReturn;this.replayReturn=null
    this.pausedBy.delete('manual')
    if(ret){if(this.view)void this.view.setVenue(ret.venue).catch(()=>{});this.balls=ret.balls;this.zone=ret.zone;const {muted,volume,guide,backend,contextLost,bestRun}=this.state;
      this.patch({...ret.state,muted,volume,guide,backend,contextLost,bestRun,phase:'ready',rate:1,paused:this.pausedBy.size>0})
      this.syncRoom()}
    this.paint()
  }
  private addressComputer(shot:Draft,complex:boolean,visitStarted:number,current:()=>boolean) {
    const from=this.state.draft.angle,turn=Math.atan2(Math.sin(shot.angle-from),Math.cos(shot.angle-from))
    const fast=this.state.fastPlay,reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
    const span=fast?720:complex?5150+650*Math.abs(turn)/Math.PI:3180+520*Math.abs(turn)/Math.PI
    const assess=span*.31,align=span*.25,rehearse=span*.34
    const delay=Math.max(0,visitStarted+assess-performance.now())
    performance.clearMarks('rookie:computer-address');performance.mark('rookie:computer-address')
    return new Promise<void>(resolve=>{
      let frame=0,timer:ReturnType<typeof setTimeout>|undefined
      const finish=()=>{clearTimeout(timer);cancelAnimationFrame(frame);this.stopAddress=undefined;resolve()}
      this.stopAddress=finish
      const prepare=(started:number,now:number)=>{
        if(!current()){finish();return}
        const elapsed=now-started,t=Math.min(1,elapsed/align),ease=t*t*(3-2*t)
        const visit=Math.min(1,Math.max(0,(elapsed-align)/rehearse))
        const gap=.028+(fast?.022:.052)*Math.sin(visit*Math.PI*(fast?1:2))**2
        this.aimVisual(gap,{...shot,angle:from+turn*ease})
        if(elapsed>=align+rehearse){timer=setTimeout(finish,span*.10);return}
        frame=requestAnimationFrame(stamp=>prepare(started,stamp))
      }
      timer=setTimeout(()=>{
        if(!current()){finish();return}
        this.patch({computerStage:'addressing'})
        if(reduced||!this.view){this.aimVisual(undefined,shot);timer=setTimeout(finish,span-assess)}
        else{const now=performance.now();prepare(now,now)}
      },delay)
    })
  }
  cancelComputer(){this.computerTicket++;this.stopAddress?.();this.opponentSim.dispose()}
  async playComputer(){
    const m=this.state.match
    if(!m||!this.computerTurn||this.state.paused||this.state.phase!=='ready')return
    const ticket=++this.computerTicket,visitStarted=performance.now()
    const current=()=>!this.disposed&&ticket===this.computerTicket&&this.state.match===m&&!this.state.paused&&this.state.phase==='ready'
    try{
      this.patch({computerStage:'assessing'})
      this.aimVisual()
      if(m.pending.length){
        const choice=chooseComputerRuling(m,this.balls,this.state.difficulty)
        // Keep the ruling visible while the incoming player considers the table, including
        // when choosing a rerack or asking the offender to play again ends this visit.
        await new Promise<void>(resolve=>{
          const finish=()=>{clearTimeout(timer);this.stopAddress=undefined;resolve()}
          const timer=setTimeout(finish,this.state.fastPlay?320:1250)
          this.stopAddress=finish
        })
        if(!current())return
        this.acting=true;this.decide(choice);return
      }
      if(canClaimFrame(m)){this.acting=true;this.claimFrame();return}
      if(m.inHand&&(this.needsCuePlacement(m)||!m.isBreak)){
        const spot=computerPlacement(m,this.balls)
        if(!spot)throw Error('No legal position for the white.')
        const white=this.balls.find(b=>!b.id)
        if(this.state.placing!==null||!white||white.pocketed||Math.hypot(white.x-spot.x,white.y-spot.y)>1e-7){
          this.acting=true;this.place(0)
          if(!this.move(spot.x,spot.y))throw Error('The selected cue-ball position is unavailable.')
          this.acting=false
        }
      }
      const shot=await planComputer(m,this.balls,stroke=>this.opponentSim.simulate(m.sport,this.balls,stroke),current,this.state.difficulty)
      if(!current())return
      if(!shot)throw Error('The computer could not select a legal stroke.')
      await this.addressComputer(shot,!!shot.complex,visitStarted,current)
      if(!current())return
      this.acting=true
      this.declare(shot.declaration)
      this.draft({angle:shot.angle,power:shot.power,side:shot.side,top:shot.top})
      void this.strike()
    }catch(error){if(current())this.patch({error:(error as Error).message})}
    finally{this.acting=false}
  }
  dispose(){this.disposed=true;this.generation++;this.cancelComputer();this.cancelPreparation();this.stopPlayback();this.view?.dispose();this.sim.dispose();this.audio.dispose();this.signals.clear()}
}
