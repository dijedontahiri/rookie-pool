import http from 'node:http'
import {displayRelay,pairingPin,attemptWindow} from './display.mjs'
import https from 'node:https'
import { networkInterfaces } from 'node:os'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { WebSocketServer } from 'ws'
import { validInput, validStatus,validCueBalls } from '../../../packages/phone/protocol.ts'
import { cameraIdentity } from './identity.mjs'

const code = () => randomBytes(24).toString('base64url')
const send = (socket, value) => {
  if (socket?.readyState === 1 && socket.bufferedAmount < 32 * 1024)
    socket.send(JSON.stringify(value))
}
const end = (socket, reason) => socket?.close(4001, reason)
const deny = (socket) =>
  socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
const listen = (server, address, port) =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, address, () => {
      server.removeListener('error', reject)
      resolve(server.address().port)
    })
  })
const mime = {
  '/': 'text/html; charset=utf-8',
  '/controller.js': 'text/javascript; charset=utf-8',
  '/control.css': 'text/css; charset=utf-8',
  '/font.woff2': 'font/woff2',
  '/sight.svg': 'image/svg+xml', '/tv':'text/html; charset=utf-8', '/display.js':'text/javascript; charset=utf-8', '/badge.svg':'image/svg+xml',
}
export function wirelessAddress() {
  const candidates = Object.entries(networkInterfaces()).filter(
    ([name]) =>
      !/^(utun|tun|tap|vmnet|docker|bridge|veth|awdl|llw|tailscale|zt)/i.test(
        name,
      ),
  )
  for (const [, addresses] of candidates.sort(
    ([a], [b]) =>
      Number(!/^(en|eth|wl)/i.test(a)) - Number(!/^(en|eth|wl)/i.test(b)),
  )) {
    const ip = addresses.find(
      (a) =>
        !a.internal &&
        a.family === 'IPv4' &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
    )
    if (ip) return ip.address
  }
  throw Error(
    'Connect this computer and phone to the same private Wi-Fi network, then try again.',
  )
}
/** The existing game listener accepts only the local host socket. The temporary LAN listener serves handset assets only. */
export function phoneBridge({
  assets,
  allowedHost,
  address = wirelessAddress,
  identity = cameraIdentity,
  inviteMs = 180_000,
  reconnectMs = 120_000,
}) {
  const desktop = new WebSocketServer({
    noServer: true,
    maxPayload: 65536,
    perMessageDeflate: false,
  })
  let current = null
  function upgrade(req, socket, head) {
    if (req.url !== '/cue/host') return false
    if (!allowedHost(req)) {
      deny(socket)
      return true
    }
    desktop.handleUpgrade(req, socket, head, (ws) => {
      void open(ws)
    })
    return true
  }
  async function open(host) {
    host.on('error', () => {})
    if (current) {
      send(host, {
        t: 'error',
        message: 'A phone controller is already open on this game service.',
      })
      end(host, 'Already in use')
      return
    }
    const lan = new WebSocketServer({
        noServer: true,
        maxPayload: 1024,
        perMessageDeflate: false,
      }),
      servers = [],
      transports = new Set()
    let phone = null,
      invite = code(), phonePin=pairingPin(),
      resume = '',
      rev = -1,
      state = null,
      closed = false,
      timer,
      nativeLink='',
      secureOrigin = '',
      plainOrigin = '',
      cert
    const checkPin=attemptWindow()
    const tv=displayRelay(host,up=>{if(up)clearTimeout(timer);else if(!closed&&!phone)expires(reconnectMs)})
    const session = { close }
    current = session
    function renewController(){
      const prior=phone;phone=null;resume='';invite=code();phonePin=pairingPin();end(prior,'Phone disconnected')
      if(!tv.connected)expires(inviteMs)
      send(host,{t:'phone-invite',url:plainOrigin+'/#'+invite+nativeLink,phonePin})
    }
    function close() {
      if (closed) return
      closed = true
      clearTimeout(timer)
      invite = ''
      resume = ''
      if (current === session) current = null
      for (const ws of lan.clients) ws.terminate()
      tv.close()
      lan.close()
      for (const s of servers) s.close()
      for (const socket of transports) socket.destroy()
      end(host, 'Session ended')
    }
    function expires(ms) {
      clearTimeout(timer)
      timer = setTimeout(() => {
        send(host, {
          t: 'error',
          message: 'Pairing expired. Open a new QR code to reconnect.',
        })
        close()
      }, ms)
      timer.unref()
    }
    host.on('close', close)
    expires(inviteMs)
    host.on('message', (buf, binary) => {
      try {
        if (binary) return close()
        const m = JSON.parse(buf)
        if(typeof m.t==='string'&&m.t.startsWith('display-')){tv.signal(m);return}
        if(m.t==='replace-phone'&&plainOrigin){renewController();return}
        if(m.t==='motion'&&state?.table&&!state.aim&&m.rev===rev&&validCueBalls(m.balls)){send(phone,{t:'motion',rev,balls:m.balls});return}
        if (m.t === 'marker' && typeof m.large === 'boolean') {
          send(phone, { t: 'marker', large: m.large })
          return
        }
        if (m.t === 'desk-status' && ['off','request','starting','active','unavailable'].includes(m.phase)) {
          send(phone,{t:'desk-status',phase:m.phase,locked:m.locked===true,armed:m.armed===true})
          return
        }
        if (m.t === 'state' && validStatus(m.state)) {
          state = m.state
          rev = state.rev
          send(phone, { t: 'state', state })
        }
      } catch {
        close()
      }
    })
    try {
      const ip = address()
      cert = await identity(ip).catch(() => null)
      if (closed) return
      const files = new Map()
      for (const [route, name] of Object.entries({
        '/': 'index.html',
        '/control.css': 'control.css',
        '/controller.js': 'controller.js',
        '/font.woff2': 'font.woff2',
        '/sight.svg': 'sight.svg', '/tv':'display.html', '/display.js':'display.js', '/badge.svg':'badge.svg',
      }))
        files.set(route, await assets(name))
      if (closed) return
      const serve = (req, res) => {
        const origin = req.socket.encrypted ? secureOrigin : plainOrigin
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader(
          'Permissions-Policy',
          'camera=(self), microphone=(), geolocation=()',
        )
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; script-src 'self'; connect-src 'self' " +
            origin.replace(/^http/, 'ws') + (secureOrigin?' '+secureOrigin:'') +
            "; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        if (
          !origin ||
          req.headers.host !== new URL(origin).host ||
          !['GET', 'HEAD'].includes(req.method)
        ) {
          res.writeHead(403)
          res.end()
          return
        }
        const route = req.url?.split('?')[0]
        let type = mime[route],
          body = files.get(route)
        if(route==='/camera-ready'&&req.socket.encrypted&&req.headers.origin===plainOrigin){
          res.setHeader('Access-Control-Allow-Origin',plainOrigin)
          res.setHeader('Vary','Origin')
          type='application/json'
          body=Buffer.from('{"camera":true}')
        }
        if (route === '/connection.json') {
          type = 'application/json'
          body = Buffer.from(
            JSON.stringify({
              secureOrigin,
              fingerprint: cert?.fingerprint ?? '',
              label: cert?.label ?? '',
            }),
          )
        }
        if (route === '/camera.cer' && cert) {
          type = 'application/x-x509-ca-cert'
          res.setHeader(
            'Content-Disposition',
            'attachment; filename="ROOKIE-Camera.cer"',
          )
          body = cert.der
        }
        if (!body) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': body.length,
        })
        res.end(req.method === 'HEAD' ? undefined : body)
      }
      async function start(server, scheme, preferredPort = 0) {
        servers.push(server)
        server.requestTimeout = 10000
        server.headersTimeout = 7000
        server.maxConnections = 24
        server.on('connection', (sock) => {
          transports.add(sock)
          sock.once('close', () => transports.delete(sock))
        })
        let origin = ''
        server.on('upgrade', (req, sock, head) => {
          if (
            closed ||
            !origin ||
            !['/cue','/display'].includes(req.url) ||
            req.headers.host !== new URL(origin).host ||
            req.headers.origin !== origin ||
            lan.clients.size >= 5
          ) {
            deny(sock)
            return
          }
          if(req.url==='/display')tv.upgrade(req,sock,head);else lan.handleUpgrade(req, sock, head, (ws) => acceptPhone(ws))
        })
        server.on('clientError', (_, s) => s.destroy())
        const port = await listen(server, ip, preferredPort).catch((e) => {
          if (preferredPort && e.code === 'EADDRINUSE')
            return listen(server, ip, 0)
          throw e
        })
        origin = `${scheme}://${ip}:${port}`
        if (closed) {
          server.close()
          throw Error('Pairing closed')
        }
        return origin
      }
      if (cert)
        secureOrigin = await start(
          https.createServer(
            { key: cert.key, cert: cert.cert, minVersion: 'TLSv1.2' },
            serve,
          ),
          'https',
          43978,
        )
      if (closed) return
      plainOrigin = await start(http.createServer(serve), 'http',43977)
      const pin = cert
        ? createHash('sha256')
            .update(new X509Certificate(cert.cert).raw)
            .digest('base64url')
        : ''
      nativeLink = secureOrigin
        ? '~' + new URL(secureOrigin).port + '~' + pin
        : ''
      send(host, {
        t: 'invite',
        url: plainOrigin + '/#' + invite + nativeLink, phonePin, displayPin:tv.pin, displayUrl:plainOrigin+'/tv',
        fingerprint: cert?.fingerprint ?? '',
        label: cert?.label ?? '',
      })
    } catch (e) {
      send(host, {
        t: 'error',
        message: e.message.startsWith('Connect ')
          ? e.message
          : 'The local phone connection could not start. Check Wi-Fi and reopen pairing.',
      })
      close()
    }
    function acceptPhone(ws) {
      let bound = false,
        lastSeq = 0,
        budget = 0,
        windowStart = Date.now(),
        heartbeat,
        alive = true
      ws.on('pong', () => {
        alive = true
      })
      const authTimer = setTimeout(() => {
        if (!bound) end(ws, 'Pairing required')
      }, 5000)
      ws.on('error', () => {})
      ws.on('close', () => {
        clearTimeout(authTimer)
        clearInterval(heartbeat)
        if (phone === ws) {
          phone = null
          if (!closed) {
            send(host, { t: 'phone', up: false })
            if(!tv.connected)expires(reconnectMs)
          }
        }
      })
      ws.on('message', (buf, binary) => {
        try {
          if (binary || closed) {
            end(ws, 'Invalid message')
            return
          }
          const m = JSON.parse(buf)
          if (!bound) {
            if (
              m.t !== 'join' ||
              typeof m.key !== 'string' ||
              !((invite && m.key === invite) || (resume && m.key === resume) || (phonePin && /^\d{6}$/.test(m.key) && checkPin() && m.key === phonePin))
            ) {
              end(ws, 'Pairing code expired')
              return
            }
            clearTimeout(authTimer)
            clearTimeout(timer)
            const prior = phone
            phone = ws
            bound = true
            invite = '';phonePin=''
            resume = code()
            end(prior, 'Moved to another connection')
            heartbeat = setInterval(() => {
              if (!alive) {
                ws.terminate()
                return
              }
              alive = false
              ws.ping()
            }, 8000)
            heartbeat.unref()
            send(ws, { t: 'paired', key: resume, time: Date.now() })
            if(m.controls===2){state=null;rev=-1}
            send(host, { t: 'phone', up: true, controls:m.controls===2?2:1 })
            if(state)send(ws,{t:'state',state})
            return
          }
          if (phone !== ws) return
          if (Date.now() - windowStart >= 1000) {
            windowStart = Date.now()
            budget = 0
          }
          if (++budget > 75) {
            end(ws, 'Input rate exceeded')
            return
          }
          if (m.t === 'marker' && typeof m.large === 'boolean') {
            send(host, { t: 'marker', large: m.large })
            return
          }
          if (m.t === 'desk-control' && ['request','off','release','arm'].includes(m.action)) {
            if (m.action==='arm' && (!state?.shoot || m.rev!==rev || !Number.isFinite(m.at) || Math.abs(Date.now()-m.at)>900)) return
            send(host,{t:'desk-control',action:m.action,rev,at:Date.now()})
            return
          }
          if (m.t === 'sync') {
            send(ws, { t: 'clock', time: Date.now() })
            return
          }
          if (m.t === 'mode' && typeof m.camera === 'boolean') {
            send(host, { t: 'mode', camera: m.camera })
            return
          }
          if (m.t === 'leave') {
            if(tv.connected)renewController();else close()
            return
          }
          if (
            m.t !== 'input' ||
            !Number.isSafeInteger(m.seq) ||
            m.seq <= lastSeq ||
            m.rev !== rev ||
            !Number.isFinite(m.at) ||
            Math.abs(Date.now() - m.at) > 900 ||
            !validInput(m.input)
          )
            return
          lastSeq = m.seq
          if (!state) return
          if (m.input.kind === 'choice') {
            if (!state.choices.some(c=>c.id===m.input.id&&(c.field===undefined)===(m.input.text===undefined))) return
          } else if (!state.aim || (m.input.kind === 'shoot' && !state.shoot))
            return
          send(host, { t: 'input', rev, at: m.at, seq: m.seq, input: m.input })
        } catch {
          end(ws, 'Invalid message')
        }
      })
    }
  }
  return {
    upgrade,
    close() {
      current?.close()
      desktop.close()
    },
  }
}
export const fileAssets = (root) => (name) =>
  readFile(path.join(root, 'handset', name))
