import {createHmac,randomUUID} from 'node:crypto'
import {configFor,ensure,shape,freshState,hashMatches,identifier,packageShot,secret,sha,stable,transition,uuid,validateEnvelope,expectedFingerprint} from './match.mjs'
import {namedPlayer} from '../../packages/club/career.ts'
import {ShotWorkers} from './workers.mjs'
import {Observers,stageObservation} from './observers.mjs'
import {INLINE_TRACE_BYTES, INLINE_TRACE_PROTOCOL} from '../../packages/protocol/index.ts'
import {POOL_RACK_CURRENT,restorePlacedBalls} from '../../packages/domain/index.ts'
import {isPrivateTable} from '../../packages/domain/private-table.ts'
import {INDIVIDUAL_FRAME,canClaimFrame} from '../../packages/rules/snooker-frame.ts'

function tableIdentity(value){
  if(value===undefined)return
  ensure(shape(value,['name','country'])&&typeof value.name==='string'&&value.name.length<=64&&typeof value.country==='string','INVALID_SCHEMA')
  try{return namedPlayer(value.name,value.country)}catch{ensure(false,'INVALID_SCHEMA')}
}

export class Authority{
  connections=new Map();timers=new Map();running=new Set();closed=false
  constructor(db,{workerCount=2,queueLimit=4,leadMs=220}={}){
    this.db=db;this.observers=new Observers(this);this.workers=new ShotWorkers(workerCount,queueLimit);this.leadMs=leadMs
  }
  key(id,seat){return id+'|'+seat}
  async room(c,id,lock=false){
    ensure(uuid(id),'ACCESS_DENIED')
    const {rows}=await c.query('SELECT state FROM rookie_private.rooms WHERE id=$1'+(lock?' FOR UPDATE':''),[id])
    ensure(rows[0],'ACCESS_DENIED')
    const room=rows[0].state
    room.balls=restorePlacedBalls(room.sport,room.balls)
    return room
  }
  async change(c,r,kind,detail={}){
    r.revision++
    if(r.votePhase!==r.authoritativePhase){
      r.votePhase=r.authoritativePhase;r.voteWindowRevision=r.revision
    }
    if(r.authoritativePhase==='FINISHED'&&r.rulesState.winner){
      await c.query(`INSERT INTO rookie_private.friend_results(room,frame,sport,winner,loser)
        SELECT room,$2,$3,CASE WHEN $4='A' THEN a ELSE b END,CASE WHEN $4='A' THEN b ELSE a END
        FROM rookie_private.friend_tables WHERE room=$1 ON CONFLICT DO NOTHING`,[r.matchId,r.rulesState.frame,r.rulesState.sport,r.rulesState.winner])
    }
    await stageObservation(c,r,kind)
    await c.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1',[r.matchId,r])
    await c.query('INSERT INTO rookie_private.events(room_id,seq,kind,detail) VALUES ($1,$2,$3,$4)',[r.matchId,r.revision,kind,detail])
  }
  async allocate(sport,format,observer,identity,poolCalls,opponent,onAllocated,initialSeatToken,options={}){
    const player=tableIdentity(identity)
    ensure(sport==='pool'||sport==='snooker','INVALID_SCHEMA')
    ensure(poolCalls===undefined||sport==='pool'&&poolCalls==='black','INVALID_SCHEMA')
    ensure(['doubles','singles'].includes(format)&&['disabled','live','delayed'].includes(observer),'INVALID_SCHEMA')
    ensure(options.presentation===undefined||isPrivateTable(options.presentation),'INVALID_SCHEMA')
    ensure(options.targetWins===undefined||[1,2,3].includes(options.targetWins),'INVALID_SCHEMA')
    const setup={...(sport==='pool'?{poolRackProfile:POOL_RACK_CURRENT}:{snookerFramePolicy:INDIVIDUAL_FRAME}),
      ...(poolCalls?{poolCalls}:{}),...(options.presentation?{presentation:options.presentation}:{}),
      ...(options.targetWins?{targetWins:options.targetWins}:{})}
    const matchId=randomUUID(),inviteToken=secret(),seatToken=seat=>initialSeatToken?initialSeatToken(matchId,seat):secret(),reconnectToken=seatToken('A1'),watchToken=observer==='disabled'?null:secret(),r=freshState(matchId,sport,format,observer,setup)
    if(player)r.roster.A1.player=player
    const second=opponent?{matchId,seat:'B1',reconnectToken:seatToken('B1')}:null
    if(second){
      r.roster.B1.joined=true
      const guest=tableIdentity(opponent.player)
      if(guest)r.roster.B1.player=guest
    }
    await this.db.transaction(async c=>{
      await c.query('INSERT INTO rookie_private.rooms(id,invite_hash,state,watch_hash) VALUES ($1,$2,$3,$4)',[matchId,sha(inviteToken),r,watchToken?sha(watchToken):null])
      await this.newSeat(c,matchId,'A1',reconnectToken);await this.change(c,r,'room.created',{sport})
      if(onAllocated)await onAllocated(c,r)
      if(second){await this.newSeat(c,matchId,'B1',second.reconnectToken);await this.change(c,r,'room.joined',{seat:'B1'})}
    })
    return [{matchId,seat:'A1',...(!second?{inviteToken}:{}),reconnectToken,...(watchToken?{watchToken}:{})},second]
  }
  async create(sport,format='singles',observer='disabled',identity,poolCalls,options={}){
    return (await this.allocate(sport,format,observer,identity,poolCalls,undefined,undefined,undefined,options))[0]
  }
  async quickPair(sport,first,second){
    return this.allocate(sport,'singles','disabled',first,sport==='pool'?'black':undefined,{player:second})
  }
  async newSeat(c,id,seat,token){await c.query("INSERT INTO rookie_private.seats(room_id,seat,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '24 hours')",[id,seat,sha(token)])}
  async join(id,token,requested,identity){
    const player=tableIdentity(identity)
    const fresh=secret();let seat
    await this.db.transaction(async c=>{
      const room=await this.room(c,id,true)
      const {rows}=await c.query('SELECT invite_hash FROM rookie_private.rooms WHERE id=$1',[id])
      if(room.competition){
        ensure(!room.reviewHold,'EVENT_HELD')
        const granted=Object.keys(room.eventInvites??{}).find(s=>hashMatches(token,room.eventInvites[s]))
        ensure(granted&&(!requested||requested===granted),'ACCESS_DENIED');requested=granted
      }else ensure(hashMatches(token,rows[0].invite_hash),'ACCESS_DENIED')
      ensure(room.authoritativePhase==='LOBBY','ROOM_FULL')
      seat=requested??['B1','A2','B2'].find(s=>room.roster[s]&&!room.roster[s].joined)
      ensure(seat&&Object.hasOwn(room.roster,seat)&&!room.roster[seat].joined,'ROOM_FULL')
      await this.newSeat(c,id,seat,fresh);room.roster[seat].joined=true
      if(player&&!room.competition)room.roster[seat].player=player
      await this.change(c,room,'room.joined',{seat})
    })
    await this.broadcast(id);return {matchId:id,seat,reconnectToken:fresh}
  }
  probeTransport(ws){
    if(ws.readyState!==1)return
    if(ws.probeStarted!==undefined&&performance.now()-ws.probeStarted<4000)return
    ws.probeStarted=performance.now();ws.probeNonce=randomUUID()
    ws.ping(ws.probeNonce)
  }
  playbackLead(room){
    // A new origin/path may pay for the ready frame, an HTTP preflight and the
    // authenticated trace GET. The authority measures each player's transport.
    let maxRtt=0
    for(const seat of Object.keys(room.roster)){
      const ws=this.connections.get(this.key(room.matchId,seat))
      maxRtt=Math.max(maxRtt,ws?.recentRttMs??0)
    }
    // Reserve main-thread time to verify/decode the trace and enqueue the cue on the
    // audio thread before the final approach. A 95 ms reserve left 9 ms of slack
    // before a measured 120 ms rendering stall on a 120 ms round-trip connection.
    const clientPreparationMs=180
    return Math.max(this.leadMs,Math.min(2200,Math.ceil(clientPreparationMs+2.75*maxRtt)))
  }
  async bind(ws,id,token){
    ensure(uuid(id)&&typeof token==='string'&&token.length>=32&&token.length<=128,'ACCESS_DENIED')
    const reconnectToken=secret()
    const actor=await this.db.transaction(async c=>{
      const {rows}=await c.query(`SELECT seat,generation,previous_hash,previous_until FROM rookie_private.seats
        WHERE room_id=$1 AND expires_at>now() AND (token_hash=$2 OR previous_hash=$2 AND previous_until>now()) FOR UPDATE`,[id,sha(token)])
      const row=rows[0];if(!row)return null
      const gen=row.generation+1
      const until=hashMatches(token,row.previous_hash)?new Date(row.previous_until):new Date(Date.now()+90_000)
      await c.query("UPDATE rookie_private.seats SET token_hash=$3,generation=$4,previous_hash=$5,previous_until=$6,expires_at=now()+interval '24 hours' WHERE room_id=$1 AND seat=$2",
        [id,row.seat,sha(reconnectToken),gen,sha(token),until])
      return {role:'player',id,seat:row.seat,generation:gen}
    })
    if(!actor){await this.observers.bind(ws,id,token);return}
    const key=this.key(id,actor.seat),old=this.connections.get(key)
    ws.actor=actor;this.connections.set(key,ws)
    ws.on('pong',bytes=>{
      if(ws.probeStarted===undefined||bytes.toString()!==ws.probeNonce)return
      const elapsed=Math.max(0,performance.now()-ws.probeStarted)
      ws.recentRttMs=Math.min(1000,elapsed);ws.probeStarted=undefined
    })
    this.probeTransport(ws)
    if(old&&old!==ws)old.close(4001,'Seat resumed')
    this.send(ws,{type:'session.bound',matchId:id,role:'player',seat:actor.seat,reconnectToken,generation:actor.generation,cuePreview:true})
    await this.broadcast(id)
  }
  async confirm(ws){const a=ws.actor;await this.db.pool.query('UPDATE rookie_private.seats SET previous_hash=NULL,previous_until=NULL WHERE room_id=$1 AND seat=$2 AND generation=$3',[a.id,a.seat,a.generation])}
  async lost(ws){
    const a=ws.actor;if(!a)return
    if(a.role==='spectator'){this.observers.lost(ws);return}
    if(this.connections.get(this.key(a.id,a.seat))!==ws)return
    this.connections.delete(this.key(a.id,a.seat));if(!this.closed)await this.broadcast(a.id)
  }
  send(ws,event){if(ws.readyState!==1)return;if(ws.bufferedAmount>1024*1024){ws.close(4008,'Playback buffer exceeded');return}
    ws.send(JSON.stringify({...event,serverTime:Date.now()}))}
  showCue(ws,cmd){
    const turn=ws.cueTurn,at=performance.now()
    if(!turn?.sender||turn.id!==cmd.turnId||turn.revision!==cmd.revision||at-(ws.lastCueAt??-Infinity)<350)return
    ws.lastCueAt=at
    // This volatile, cosmetic bearing goes only to bound players in this turn.
    // Observers receive their scheduled shot timeline through the normal release mechanism.
    for(const seat of ['A1','B1','A2','B2']){
      const peer=this.connections.get(this.key(ws.actor.id,seat))
      if(peer&&peer!==ws&&peer.cueTurn?.id===turn.id&&peer.cueTurn?.revision===turn.revision&&peer.bufferedAmount<8192)
        this.send(peer,{type:'cue.preview',matchId:ws.actor.id,seat:ws.actor.seat,turnId:turn.id,revision:turn.revision,angle:cmd.angle})
    }
  }
  snapshot(r,seat){
    const seats=Object.entries(r.roster).map(([seat,v])=>({seat,...v,connected:this.connections.has(this.key(r.matchId,seat))}))
    const phase=r.authoritativePhase,both=seats.every(s=>s.connected)
    const actions=[]
    if(phase==='LOBBY')actions.push('room.ready')
    if(phase==='FINISHED'&&!r.competition)actions.push('match.rematch_vote')
    if(both&&['AIMING','DECISION'].includes(phase)){
      actions.push('match.concede')
      if(r.rulesState.active===seat){
        if(phase==='DECISION')actions.push('decision.choose')
        else{
          actions.push('shot.declare','shot.commit')
          if(r.rulesState.inHand)actions.push('cue.place')
          if(canClaimFrame(r.rulesState))actions.push('match.claim_frame')
        }
      }
    }
    const {roster,eventInvites,privateDrawKey,votePhase,voteWindowRevision,observerShift,observerStart,observerEnd,observerRelease,...publicState}=r
    return {...publicState,type:'snapshot',eventSequence:r.revision,seats,allowedActions:r.reviewHold?[]:actions}
  }
  async broadcast(id,event){
    if(this.closed)return
    const r=await this.room(this.db.pool,id)
    const seats=Object.keys(r.roster).map(seat=>({seat,ws:this.connections.get(this.key(id,seat))})).filter(s=>s.ws)
    const needsBytes=ws=>ws.protocol===INLINE_TRACE_PROTOCOL&&ws.inlineShotId!==r.currentShotId&&
      ws.bufferedAmount+4*Math.ceil(INLINE_TRACE_BYTES/3)+2048<=1024*1024
    const ready=r.authoritativePhase==='PLAYBACK'?await this.readyInfo(id,r.currentShotId,seats.some(s=>needsBytes(s.ws))):null
    const {traceGzip,...schedule}=ready??{}
    for(const {seat,ws} of seats){
      if(event)this.send(ws,event)
      const snap=this.snapshot(r,seat)
      ws.cueTurn=snap.authoritativePhase==='AIMING'?{id:snap.turnId,revision:snap.revision,sender:snap.allowedActions.includes('shot.commit')}:null
      this.send(ws,snap)
      if(!ready)continue
      if(traceGzip&&needsBytes(ws)){
        this.send(ws,ready);ws.inlineShotId=r.currentShotId
      }else this.send(ws,schedule)
    }
    await this.observers.notify(id)
    if(r.authoritativePhase==='FINISHED'&&this.onFriendState)await this.onFriendState(id,false)
  }
  async readyInfo(id,shot,withPlayerBytes=false){
    const {rows}=await this.db.pool.query(`SELECT trace_hash,octet_length(trace) AS size,start_at,end_at,
      CASE WHEN $3::boolean AND octet_length(trace)<=$4 THEN trace END AS packet
      FROM rookie_private.shots WHERE room_id=$1 AND id=$2 AND trace IS NOT NULL`,[id,shot,withPlayerBytes,INLINE_TRACE_BYTES])
    const x=rows[0];if(!x)return null
    return {type:'shot.ready',matchId:id,shotId:shot,traceVersion:1,traceHash:x.trace_hash,traceUrl:'/api/rooms/'+id+'/replays/'+shot,
      byteLength:x.size,chunkCount:Math.ceil(x.size/49152),playbackStartAt:Number(x.start_at),settleNotBefore:Number(x.end_at),
      ...(x.packet?{traceGzip:x.packet.toString('base64')}: {})}
  }
  async command(ws,cmd){
    const a=ws.actor;validateEnvelope(cmd);ensure(a.id===cmd.matchId,'ACCESS_DENIED')
    if(cmd.type==='room.ready'||cmd.type==='shot.commit')this.probeTransport(ws)
    const payload=sha(stable(cmd));let reservation=null
    try{
      const result=await this.db.transaction(async c=>{
        const r=await this.room(c,a.id,true)
        const gen=await c.query('SELECT generation FROM rookie_private.seats WHERE room_id=$1 AND seat=$2 FOR SHARE',[a.id,a.seat])
        ensure(gen.rows[0]?.generation===a.generation&&this.connections.get(this.key(a.id,a.seat))===ws,'SEAT_SUPERSEDED')
        const {rows}=await c.query('SELECT seat,payload_hash,ack FROM rookie_private.commands WHERE room_id=$1 AND id=$2',[a.id,cmd.commandId])
        if(rows[0]){
          ensure(rows[0].seat===a.seat&&rows[0].payload_hash===payload,'DUPLICATE_PAYLOAD_CONFLICT')
          return {ack:rows[0].ack,duplicate:true}
        }
        const input=transition(r,a.seat,cmd,Object.keys(r.roster).every(s=>this.connections.has(this.key(a.id,s))))
        if(input){
          reservation=this.workers.reserve();ensure(reservation,'BUSY')
          await c.query("INSERT INTO rookie_private.shots(room_id,id,stage,input) VALUES($1,$2,'accepted',$3)",[a.id,cmd.commandId,input])
        }
        await this.change(c,r,cmd.type,{commandId:cmd.commandId,seat:a.seat})
        const ack={type:'command.accepted',commandId:cmd.commandId,acceptedAt:Date.now(),acceptedRevision:r.revision,matchId:a.id}
        await c.query('INSERT INTO rookie_private.commands(room_id,id,seat,payload_hash,ack) VALUES($1,$2,$3,$4,$5)',[a.id,cmd.commandId,a.seat,payload,ack])
        return {ack,input,rematchStarted:cmd.type==='match.rematch_vote'&&r.authoritativePhase!=='FINISHED'}
      })
      this.send(ws,result.ack)
      if(result.input){
        const ticket=reservation;reservation=null;const job=this.compute(a.id,cmd.commandId,result.input,ticket)
        this.running.add(job);void job.finally(()=>this.running.delete(job))
      }
      await this.broadcast(a.id)
      if(result.rematchStarted)await this.onFriendState?.(a.id,true)
    }finally{reservation?.release()}
  }
  async compute(id,shot,input,ticket){
    let trace,out
    try{
      const physicsHash=input.physicsHash??(await this.persist(()=>this.room(this.db.pool,id))).matchConfig.physicsModuleHash
      trace=await ticket.run({...input,physicsHash})
    }catch{ticket.release();if(!this.closed)await this.simulationFault(id,shot);return}
    if(this.closed)return
    try{
      const r=await this.persist(()=>this.room(this.db.pool,id))
      try{out=await packageShot(r,input,trace)}catch{await this.simulationFault(id,shot);return}
      const schedule=await this.persist(()=>this.db.transaction(async c=>{
        const room=await this.room(c,id,true)
        if(room.currentShotId!==shot)return null
        if(room.authoritativePhase==='PLAYBACK')return room.settleNotBefore // A committed reply may have been lost.
        if(room.authoritativePhase!=='SIMULATING')return null
        const start=Date.now()+this.playbackLead(room),end=start+Math.ceil(out.duration*1000)
        Object.assign(room,{authoritativePhase:'PLAYBACK',playbackStartAt:start,settleNotBefore:end})
        await this.change(c,room,'shot.scheduled',{shotId:shot,playbackStartAt:start,settleNotBefore:end})
        const traceAt=room.matchConfig.observerPolicy.access==='disabled'?null:room.observerRelease
        await c.query("UPDATE rookie_private.shots SET stage='scheduled',trace=$3,trace_hash=$4,next_state=$5,start_at=$6,end_at=$7,expected_revision=$8,observer_trace_at=$9,observer_start_at=$10,observer_end_at=$11 WHERE room_id=$1 AND id=$2",
          [id,shot,out.bytes,out.hash,out.next,start,end,room.revision,traceAt,room.observerStart??null,room.observerEnd??null])
        return end
      }))
      if(schedule!==null){this.timer(id,shot,schedule);await this.broadcast(id)}
    }catch{if(!this.closed)this.persistenceFault(id)}
  }
  async persist(action){
    let last
    for(const pause of [0,150,600]){
      if(this.closed)throw Error('Authority stopped')
      if(pause)await new Promise(ok=>setTimeout(ok,pause))
      try{return await action()}catch(e){last=e}
    }
    throw last
  }
  async simulationFault(id,shot){
    try{
      await this.persist(()=>this.db.transaction(async c=>{
        const r=await this.room(c,id,true)
        if(r.currentShotId!==shot||r.authoritativePhase!=='SIMULATING')return
        r.authoritativePhase='SUSPENDED';r.recoveryReason='SIMULATION_FAILED'
        await this.change(c,r,'match.suspended',{shotId:shot,reason:r.recoveryReason})
        await c.query("UPDATE rookie_private.shots SET stage='fault' WHERE room_id=$1 AND id=$2",[id,shot])
      }))
      await this.broadcast(id,{type:'match.suspended',reason:'SIMULATION_FAILED'})
    }catch{if(!this.closed)this.persistenceFault(id)}
  }
  persistenceFault(id){for(const ws of this.connections.values())if(ws.actor.id===id)this.send(ws,{type:'match.suspended',reason:'PERSISTENCE_UNAVAILABLE'})}
  timer(id,shot,end){
    clearTimeout(this.timers.get(id));if(this.closed)return
    const t=setTimeout(()=>{this.timers.delete(id);void this.settle(id,shot).catch(()=>{
      this.persistenceFault(id);if(!this.closed)this.timer(id,shot,Date.now()+2500)
    })},Math.max(0,end-Date.now()))
    this.timers.set(id,t)
  }
  async settle(id,shot){
    const result=await this.db.transaction(async c=>{
      const r=await this.room(c,id,true)
      if(r.authoritativePhase!=='PLAYBACK'||r.currentShotId!==shot)return null
      const {rows}=await c.query('SELECT stage,next_state,end_at,expected_revision FROM rookie_private.shots WHERE room_id=$1 AND id=$2 FOR UPDATE',[id,shot])
      const x=rows[0];if(!x||x.stage!=='scheduled'||Number(x.expected_revision)!==r.revision)return null
      if(Date.now()<Number(x.end_at)){this.timer(id,shot,Number(x.end_at));return null}
      Object.assign(r,x.next_state,{currentShotId:null,lastShotId:shot,playbackStartAt:null,settleNotBefore:null})
      await this.change(c,r,'shot.settled',{shotId:shot,rulesOutcome:r.rulesState.reasons,...(r.drawReceipt?{drawReceipt:r.drawReceipt}:{})})
      await c.query("UPDATE rookie_private.shots SET stage='settled' WHERE room_id=$1 AND id=$2",[id,shot])
      return {type:'shot.settled',matchId:id,shotId:shot,newRevision:r.revision,eventSequence:r.revision,rulesOutcome:r.rulesState,
        exactFinalState:r.balls,nextDecision:r.rulesState.pending,nextDeadline:null}
    })
    if(result)await this.broadcast(id,result)
  }
  async recover(){
    // Older rooms carried their previous frame's replay into a new opening. The issued replay remains in the shot ledger.
    await this.db.pool.query(`UPDATE rookie_private.rooms r SET state=jsonb_set(r.state,'{lastShotId}','null')
      FROM rookie_private.shots s WHERE s.room_id=r.id AND s.id=r.state->>'lastShotId'
      AND s.input#>>'{rules,frame}' <> r.state#>>'{rulesState,frame}'`)
    const {rows}=await this.db.pool.query("SELECT state FROM rookie_private.rooms WHERE state->>'authoritativePhase' NOT IN ('FINISHED','SUSPENDED')")
    for(const {state:r} of rows){
      if(typeof r.configFingerprint!=='string'||expectedFingerprint(r)!==r.configFingerprint){
        await this.db.transaction(async c=>{const room=await this.room(c,r.matchId,true);room.authoritativePhase='SUSPENDED';room.recoveryReason='VERSION_UNAVAILABLE';await this.change(c,room,'match.suspended',{reason:room.recoveryReason})});continue
      }
      if(r.authoritativePhase==='PLAYBACK'){this.timer(r.matchId,r.currentShotId,r.settleNotBefore);continue}
      if(r.authoritativePhase==='SIMULATING'){
        const {rows:jobs}=await this.db.pool.query("SELECT input FROM rookie_private.shots WHERE room_id=$1 AND id=$2 AND stage='accepted'",[r.matchId,r.currentShotId])
        const ticket=this.workers.reserve()
        if(ticket&&jobs[0])await this.compute(r.matchId,r.currentShotId,jobs[0].input,ticket)
        else{ticket?.release();throw Error('Recovery ledger incomplete')}
      }
    }
  }
  async status(ws,cmd){
    ensure(identifier(cmd.commandId),'INVALID_SCHEMA')
    const a=ws.actor
    const {rows}=await this.db.pool.query('SELECT c.ack,s.stage FROM rookie_private.commands c LEFT JOIN rookie_private.shots s ON s.room_id=c.room_id AND s.id=c.id WHERE c.room_id=$1 AND c.id=$2 AND c.seat=$3',[a.id,cmd.commandId,a.seat])
    if(rows[0])this.send(ws,{...rows[0].ack,stage:rows[0].stage});else this.send(ws,{type:'command.status',commandId:cmd.commandId,status:'unknown'})
  }
  async share(ws,id){
    ensure(identifier(id),'INVALID_SCHEMA');const a=ws.actor
    const token=await this.db.transaction(async c=>{
      const r=await this.room(c,a.id,true)
      if(!r.privateDrawKey){r.privateDrawKey=secret();await c.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1',[a.id,r])}
      // Different players can share the same settled stroke without invalidating a previous link.
      const grant=createHmac('sha256',r.privateDrawKey).update('read-only-replay-v1|'+a.id+'|'+id).digest('base64url')
      const {rowCount}=await c.query("UPDATE rookie_private.shots SET stable_share_hash=$3 WHERE room_id=$1 AND id=$2 AND stage='settled'",[a.id,id,sha(grant)])
      ensure(rowCount,'REPLAY_UNAVAILABLE');return grant
    })
    this.send(ws,{type:'replay.shared',shotId:id,token,traceUrl:'/api/rooms/'+a.id+'/replays/'+id,fragment:'#replay='+id+'&room='+a.id+'&grant='+token})
  }
  async replay(id,shot,token,metadata=false){
    ensure(uuid(id)&&identifier(shot)&&typeof token==='string'&&token.length<=128,'ACCESS_DENIED')
    const select=metadata?`s.trace_hash,octet_length(s.trace) AS size,s.input->'declaration' AS declaration,
      r.state->>'sport' AS sport,r.state->'matchConfig' AS config,r.state->>'configFingerprint' AS fingerprint,
      EXISTS(SELECT 1 FROM rookie_private.observers WHERE room_id=$1 AND expires_at>now() AND token_hash=$3) AS observer`:'s.trace,s.trace_hash'
    const {rows}=await this.db.pool.query(`SELECT ${select} FROM rookie_private.shots s JOIN rookie_private.rooms r ON r.id=s.room_id
      WHERE s.room_id=$1 AND s.id=$2 AND s.trace IS NOT NULL AND
      (EXISTS(SELECT 1 FROM rookie_private.seats WHERE room_id=$1 AND expires_at>now() AND token_hash=$3) OR
      (s.stage='settled' AND (s.share_hash=$3 OR s.stable_share_hash=$3) AND (s.observer_trace_at IS NULL OR s.observer_trace_at<=$4)) OR
      (s.observer_trace_at<=$4 AND EXISTS(SELECT 1 FROM rookie_private.observers WHERE room_id=$1 AND expires_at>now() AND token_hash=$3)))`,[id,shot,sha(token),Date.now()])
    ensure(rows[0],'ACCESS_DENIED')
    if(!metadata)return rows[0]
    const x=rows[0]
    let score
    if(x.observer){
      const prior=await this.db.pool.query(`SELECT snapshot->'rulesState' AS before,snapshot->'broadcast' AS broadcast FROM rookie_private.observer_history
        WHERE room_id=$1 AND release_at<=$3 AND snapshot->>'currentShotId'=$2 AND snapshot->>'authoritativePhase'='PLAYBACK' ORDER BY seq DESC LIMIT 1`,[id,shot,Date.now()])
      score=prior.rows[0]
    }
    return {matchId:id,shotId:shot,sport:x.sport,traceVersion:1,traceHash:x.trace_hash,byteLength:x.size,...(score?{score}:{}),
      traceUrl:'/api/rooms/'+id+'/replays/'+shot,declaration:x.declaration,matchConfig:x.config,configFingerprint:x.fingerprint}
  }
  async close(){this.closed=true;this.observers.close();for(const t of this.timers.values())clearTimeout(t)
    for(const ws of this.connections.values())ws.close(1001,'Authority restarting')
    await this.workers.close();await Promise.allSettled([...this.running]);await this.db.close()}
}
