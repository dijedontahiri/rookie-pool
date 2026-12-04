import {isPrivateTable} from '../../packages/domain/private-table.ts'
import {advanceBroadcast,seriesFinished,startBroadcastSeries} from '../../packages/domain/match-broadcast.ts'
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {gzip} from 'node:zlib'
import {reviewedConfig,eventPreset} from './competition/preset.mjs'
import {promisify} from 'node:util'
import {readFile} from 'node:fs/promises'
import {arrangePoolNumbers} from '../../packages/domain/pool-order.ts'
import {TABLES,ballOnCloth,createLayout,MAX_CUE_SPEED,POOL_RACK_CURRENT,POOL_RACK_LEGACY} from '../../packages/domain/index.ts'
import {LEGACY_GROUNDED_HASH,PHYSICS_HASH,PROFILE_HASHES,GEOMETRY_HASHES} from '../../packages/physics/pins.ts'
import {validateShot as physical} from '../../packages/physics/solve.ts'
import {canPlace,respotBalls,setSeat} from '../../packages/rules/index.ts'
import {ruleDeclaration} from '../../packages/protocol/index.ts'
import {checkStroke,clubDecision} from '../../packages/rules/club.ts'
import {INDIVIDUAL_FRAME,adjudicateStroke,canClaimFrame,claimFrame,createPlayingMatch,nextPlayingFrame} from '../../packages/rules/snooker-frame.ts'
export const sha=b=>createHash('sha256').update(b).digest('hex')
export const secret=()=>randomBytes(32).toString('base64url')
export const hashMatches=(token,hash)=>typeof token==='string'&&token.length<=128&&!!hash&&timingSafeEqual(Buffer.from(sha(token)),Buffer.from(hash))
export const stable=v=>JSON.stringify(v,(_,value)=>value&&value.constructor===Object?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value)
export const reject=(code)=>{const e=Error(code);e.code=code;throw e}
export const ensure=(condition,code)=>{if(!condition)reject(code)}
export const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s)
export const identifier=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{16,80}$/.test(s)
export const shape=(v,required,optional=[])=>v&&v.constructor===Object&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k))
const rulesFiles=['model.ts','pool.ts','snooker.ts','geometry.ts','index.ts']
const rulesHash=sha(Buffer.concat(await Promise.all(rulesFiles.map(p=>readFile(new URL('../../packages/rules/'+p,import.meta.url))))))
const casualHash=sha(rulesHash+sha(await readFile(new URL('../../packages/rules/club.ts',import.meta.url))))
const individualHash=sha(casualHash+sha(await readFile(new URL('../../packages/rules/snooker-frame.ts',import.meta.url))))
const hashFor=cfg=>cfg.snookerFramePolicy===INDIVIDUAL_FRAME?individualHash:cfg.poolCalls==='black'?casualHash:rulesHash
export const fingerprints=cfg=>sha(stable({cfg,rulesHash:hashFor(cfg),traceVersion:1}))
// A saved configuration without a pool-rack field is the original deployed
// contract. Keep its JSON and fingerprint unchanged when rebuilding it.
function supportedSetup(sport,setup){
  if(Object.hasOwn(setup,'presentation')&&!isPrivateTable(setup.presentation))return false
  if(Object.hasOwn(setup,'targetWins')&&![1,2,3].includes(setup.targetWins))return false
  if(Object.hasOwn(setup,'snookerFramePolicy')&&(sport!=='snooker'||setup.snookerFramePolicy!==INDIVIDUAL_FRAME))return false
  if(Object.hasOwn(setup,'poolCalls')&&(setup.poolCalls!=='black'||sport!=='pool'))return false
  return !Object.hasOwn(setup,'poolRackProfile') ||
    (sport==='pool' && [POOL_RACK_CURRENT,POOL_RACK_LEGACY].includes(setup.poolRackProfile))
}
export function configFor(sport,seed=randomBytes(4).readUInt32LE(),format='singles',observer='disabled',setup=sport==='pool'?{poolRackProfile:POOL_RACK_CURRENT}:{snookerFramePolicy:INDIVIDUAL_FRAME}){
  ensure(supportedSetup(sport,setup),'UNSUPPORTED_RACK_PROFILE')
  const pool=sport==='pool',doubles=format==='doubles'
  const snookerId='rookie-snooker-'+(doubles?'doubles':'club')+(setup.snookerFramePolicy?'-v2':'-v1')
  return {configVersion:1,sport:pool?'pool-8':'snooker',format,rulesProfileId:pool?(setup.poolCalls==='black'?(doubles?'rookie-club-eight-doubles-v1':'rookie-club-eight-v1'):(doubles?'rookie-pool-scotch-v1':'rookie-pool-8-v1')):snookerId,
    ...(setup.snookerFramePolicy?{snookerFramePolicy:setup.snookerFramePolicy}:{}),
    ...(setup.poolCalls==='black'?{poolCalls:'black'}:{}),
    rulesSourceEdition:pool?(setup.poolCalls==='black'?'ROOKIE club eight-ball v1, call the eight only':'WPA 2026-10-21, ROOKIE grounded digital restrictions'):'WPBSA 2024-09, objective fouls only',
    tableProfileId:TABLES[sport].id,physicsModuleHash:PHYSICS_HASH,physicsProfileHash:PROFILE_HASHES[sport],tableGeometryHash:GEOMETRY_HASHES[sport],
    shotCapability:'grounded-training-v1',assistance:'casual-short',teamPolicy:doubles?(pool?'scotch-alternate-shot-v1':'snooker-alternate-visit-v1'):'singles',...(doubles?{teamConcessionPolicy:'unanimous'}:{}),ranked:false,targetWins:setup.targetWins??1,turnSeconds:0,...(setup.presentation?{presentation:{...setup.presentation}}:{}),
    observerPolicy:{access:observer==='disabled'?'disabled':'private',delaySeconds:observer==='delayed'?45:0,initialCapacity:observer==='disabled'?0:20},rackSeed:seed,...(pool&&Object.hasOwn(setup,'poolRackProfile')?{poolRackProfile:setup.poolRackProfile}:{}),...(pool?{}:{snookerMissPolicy:'practice-objective-only'})}
}
export function expectedFingerprint(room){
  const cfg=room.matchConfig
  if(!supportedSetup(room.sport,cfg))return null
  if(room.rulesState && room.rulesState.snookerFramePolicy!==cfg.snookerFramePolicy)return null
  const access=cfg.observerPolicy.access==='disabled'?'disabled':cfg.observerPolicy.delaySeconds?'delayed':'live'
  const base=configFor(room.sport,cfg.rackSeed,cfg.format,access,cfg)
  if(cfg.physicsModuleHash===LEGACY_GROUNDED_HASH)base.physicsModuleHash=LEGACY_GROUNDED_HASH
  const expected=room.competition&&cfg.eventPreset===eventPreset?reviewedConfig(base,cfg.releaseSha256):base
  return stable(expected)===stable(cfg)?fingerprints(expected):null
}
export function layout(sport,seed,frame,poolRackProfile=POOL_RACK_LEGACY){
  if(sport==='pool')ensure(supportedSetup(sport,{poolRackProfile}),'UNSUPPORTED_RACK_PROFILE')
  const balls=createLayout(sport,'rack',poolRackProfile)
  return sport==='pool'?arrangePoolNumbers(balls,seed,frame):balls
}
export function freshState(id,sport,format='singles',observer='disabled',setup){
  const config=configFor(sport,undefined,format,observer,setup),rules=createPlayingMatch(sport,format==='doubles',config.poolCalls==='black',config.snookerFramePolicy===INDIVIDUAL_FRAME)
  const side=config.rackSeed&1?'A':'B';rules.openingSide=side;setSeat(rules,rules.nextSeats[side])
  return {matchId:id,sport,privateDrawKey:secret(),matchConfig:config,configFingerprint:fingerprints(config),rulesHash:hashFor(config),revision:0,turnId:randomUUID(),authoritativePhase:'LOBBY',
    rulesState:rules,broadcast:startBroadcastSeries(rules),balls:layout(sport,config.rackSeed,1,config.poolRackProfile),roster:Object.fromEntries(rules.ring.map(seat=>[seat,{joined:seat==='A1',ready:false,rematch:false,concede:false}])),
    currentShotId:null,lastShotId:null,playbackStartAt:null,settleNotBefore:null,recoveryReason:null,declaration:{}}
}
export const phaseOf=m=>m.winner?'FINISHED':m.pending.length?'DECISION':'AIMING'
export function projectBoard(room,rules,balls,action='ruling'){
  let final=rules.resetLayout?layout(room.sport,room.matchConfig.rackSeed,rules.frame,room.matchConfig.poolRackProfile):rules.restoreLayout??balls
  if(rules.respots.length)final=respotBalls(room.sport,final,rules.respots)
  let drawReceipt=null
  if(rules.reasons.includes('RESPOTTED_BLACK_DRAW')&&rules.pending.length){
    // The same accepted shot must produce the same draw after a worker or process restart.
    // Legacy rooms predate the private key and derive their stable seed from the room identity.
    const label=[room.matchId,rules.frame,room.currentShotId,rules.revision].join('|')
    const digest=createHmac('sha256',room.privateDrawKey??sha(room.matchId+'|'+room.matchConfig.rackSeed)).update(label).digest()
    const side=digest[0]&1?'A':'B';setSeat(rules,rules.ring.find(s=>s[0]===side))
    drawReceipt={kind:'respotted-black-v1',side,shotId:room.currentShotId,frame:rules.frame,digest:digest.toString('hex')}
  }
  return {rulesState:rules,broadcast:advanceBroadcast(room.rulesState,rules,room.broadcast,room.declaration,action),drawReceipt,balls:final,authoritativePhase:phaseOf(rules),declaration:{},turnId:randomUUID()}
}
function declaration(room,w){
  ensure(w&&typeof w==='object','INVALID_DECLARATION')
  const required=w.kind==='pool-call'?['kind','ballId','pocketId']:['snooker-colour','snooker-free-ball'].includes(w.kind)?['kind','ballId']:['kind']
  ensure(shape(w,required,['pool-call','pool-safety'].includes(w.kind)?['temporaryClaim']:w.kind==='snooker-free-ball'?['nomination']:[])&&['none','pool-call','pool-safety','snooker-colour','snooker-free-ball'].includes(w.kind),'INVALID_DECLARATION')
  if(w.temporaryClaim!==undefined)ensure(['solids','stripes'].includes(w.temporaryClaim),'INVALID_DECLARATION')
  if(w.nomination!==undefined)ensure(Number.isInteger(w.nomination)&&w.nomination>=16&&w.nomination<=21&&room.rulesState.ballOn==='colour','INVALID_DECLARATION')
  if(w.kind!=='none')ensure(room.sport==='pool'?w.kind.startsWith('pool-'):w.kind.startsWith('snooker-'),'INVALID_DECLARATION')
  if(required.includes('ballId'))ensure(Number.isInteger(w.ballId)&&w.ballId>=1&&w.ballId<=(room.sport==='pool'?15:21),'INVALID_DECLARATION')
  if(w.kind==='pool-call')ensure(TABLES.pool.pockets.some(p=>p.id===w.pocketId),'INVALID_DECLARATION')
  if(room.sport==='pool'&&room.rulesState.isBreak)ensure(w.kind==='none','INVALID_DECLARATION')
  if(w.kind==='snooker-colour')ensure(room.rulesState.ballOn==='colour','INVALID_DECLARATION')
  return ruleDeclaration(w)
}
const envelope=['protocolVersion','type','matchId','commandId','expectedRevision','turnId','configFingerprint']
const extensions={
  'room.ready':[],'cue.place':['x','y'],'shot.declare':['declaration'],'shot.commit':['shot'],'decision.choose':['choice'],
  'match.concede':['scope','confirmed'],'match.claim_frame':[],'match.rematch_vote':[]}
export function validateEnvelope(c){
  ensure(Object.hasOwn(extensions,c.type)&&shape(c,[...envelope,...extensions[c.type]],c.type==='shot.declare'?['temporaryClaim']:[]),'INVALID_SCHEMA')
  ensure(c.protocolVersion===1&&uuid(c.matchId)&&identifier(c.commandId)&&Number.isSafeInteger(c.expectedRevision)&&c.expectedRevision>=0&&uuid(c.turnId)&&typeof c.configFingerprint==='string'&&/^[0-9a-f]{64}$/.test(c.configFingerprint),'INVALID_SCHEMA')
}
export function transition(r,seat,c,bothConnected){
  ensure(!r.reviewHold,'EVENT_HELD')
  // A seat's vote commutes with other seats' votes in this exact lobby/result window.
  // Older windows and every positional or shot command keep strict revision validation.
  const voting=(c.type==='room.ready'&&r.authoritativePhase==='LOBBY')||(c.type==='match.rematch_vote'&&r.authoritativePhase==='FINISHED')
  const sameWindow=voting&&Number.isInteger(r.voteWindowRevision)&&c.expectedRevision>=r.voteWindowRevision&&c.expectedRevision<=r.revision
  ensure(c.expectedRevision===r.revision||sameWindow,'STALE_REVISION')
  ensure(c.configFingerprint===r.configFingerprint,'CONFIG_MISMATCH')
  ensure(c.turnId===r.turnId,'STALE_TURN')
  const phase=r.authoritativePhase,m=r.rulesState
  if(c.type==='room.ready'){
    ensure(phase==='LOBBY','WRONG_PHASE');r.roster[seat].ready=true
    if(Object.values(r.roster).every(s=>s.joined&&s.ready))r.authoritativePhase='AIMING'
    return
  }
  if(c.type==='match.rematch_vote'){
    ensure(!r.competition,'WRONG_PHASE')
    ensure(phase==='FINISHED','WRONG_PHASE');r.roster[seat].rematch=true
    if(Object.values(r.roster).every(s=>s.rematch)){
      Object.values(r.roster).forEach(s=>{s.rematch=false;s.concede=false;delete s.concedeScope})
      const finishedSeries=seriesFinished(m,r.broadcast,r.matchConfig.targetWins)
      const next=projectBoard(r,nextPlayingFrame(m),r.balls)
      if(finishedSeries)next.broadcast=startBroadcastSeries(next.rulesState,next.broadcast)
      Object.assign(r,next,{lastShotId:null})
    }return
  }
  ensure(bothConnected,'WAITING_FOR_RECONNECT')
  ensure(phase==='AIMING'||phase==='DECISION','WRONG_PHASE')
  if(c.type==='match.concede'){
    ensure(c.confirmed===true&&['frame','match'].includes(c.scope),'INVALID_SCHEMA')
    r.roster[seat].concede=true
    const team=Object.entries(r.roster).filter(([s])=>s[0]===seat[0]).map(([,v])=>v)
    if(r.matchConfig.targetWins>1)r.roster[seat].concedeScope=c.scope
    if(!team.every(v=>v.concede))return
    const whole=r.matchConfig.targetWins>1&&team.every(v=>v.concedeScope==='match')
    Object.assign(r,projectBoard(r,{...m,revision:m.revision+1,winner:seat[0]==='A'?'B':'A',pending:[],restoreLayout:undefined,resetLayout:false,respots:[],reasons:whole?['MATCH_CONCEDED','CONCEDED']:['CONCEDED']},r.balls));return
  }
  ensure(m.active===seat,'NOT_STRIKER')
  Object.values(r.roster).forEach(s=>{s.concede=false;delete s.concedeScope})
  if(c.type==='decision.choose'){
    ensure(phase==='DECISION'&&m.pending.includes(c.choice),'INVALID_DECISION')
    Object.assign(r,projectBoard(r,clubDecision(m,c.choice),r.balls));return
  }
  ensure(phase==='AIMING','WRONG_PHASE')
  if(c.type==='match.claim_frame'){
    ensure(canClaimFrame(m),'INVALID_DECISION')
    Object.assign(r,projectBoard(r,claimFrame(m),r.balls));return
  }
  if(c.type==='cue.place'){
    ensure(m.inHand&&canPlace(r.sport,r.balls,{x:c.x,y:c.y},m.inHand),'ILLEGAL_PLACEMENT')
    r.balls=r.balls.map(b=>b.id===0?ballOnCloth(r.sport,b,c):b);return
  }
  if(c.type==='shot.declare'){
    const d=declaration(r,c.declaration)
    if(c.temporaryClaim!==undefined){ensure(r.sport==='pool'&&['solids','stripes'].includes(c.temporaryClaim)&&(!d.temporaryClaim||d.temporaryClaim===c.temporaryClaim),'INVALID_DECLARATION');d.temporaryClaim=c.temporaryClaim}
    const err=checkStroke(m,r.balls,d);ensure(!err||err==='INVALID_PLACEMENT','INVALID_DECLARATION')
    r.declaration=d;return
  }
  const shot=c.shot
  ensure(shape(shot,['aimRadians','cueSpeedMps','tipSide','tipTop','elevationRadians','declaration']),'INVALID_SCHEMA')
  ensure([shot.aimRadians,shot.cueSpeedMps,shot.tipSide,shot.tipTop,shot.elevationRadians].every(Number.isFinite),'NON_FINITE')
  ensure(shot.elevationRadians===0,'UNSUPPORTED_SHOT')
  ensure(Math.hypot(shot.tipSide,shot.tipTop)<=.820001,'INVALID_TIP_OFFSET')
  ensure(Math.abs(shot.aimRadians)<=Math.PI&&shot.cueSpeedMps>0&&shot.cueSpeedMps<=MAX_CUE_SPEED,'UNSUPPORTED_SHOT')
  const d=declaration(r,shot.declaration)
  if(r.declaration.temporaryClaim&&!d.temporaryClaim)d.temporaryClaim=r.declaration.temporaryClaim
  if(Object.keys(r.declaration).length)ensure(stable(d)===stable(r.declaration),'INVALID_DECLARATION')
  const err=checkStroke(m,r.balls,d);ensure(!err,err==='INVALID_PLACEMENT'?'ILLEGAL_PLACEMENT':'INVALID_DECLARATION')
  const input={sport:r.sport,balls:r.balls,physicsHash:r.matchConfig.physicsModuleHash,shot:{aimRadians:shot.aimRadians,cueSpeedMps:shot.cueSpeedMps,tipSide:shot.tipSide,tipTop:shot.tipTop},rules:m,declaration:d}
  try{physical(input)}catch{reject('UNSUPPORTED_SHOT')}
  r.authoritativePhase='SIMULATING';r.currentShotId=c.commandId;r.declaration=d
  return input
}
const compress=promisify(gzip)
export async function packageShot(r,input,trace){
  const rules=adjudicateStroke(input.rules,trace,input.declaration)
  const next=projectBoard(r,rules,trace.settled,'stroke')
  const wire={traceVersion:1,trace:{...trace,frames:trace.frames.map(f=>({id:f.id,data:Buffer.from(f.data.buffer,f.data.byteOffset,f.data.byteLength).toString('base64')}))}}
  const bytes=await compress(stable(wire),{level:2})
  ensure(bytes.length<14*1024*1024,'TRACE_TOO_LARGE')
  return {next,bytes,hash:sha(bytes),duration:trace.duration}
}
