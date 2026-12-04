import type {BroadcastRecord} from '../domain/match-broadcast'
import {contentDigest} from '../domain/identifiers.ts'
import { validateShot } from '../physics/solve.ts'
import { PHYSICS_HASH, LEGACY_GROUNDED_HASH, PROFILE_HASHES, GEOMETRY_HASHES, PARAMETER_HASHES } from '../physics/pins.ts'
import type { Ball, PocketId, ShotTrace, Sport } from '../domain/index.ts'
import type { Declaration, Match, Seat, Group } from '../rules/model.ts'

export const PROTOCOL_VERSION = 1
export type WireDeclaration =
  | { kind: 'none' }
  | { kind: 'pool-safety'; temporaryClaim?: Group }
  | { kind: 'pool-call'; ballId: number; pocketId: PocketId; temporaryClaim?: Group }
  | { kind: 'snooker-colour'; ballId: number }
  | { kind: 'snooker-free-ball'; ballId: number; nomination?: number }
export function wireDeclaration(d: Declaration): WireDeclaration {
  if (d.safety) return { kind: 'pool-safety', ...(d.temporaryClaim ? { temporaryClaim: d.temporaryClaim } : {}) }
  if (d.call)
    return {
      kind: 'pool-call',
      ballId: d.call.ball,
      pocketId: d.call.pocket,
      ...(d.temporaryClaim ? { temporaryClaim: d.temporaryClaim } : {}),
    }
  if (d.freeBall !== undefined)
    return {
      kind: 'snooker-free-ball',
      ballId: d.freeBall,
      ...(d.nomination ? { nomination: d.nomination } : {}),
    }
  if (d.nomination !== undefined) return { kind: 'snooker-colour', ballId: d.nomination }
  return { kind: 'none' }
}
export function ruleDeclaration(d: WireDeclaration): Declaration {
  switch (d.kind) {
    case 'pool-safety':
      return { safety: true, ...(d.temporaryClaim ? { temporaryClaim: d.temporaryClaim } : {}) }
    case 'pool-call':
      return {
        call: { ball: d.ballId, pocket: d.pocketId },
        ...(d.temporaryClaim ? { temporaryClaim: d.temporaryClaim } : {}),
      }
    case 'snooker-free-ball':
      return { freeBall: d.ballId, ...(d.nomination ? { nomination: d.nomination } : {}) }
    case 'snooker-colour':
      return { nomination: d.ballId }
    default:
      return {}
  }
}
export type Phase =
  | 'LOBBY'
  | 'AIMING'
  | 'SIMULATING'
  | 'PLAYBACK'
  | 'DECISION'
  | 'FINISHED'
  | 'SUSPENDED'
export interface RoomSnapshot {
  type: 'snapshot'
  matchId: string
  revision: number
  eventSequence: number
  turnId: string
  configFingerprint: string
  matchConfig: Record<string, unknown>
  sport: Sport
  authoritativePhase: Phase
  broadcast?: BroadcastRecord
  rulesState: Match
  balls: Ball[]
  seats: {
    player?: {name:string;country:string}
    seat: Seat
    joined: boolean
    ready: boolean
    connected: boolean | null
    rematch: boolean
    concede?: boolean
  }[]
  allowedActions: string[]
  currentShotId: string | null
  playbackStartAt: number | null
  settleNotBefore: number | null
  serverTime: number
  observer?: boolean
  delaySeconds?: number
  playbackOffset?: number
  broadcastFrom?: number | null
  watchAt?: number | null
  drawReceipt?: {
    kind: 'respotted-black-v1'
    side: 'A' | 'B'
    shotId: string
    frame: number
    digest: string
  } | null
  declaration: Declaration
  recoveryReason: string | null
  lastShotId: string | null
}
// A negotiated player socket can carry one small, already-persisted gzip alongside its schedule.
export const INLINE_TRACE_PROTOCOL = 'rookie.trace.v1'
export const INLINE_TRACE_BYTES = 128 * 1024
const bytesMax = 14 * 1024 * 1024
export async function decodeTrace(
  input: ArrayBuffer | Uint8Array,
  expectedHash: string,
): Promise<ShotTrace> {
  const bytes = Uint8Array.from(input instanceof Uint8Array ? input : new Uint8Array(input))
  if (!bytes.length || bytes.length > bytesMax) throw Error('Invalid trace size')
  if (await contentDigest(bytes.buffer) !== expectedHash)
    throw Error('Trace integrity check failed')
  const stream = new Blob([bytes.buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader(),
    parts: Uint8Array<ArrayBuffer>[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > bytesMax * 2) {
      await reader.cancel()
      throw Error('Decoded trace exceeds limit')
    }
    parts.push(Uint8Array.from(value))
  }
  const body = JSON.parse(await new Blob(parts).text())
  if (body.traceVersion !== 1 || !Array.isArray(body.trace?.frames) || body.trace.frames.length > 22)
    throw Error('Unsupported trace version')
  const trace = body.trace
  const sport: Sport = trace.sport
  if (
    !Object.hasOwn(PROFILE_HASHES, sport) ||
    ![PHYSICS_HASH,LEGACY_GROUNDED_HASH].includes(trace.physicsHash) || trace.shot?.capability !== undefined ||
    trace.profileHash !== PROFILE_HASHES[sport] ||
    trace.geometryHash !== GEOMETRY_HASHES[sport] ||
    trace.parametersHash !== PARAMETER_HASHES[sport]
  )
    throw Error('This replay requires a different table or physics version.')
  validateShot({ sport, balls: trace.initial, shot: trace.shot })
  const ids = new Set<number>((trace.initial as Ball[]).map((b) => b.id))
  if (
    !Number.isFinite(trace.duration) ||
    trace.duration <= 0 ||
    trace.duration > 120 ||
    !Array.isArray(trace.events) ||
    !trace.events.length ||
    trace.events.length > 65536 ||
    trace.frames.length !== ids.size ||
    !Array.isArray(trace.settled) ||
    trace.settled.length !== ids.size
  )
    throw Error('Invalid replay timeline.')
  let lastEvent = 0
  for (const e of trace.events) {
    if (
      !e ||
      !['cue', 'ball', 'pocket', 'cushion', 'settled'].includes(e.type) ||
      ![e.time, e.x, e.y, e.speed].every(Number.isFinite) ||
      e.time < lastEvent ||
      e.time > trace.duration + 1e-6
    )
      throw Error('Invalid replay event.')
    lastEvent = e.time
  }
  for (const b of trace.settled)
    if (
      !ids.has(b.id) ||
      ![b.x, b.y, b.z ?? 0].every(Number.isFinite) ||
      typeof b.pocketed !== 'boolean'
    )
      throw Error('Invalid settled position.')
  const seen = new Set<number>()
  trace.frames = trace.frames.map((f: { id: number; data: string }) => {
    const raw = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))
    if (!ids.has(f.id) || seen.has(f.id) || !raw.byteLength || raw.byteLength % 72)
      throw Error('Invalid trace track')
    seen.add(f.id)
    const data = new Float64Array(raw.buffer)
    if (data[0] !== 0 || !data.every(Number.isFinite)) throw Error('Invalid replay samples.')
    for (let i = 9; i < data.length; i += 9)
      if (data[i] < data[i - 9] || data[i] > trace.duration + 1e-6)
        throw Error('Invalid replay sample time.')
    return { id: f.id, data }
  })
  return trace as ShotTrace
}
