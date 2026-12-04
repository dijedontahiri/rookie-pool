import http from 'node:http'
import { phoneBridge, fileAssets } from './bridge.mjs'
const origin = process.env.ROOKIE_NATIVE_ORIGIN,
  root = process.env.ROOKIE_GAME_RESOURCES
if (!origin || !root || new URL(origin).origin !== origin)
  throw Error('Missing native game origin')
const server = http.createServer((_, res) => {
  res.writeHead(404)
  res.end()
})
const bridge = phoneBridge({
  assets: fileAssets(root),
  allowedHost: (req) =>
    req.headers.origin === origin &&
    req.headers.host === '127.0.0.1:' + server.address().port,
})
server.on('upgrade', (req, socket, head) => {
  if (!bridge.upgrade(req, socket, head)) socket.destroy()
})
server.listen(0, '127.0.0.1', () =>
  process.stdout.write(String(server.address().port) + '\n'),
)
function close() {
  bridge.close()
  server.close(() => process.exit(0))
}
process.stdin.resume()
process.stdin.once('end', close)
process.once('SIGTERM', close)
