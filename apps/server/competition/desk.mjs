import { createHmac, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  configFor,
  ensure,
  fingerprints,
  freshState,
  secret,
  sha,
  stable,
  uuid,
} from '../match.mjs'
import { stageObservation } from '../observers.mjs'
import { reviewedConfig } from './preset.mjs'
import { drawBracket, updateBracket, standings, upstreamHold } from './bracket.mjs'

const roleNames = ['organizer', 'referee', 'reviewer', 'participant']
const validId = (v) =>
  typeof v === 'string' &&
  !Object.hasOwn(Object.prototype, v) &&
  /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,47}$/.test(v)
const bounded = (v, max = 500, min = 1) =>
  typeof v === 'string' && v.trim().length >= min && v.length <= max
const need = (v, code = 'EVENT_INVALID') => ensure(v, code)
const permit = (v) => need(v, 'EVENT_FORBIDDEN')
const textReason = (v) => {
  need(bounded(v, 300, 6), 'EVENT_REASON_REQUIRED')
  return v.trim()
}
const rankingId = (members) => [...members].sort().join('+')
const invite = (r, seat) =>
  createHmac('sha256', r.privateDrawKey)
    .update('event-seat-v1|' + seat)
    .digest('base64url')
const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
export async function setup(pool) {
  await pool.query(schema)
}
export async function provision(pool, id, role) {
  need(validId(id) && roleNames.includes(role))
  await setup(pool)
  const token = secret()
  await pool.query(
    'INSERT INTO rookie_competition.identities(id,role,token_hash) VALUES($1,$2,$3)',
    [id, role, sha(token)],
  )
  return { id, role, token }
}
const canSee = (s, a) =>
  s.owner === a.id ||
  s.referee === a.id ||
  s.reviewers.includes(a.id) ||
  Object.values(s.entries).some((x) => x.members.includes(a.id))
function projection(s, a) {
  const staff = a.id === s.owner || a.id === s.referee || s.reviewers.includes(a.id)
  return {
    id: s.id,
    mode: s.mode,
    title: s.title,
    sport: s.sport,
    format: s.format,
    status: s.status,
    revision: s.revision,
    preset: s.preset,
    fingerprint: s.fingerprint,
    deadline: s.deadline,
    capacity: s.capacity,
    seed: s.seed,
    reviews: s.reviews.map(({ report, ...details }) => details),
    entries: Object.values(s.entries).map(({ key, members, checked }) => ({
      key,
      members,
      checked,
    })),
    pairs: Object.values(s.pairs).map(({ removedRooms, ...p }) => p),
    waiting: s.waiting.filter((x) => x.expiresAt > Date.now()).map((x) => x.entry),
    champion: s.champion ?? null,
    ...(staff ? { referee: s.referee, reviewers: s.reviewers } : {}),
  }
}
function makePair(id, a, b) {
  return {
    id,
    a,
    b,
    round: 1,
    index: 0,
    room: null,
    removedRooms: [],
    winner: null,
    held: false,
    kind: null,
    decidedRevision: null,
  }
}
async function account(c, id, role) {
  const { rows } = await c.query(
    'SELECT id FROM rookie_competition.identities WHERE id=$1 AND role=$2 AND enabled',
    [id, role],
  )
  need(rows[0], 'EVENT_IDENTITY_UNAVAILABLE')
}
function authorizedReview(s) {
  return ['rules', 'physics'].every((k) => s.reviews.some((r) => r.scope === k && r.approved))
}
const checked = (x) => x.members.every((n) => x.checked.includes(n))
function deadline(s) {
  need(Date.now() < s.deadline, 'EVENT_CHECKIN_CLOSED')
}
const blocked = (s, p) => p.held || (s.mode === 'bracket' && upstreamHold(s.pairs, p))
const pair = (s, id) => {
  const p = s.pairs[id]
  need(p && p.a && p.b, 'EVENT_PAIRING_UNAVAILABLE')
  return p
}
const ladder = (s) => [s.sport, s.format, s.preset.eventPreset, s.season].join('/')
function pinned(s) {
  need(
    s.fingerprint ===
      fingerprints(
        reviewedConfig(configFor(s.sport, 0, s.format, 'delayed', s.preset), s.preset.releaseSha256),
      ),
    'EVENT_PRESET_CHANGED',
  )
}
function policy(s) {
  pinned(s)
  need(authorizedReview(s) && !['draft', 'cancelled'].includes(s.status), 'EVENT_REVIEW_REQUIRED')
}
const ownEntry = (s, a) => {
  const e = Object.values(s.entries).find((x) => x.members.includes(a.id))
  permit(e)
  return e
}
async function openRoom(c, s, p) {
  need(!p.room && !blocked(s, p) && !p.winner, 'EVENT_ROOM_UNAVAILABLE')
  const r = freshState(randomUUID(), s.sport, s.format, 'delayed', s.preset)
  r.matchConfig = reviewedConfig(r.matchConfig, s.preset.releaseSha256)
  need(fingerprints({ ...r.matchConfig, rackSeed: 0 }) === s.fingerprint, 'EVENT_PRESET_CHANGED')
  r.configFingerprint = fingerprints(r.matchConfig)
  r.competition = { eventId: s.id, pairing: p.id, presetFingerprint: s.fingerprint }
  r.eventInvites = {}
  for (const seat of Object.keys(r.roster)) {
    r.roster[seat].joined = false
    r.eventInvites[seat] = sha(invite(r, seat))
  }
  r.revision = 1
  r.votePhase = 'LOBBY'
  r.voteWindowRevision = 1
  await c.query(
    'INSERT INTO rookie_private.rooms(id,invite_hash,state,watch_hash) VALUES($1,$2,$3,$4)',
    [r.matchId, sha(secret()), r, sha(invite(r, 'watch'))],
  )
  await stageObservation(c, r, 'room.created')
  await c.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1', [r.matchId, r])
  await c.query('INSERT INTO rookie_private.events(room_id,seq,kind,detail) VALUES($1,1,$2,$3)', [
    r.matchId,
    'room.created',
    { event: s.id, pairing: p.id },
  ])
  p.room = r.matchId
  p.openedAt = Date.now()
  return p.room
}
async function retainOutcome(c, s, p) {
  const a = rankingId(s.entries[p.a].members),
    b = rankingId(s.entries[p.b].members)
  if (
    !p.winner ||
    p.held ||
    p.kind === 'bye' ||
    (s.mode === 'bracket' && upstreamHold(s.pairs, p))
  ) {
    await c.query(
      'UPDATE rookie_competition.outcomes SET active=false WHERE event_id=$1 AND pairing=$2',
      [s.id, p.id],
    )
    return
  }
  const winner = p.winner === p.a ? a : b
  await c.query(
    `INSERT INTO rookie_competition.outcomes(event_id,pairing,ladder,a,b,winner,active,room_id,result_revision)
    VALUES($1,$2,$3,$4,$5,$6,true,$7,$8) ON CONFLICT(event_id,pairing) DO UPDATE SET
    a=excluded.a,b=excluded.b,winner=excluded.winner,active=true,room_id=excluded.room_id,result_revision=excluded.result_revision`,
    [s.id, p.id, ladder(s), a, b, winner, p.room, p.decidedRevision],
  )
}
async function advance(c, s) {
  if (s.mode === 'bracket') updateBracket(s.pairs)
  for (const p of Object.values(s.pairs)) {
    if (p.kind !== 'bye' && p.a && p.b) await retainOutcome(c, s, p)
    else
      await c.query(
        'UPDATE rookie_competition.outcomes SET active=false WHERE event_id=$1 AND pairing=$2',
        [s.id, p.id],
      )
  }
  if (s.mode === 'bracket') {
    const final = Object.values(s.pairs).sort((a, b) => b.round - a.round)[0]
    s.champion = final && !upstreamHold(s.pairs, final) ? final.winner : null
    s.status = s.champion ? 'finished' : 'playing'
  }
}
async function roomFor(c, id) {
  const { rows } = await c.query('SELECT state FROM rookie_private.rooms WHERE id=$1 FOR UPDATE', [
    id,
  ])
  need(rows[0], 'EVENT_ROOM_UNAVAILABLE')
  return rows[0].state
}
async function updateRoomHolds(c, s) {
  for (const p of Object.values(s.pairs)) {
    const reason =
      s.status === 'cancelled'
        ? 'EVENT_CANCELLED'
        : blocked(s, p)
          ? 'RESULT_UNDER_REVIEW'
          : p.kind === 'no-show'
            ? 'NO_SHOW_AWARDED'
            : p.kind === 'award'
              ? 'REFEREE_AWARDED'
              : null
    if (p.room)
      await c.query(
        "UPDATE rookie_private.rooms SET state=state||jsonb_build_object('reviewHold',$2::text) WHERE id=$1",
        [p.room, reason],
      )
    if (p.removedRooms.length)
      await c.query(
        "UPDATE rookie_private.rooms SET state=state||jsonb_build_object('reviewHold','BRACKET_SUPERSEDED') WHERE id=ANY($1::uuid[])",
        [p.removedRooms],
      )
  }
}
function referee(s, a) {
  permit(a.role === 'referee' && s.referee === a.id)
}
function organizer(s, a) {
  permit(a.role === 'organizer' && s.owner === a.id)
}
export class CompetitionDesk {
  constructor(db, webRoot) {
    this.db = db
    this.webRoot = webRoot
  }
  async releasePin() {
    try {
      const f = path.join(this.webRoot, 'offline.json'),
        info = await stat(f)
      need(info.size <= 2 * 1024 * 1024)
      return sha(await readFile(f))
    } catch {
      need(false, 'EVENT_RELEASE_UNAVAILABLE')
    }
  }
  async act(token, q) {
    need(typeof token === 'string' && token.length === 43, 'EVENT_FORBIDDEN')
    need(
      q && typeof q === 'object' && typeof q.type === 'string' && JSON.stringify(q).length <= 24000,
    )
    return this.db.transaction(async (c) => {
      const identity = await c.query(
        'SELECT id,role FROM rookie_competition.identities WHERE token_hash=$1 AND enabled',
        [sha(token)],
      )
      const actor = identity.rows[0]
      permit(actor)
      if (!['show', 'audit', 'ratings', 'access', 'replay'].includes(q.type)) {
        need(uuid(q.id), 'EVENT_COMMAND_ID_REQUIRED')
        await c.query(
          "SELECT pg_advisory_xact_lock(hashtext('rookie-event-command'),hashtext($1))",
          [q.id],
        )
      }
      if (q.type === 'create') return this.create(c, actor, q)
      need(uuid(q.eventId))
      const { rows } = await c.query(
        'SELECT state FROM rookie_competition.events WHERE id=$1 FOR UPDATE',
        [q.eventId],
      )
      const s = rows[0]?.state
      permit(s && canSee(s, actor))
      if (q.type === 'show') return projection(s, actor)
      if (q.type === 'audit') {
        permit(s.owner === actor.id || s.referee === actor.id || s.reviewers.includes(actor.id))
        const r = await c.query(
          'SELECT actor,kind,reason,effect,previous_revision,new_revision,happened_at FROM rookie_competition.actions WHERE event_id=$1 ORDER BY new_revision',
          [s.id],
        )
        return { reviews: s.reviewHistory, actions: r.rows }
      }
      if (q.type === 'ratings') {
        const r = await c.query(
          'SELECT a,b,winner FROM rookie_competition.outcomes WHERE active AND ladder=$1 ORDER BY seq',
          [ladder(s)],
        )
        return { ladder: ladder(s), ratings: standings(r.rows) }
      }
      if (q.type === 'replay') {
        const p = s.pairs[q.pair]
        need(
          p &&
            uuid(q.roomId) &&
            typeof q.shotId === 'string' &&
            /^[a-zA-Z0-9_-]{16,80}$/.test(q.shotId),
        )
        const staff = s.owner === actor.id || s.referee === actor.id
        permit(
          q.roomId === p.room
            ? staff ||
                (s.entries[p.a]?.members ?? []).includes(actor.id) ||
                (s.entries[p.b]?.members ?? []).includes(actor.id)
            : staff && p.removedRooms.includes(q.roomId),
        )
        const r = await roomFor(c, q.roomId)
        const grant = createHmac('sha256', r.privateDrawKey)
          .update('read-only-replay-v1|' + r.matchId + '|' + q.shotId)
          .digest('base64url')
        const updated = await c.query(
          "UPDATE rookie_private.shots SET stable_share_hash=$3 WHERE room_id=$1 AND id=$2 AND stage='settled'",
          [r.matchId, q.shotId, sha(grant)],
        )
        need(updated.rowCount, 'EVENT_REPLAY_UNAVAILABLE')
        return { fragment: '#replay=' + q.shotId + '&room=' + r.matchId + '&grant=' + grant }
      }
      if (q.type === 'access') {
        policy(s)
        const p = pair(s, q.pair)
        need(p.room && !blocked(s, p) && !p.winner, 'EVENT_ROOM_UNAVAILABLE')
        const r = await roomFor(c, p.room)
        if (s.referee === actor.id || s.owner === actor.id)
          return { matchId: r.matchId, watchToken: invite(r, 'watch') }
        const e = ownEntry(s, actor)
        permit(e.key === p.a || e.key === p.b)
        const seat = (p.a === e.key ? 'A' : 'B') + (e.members.indexOf(actor.id) + 1)
        return { matchId: r.matchId, seat, inviteToken: invite(r, seat) }
      }
      const old = await this.old(c, actor, q)
      if (old) return old
      need(q.expectedRevision === s.revision, 'EVENT_STALE_REVISION')
      if (['review', 'open', 'check-in', 'draw', 'room', 'queue.enter'].includes(q.type))
        need((await this.releasePin()) === s.preset.releaseSha256, 'EVENT_RELEASE_CHANGED')
      const previous = s.revision
      const effect = await this.change(c, s, actor, q)
      s.revision++
      if (['hold', 'release', 'correct', 'cancel', 'no-show', 'award', 'void'].includes(q.type))
        await updateRoomHolds(c, s)
      await c.query('UPDATE rookie_competition.events SET state=$2 WHERE id=$1', [s.id, s])
      return this.log(c, s, actor, q, previous, effect)
    })
  }
  async old(c, a, q) {
    need(uuid(q.id), 'EVENT_COMMAND_ID_REQUIRED')
    const { rows } = await c.query(
      'SELECT actor,payload_hash,effect FROM rookie_competition.actions WHERE id=$1',
      [q.id],
    )
    if (!rows[0]) return null
    need(rows[0].actor === a.id && rows[0].payload_hash === sha(stable(q)), 'EVENT_ID_CONFLICT')
    return rows[0].effect
  }
  async log(c, s, a, q, previous, detail) {
    const effect = { eventId: s.id, revision: s.revision, ...detail }
    await c.query(
      'INSERT INTO rookie_competition.actions(id,actor,payload_hash,event_id,previous_revision,new_revision,kind,reason,effect) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [q.id, a.id, sha(stable(q)), s.id, previous, s.revision, q.type, q.reason ?? null, effect],
    )
    return effect
  }
  async create(c, a, q) {
    permit(a.role === 'organizer')
    const old = await this.old(c, a, q)
    if (old) return old
    need(
      ['pool', 'snooker'].includes(q.sport) &&
        ['singles', 'doubles'].includes(q.format) &&
        ['bracket', 'queue'].includes(q.mode),
    )
    need(
      validId(q.season) &&
        bounded(q.title, 100) &&
        Number.isInteger(q.capacity) &&
        q.capacity >= 2 &&
        q.capacity <= 32,
    )
    need(
      Number.isSafeInteger(q.deadline) &&
        q.deadline > Date.now() &&
        q.deadline <= Date.now() + 180 * 86400e3,
    )
    need(
      Array.isArray(q.reviewers) &&
        q.reviewers.length === 2 &&
        new Set([a.id, q.referee, ...q.reviewers]).size === 4,
    )
    await account(c, q.referee, 'referee')
    for (const who of q.reviewers) await account(c, who, 'reviewer')
    const release = await this.releasePin()
    need(release === q.releaseSha256, 'EVENT_RELEASE_CHANGED')
    const preset = reviewedConfig(configFor(q.sport, 0, q.format, 'delayed'), release)
    const s = {
      id: randomUUID(),
      owner: a.id,
      referee: q.referee,
      reviewers: q.reviewers,
      title: q.title,
      sport: q.sport,
      format: q.format,
      mode: q.mode,
      season: q.season,
      seed: secret(),
      deadline: q.deadline,
      capacity: q.capacity,
      preset,
      fingerprint: fingerprints(preset),
      revision: 1,
      status: 'draft',
      reviews: [],
      reviewHistory: [],
      entries: {},
      pairs: {},
      waiting: [],
    }
    await c.query('INSERT INTO rookie_competition.events(id,state) VALUES($1,$2)', [s.id, s])
    return this.log(c, s, a, q, 0, { fingerprint: s.fingerprint })
  }
  async change(c, s, a, q) {
    if (q.type === 'review') {
      permit(a.role === 'reviewer' && s.reviewers.includes(a.id))
      need(s.status === 'draft' && q.fingerprint === s.fingerprint, 'EVENT_REVIEW_REQUIRED')
      need(
        ['rules', 'physics'].includes(q.scope) &&
          bounded(q.report, 8000, 30) &&
          bounded(q.qualification, 240, 8) &&
          typeof q.approved === 'boolean',
      )
      need(
        !s.reviews.some((r) => r.scope !== q.scope && r.reviewer === a.id),
        'EVENT_INDEPENDENT_REVIEW_REQUIRED',
      )
      const evidence = {
        scope: q.scope,
        reviewer: a.id,
        qualification: q.qualification,
        report: q.report,
        reportHash: sha(q.report),
        fingerprint: s.fingerprint,
        approved: q.approved,
      }
      need(s.reviewHistory.length < 128)
      s.reviewHistory.push(evidence)
      s.reviews = s.reviews.filter((r) => r.scope !== q.scope)
      s.reviews.push(evidence)
      return { scope: q.scope, approved: q.approved, reportHash: evidence.reportHash }
    }
    if (q.type === 'open') {
      organizer(s, a)
      deadline(s)
      pinned(s)
      need(s.status === 'draft' && authorizedReview(s), 'EVENT_REVIEW_REQUIRED')
      if (s.mode === 'queue') {
        await c.query("SELECT pg_advisory_xact_lock(hashtext('rookie-one-featured-queue'))")
        const other = await c.query(
          "SELECT 1 FROM rookie_competition.events WHERE state->>'mode'='queue' AND state->>'status'='open'",
        )
        need(!other.rowCount, 'EVENT_FEATURED_QUEUE_EXISTS')
      }
      s.status = 'open'
      return { status: s.status }
    }
    if (q.type === 'cancel') {
      organizer(s, a)
      textReason(q.reason)
      need(s.status !== 'cancelled')
      s.status = 'cancelled'
      s.waiting = []
      s.champion = null
      await c.query('UPDATE rookie_competition.outcomes SET active=false WHERE event_id=$1', [s.id])
      return { status: s.status }
    }
    policy(s)
    if (q.type === 'register') {
      organizer(s, a)
      deadline(s)
      need(s.status === 'open')
      need(
        validId(q.entry) &&
          !Object.hasOwn(s.entries, q.entry) &&
          Object.keys(s.entries).length < s.capacity,
      )
      need(
        Array.isArray(q.members) &&
          q.members.length === (s.format === 'singles' ? 1 : 2) &&
          new Set(q.members).size === q.members.length,
      )
      for (const who of q.members) {
        await account(c, who, 'participant')
        need(!Object.values(s.entries).some((e) => e.members.includes(who)))
      }
      s.entries[q.entry] = { key: q.entry, members: q.members, checked: [] }
      return { entry: q.entry }
    }
    if (q.type === 'check-in') {
      deadline(s)
      need(s.status === 'open' && q.fingerprint === s.fingerprint)
      const e = ownEntry(s, a)
      if (!e.checked.includes(a.id)) e.checked.push(a.id)
      return { entry: e.key, checked: checked(e) }
    }
    if (q.type === 'draw') {
      organizer(s, a)
      need(
        s.mode === 'bracket' && s.status === 'open' && Date.now() >= s.deadline,
        'EVENT_DEADLINE_PENDING',
      )
      const ids = Object.values(s.entries)
        .filter(checked)
        .map((e) => e.key)
      need(ids.length >= 2, 'EVENT_TOO_FEW_ENTRIES')
      s.pairs = drawBracket(ids, s.seed)
      s.status = 'playing'
      return { entrants: ids.length, seed: s.seed }
    }
    if (q.type === 'queue.enter' || q.type === 'queue.cancel') {
      need(s.mode === 'queue' && s.status === 'open')
      const e = ownEntry(s, a)
      permit(e.members[0] === a.id)
      need(checked(e))
      s.waiting = s.waiting.filter((w) => w.expiresAt > Date.now() && w.entry !== e.key)
      if (q.type === 'queue.cancel') return { state: 'out' }
      need(
        !Object.values(s.pairs).some((p) => !p.winner && (p.a === e.key || p.b === e.key)),
        'EVENT_PAIRING_ACTIVE',
      )
      if (!s.waiting.length) {
        s.waiting.push({ entry: e.key, expiresAt: Date.now() + 15 * 60e3 })
        return { state: 'waiting', options: ['cancel', 'offline-practice', 'private-invite'] }
      }
      const other = s.waiting.shift().entry,
        id = 'q' + (Object.keys(s.pairs).length + 1)
      need(Object.keys(s.pairs).length < 256)
      const p = (s.pairs[id] = makePair(id, other, e.key))
      await openRoom(c, s, p)
      return { state: 'paired', pair: id, roomId: p.room }
    }
    const p = pair(s, q.pair)
    if (q.type === 'warning') {
      referee(s, a)
      textReason(q.reason)
      need([...s.entries[p.a].members, ...s.entries[p.b].members].includes(q.member))
      return { pair: p.id, roomId: p.room, member: q.member, warning: q.reason }
    }
    if (q.type === 'void') {
      referee(s, a)
      textReason(q.reason)
      need(p.held && p.room && !p.winner, 'EVENT_HOLD_REQUIRED')
      const r = await roomFor(c, p.room)
      need(
        r.authoritativePhase === 'SUSPENDED' &&
          ['SIMULATION_FAILED', 'VERSION_UNAVAILABLE'].includes(r.recoveryReason),
        'EVENT_FAULT_REQUIRED',
      )
      p.removedRooms.push(p.room)
      p.room = null
      p.held = false
      return { pair: p.id, voidRoom: r.matchId, reason: r.recoveryReason }
    }
    if (!['hold', 'release', 'correct', 'award'].includes(q.type))
      need(!blocked(s, p), 'EVENT_PAIR_HELD')
    if (q.type === 'room') {
      organizer(s, a)
      if (p.room) return { roomId: p.room, pair: p.id }
      return { roomId: await openRoom(c, s, p), pair: p.id }
    }
    if (q.type === 'hold' || q.type === 'release') {
      referee(s, a)
      textReason(q.reason)
      need(q.type === 'hold' ? !p.held : p.held)
      p.held = q.type === 'hold'
      await advance(c, s)
      return {
        pair: p.id,
        held: p.held,
        withdrawnRooms: Object.values(s.pairs).flatMap((x) => x.removedRooms),
      }
    }
    const before = p.winner
    let source = null
    if (q.type === 'consume') {
      permit(a.id === s.owner || a.id === s.referee)
      need(!p.held && p.room && p.room === q.roomId, 'EVENT_PAIR_HELD')
      const r = await roomFor(c, p.room)
      need(
        r.competition?.eventId === s.id &&
          r.competition.pairing === p.id &&
          r.authoritativePhase === 'FINISHED' &&
          r.rulesState.winner,
        'EVENT_RESULT_UNAVAILABLE',
      )
      need(q.resultRevision === r.revision, 'EVENT_STALE_REVISION')
      if (p.winner) {
        need(p.decidedRevision === r.revision && p.kind === 'settled', 'EVENT_RESULT_ALREADY_RULED')
        return { pair: p.id, winner: p.winner }
      }
      p.winner = r.rulesState.winner === 'A' ? p.a : p.b
      p.kind = 'settled'
      p.decidedRevision = r.revision
      source = {
        roomId: r.matchId,
        roomRevision: r.revision,
        lastShotId: r.lastShotId,
        reasons: r.rulesState.reasons,
      }
    } else if (q.type === 'correct' || q.type === 'no-show' || q.type === 'award') {
      referee(s, a)
      textReason(q.reason)
      need(q.winner === p.a || q.winner === p.b)
      if (q.type === 'correct') {
        need(p.held && p.winner, 'EVENT_HOLD_REQUIRED')
      } else if (q.type === 'award') {
        need(p.held && p.room && !p.winner, 'EVENT_HOLD_REQUIRED')
        const r = await roomFor(c, p.room)
        need(
          ['AIMING', 'DECISION', 'FINISHED'].includes(r.authoritativePhase),
          'EVENT_RULING_UNAVAILABLE',
        )
        source = { roomId: r.matchId, roomRevision: r.revision, lastShotId: r.lastShotId }
      } else {
        need(
          !p.winner &&
            p.room &&
            !p.held &&
            Date.now() >= p.openedAt + s.preset.noShowGraceSeconds * 1000,
          'EVENT_GRACE_PENDING',
        )
        const r = await roomFor(c, p.room)
        need(r.authoritativePhase === 'LOBBY', 'EVENT_NO_SHOW_UNAVAILABLE')
        const lost = q.winner === p.a ? 'B' : 'A'
        need(
          Object.entries(r.roster).some(([seat, v]) => seat[0] === lost && !v.ready) &&
            Object.entries(r.roster).every(([seat, v]) => seat[0] === lost || v.ready),
          'EVENT_NO_SHOW_UNAVAILABLE',
        )
      }
      p.held = false
      p.kind = q.type
      p.winner = q.winner
      p.decidedRevision = s.revision + 1
    } else need(false, 'EVENT_UNKNOWN_ACTION')
    await advance(c, s)
    return {
      pair: p.id,
      winner: p.winner,
      previousWinner: before,
      source,
      champion: s.champion ?? null,
      withdrawnRooms: Object.values(s.pairs).flatMap((x) => x.removedRooms),
    }
  }
}
