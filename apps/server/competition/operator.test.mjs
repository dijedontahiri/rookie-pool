import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startServer } from '../main.mjs'

const run = promisify(execFile)
test(
  'operator CLI provisions owner-only credentials, reads a private event, rotates and revokes access',
  { timeout: 30000 },
  async () => {
    const adminURL = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
    assert(['localhost', '127.0.0.1', '[::1]'].includes(adminURL.hostname))
    const admin = new pg.Client({ connectionString: adminURL.href })
    await admin.connect()
    const name = 'rookie_desk_cli_test_' + randomUUID().replaceAll('-', '')
    await admin.query('CREATE DATABASE ' + name)
    const db = new URL(adminURL)
    db.pathname = '/' + name
    let app
    const dir = await mkdtemp(path.join(tmpdir(), 'rookie-operator-'))
    try {
      app = await startServer({ databaseUrl: db.href, port: 0, competitionEnabled: true })
      const script = fileURLToPath(new URL('./operator.mjs', import.meta.url))
      const env = {
        ...process.env,
        ROOKIE_DATABASE_URL: db.href,
        ROOKIE_COMPETITION_ENABLED: '1',
        ROOKIE_EVENT_ORIGIN: 'http://127.0.0.1:' + app.port,
      }
      const cli = (args, override) =>
        run(process.execPath, [script, ...args], { env: { ...env, ...override } })
      for (const [id, role] of [
        ['host', 'organizer'],
        ['ref', 'referee'],
        ['rules', 'reviewer'],
        ['table', 'reviewer'],
      ]) {
        const f = path.join(dir, id + '.json')
        const out = await cli(['provision', id, role, f])
        assert.equal(out.stdout.trim(), 'Updated event identity ' + id)
        assert.equal((await stat(f)).mode & 0o777, 0o600)
      }
      const c = path.join(dir, 'request.json'),
        creds = { ROOKIE_EVENT_TOKEN_FILE: path.join(dir, 'host.json') }
      const releaseSha256 = createHash('sha256')
        .update(await readFile(new URL('../../web/dist/offline.json', import.meta.url)))
        .digest('hex')
      await writeFile(
        c,
        JSON.stringify({
          type: 'create',
          id: randomUUID(),
          sport: 'snooker',
          format: 'singles',
          mode: 'bracket',
          season: 'qa',
          title: 'CLI synthetic test',
          capacity: 8,
          deadline: Date.now() + 60000,
          referee: 'ref',
          reviewers: ['rules', 'table'],
          releaseSha256,
        }),
      )
      const event = JSON.parse((await cli(['action', c], creds)).stdout)
      const info = JSON.parse((await cli(['show', event.eventId], creds)).stdout)
      assert.equal(info.status, 'draft')
      assert.equal(info.sport, 'snooker')
      await cli(['rotate', 'host', path.join(dir, 'next.json')])
      await assert.rejects(cli(['show', event.eventId], creds), (e) =>
        e.stdout.includes('EVENT_FORBIDDEN'),
      )
      const next = { ROOKIE_EVENT_TOKEN_FILE: path.join(dir, 'next.json') }
      assert.equal(JSON.parse((await cli(['show', event.eventId], next)).stdout).id, event.eventId)
      await cli(['revoke', 'host'])
      await assert.rejects(cli(['show', event.eventId], next), (e) =>
        e.stdout.includes('EVENT_FORBIDDEN'),
      )
    } finally {
      await app?.close()
      await admin.query('DROP DATABASE ' + name)
      await admin.end()
      await rm(dir, { recursive: true, force: true })
    }
  },
)
