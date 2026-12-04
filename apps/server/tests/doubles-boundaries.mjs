import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import pg from 'pg'
import { startServer } from '../main.mjs'
import { origin, client, command, headers, result, snapshot } from './clients.mjs'

test(
  'strict doubles keeps occupied seats, rejects changes and tactical messages, and drops an unread observer without blocking the match',
  { timeout: 30000 },
  async () => {
    const url = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
    assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    const admin = new pg.Client({ connectionString: url.href })
    await admin.connect()
    const name = 'rookie_doubles_edge_test_' + randomUUID().replaceAll('-', '')
    await admin.query('CREATE DATABASE ' + name)
    const db = new URL(url)
    db.pathname = '/' + name
    const sockets = []
    let app
    try {
      app = await startServer({ databaseUrl: db.href, port: 0, origins: [origin] })
      const port = app.port
      const enroll = async (path, body) => {
        const r = await headers(port, 'POST', path, body)
        assert(r.ok)
        return r.json()
      }
      const join = async (a) => {
        const seat = await client(port, a)
        sockets.push(seat)
        return seat
      }
      const host = await enroll('/api/rooms', {
        sport: 'snooker',
        format: 'doubles',
        observerPolicy: 'live',
      })
      const route = '/api/rooms/' + host.matchId
      const seats = { A1: await join(host) }
      for (const s of ['A2', 'B2', 'B1'])
        seats[s] = await join(
          await enroll(route + '/join', { inviteToken: host.inviteToken, seat: s }),
        )
      const watch = await join(await enroll(route + '/watch', { watchToken: host.watchToken }))
      await seats.A1.until((e) => e.type === 'snapshot' && e.seats.every((s) => s.connected))
      const baseline = snapshot(seats.A1)
      await Promise.all(
        Object.values(seats).map((p) => result(p, command(p, 'room.ready', {}, baseline))),
      )
      await Promise.all(
        Object.values(seats).map((p) =>
          p.until((e) => e.type === 'snapshot' && e.authoritativePhase === 'AIMING'),
        ),
      )
      const current = snapshot(seats.A1),
        striker = seats[current.rulesState.active]
      const partner = seats[striker.auth.seat[0] + (striker.auth.seat[1] === '1' ? '2' : '1')]
      const shot = {
        shot: {
          aimRadians: 0,
          cueSpeedMps: 1.2,
          tipSide: 0,
          tipTop: 0,
          elevationRadians: 0,
          declaration: { kind: 'none' },
        },
      }
      await result(
        striker,
        command(striker, 'shot.commit', { ...shot, configFingerprint: '0'.repeat(64) }),
        'CONFIG_MISMATCH',
      )
      await result(partner, command(partner, 'team.ping', { x: 0.2, y: 0.3 }), 'INVALID_SCHEMA')
      assert(!striker.log.some((e) => e.type === 'team.ping'))
      const from = striker.log.length
      partner.ws.terminate()
      const absent = await striker.until(
        (e) =>
          e.type === 'snapshot' &&
          e.seats.some((s) => s.seat === partner.auth.seat && !s.connected),
        from,
      )
      assert.equal(absent.rulesState.active, current.rulesState.active)
      const held = command(striker, 'shot.commit', shot)
      await result(striker, held, 'WAITING_FOR_RECONNECT')
      const returning = await join(partner.auth)
      assert.equal(returning.auth.seat, partner.auth.seat)
      await striker.until((e) => e.type === 'snapshot' && e.seats.every((s) => s.connected), from)
      assert.equal(snapshot(striker).revision, current.revision)
      assert.deepEqual(snapshot(striker).rulesState, current.rulesState)
      // Exercise the production WebSocket backpressure policy with a real peer that stops reading.
      // The payloads below are load fixtures sent to this observer only, separate from the match ledger.
      const facing = [...app.authority.observers.sockets.values()].find(
        (ws) => ws.actor?.id === host.matchId,
      )
      assert(facing)
      watch.ws.pause()
      const packet = { type: 'fixture.pressure', data: 'x'.repeat(32000) }
      let sends = 0,
        peak = 0
      while (facing.readyState === 1 && sends < 1024) {
        app.authority.send(facing, packet)
        peak = Math.max(peak, facing.bufferedAmount)
        sends++
      }
      assert.equal(facing.readyState, 2)
      assert(peak > 1024 * 1024 && sends < 1024)
      const ended = once(watch.ws, 'close')
      watch.ws.resume()
      const same = await result(striker, held)
      const ready = await striker.until(
        (e) => e.type === 'shot.ready' && e.shotId === same.commandId,
      )
      const [code] = await ended
      assert.equal(code, 4008)
      const after = await striker.until(
        (e) => e.type === 'snapshot' && e.lastShotId === same.commandId,
      )
      assert.equal(after.configFingerprint, current.configFingerprint)
      const checks = {
        date: new Date().toISOString(),
        sport: 'snooker doubles',
        changedConfig: 'CONFIG_MISMATCH',
        tacticalMessage: 'INVALID_SCHEMA',
        messagesDeliveredToPartner: 0,
        missingSeat: 'WAITING_FOR_RECONNECT',
        resumedSameSeat: true,
        restoredRules: true,
        slowObserver: {
          payloadBytes: packet.data.length,
          issued: sends,
          peakSocketBytes: peak,
          closeCode: code,
        },
        playerReceivedTrace: !!ready.traceHash,
        playerSettled: true,
      }
      await writeFile(
        new URL('../evidence/doubles-boundaries.json', import.meta.url),
        JSON.stringify(checks, null, 2) + '\n',
      )
      console.log(checks)
    } finally {
      for (const p of sockets) p.ws.terminate()
      await app?.close()
      await admin.query('DROP DATABASE ' + name)
      await admin.end()
    }
  },
)
