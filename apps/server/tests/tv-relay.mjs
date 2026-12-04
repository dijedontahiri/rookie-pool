import assert from 'node:assert/strict'
import { once } from 'node:events'
import http from 'node:http'
import test from 'node:test'
import WebSocket from 'ws'
import { displayRelay } from '../phone/display.mjs'

const sdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'
async function fixture(t) {
  const messages = [],
    presence = []
  const host = { readyState: 1, send: (value) => messages.push(JSON.parse(value)) }
  const relay = displayRelay(host, (up) => presence.push(up)),
    server = http.createServer()
  server.on('upgrade', relay.upgrade)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const clients = []
  async function open(options) {
    const client = new WebSocket('ws://127.0.0.1:' + server.address().port + '/display', options)
    clients.push(client)
    await once(client, 'open')
    return client
  }
  t.after(async () => {
    for (const client of clients) client.terminate()
    relay.close()
    await new Promise((resolve) => server.close(resolve))
  })
  async function pair(client, tagged = true) {
    const paired = Promise.race([
      once(client, 'message').then(([data]) => JSON.parse(data).t),
      once(client, 'close').then(([code]) => 'closed ' + code),
    ])
    client.send(JSON.stringify({ t: 'join', key: relay.pin, ...(tagged ? { playback: 1 } : {}) }))
    assert.equal(await paired, 'paired')
  }
  return { messages, presence, relay, open, pair }
}

async function exercise(t, tagged) {
  const { messages, presence, relay, open, pair } = await fixture(t)
  const client = await open()
  const send = (packet) => client.send(JSON.stringify(packet))
  // A pong follows all messages ahead of its ping on this connection.
  async function delivered() {
    const pong = once(client, 'pong')
    client.ping()
    await pong
  }
  async function fromHost(packet, type) {
    const response = once(client, 'message')
    relay.signal(packet)
    const [data] = await response
    assert.equal(JSON.parse(data).t, type)
  }
  await pair(client, tagged)
  await fromHost({ t: 'display-offer', share: 1, sdp }, 'offer')
  if (!tagged) {
    send({ t: 'answer', sdp })
    send({ t: 'watching' })
    await delivered()
    assert.deepEqual(
      messages.slice(1).map((m) => m.t),
      ['display-answer', 'display-playing']
    )
    return
  }
  send({ t: 'playback', share: 1, playing: true, audio: true, muted: false })
  await delivered()
  assert.equal(messages.at(-1).playing, true)
  await fromHost({ t: 'display-stop' }, 'stop')
  await fromHost({ t: 'display-offer', share: 2, sdp }, 'offer')
  const old = messages.length
  send({ t: 'answer', share: 1, sdp })
  send({ t: 'watching' })
  send({ t: 'playback', playing: false, audio: true, muted: false })
  send({ t: 'playback', share: 1, playing: false, audio: true, muted: false })
  await delivered()
  assert.equal(messages.length, old)
  send({ t: 'answer', share: 2, sdp })
  send({ t: 'playback', share: 2, playing: false, audio: true, muted: false })
  await delivered()
  assert.deepEqual(
    messages.slice(old).map((m) => [m.t, m.share]),
    [
      ['display-answer', 2],
      ['display-playback', 2],
    ]
  )
  assert.deepEqual(presence, [true])
}
test('TV playback and answer messages belong to the active share', (t) => exercise(t, true))
test('older receivers can answer and acknowledge playback', (t) => exercise(t, false))
test('Disconnect TV frees a new receiver while the previous receiver cannot process its close handshake', async (t) => {
  const { presence, relay, open, pair } = await fixture(t)
  const previous = await open()
  await pair(previous)
  previous.pause()
  relay.signal({ t: 'display-disconnect' })
  assert.equal(relay.connected, false)
  const next = await open()
  await pair(next)
  const ended = once(previous, 'close')
  previous.resume()
  await ended
  assert.ok(relay.connected)
  assert.deepEqual(presence, [true, false, true])
})
test(
  'a lost receiver that stops replying to connection checks releases its pairing',
  { timeout: 23000 },
  async (t) => {
    const { presence, relay, open, pair } = await fixture(t)
    const previous = await open({ autoPong: false })
    await pair(previous)
    await once(previous, 'close')
    assert.equal(relay.connected, false)
    await pair(await open())
    assert.deepEqual(presence, [true, false, true])
  }
)
