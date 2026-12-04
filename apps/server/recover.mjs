import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {connect} from './db.mjs'
import {ensure,identifier,uuid,phaseOf,expectedFingerprint} from './match.mjs'
import {stageObservation} from './observers.mjs'

/** The offline operator must hold the same exclusive PostgreSQL authority lease. */
export async function recoverShot(databaseUrl,roomId,shotId,action){
  ensure(uuid(roomId)&&identifier(shotId)&&['retry','void'].includes(action),'INVALID_SCHEMA')
  const db=await connect(databaseUrl)
  try{
    return await db.transaction(async c=>{
      const {rows}=await c.query('SELECT state FROM rookie_private.rooms WHERE id=$1 FOR UPDATE',[roomId])
      const r=rows[0]?.state
      ensure(r?.authoritativePhase==='SUSPENDED'&&r.currentShotId===shotId&&r.recoveryReason==='SIMULATION_FAILED','NO_MATCHING_FAULT')
      ensure(typeof r.configFingerprint==='string'&&r.configFingerprint===expectedFingerprint(r),'CONFIG_MISMATCH')
      const stage=action==='retry'?'accepted':'void'
      const changed=await c.query("UPDATE rookie_private.shots SET stage=$3 WHERE room_id=$1 AND id=$2 AND stage='fault' AND trace IS NULL AND next_state IS NULL",[roomId,shotId,stage])
      ensure(changed.rowCount===1,'NO_MATCHING_FAULT')
      r.recoveryReason=null;r.revision++;r.authoritativePhase=action==='retry'?'SIMULATING':phaseOf(r.rulesState)
      if(action==='void')r.currentShotId=null
      const kind=action==='retry'?'shot.retry_requested':'shot.voided'
      await stageObservation(c,r,kind)
      await c.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1',[roomId,r])
      await c.query('INSERT INTO rookie_private.events(room_id,seq,kind,detail) VALUES($1,$2,$3,$4)',[roomId,r.revision,kind,{shotId}])
      return {matchId:roomId,shotId,action,revision:r.revision}
    })
  }finally{await db.close()}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [action,roomId,shotId]=process.argv.slice(2)
  console.log(JSON.stringify(await recoverShot(process.env.ROOKIE_DATABASE_URL,roomId,shotId,action)))
}
