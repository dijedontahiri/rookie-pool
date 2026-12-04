import pg from 'pg'
import { open, readFile, unlink } from 'node:fs/promises'
import { request } from 'node:http'
import { request as tlsRequest } from 'node:https'
import { provision } from './desk.mjs'
import { secret, sha } from '../match.mjs'

const [mode, ...args] = process.argv.slice(2)
if (['provision', 'rotate', 'revoke'].includes(mode)) {
  if (process.env.ROOKIE_COMPETITION_ENABLED !== '1' || !process.env.ROOKIE_DATABASE_URL)
    throw Error(
      'This operation requires explicit competition enablement and the dedicated database URI',
    )
  const pool = new pg.Pool({ connectionString: process.env.ROOKIE_DATABASE_URL }),
    id = args[0]
  try {
    if (mode === 'revoke') {
      const r = await pool.query(
        'UPDATE rookie_competition.identities SET enabled=false WHERE id=$1',
        [id],
      )
      if (!r.rowCount) throw Error('Unknown account')
    } else {
      const out = mode === 'provision' ? args[2] : args[1]
      if (!out) throw Error('Provide a NEW private output path for the credential')
      const file = await open(out, 'wx', 0o600)
      try {
        let grant
        if (mode === 'provision') grant = await provision(pool, id, args[1])
        else {
          const token = secret()
          const r = await pool.query(
            'UPDATE rookie_competition.identities SET token_hash=$2,enabled=true WHERE id=$1 RETURNING role',
            [id, sha(token)],
          )
          if (!r.rowCount) throw Error('Unknown account')
          grant = { id, role: r.rows[0].role, token }
        }
        await file.writeFile(JSON.stringify(grant) + '\n')
      } catch (e) {
        await unlink(out).catch(() => {})
        throw e
      } finally {
        await file.close()
      }
    }
    console.log('Updated event identity ' + id)
  } finally {
    await pool.end()
  }
} else if (mode === 'action' || mode === 'show') {
  const token = process.env.ROOKIE_EVENT_TOKEN_FILE
    ? JSON.parse(await readFile(process.env.ROOKIE_EVENT_TOKEN_FILE, 'utf8')).token
    : process.env.ROOKIE_EVENT_TOKEN
  if (!token || args.length !== 1)
    throw Error('Supply ROOKIE_EVENT_TOKEN_FILE and a request JSON file or event ID')
  const url = new URL(
    '/api/competition/action',
    process.env.ROOKIE_EVENT_ORIGIN ?? 'http://127.0.0.1:4191',
  )
  const payload =
    mode === 'action'
      ? await readFile(args[0])
      : Buffer.from(JSON.stringify({ type: 'show', eventId: args[0] }))
  if (payload.length > 24000) throw Error('Request too large')
  const req = (url.protocol === 'https:' ? tlsRequest : request)(
    url,
    {
      method: 'POST',
      headers: {
        Origin: url.origin,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
    },
    (res) => {
      res.pipe(process.stdout)
      res.on('end', () => {
        process.stdout.write('\n')
        if (res.statusCode !== 200) process.exitCode = 1
      })
    },
  )
  req.on('error', (e) => {
    process.stderr.write(e.message + '\n')
    process.exitCode = 1
  })
  req.end(payload)
} else {
  console.log(
    'provision ACCOUNT_ID organizer|referee|reviewer|participant PRIVATE_OUTPUT\nrotate ACCOUNT_ID PRIVATE_OUTPUT\nrevoke ACCOUNT_ID\nshow EVENT_ID\naction REQUEST.json',
  )
}
