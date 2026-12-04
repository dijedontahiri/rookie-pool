import http from 'node:http'
import net from 'node:net'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'

/** Real HTTP and WebSocket clients use their ordinary transport. Delay each direction
 * on loopback to simulate a repeatable round trip. Only the upstream Host is rewritten. */
export async function startLatencyProxy(port, oneWayMs) {
  const upstream = '127.0.0.1:' + port
  const sockets = new Set()
  const server = http.createServer(async (req, res) => {
    await pause(oneWayMs)
    if (res.destroyed) return
    const forwarded = http.request(
      {
        host: '127.0.0.1',
        port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: upstream },
      },
      async (incoming) => {
        await pause(oneWayMs)
        if (res.destroyed) {
          incoming.destroy()
          return
        }
        res.writeHead(incoming.statusCode, incoming.headers)
        incoming.pipe(res)
      },
    )
    forwarded.on('error', () => res.destroy())
    req.pipe(forwarded)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('upgrade', (req, socket, head) => {
    const remote = net.connect(port, '127.0.0.1')
    const deliver = (to, data) =>
      setTimeout(() => {
        if (!to.destroyed) to.write(data)
      }, oneWayMs)
    remote.once('connect', () => {
      const offered = Object.entries({ ...req.headers, host: upstream }).map(
        ([name, value]) => name + ': ' + value,
      )
      deliver(
        remote,
        Buffer.from([req.method + ' ' + req.url + ' HTTP/1.1', ...offered, '', ''].join('\r\n')),
      )
      if (head.length) deliver(remote, head)
      socket.on('data', (data) => deliver(remote, data))
      remote.on('data', (data) => deliver(socket, data))
    })
    for (const [a, b] of [
      [socket, remote],
      [remote, socket],
    ]) {
      a.on('error', () => b.destroy())
      a.on('close', () => b.destroy())
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    port: server.address().port,
    close: async () => {
      const closed = once(server, 'close')
      server.close()
      for (const s of sockets) s.destroy()
      await closed
    },
  }
}
