/** Privileged operator export. This command requires a PostgreSQL role permitted to read the evidence tables. */
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {digest} from './review-case.mjs'
const [room,id,out]=process.argv.slice(2)
if(!room||!id||!out||!process.env.ROOKIE_REVIEW_DATABASE_URL){console.error('Set ROOKIE_REVIEW_DATABASE_URL for a read-only operator role. Usage: node tools/review-export.mjs ROOM SHOT NEW_DIRECTORY');process.exit(1)}
const {Client}=createRequire(new URL('../apps/server/package.json',import.meta.url))('pg')
const db=new Client({connectionString:process.env.ROOKIE_REVIEW_DATABASE_URL,connectionTimeoutMillis:4000})
try {
  await db.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await db.query("SET LOCAL statement_timeout='4s'")
  const {rows}=await db.query(`SELECT s.input,s.next_state,s.trace,s.trace_hash,s.start_at,s.end_at,s.expected_revision,c.ack->>'acceptedRevision' AS accepted_revision,
    r.state->'matchConfig' AS config,r.state->>'configFingerprint' AS fingerprint
    FROM rookie_private.shots s JOIN rookie_private.rooms r ON r.id=s.room_id JOIN rookie_private.commands c ON c.room_id=s.room_id AND c.id=s.id
    WHERE s.room_id=$1 AND s.id=$2 AND s.stage='settled' AND s.trace IS NOT NULL
    AND (s.observer_trace_at IS NULL OR s.observer_trace_at<=extract(epoch FROM clock_timestamp())*1000)
    AND octet_length(s.trace)<=14680064`,[room,id]);await db.query('COMMIT')
  const row=rows[0];if(!row)throw Error('No settled, released case is available to this operator')
  if(digest(row.trace)!==row.trace_hash)throw Error('Stored replay digest mismatch')
  const {rulesState,balls,authoritativePhase,drawReceipt}=row.next_state
  const receipt={version:1,roomId:room,shotId:id,acceptedRevision:Number(row.accepted_revision),scheduledRevision:Number(row.expected_revision),startAt:Number(row.start_at),endAt:Number(row.end_at),traceHash:row.trace_hash,
    config:row.config,configFingerprint:row.fingerprint,input:row.input,settlement:{rulesState,balls,authoritativePhase,drawReceipt:drawReceipt??null}}
  await mkdir(out,{recursive:false,mode:0o700});await writeFile(join(out,'shot.gz'),row.trace,{flag:'wx',mode:0o600});await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600})
  console.log(JSON.stringify({roomId:room,shotId:id,sha256:row.trace_hash,output:out}))
} catch(error){console.error('Export stopped:',error.message);process.exitCode=1}finally{await db.end().catch(()=>{})}
