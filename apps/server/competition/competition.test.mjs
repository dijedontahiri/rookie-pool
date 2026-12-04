import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import pg from 'pg'
import { startServer } from '../main.mjs'
import { provision } from './desk.mjs'
import { drawBracket, standings } from './bracket.mjs'
import { expectedFingerprint, fingerprints, layout } from '../match.mjs'
import { client, command, result, snapshot, headers, origin, wait } from '../tests/clients.mjs'

test('seeded brackets distribute byes and independently recalculate updated ratings', () => {
  for (let n = 2; n <= 32; n++) {
    const teams = Array.from({ length: n }, (_, i) => 'team-' + i),
      one = drawBracket(teams, 'recorded-seed'),
      two = drawBracket(teams.toReversed(), 'recorded-seed')
    assert.deepEqual(one, two)
    const first = Object.values(one).filter((p) => p.round === 1)
    assert.equal(new Set(first.flatMap((p) => [p.a, p.b]).filter(Boolean)).size, n)
    assert(first.every((p) => p.a || p.b))
  }
  assert.deepEqual(standings([{ a: 'A', b: 'B', winner: 'B' }]), [
    { entry: 'B', rating: 1212, played: 1 },
    { entry: 'A', rating: 1188, played: 1 },
  ])
})
test(
  'synthetic organizer, two reviewers, referee and actual seated WS competitors through official result correction',
  { timeout: 120000 },
  async () => {
    const adminURL = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
    assert(['localhost', '127.0.0.1', '[::1]'].includes(adminURL.hostname))
    const admin = new pg.Client({ connectionString: adminURL.href })
    await admin.connect()
    const name = 'rookie_event_test_' + randomUUID().replaceAll('-', '')
    await admin.query('CREATE DATABASE ' + name)
    const db = new URL(adminURL)
    db.pathname = '/' + name
    let app
    const sockets = [],
      keys = {}
    try {
      app = await startServer({
        databaseUrl: db.href,
        port: 0,
        origins: [origin],
        competitionEnabled: false,
      })
      assert.equal(
        (await headers(app.port, 'POST', '/api/competition/action', { type: 'show' })).status,
        404,
      )
      await app.close()
      app = await startServer({
        databaseUrl: db.href,
        port: 0,
        origins: [origin],
        competitionEnabled: true,
      })
      for (const [role, ids] of Object.entries({
        organizer: ['director'],
        referee: ['official'],
        reviewer: ['rules-reader', 'table-reader'],
        participant: ['seat-one', 'seat-two', 'seat-three', 'seat-four'],
      })) {
        for (const id of ids) keys[id] = (await provision(app.authority.db.pool, id, role)).token
      }
      async function act(who, q, err) {
        const r = await headers(app.port, 'POST', '/api/competition/action', q, keys[who])
        const value = await r.json()
        if (err) assert.equal(value.code, err, JSON.stringify(value))
        else assert.equal(r.status, 200, JSON.stringify(value))
        return value
      }
      const releaseSha256 = createHash('sha256')
        .update(await readFile(new URL('../../web/dist/offline.json', import.meta.url)))
        .digest('hex')
      async function make(mode = 'bracket', sport = 'pool', format = 'singles') {
        const create = {
          type: 'create',
          id: randomUUID(),
          mode,
          sport,
          format,
          releaseSha256,
          title: 'Synthetic closed QA',
          season: 'test-only',
          capacity: 8,
          deadline: Date.now() + (mode === 'bracket' ? 2200 : 60000),
          reviewers: ['table-reader', 'rules-reader'],
          referee: 'official',
        }
        const created = await act('director', create)
        assert.deepEqual(await act('director', create), created)
        const eid = created.eventId
        if(sport==='pool' && process.env.ROOKIE_TEST_LEGACY_EVENT==='1'){
          // Restore a pre-pin event in this disposable DB before any review. The
          // complete approval, check-in, pairing, opening stroke and ruling use
          // the production operations and the historical preset fingerprint.
          const pool=app.authority.db.pool
          const {rows}=await pool.query('SELECT state FROM rookie_competition.events WHERE id=$1',[eid])
          const old=rows[0].state
          assert.equal(old.preset.poolRackProfile,'rookie-pool-tight-rack-v2')
          delete old.preset.poolRackProfile
          old.fingerprint=fingerprints(old.preset);created.fingerprint=old.fingerprint
          await pool.query('UPDATE rookie_competition.events SET state=$2 WHERE id=$1',[eid,old])
        }
        const show = (who = 'director') => act(who, { type: 'show', eventId: eid })
        const write = async (who, type, fields = {}, err) => {
          const state = await show(who)
          return act(
            who,
            { type, id: randomUUID(), eventId: eid, expectedRevision: state.revision, ...fields },
            err,
          )
        }
        await write('director', 'open', {}, 'EVENT_REVIEW_REQUIRED')
        const evidence = {
          fingerprint: created.fingerprint,
          approved: true,
          qualification: 'Synthetic QA role, not a human accreditation',
          report:
            'Synthetic fixture only. This checks the evidence gate and is not an independent approval.',
        }
        await write('rules-reader', 'review', { ...evidence, scope: 'rules' })
        await write(
          'rules-reader',
          'review',
          { ...evidence, scope: 'physics' },
          'EVENT_INDEPENDENT_REVIEW_REQUIRED',
        )
        await write('director', 'open', {}, 'EVENT_REVIEW_REQUIRED')
        await write('table-reader', 'review', { ...evidence, scope: 'physics' })
        await write('director', 'open')
        return { eid, show, write, fp: created.fingerprint, deadline: create.deadline }
      }
      const e = await make()
      const people = ['seat-one', 'seat-two', 'seat-three', 'seat-four']
      for (const who of people)
        await e.write('director', 'register', { entry: who, members: [who] })
      await e.write('seat-one', 'room', { pair: '1.0' }, 'EVENT_PAIRING_UNAVAILABLE')
      for (const who of people.slice(0, 3)) await e.write(who, 'check-in', { fingerprint: e.fp })
      await e.write('director', 'draw', {}, 'EVENT_DEADLINE_PENDING')
      await wait(Math.max(0, e.deadline - Date.now() + 2))
      await e.write('seat-four', 'check-in', { fingerprint: e.fp }, 'EVENT_CHECKIN_CLOSED')
      const draw = await e.write('director', 'draw')
      assert.equal(draw.entrants, 3)
      let s = await e.show()
      const semi = s.pairs.find((p) => p.round === 1 && p.a && p.b)
      const first = await e.write('director', 'room', { pair: semi.id })
      const r = (
        await app.authority.db.pool.query('SELECT state FROM rookie_private.rooms WHERE id=$1', [
          first.roomId,
        ])
      ).rows[0].state
      assert.equal(expectedFingerprint(r), r.configFingerprint)
      if(process.env.ROOKIE_TEST_LEGACY_EVENT==='1')assert(!Object.hasOwn(r.matchConfig,'poolRackProfile'))
      else assert.equal(r.matchConfig.poolRackProfile,'rookie-pool-tight-rack-v2')
      assert.deepEqual(r.balls,layout('pool',r.matchConfig.rackSeed,1,r.matchConfig.poolRackProfile))
      assert.equal(r.matchConfig.ranked, true)
      assert.equal(r.matchConfig.assistance, 'none')
      assert.equal(r.matchConfig.observerPolicy.delaySeconds, 45)
      const joined = []
      for (const [entry, seat] of [
        [semi.a, 'A1'],
        [semi.b, 'B1'],
      ]) {
        const ticket = await act(entry, { type: 'access', eventId: e.eid, pair: semi.id })
        assert.equal(ticket.seat, seat)
        const denial = await headers(app.port, 'POST', '/api/rooms/' + first.roomId + '/join', {
          inviteToken: ticket.inviteToken,
          seat: seat === 'A1' ? 'B1' : 'A1',
        })
        assert.equal(denial.status, 403)
        const auth = await (
          await headers(app.port, 'POST', '/api/rooms/' + first.roomId + '/join', {
            inviteToken: ticket.inviteToken,
          })
        ).json()
        assert.equal(auth.seat, seat)
        const c = await client(app.port, auth)
        joined.push(c)
        sockets.push(c.ws)
      }
      const base = await joined[0].until(
        (m) => m.type === 'snapshot' && m.seats.every((v) => v.connected),
      )
      assert(!('eventInvites' in base))
      await Promise.all(joined.map((c) => result(c, command(c, 'room.ready', {}, base))))
      await Promise.all(
        joined.map((c) =>
          c.until((m) => m.type === 'snapshot' && m.authoritativePhase === 'AIMING'),
        ),
      )
      const opening = await joined[0].until(
        (m) => m.type === 'snapshot' && m.authoritativePhase === 'AIMING',
      )
      const striker = joined.find((c) => c.auth.seat === opening.rulesState.active)
      const physical = command(striker, 'shot.commit', {
        shot: {
          aimRadians: 0,
          cueSpeedMps: 3.2,
          elevationRadians: 0,
          tipSide: 0,
          tipTop: 0,
          declaration: { kind: 'none' },
        },
      })
      await result(striker, physical)
      const ready = await striker.until(
        (m) => m.type === 'shot.ready' && m.shotId === physical.commandId,
      )
      await Promise.all(
        joined.map((c) =>
          c.until((m) => m.type === 'snapshot' && m.lastShotId === physical.commandId),
        ),
      )
      const exportReplay = await act('official', {
        type: 'replay',
        eventId: e.eid,
        pair: semi.id,
        roomId: first.roomId,
        shotId: physical.commandId,
      })
      const replayToken = new URLSearchParams(exportReplay.fragment.slice(1)).get('grant')
      assert.equal((await headers(app.port, 'GET', ready.traceUrl, null, replayToken)).status, 403)
      await e.write('official', 'warning', {
        pair: semi.id,
        member: semi.a,
        reason: 'Synthetic table conduct warning for audit coverage.',
      })
      await result(
        joined[0],
        command(joined[0], 'match.concede', { scope: 'match', confirmed: true }),
      )
      const finished = await joined[0].until(
        (m) => m.type === 'snapshot' && m.authoritativePhase === 'FINISHED',
      )
      assert(!finished.allowedActions.includes('match.rematch_vote'))
      const consume = {
        id: randomUUID(),
        type: 'consume',
        eventId: e.eid,
        expectedRevision: (await e.show()).revision,
        pair: semi.id,
        roomId: first.roomId,
        resultRevision: finished.revision,
      }
      const won = await act('official', consume)
      assert.deepEqual(await act('official', consume), won)
      assert.equal(won.winner, semi.b)
      let ratings = await act('director', { type: 'ratings', eventId: e.eid })
      assert.deepEqual(
        ratings.ratings.map((r) => r.rating),
        [1212, 1188],
      )
      s = await e.show()
      const final = s.pairs.find((p) => p.round === 2)
      const downstream = await e.write('director', 'room', { pair: final.id })
      await e.write(
        'director',
        'hold',
        { pair: semi.id, reason: 'Synthetic pending review' },
        'EVENT_FORBIDDEN',
      )
      await e.write('official', 'hold', { pair: semi.id, reason: 'Synthetic pending review' })
      await e.write('director', 'room', { pair: final.id }, 'EVENT_PAIR_HELD')
      const fix = await e.write('official', 'correct', {
        pair: semi.id,
        winner: semi.a,
        reason: 'Synthetic correction to exercise bracket invalidation.',
      })
      assert(fix.withdrawnRooms.includes(downstream.roomId))
      ratings = await act('director', { type: 'ratings', eventId: e.eid })
      assert.equal(ratings.ratings[0].entry, semi.a)
      const roomHold = await app.authority.db.pool.query(
        "SELECT state->>'reviewHold' AS reason FROM rookie_private.rooms WHERE id=$1",
        [downstream.roomId],
      )
      assert.equal(roomHold.rows[0].reason, 'BRACKET_SUPERSEDED')
      const audit = await act('official', { type: 'audit', eventId: e.eid })
      assert.equal(audit.reviews.length, 2)
      assert(audit.actions.some((x) => x.kind === 'correct' && x.reason.includes('Synthetic')))
      assert.equal(audit.actions.filter((x) => x.kind === 'consume').length, 1)
      assert.equal(
        audit.actions.find((x) => x.kind === 'consume').effect.source.lastShotId,
        physical.commandId,
      )
      const currentFinal = (await e.show()).pairs.find((p) => p.round === 2)
      const finalRoom = await e.write('director', 'room', { pair: currentFinal.id })
      const finalists = []
      for (const entry of [currentFinal.a, currentFinal.b]) {
        const ticket = await act(entry, { type: 'access', eventId: e.eid, pair: currentFinal.id })
        const grant = await (
          await headers(app.port, 'POST', '/api/rooms/' + finalRoom.roomId + '/join', {
            inviteToken: ticket.inviteToken,
          })
        ).json()
        const c = await client(app.port, grant)
        sockets.push(c.ws)
        finalists.push(c)
      }
      const line = await finalists[0].until(
        (m) => m.type === 'snapshot' && m.seats.every((v) => v.connected),
      )
      await Promise.all(finalists.map((c) => result(c, command(c, 'room.ready', {}, line))))
      await Promise.all(
        finalists.map((c) =>
          c.until((m) => m.type === 'snapshot' && m.authoritativePhase === 'AIMING'),
        ),
      )
      await e.write('official', 'hold', {
        pair: currentFinal.id,
        reason: 'Synthetic supervised final ruling.',
      })
      const finalAward = await e.write('official', 'award', {
        pair: currentFinal.id,
        winner: semi.a,
        reason: 'Synthetic supervised match award. Original physical record retained.',
      })
      assert.equal(finalAward.champion, semi.a)
      const q = await make('queue', 'snooker', 'doubles')
      for (const [entry, members] of [
        ['one-pair', people.slice(0, 2)],
        ['two-pair', people.slice(2)],
      ]) {
        await q.write('director', 'register', { entry, members })
        for (const who of members) await q.write(who, 'check-in', { fingerprint: q.fp })
      }
      const lonely = await q.write('seat-one', 'queue.enter')
      assert.equal(lonely.state, 'waiting')
      assert(lonely.options.includes('offline-practice'))
      assert.equal((await q.write('seat-one', 'queue.cancel')).state, 'out')
      await q.write('seat-one', 'queue.enter')
      const paired = await q.write('seat-three', 'queue.enter')
      assert.equal(paired.state, 'paired')
      const teamTicket = await act('seat-two', {
        type: 'access',
        eventId: q.eid,
        pair: paired.pair,
      })
      assert.equal(teamTicket.seat, 'A2')
      assert.deepEqual((await act('director', { type: 'ratings', eventId: q.eid })).ratings, [])
      await q.write(
        'official',
        'no-show',
        { pair: paired.pair, winner: 'one-pair', reason: 'Synthetic grace check' },
        'EVENT_GRACE_PENDING',
      )
      for (const who of people.slice(0, 2)) {
        const ticket = await act(who, { type: 'access', eventId: q.eid, pair: paired.pair })
        const grant = await (
          await headers(app.port, 'POST', '/api/rooms/' + ticket.matchId + '/join', {
            inviteToken: ticket.inviteToken,
          })
        ).json()
        const c = await client(app.port, grant)
        sockets.push(c.ws)
        await result(c, command(c, 'room.ready'))
      }
      const fixture = await q.show()
      const opened = fixture.pairs.find((p) => p.id === paired.pair).openedAt
      await wait(Math.max(0, opened + 90000 - Date.now() + 5))
      const awarded = await q.write('official', 'no-show', {
        pair: paired.pair,
        winner: 'one-pair',
        reason: 'Both checked-in opponents missed the published room-ready grace.',
      })
      assert.equal(awarded.winner, 'one-pair')
      assert.equal(
        (await headers(app.port, 'GET', ready.traceUrl + '/meta', null, replayToken)).status,
        200,
      )
      const bytes = await (
        await headers(app.port, 'GET', ready.traceUrl, null, replayToken)
      ).arrayBuffer()
      assert.equal(createHash('sha256').update(Buffer.from(bytes)).digest('hex'), ready.traceHash)
      const doubles = await act('director', { type: 'ratings', eventId: q.eid })
      assert.equal(doubles.ratings[0].entry, 'seat-one+seat-two')
      assert.equal(doubles.ratings[0].rating, 1212)
      assert.equal(
        (await act('director', { type: 'ratings', eventId: e.eid })).ratings[0].entry,
        semi.a,
      )
      await q.write('seat-one', 'queue.enter')
      const again = await q.write('seat-three', 'queue.enter'),
        real = []
      for (const entry of people) {
        const ticket = await act(entry, { type: 'access', eventId: q.eid, pair: again.pair })
        const grant = await (
          await headers(app.port, 'POST', '/api/rooms/' + again.roomId + '/join', {
            inviteToken: ticket.inviteToken,
          })
        ).json()
        const c = await client(app.port, grant)
        sockets.push(c.ws)
        real.push(c)
      }
      const start = await real[0].until(
        (m) => m.type === 'snapshot' && m.seats.every((v) => v.connected),
      )
      await Promise.all(real.map((c) => result(c, command(c, 'room.ready', {}, start))))
      const active = await real[0].until(
        (m) => m.type === 'snapshot' && m.authoritativePhase === 'AIMING',
      )
      const by = real.find((c) => c.auth.seat === active.rulesState.active)
      await by.until((m) => m.type === 'snapshot' && m.authoritativePhase === 'AIMING')
      // A controlled worker failure after durable acceptance must preserve its room and replay ledger.
      app.authority.workers.reserve = () => ({
        run: async () => {
          throw Error('Synthetic worker failure')
        },
        release() {},
      })
      await result(
        by,
        command(by, 'shot.commit', {
          shot: {
            aimRadians: 0,
            cueSpeedMps: 2,
            elevationRadians: 0,
            tipSide: 0,
            tipTop: 0,
            declaration: { kind: 'none' },
          },
        }),
      )
      await by.until((m) => m.type === 'snapshot' && m.authoritativePhase === 'SUSPENDED')
      await q.write('official', 'hold', {
        pair: again.pair,
        reason: 'Synthetic worker incident under review.',
      })
      const noPenalty = await q.write('official', 'void', {
        pair: again.pair,
        reason: 'Synthetic infrastructure fault, retain original room.',
      })
      assert.equal(noPenalty.voidRoom, again.roomId)
      assert.equal(
        (await act('director', { type: 'ratings', eventId: q.eid })).ratings[0].played,
        1,
      )
      await q.write('director', 'cancel', { reason: 'Synthetic event finished' })
      assert.equal((await q.show()).status, 'cancelled')
    } finally {
      sockets.forEach((ws) => ws.terminate())
      await app?.close()
      await admin.query('DROP DATABASE ' + name)
      await admin.end()
    }
  },
)
