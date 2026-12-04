import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import https from 'node:https'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { X509Certificate } from 'node:crypto'
import WebSocket from 'ws'
import { phoneBridge } from '../phone/bridge.mjs'
import { cameraIdentity } from '../phone/identity.mjs'
function inbox(ws) {
  const messages = [],
    waits = []
  ws.on('message', (b) => {
    const m = JSON.parse(b)
    const i = waits.findIndex((w) => w.match(m))
    if (i < 0) messages.push(m)
    else waits.splice(i, 1)[0].resolve(m)
  })
  return {
    messages,
    async get(match) {
      const i = messages.findIndex(match)
      if (i >= 0) return messages.splice(i, 1)[0]
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error('Expected transport event')),
          3500,
        )
        waits.push({
          match,
          resolve: (m) => {
            clearTimeout(timer)
            resolve(m)
          },
        })
      })
    },
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  tx = (ws, v) =>
    ws.send(JSON.stringify(v.t === 'input' ? { at: Date.now(), ...v } : v))
test('single-use Wi-Fi invitation, verified local TLS, fenced input, reconnection and close', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'rookie-cue-test-')),
    s = http.createServer(),
    clients = []
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  const origin = 'http://127.0.0.1:' + s.address().port
  const bridge = phoneBridge({
    assets: async (n) => Buffer.from('fixture:' + n),
    address: () => '127.0.0.1',
    identity: (ip) => cameraIdentity(ip, tmp),
    allowedHost: (r) =>
      r.headers.origin === origin && r.headers.host === new URL(origin).host,
  })
  s.on('upgrade', (r, s, h) => {
    if (!bridge.upgrade(r, s, h)) s.destroy()
  })
  const sock = (url, opts) => {
    const ws = new WebSocket(url, opts)
    ws.on('error', () => {})
    clients.push(ws)
    return ws
  }
  try {
    const denied = sock(origin.replace('http', 'ws') + '/cue/host', {
      origin: 'http://other.invalid',
    })
    assert.match((await once(denied, 'error'))[0].message, /403/)
    const desktop = sock(origin.replace('http', 'ws') + '/cue/host', {
        origin,
      }),
      di = inbox(desktop)
    const invite = await di.get((m) => m.t === 'invite'),
      address = new URL(invite.url),
      key = address.hash.slice(1).split('~')[0]
    const settings = await (
      await fetch(address.origin + '/connection.json')
    ).json()
    const cert = new X509Certificate(
      Buffer.from(
        await (await fetch(address.origin + '/camera.cer')).arrayBuffer(),
      ),
    )
    assert.equal(cert.fingerprint256, invite.fingerprint)
    const body = await new Promise((ok, fail) =>
      https
        .get(settings.secureOrigin + '/', { ca: cert.toString() }, (r) => {
          let t = ''
          r.on('data', (b) => (t += b))
          r.on('end', () => ok(t))
        })
        .on('error', fail),
    )
    assert.equal(body, 'fixture:index.html')
    assert.equal((await fetch(address.origin + '/api/rooms')).status, 404)
    const phoneUrl = settings.secureOrigin.replace('https', 'wss') + '/cue',
      opts = { origin: settings.secureOrigin, ca: cert.toString() }
    const phone = sock(phoneUrl, opts),
      pi = inbox(phone)
    await once(phone, 'open')
    tx(phone, { t: 'join', key })
    const first = await pi.get((m) => m.t === 'paired')
    await di.get((m) => m.t === 'phone' && m.up)
    const duplicate = sock(phoneUrl, opts)
    await once(duplicate, 'open')
    tx(duplicate, { t: 'join', key })
    assert.equal((await once(duplicate, 'close'))[0], 4001)
    const state = {
      rev: 5,
      aim: true,
      shoot: true,
      label: 'At the table',
      power: 42,
      side: 0,
      top: 0,
      choices: [],
    }
    tx(desktop, { t: 'state', state })
    await pi.get((m) => m.t === 'state' && m.state.rev === 5)
    tx(phone, {
      t: 'input',
      at: Date.now() - 2000,
      seq: 1,
      rev: 5,
      input: { kind: 'shoot' },
    })
    for (const [seq, rev, input] of [
      [1, 4, { kind: 'shoot' }],
      [2, 5, { kind: 'power', value: 813 }],
      [3, 5, { kind: 'choice', id: 'hidden' }],
      [4, 5, { kind: 'aim', delta: 0.01 }],
      [4, 5, { kind: 'shoot' }],
    ])
      tx(phone, { t: 'input', seq, rev, input })
    assert.equal((await di.get((m) => m.t === 'input')).input.kind, 'aim')
    await wait(60)
    assert.ok(!di.messages.some((m) => m.t === 'input'))
    tx(desktop, {
      t: 'state',
      state: {
        ...state,
        rev: 6,
        aim: false,
        shoot: false,
        choices: [{ id: 'confirm', label: 'Black' }],
      },
    })
    await pi.get((m) => m.t === 'state' && m.state.rev === 6)
    tx(phone, { t: 'input', seq: 5, rev: 6, input: { kind: 'shoot' } })
    tx(phone, {
      t: 'input',
      seq: 6,
      rev: 6,
      input: { kind: 'choice', id: 'confirm' },
    })
    assert.equal((await di.get((m) => m.t === 'input')).input.id, 'confirm')
    phone.close()
    await di.get((m) => m.t === 'phone' && !m.up)
    const second = sock(phoneUrl, opts),
      si = inbox(second)
    await once(second, 'open')
    tx(second, { t: 'join', key: first.key })
    const resumed = await si.get((m) => m.t === 'paired')
    assert.notEqual(resumed.key, first.key)
    await si.get((m) => m.t === 'state' && m.state.rev === 6)
    second.close()
    await di.get(m=>m.t==='phone'&&!m.up)
    const current=sock(phoneUrl,opts),ci=inbox(current)
    await once(current,'open')
    tx(current,{t:'join',key:resumed.key,controls:2})
    await ci.get(m=>m.t==='paired')
    await di.get(m=>m.t==='phone'&&m.controls===2)
    tx(current,{t:'input',seq:1,rev:6,input:{kind:'choice',id:'confirm'}})
    await wait(40)
    assert.ok(!ci.messages.some(m=>m.t==='state'))
    assert.ok(!di.messages.some(m=>m.t==='input'))
    tx(desktop,{t:'state',state:{...state,rev:7,game:{sport:'pool',target:'8-ball'}}})
    await ci.get(m=>m.t==='state'&&m.state.rev===7&&m.state.game.target==='8-ball')
    tx(desktop,{t:'state',state:{...state,rev:8,aim:false,shoot:false,choices:[{id:'player-name',label:'Player name',field:'Guest'},{id:'back',label:'Back'}]}})
    await ci.get(m=>m.t==='state'&&m.state.rev===8)
    for(const [seq,input] of [[2,{kind:'choice',id:'player-name'}],[3,{kind:'choice',id:'back',text:'guest'}],[4,{kind:'choice',id:'player-name',text:'X'.repeat(41)}]])
      tx(current,{t:'input',rev:8,seq,input})
    tx(current,{t:'input',rev:8,seq:5,input:{kind:'choice',id:'player-name',text:'Match Guest'}})
    assert.deepEqual((await di.get(m=>m.t==='input')).input,{kind:'choice',id:'player-name',text:'Match Guest'})
    desktop.close()
    await once(current, 'close')
    await assert.rejects(fetch(address.origin + '/connection.json'))
    assert.ok(!di.messages.some((m) => m.t === 'input'))
  } finally {
    for (const c of clients) c.terminate()
    bridge.close()
    await new Promise((r) => s.close(r))
    await rm(tmp, { recursive: true, force: true })
  }
})
