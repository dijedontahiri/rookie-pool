import {randomUUID} from 'node:crypto'
import {ensure,hashMatches,secret,sha,uuid} from './match.mjs'
import {restorePlacedBalls} from '../../packages/domain/index.ts'

/** Persist an observer-only projection. A delayed full trace becomes eligible only
 * after its last sample has passed the policy horizon. Score follows its playback. */
export async function stageObservation(c,r,kind){
  const policy=r.matchConfig.observerPolicy;if(policy.access==='disabled')return
  const delay=policy.delaySeconds*1000,now=Date.now()
  r.observerShift??=delay
  let release=Math.max(now+r.observerShift,r.observerRelease??0)
  if(kind==='shot.scheduled'){
    if(delay){
      // A complete trace can be downloaded once its last sample has crossed the horizon.
      // Leave the same preparation window as the seats for decoding, cue approach and sound.
      const prepareMs=Math.min(2200,Math.max(180,r.playbackStartAt-now))
      const eligible=Math.max(release,r.settleNotBefore+delay)
      r.observerStart=Math.max(eligible+prepareMs,r.playbackStartAt+r.observerShift)
      release=r.observerStart-prepareMs
    }else{r.observerStart=r.playbackStartAt;release=now}
    r.observerShift=r.observerStart-r.playbackStartAt
    r.observerEnd=r.observerStart+(r.settleNotBefore-r.playbackStartAt)
  }else if(kind==='shot.settled')release=Math.max(release,r.observerEnd??0)
  r.observerRelease=release
  const playing=r.authoritativePhase==='PLAYBACK'
  const {replacement,restoreLayout,...rules}=r.rulesState
  const proj={type:'snapshot',matchId:r.matchId,sport:r.sport,revision:r.revision,eventSequence:r.revision,turnId:r.turnId,
    observer:true,delaySeconds:policy.delaySeconds,authoritativePhase:r.authoritativePhase,configFingerprint:r.configFingerprint,
    matchConfig:r.matchConfig,rulesState:rules,broadcast:r.broadcast,drawReceipt:r.drawReceipt??null,balls:r.balls,allowedActions:[],declaration:{},
    seats:Object.entries(r.roster).map(([seat,v])=>({seat,...v,connected:null})),
    currentShotId:playing?r.currentShotId:null,lastShotId:r.lastShotId,playbackStartAt:playing?r.observerStart:null,
    settleNotBefore:playing?r.observerEnd:null,recoveryReason:r.recoveryReason}
  await c.query('INSERT INTO rookie_private.observer_history(room_id,seq,release_at,snapshot) VALUES($1,$2,$3,$4)',[r.matchId,r.revision,release,proj])
}
export class Observers{
  sockets=new Map();timers=new Map()
  constructor(owner){this.owner=owner}
  async enroll(id,watchToken){
    const token=secret(),observerId=randomUUID()
    await this.owner.db.transaction(async c=>{
      const r=await this.owner.room(c,id,true)
      const {rows}=await c.query('SELECT watch_hash FROM rookie_private.rooms WHERE id=$1',[id])
      ensure(r.matchConfig.observerPolicy.access==='private'&&hashMatches(watchToken,rows[0].watch_hash),'ACCESS_DENIED')
      await c.query('DELETE FROM rookie_private.observers WHERE room_id=$1 AND expires_at<=now()',[id])
      const count=await c.query('SELECT count(*) n FROM rookie_private.observers WHERE room_id=$1',[id])
      ensure(Number(count.rows[0].n)<r.matchConfig.observerPolicy.initialCapacity,'OBSERVER_CAPACITY')
      await c.query("INSERT INTO rookie_private.observers(id,room_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '24 hours')",[observerId,id,sha(token)])
    })
    return {matchId:id,role:'spectator',reconnectToken:token}
  }
  async bind(ws,id,token){
    const next=secret()
    const {a,delay,opensAt}=await this.owner.db.transaction(async c=>{
      const {rows}=await c.query(`SELECT id,generation,previous_hash,previous_until FROM rookie_private.observers
        WHERE room_id=$1 AND expires_at>now() AND (token_hash=$2 OR previous_hash=$2 AND previous_until>now()) FOR UPDATE`,[id,sha(token)])
      const row=rows[0];ensure(row,'ACCESS_DENIED')
      const until=hashMatches(token,row.previous_hash)?row.previous_until:new Date(Date.now()+90_000)
      const gen=row.generation+1
      await c.query("UPDATE rookie_private.observers SET token_hash=$2,generation=$3,previous_hash=$4,previous_until=$5,expires_at=now()+interval '24 hours' WHERE id=$1",[row.id,sha(next),gen,sha(token),until])
      const r=await this.owner.room(c,id)
      const opening=await c.query('SELECT release_at FROM rookie_private.observer_history WHERE room_id=$1 ORDER BY seq LIMIT 1',[id])
      return {a:{id,role:'spectator',observerId:row.id,seat:null,generation:gen},delay:r.matchConfig.observerPolicy.delaySeconds,
        opensAt:opening.rows.length?Number(opening.rows[0].release_at):null}
    })
    const previous=this.sockets.get(a.observerId);ws.actor=a;this.sockets.set(a.observerId,ws)
    if(previous&&previous!==ws)previous.close(4001,'Observer resumed')
    this.owner.send(ws,{type:'session.bound',matchId:id,role:'spectator',seat:null,reconnectToken:next,generation:a.generation,delaySeconds:delay,opensAt})
    ws.lastSeen=-1;await this.deliver(ws,Date.now(),true);await this.plan(id)
  }
  async confirm(ws){await this.owner.db.pool.query('UPDATE rookie_private.observers SET previous_hash=NULL,previous_until=NULL WHERE id=$1 AND generation=$2',[ws.actor.observerId,ws.actor.generation])}
  lost(ws){
    if(this.sockets.get(ws.actor.observerId)===ws)this.sockets.delete(ws.actor.observerId)
    if(!this.forRoom(ws.actor.id).length){clearTimeout(this.timers.get(ws.actor.id));this.timers.delete(ws.actor.id)}
  }
  forRoom(id){return [...this.sockets.values()].filter(ws=>ws.actor.id===id&&!ws.seeking&&ws.readyState===1)}
  async value(id,at){
    ensure(Number.isSafeInteger(at)&&at>=0&&at<=Date.now(),'OBSERVATION_NOT_RELEASED')
    const {rows}=await this.owner.db.pool.query('SELECT snapshot FROM rookie_private.observer_history WHERE room_id=$1 AND release_at<=$2 ORDER BY seq DESC LIMIT 1',[id,at])
    const snapshot=rows[0]?.snapshot
    if(!snapshot)return {type:'observer.wait',matchId:id}
    return {...snapshot,balls:restorePlacedBalls(snapshot.sport,snapshot.balls)}
  }
  async viaHttp(id,token,at){
    ensure(uuid(id)&&typeof token==='string'&&token.length<=128,'ACCESS_DENIED')
    const {rowCount}=await this.owner.db.pool.query('SELECT id FROM rookie_private.observers WHERE room_id=$1 AND token_hash=$2 AND expires_at>now()',[id,sha(token)])
    ensure(rowCount,'ACCESS_DENIED');return this.value(id,at)
  }
  async deliver(ws,at,force=false){
    const selection=ws.selection
    const id=ws.actor.id,s=await this.value(id,at)
    if(selection!==ws.selection)return
    if(s.type==='observer.wait'){if(force)this.owner.send(ws,s);return}
    if(!force&&ws.lastSeen>=s.revision)return
    if(!ws.broadcastFrom&&s.authoritativePhase!=='LOBBY'){
      const first=await this.owner.db.pool.query("SELECT release_at FROM rookie_private.observer_history WHERE room_id=$1 AND release_at<=$2 AND snapshot->>'authoritativePhase'<>'LOBBY' ORDER BY seq LIMIT 1",[id,at])
      if(selection!==ws.selection)return
      if(first.rows.length)ws.broadcastFrom=Number(first.rows[0].release_at)
    }
    if(!force&&ws.lastSeen>=s.revision)return
    ws.lastSeen=s.revision
    this.owner.send(ws,{...s,broadcastFrom:ws.broadcastFrom??null,watchAt:ws.seeking?at:null,playbackOffset:s.playbackStartAt?Math.max(0,at-s.playbackStartAt):0})
    if(s.authoritativePhase==='PLAYBACK'&&s.currentShotId){
      const ready=await this.owner.readyInfo(id,s.currentShotId)
      if(ready&&selection===ws.selection&&ws.lastSeen===s.revision)this.owner.send(ws,{...ready,observer:true,delaySeconds:s.delaySeconds,playbackStartAt:s.playbackStartAt,settleNotBefore:s.settleNotBefore})
    }
  }
  async plan(id){
    clearTimeout(this.timers.get(id));this.timers.delete(id)
    if(!this.forRoom(id).length||this.owner.closed)return
    const {rows}=await this.owner.db.pool.query('SELECT min(release_at) AS at FROM rookie_private.observer_history WHERE room_id=$1 AND release_at>$2',[id,Date.now()])
    if(rows[0]?.at){
      const timer=setTimeout(()=>{this.timers.delete(id);void this.notify(id).catch(()=>{})},Math.max(1,Number(rows[0].at)-Date.now()+1))
      this.timers.set(id,timer)
    }
  }
  async notify(id){
    const listeners=this.forRoom(id);if(!listeners.length)return
    const now=Date.now();await Promise.all(listeners.map(ws=>this.deliver(ws,now)));await this.plan(id)
  }
  async seek(ws,at){
    if(at!==null)ensure(Number.isSafeInteger(at)&&at>=0&&at<=Date.now(),'OBSERVATION_NOT_RELEASED')
    ws.selection=(ws.selection??0)+1;ws.seeking=at!==null
    await this.deliver(ws,at??Date.now(),true)
    await this.plan(ws.actor.id)
  }
  close(){for(const t of this.timers.values())clearTimeout(t);for(const ws of this.sockets.values())ws.close(1001,'Authority restarting')}
}
