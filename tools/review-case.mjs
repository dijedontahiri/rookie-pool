/** Offline review of the exact v1 gzip wire format. Never opens a socket or changes a match. */
import {createHash} from 'node:crypto'
import {open,readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {isDeepStrictEqual} from 'node:util'
import {pathToFileURL} from 'node:url'
import {loadBilliards} from '../packages/physics/solve.ts'
import {sampleShot} from '../packages/physics/sample.ts'
import {PHYSICS_HASH,LEGACY_GROUNDED_HASH,PROFILE_HASHES,GEOMETRY_HASHES,PARAMETER_HASHES} from '../packages/physics/pins.ts'
import {respotBalls,setSeat} from '../packages/rules/index.ts'
import {adjudicateStroke} from '../packages/rules/snooker-frame.ts'
import {expectedFingerprint,layout,phaseOf} from '../apps/server/match.mjs'
export const digest=data=>createHash('sha256').update(data).digest('hex')
// Compare the persisted JSON representation, whose optional undefined fields are omitted.
const jsonEqual=(calculated,stored)=>isDeepStrictEqual(JSON.parse(JSON.stringify(calculated)),stored)
function requireFact(ok,message){if(!ok)throw Error(message)}
export async function boundedFile(path,max){
  const handle=await open(path,'r')
  try{const s=await handle.stat();requireFact(s.isFile()&&s.size>0&&s.size<=max,'Input file is empty, oversized or not a regular file')
    const output=Buffer.alloc(s.size);let received=0
    while(received<s.size){const {bytesRead}=await handle.read(output,received,s.size-received,received);requireFact(bytesRead>0,'Input changed during review');received+=bytesRead}
    const after=await handle.stat();requireFact(after.size===s.size&&after.mtimeMs===s.mtimeMs,'Input changed during review');return output
  }finally{await handle.close()}
}
function unpack(frame,duration){
  requireFact(Number.isInteger(frame.id)&&typeof frame.data==='string'&&frame.data.length>0&&frame.data.length<=16*1024*1024,'Invalid ball track')
  const bytes=Buffer.from(frame.data,'base64');requireFact(bytes.length%72===0&&bytes.toString('base64')===frame.data,'Invalid keyframe encoding')
  const data=new Float64Array(bytes.length/8)
  for(let i=0;i<data.length;i++){data[i]=bytes.readDoubleLE(i*8);requireFact(Number.isFinite(data[i]),'Non-finite keyframe')}
  requireFact(data[0]===0,'Track does not start at time zero')
  for(let i=0;i<data.length;i+=9){requireFact(data[i]>=0&&data[i]<=duration+1e-8&&(i===0||data[i]>data[i-9]),'Invalid sample time');requireFact(data[i+8]===0||data[i+8]===1,'Invalid pocket flag')}
  return {id:frame.id,data}
}
async function compareRuling(receipt,trace){
  const {config,configFingerprint,input,settlement}=receipt
  requireFact(config.shotCapability==='grounded-training-v1'&&config.physicsModuleHash===trace.physicsHash&&config.tableGeometryHash===trace.geometryHash&&config.physicsProfileHash===trace.profileHash,'Match configuration does not match this trace')
  requireFact(typeof configFingerprint==='string'&&expectedFingerprint({sport:input.sport,matchConfig:config,competition:!!config.eventPreset})===configFingerprint,'Pinned rule/configuration fingerprint differs. Supply the original reviewed build.')
  requireFact(input.sport===trace.sport&&isDeepStrictEqual(input.shot,trace.shot)&&isDeepStrictEqual([...input.balls].sort((a,b)=>a.id-b.id),trace.initial),'Accepted input differs from stored trace')
  requireFact(input.rules.sport===input.sport&&input.rules.doubles===(config.format==='doubles')&&input.rules.poolCalls===config.poolCalls&&input.rules.snookerFramePolicy===config.snookerFramePolicy,'Accepted rule state differs from the match profile')
  const rules=adjudicateStroke(input.rules,trace,input.declaration)
  if(rules.reasons.includes('RESPOTTED_BLACK_DRAW')&&rules.pending.length){
    const draw=settlement.drawReceipt
    if(!draw)return {status:'DRAW_RECEIPT_REQUIRES_OFFICIAL_REVIEW',reasons:rules.reasons,score:rules.score,recordedStriker:settlement.rulesState.active}
    requireFact(draw.kind==='respotted-black-v1'&&draw.shotId===receipt.shotId&&draw.frame===rules.frame&&/^[a-f0-9]{64}$/.test(draw.digest),'Final-black draw is not bound to this frame and shot')
    const side=(Number.parseInt(draw.digest.slice(0,2),16)&1)?'A':'B';requireFact(side===draw.side,'Final-black draw side disagrees with recorded digest')
    setSeat(rules,rules.ring.find(seat=>seat[0]===side))
  }
  requireFact(jsonEqual(rules,settlement.rulesState),'Stored sporting ruling differs from the pinned reducer')
  let final=rules.resetLayout?layout(input.sport,config.rackSeed,rules.frame,config.poolRackProfile):rules.restoreLayout??trace.settled
  if(rules.respots.length)final=respotBalls(input.sport,final,rules.respots)
  requireFact(jsonEqual(final,settlement.balls)&&phaseOf(rules)===settlement.authoritativePhase,'Stored post-ruling table or phase differs')
  return {status:'MATCHED',recordedBlackDraw:settlement.drawReceipt??null,rulesProfile:config.rulesProfileId,score:rules.score,striker:rules.active,reasons:rules.reasons,pending:rules.pending,respots:rules.respots}
}
export async function reviewCase(bytes,{receipt,expectedHash,atSeconds,events=false}={}){
  requireFact(bytes.length<=14*1024*1024,'Replay exceeds the compressed v1 bound')
  const wireHash=digest(bytes)
  if(expectedHash!==undefined)requireFact(/^[a-f0-9]{64}$/.test(expectedHash)&&expectedHash===wireHash,'Independent replay digest mismatch')
  if(receipt){requireFact(receipt.version===1&&receipt.traceHash===wireHash,'Ledger receipt digest mismatch');requireFact(receipt.startAt<=receipt.endAt,'Invalid playback schedule')}
  const wire=JSON.parse(gunzipSync(bytes,{maxOutputLength:64*1024*1024}).toString('utf8')),t=wire.trace
  requireFact(wire.traceVersion===1&&t&&['pool','snooker'].includes(t.sport)&&t.duration>0&&t.duration<90,'Unsupported replay codec or trace header')
  requireFact(Array.isArray(t.frames)&&t.frames.length>=1&&t.frames.length<=22&&Array.isArray(t.events)&&t.events.length<=20000,'Unbounded replay tracks or events')
  const frames=t.frames.map(f=>unpack(f,t.duration));requireFact(new Set(frames.map(f=>f.id)).size===frames.length,'Duplicate track identity')
  const trace={...t,frames},contacts=t.events.filter(e=>e.type==='ball'&&(e.ball===0||e.other===0)),first=contacts[0]
  const result={codec:1,wireHash,receiptDigest:receipt?'matched':'not supplied',independentDigest:expectedHash?'matched':'not supplied',sport:t.sport,capability:'grounded-training-v1',duration:t.duration,
    shotspec:t.shot,physicalResult:t.resultHash,physicsModule:t.physicsHash,tableGeometry:t.geometryHash,
    firstContact:first?{seconds:first.time,balls:contacts.filter(e=>Math.abs(e.time-first.time)<1e-8).map(e=>e.ball===0?e.other:e.ball)}:null,
    pots:t.events.filter(e=>e.type==='pocket').map(e=>({seconds:e.time,ball:e.ball,pocket:e.pocket})),eventCount:t.events.length,traceStatus:'ARCHIVED_BUILD_REQUIRED',ruleStatus:'NO_SETTLEMENT_CONTEXT'}
  if(atSeconds!==undefined){requireFact(Number.isFinite(atSeconds)&&atSeconds>=0&&atSeconds<=t.duration,'Requested time is outside the replay');result.storedPose={seconds:atSeconds,balls:sampleShot(trace,atSeconds)}}
  if(events)result.events=t.events
  if(![PHYSICS_HASH,LEGACY_GROUNDED_HASH].includes(t.physicsHash)||t.profileHash!==PROFILE_HASHES[t.sport]||t.geometryHash!==GEOMETRY_HASHES[t.sport]||t.parametersHash!==PARAMETER_HASHES[t.sport])return result
  const name=t.physicsHash===PHYSICS_HASH?'rookie-billiards.wasm':'legacy-grounded.wasm'
  const module=await readFile(new URL('../packages/physics/'+name,import.meta.url));const run=await loadBilliards(Uint8Array.from(module).buffer,t.physicsHash)
  const rebuilt=await run({sport:t.sport,balls:t.initial,shot:t.shot})
  for(const key of ['duration','resultHash','events','settled'])requireFact(jsonEqual(rebuilt[key],trace[key]),`Stored ${key} differs from re-simulation`)
  requireFact(isDeepStrictEqual(rebuilt.frames,trace.frames),'Stored original trajectory differs from the pinned simulation')
  result.traceStatus='EXACT_MATCH'
  if(receipt){result.ruling=await compareRuling(receipt,trace);result.ruleStatus=result.ruling.status}
  return result
}
async function main(args){
  const file=args.shift();if(!file)throw Error('Usage: node tools/review-case.mjs TRACE.gz [--receipt RECEIPT.json] [--sha256 HEX] [--at SECONDS] [--events]')
  const options={};while(args.length){const arg=args.shift();if(arg==='--events')options.events=true;else if(arg==='--at')options.atSeconds=Number(args.shift());else if(arg==='--sha256'){options.expectedHash=args.shift();requireFact(/^[a-f0-9]{64}$/.test(options.expectedHash??''),'Expected a SHA-256 digest')}else if(arg==='--receipt')options.receipt=JSON.parse(await boundedFile(args.shift(),4*1024*1024));else throw Error('Unknown option: '+arg)}
  const result=await reviewCase(await boundedFile(file,14*1024*1024),options);console.log(JSON.stringify(result,null,2));if(result.traceStatus!=='EXACT_MATCH'||result.ruleStatus==='DRAW_RECEIPT_REQUIRES_OFFICIAL_REVIEW')process.exitCode=2
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href)main(process.argv.slice(2)).catch(error=>{console.error('Review stopped:',error.message);process.exitCode=1})
