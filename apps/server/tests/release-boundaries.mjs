import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import pg from 'pg'
import { startServer } from '../main.mjs'
import { origin, client, command, headers, result, snapshot } from './clients.mjs'

const receipt = new URL('../evidence/release-boundaries.json', import.meta.url)

test(
  'same receipt, schedule and settlement across abrupt process death before either broadcast',
  { timeout: 45000 },
  async () => {
    const url = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
    assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    const admin = new pg.Client({ connectionString: url.href })
    await admin.connect()
    const checks = []
    try {
      for (const fault of ['scheduled', 'settled']) {
        const name = 'rookie_crash_test_' + randomUUID().replaceAll('-', '')
        await admin.query('CREATE DATABASE ' + name)
        const db = new URL(url)
        db.pathname = '/' + name
        let app,
          child,
          players = []
        try {
          child = fork(new URL('./fault-process.mjs', import.meta.url), [db.href, '0', fault], {
            stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
          })
          const [{ port }] = await once(child, 'message')
          const exit = once(child, 'exit')
          const host = await (await headers(port, 'POST', '/api/rooms', { sport: 'pool' })).json()
          const guest = await (
            await headers(port, 'POST', '/api/rooms/' + host.matchId + '/join', {
              inviteToken: host.inviteToken,
            })
          ).json()
          const a = await client(port, host),
            b = await client(port, guest)
          players.push(a, b)
          await a.until((e) => e.type === 'snapshot' && e.seats.every((s) => s.connected))
          await Promise.all(
            players.map((p) => result(p, command(p, 'room.ready', {}, snapshot(a)))),
          )
          await Promise.all(
            players.map((p) =>
              p.until((e) => e.type === 'snapshot' && e.authoritativePhase === 'AIMING'),
            ),
          )
          const striker = players.find((p) => p.auth.seat === snapshot(a).rulesState.active)
          const commit = command(striker, 'shot.commit', {
            shot: {
              aimRadians: 0.73,
              cueSpeedMps: 1.35,
              tipSide: 0,
              tipTop: 0,
              elevationRadians: 0,
              declaration: { kind: 'none' },
            },
          })
          const ack = await result(striker, commit)
          const [, signal] = await exit
          assert.equal(signal, 'SIGKILL')
          const announcements = striker.log.filter(
            (e) => e.type === (fault === 'scheduled' ? 'shot.ready' : 'shot.settled'),
          ).length
          assert.equal(announcements, 0)
          app = await startServer({ databaseUrl: db.href, port, origins: [origin] })
          const reopened = await client(port, striker.auth)
          players.push(reopened)
          const stored = (
            await app.authority.db.pool.query(
              'SELECT start_at,end_at FROM rookie_private.shots WHERE room_id=$1 AND id=$2',
              [host.matchId, commit.commandId],
            )
          ).rows[0]
          if (fault === 'scheduled') {
            const info = await reopened.until(
              (e) => e.type === 'shot.ready' && e.shotId === commit.commandId,
            )
            assert.equal(info.playbackStartAt, Number(stored.start_at))
            assert.equal(info.settleNotBefore, Number(stored.end_at))
          }
          const end = await reopened.until(
            (e) => e.type === 'snapshot' && e.lastShotId === commit.commandId,
          )
          const retry = await result(reopened, commit)
          assert.deepEqual(
            [retry.acceptedAt, retry.acceptedRevision],
            [ack.acceptedAt, ack.acceptedRevision],
          )
          const dbPool = app.authority.db.pool
          const n = async (kind) =>
            Number(
              (
                await dbPool.query(
                  'SELECT count(*) n FROM rookie_private.events WHERE room_id=$1 AND kind=$2',
                  [host.matchId, kind],
                )
              ).rows[0].n,
            )
          assert.equal(await n('shot.scheduled'), 1)
          assert.equal(await n('shot.settled'), 1)
          assert.equal(end.currentShotId, null)
          assert.equal(end.authoritativePhase, 'DECISION')
          checks.push({
            fault,
            killSignal: signal,
            broadcastsBeforeDeath: announcements,
            schedules: 1,
            settlements: 1,
            originalReceipt: true,
            phase: end.authoritativePhase,
          })
        } finally {
          for (const p of players) p.ws.terminate()
          if (child?.exitCode === null && child?.signalCode === null) {
            const done = once(child, 'exit')
            child.kill('SIGKILL')
            await done
          }
          await app?.close()
          await admin.query('DROP DATABASE ' + name)
        }
      }
      await writeFile(
        receipt,
        JSON.stringify({ date: new Date().toISOString(), checks }, null, 2) + '\n',
      )
    } finally {
      await admin.end()
    }
  },
)
