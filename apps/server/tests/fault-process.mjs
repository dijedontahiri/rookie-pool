import { startServer } from '../main.mjs'
import { origin } from './clients.mjs'

// Test process only. Cut the process at a committed transaction boundary.
const [databaseUrl, port, stage] = process.argv.slice(2)
const app = await startServer({ databaseUrl, port: Number(port), origins: [origin], leadMs: 700 })
const a = app.authority
const crash = () => process.kill(process.pid, 'SIGKILL')
if (stage === 'scheduled') a.timer = crash
if (stage === 'settled') {
  const broadcast = a.broadcast.bind(a)
  a.broadcast = (id, event) => (event?.type === 'shot.settled' ? crash() : broadcast(id, event))
}
process.send({ port: app.port })
