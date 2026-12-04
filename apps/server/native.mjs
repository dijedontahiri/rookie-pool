import pg from 'pg'
import { userInfo } from 'node:os'
import { startServer } from './main.mjs'

// Only the Create table action in the native game invokes this process.
const origin = process.env.ROOKIE_NATIVE_ORIGIN
if (!origin || new URL(origin).origin !== origin) throw Error('Missing local game origin')
let app,
  closing = false
const close = async () => {
  if (closing) return
  closing = true
  await app?.close()
  process.exit(0)
}
process.on('SIGTERM', close)
process.stdin.resume()
process.stdin.on('end', close)
try {
  let url = process.env.ROOKIE_DATABASE_URL
  if (!url) {
    const user = userInfo().username
    const admin = new pg.Client({
      host: '/tmp',
      database: 'postgres',
      user,
      port: 5432,
      connectionTimeoutMillis: 3000,
    })
    await admin.connect()
    try {
      const found = await admin.query("SELECT 1 FROM pg_database WHERE datname='rookie_private'")
      if (!found.rowCount)
        try {
          await admin.query('CREATE DATABASE rookie_private')
        } catch (e) {
          if (e.code !== '42P04') throw e
        }
    } finally {
      await admin.end()
    }
    url = 'postgresql://' + encodeURIComponent(user) + '@localhost/rookie_private?host=%2Ftmp'
  }
  app = await startServer({
    databaseUrl: url,
    competitionEnabled: false,
    staticRoot: process.env.ROOKIE_GAME_RESOURCES,
    origins: [origin],
    port: Number(process.env.ROOKIE_PORT || 4191),
  })
  process.stdout.write('READY\n')
} catch (e) {
  process.stdout.write(
    e.code === 'EADDRINUSE'
      ? 'PORT_BUSY\n'
      : e.code === 'ECONNREFUSED' || e.code === 'ENOENT'
        ? 'DATABASE_OFFLINE\n'
        : 'START_FAILED\n',
  )
  process.exitCode = 1
  process.stdin.pause()
}
