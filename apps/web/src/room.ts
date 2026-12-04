import {isPrivateTable,type PrivateTable} from '../../../packages/domain/private-table'
import { decodeTrace, INLINE_TRACE_BYTES, INLINE_TRACE_PROTOCOL, wireDeclaration, type RoomSnapshot } from '../../../packages/protocol/index.ts'
import type { Player } from '../../../packages/club/career'
import {strokeId} from '../../../packages/domain/identifiers'
import type { Sport, Shot, ShotTrace } from '../../../packages/domain/index.ts'
import type { Choice, Declaration, Seat } from '../../../packages/rules/model.ts'
export type { RoomSnapshot }
export type Access = {
  server: string
  matchId: string
  seat: Seat | null
  role?: 'spectator' | 'player'
  format?: 'singles' | 'doubles'
  reconnectToken: string
  inviteToken?: string
  watchToken?: string
  quick?:boolean
  viaFriends?:boolean
}
type Command = Record<string, unknown> & { commandId: string; type: string }
export type RoomState = {
  snapshot: RoomSnapshot | null
  seat: Seat | null
  serverOffset: number
  connected: boolean
  broadcast?: { delaySeconds: number; opensAt: number | null }
  busy: boolean
  playback: { shotId: string; startAt: number; trace: ShotTrace } | null
  error: string
  attempt: number
  sharedLink?: string
  opponentCue?:{turnId:string;revision:number;angle:number}
}
const key = 'rookie-private-room-v1'
const epoch = () => performance.timeOrigin + performance.now()
const normalize = (raw: string) => {
  const u = new URL(raw)
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password)
    throw Error('Enter an HTTP or HTTPS room address.')
  return u.origin
}
function recover(): { access: Access; pending: Command | null } | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(key) || 'null')
    return r?.access?.reconnectToken ? r : null
  } catch {
    return null
  }
}
export function lastRoom() {
  return recover()?.access ?? null
}
export function inviteLink(a: Access, watch = false) {
  const u = new URL('/', a.server)
  u.hash = new URLSearchParams(
    watch
      ? { room: a.matchId, watch: a.watchToken || '' }
      : { room: a.matchId, invite: a.inviteToken || '' },
  ).toString()
  if (!watch && a.format === 'doubles') u.hash += '&format=doubles'
  return u.href
}
export function parseInvite(value: string) {
  const u = new URL(value.trim())
  const p = new URLSearchParams(u.hash.slice(1)),
    matchId = p.get('room'),
    inviteToken = p.get('invite') || p.get('watch'),
    watch = p.has('watch') && !p.has('invite')
  if (!matchId || !inviteToken || matchId.length > 128 || inviteToken.length > 256)
    throw Error('Paste the complete private room invitation.')
  return { server: normalize(u.origin), matchId, inviteToken, watch }
}
async function post(server: string, path: string, body: unknown) {
  const response = await fetch(server + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw Error(
      String(data.code || data.error || 'Private room unavailable.')
        .replaceAll('_', ' ')
        .toLowerCase(),
    )
  }
  return response.json()
}
export type ObserverPolicy = 'disabled' | 'live' | 'delayed'
export async function createRoom(
  server: string,
  sport: Sport,
  format: 'singles' | 'doubles' = 'singles',
  observerPolicy: ObserverPolicy = 'disabled',
  player?: Player,
  strict=false,
  options:{presentation:PrivateTable;targetWins:1|2|3}|undefined=undefined,
): Promise<Access> {
  const origin = normalize(server),
    body = { sport, format, observerPolicy, player,...options,...(sport==='pool'&&!strict?{poolCalls:'black'}:{}) }
  return { ...(await post(origin, '/api/rooms', body)), server: origin, format }
}
export async function joinRoom(invite: string, seat?: Seat, player?: Player): Promise<Access> {
  const { server, matchId, inviteToken, watch } = parseInvite(invite)
  return {
    seat: null,
    ...(await post(
      server,
      '/api/rooms/' + encodeURIComponent(matchId) + (watch ? '/watch' : '/join'),
      watch ? { watchToken: inviteToken } : { inviteToken, player, ...(seat ? { seat } : {}) },
    )),
    server,
  }
}
export class RoomClient {
  private state: RoomState
  private subs = new Set<() => void>()
  private socket?: WebSocket
  private stopped = false
  private retryTimer?: ReturnType<typeof setTimeout>
  private traceAbort?: AbortController
  private fetchingShot: string | null = null
  private waitingForClock: RoomState['playback'] = null
  private clockTimers: ReturnType<typeof setTimeout>[] = []
  private clockRequests = new Set<number>()
  private clockSamples = 0
  private bestClockRtt = Infinity
  private bestClockOffset = 0
  private clockConfirmed = false
  private lastSync = -Infinity
  private pending: Command | null
  private previewAllowed=false
  private watchAt: number | null = null
  private wireClock?: { server: number; received: number }
  private previewAt=-Infinity
  private previewTimer?:ReturnType<typeof setTimeout>
  private previewDraft?:{turnId:string;revision:number;angle:number}
  private watchReturn = () => {
    if (document.hidden) this.stopSync()
    else if (this.state.connected) {
      this.sync()
      if(this.watchAt!==null)this.send({type:'spectator.seek',protocolVersion:1,at:this.watchAt})
      else this.send({ type: 'snapshot.request', protocolVersion: 1 })
      if (this.pending) this.send(this.pending)
    }
  }
  constructor(public access: Access) {
    // Older invitations and the original singles response identify a player by seat.
    // The server independently authenticates the reconnect token for every command.
    this.access={...access,role:access.role??(access.seat?'player':'spectator')}
    const old = recover()
    this.pending = old?.access.matchId === access.matchId ? old.pending : null
    this.state = {
      snapshot: null,
      seat: access.seat,
      serverOffset: 0,
      connected: false,
      busy: !!this.pending,
      playback: null,
      error: '',
      attempt: 0,
    }
    document.addEventListener('visibilitychange', this.watchReturn)
    this.persist()
    this.connect()
  }
  get = () => this.state
  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    return () => {
      this.subs.delete(fn)
    }
  }
  private patch(update: Partial<RoomState>) {
    this.state = { ...this.state, ...update }
    for (const fn of this.subs) fn()
  }
  private persist() {
    try {
      sessionStorage.setItem(key, JSON.stringify({ access: this.access, pending: this.pending }))
    } catch {}
  }
  serverNow = () => epoch() + this.state.serverOffset
  broadcastNow = () => this.wireClock
    ? this.wireClock.server + Math.max(0, epoch()-this.wireClock.received)
    : this.serverNow()
  seekBroadcast(at: number | null) {
    const from=this.state.snapshot?.broadcastFrom
    if(this.access.role!=='spectator'||!this.state.connected||!from)return
    // Leave room for a frame of network jitter at the moving live edge.
    const edge=Math.max(this.wireClock?.server??from,Math.floor(this.broadcastNow()-150))
    this.watchAt=at===null?null:Math.max(from,Math.min(edge,Math.floor(at)))
    this.send({type:'spectator.seek',protocolVersion:1,at:this.watchAt})
  }
  async readLastShot(id:string,signal:AbortSignal) {
    if(id!==this.state.snapshot?.lastShotId||!/^[-\w]{16,80}$/.test(id))throw Error('This stroke is no longer selected.')
    const url=new URL('/api/rooms/'+encodeURIComponent(this.access.matchId)+'/replays/'+encodeURIComponent(id),this.access.server)
    const options:RequestInit={headers:{Authorization:'Bearer '+this.access.reconnectToken},signal,
      redirect:'error',cache:'no-store',credentials:'omit'}
    const [response,metadata]=await Promise.all([fetch(url,options),this.access.role==='spectator'?fetch(url.href+'/meta',options).catch(()=>null):null])
    if(!response.ok)throw Error('The replay could not be opened. Try again from the broadcast.')
    const trace=await verifiedReplay(response)
    const data=metadata?.ok?await metadata.json():null
    const score=data?.shotId===id&&data.matchId===this.access.matchId&&data.traceHash===response.headers.get('x-trace-sha256')?data.score:null
    const before:RoomSnapshot['rulesState']|undefined=score?.before?.sport===trace.sport?score.before:undefined
    const broadcast:RoomSnapshot['broadcast']|undefined=before?score.broadcast:undefined
    return {trace,before,broadcast}
  }
  private send(body: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(body))
  }
  private stopSync() {
    for (const timer of this.clockTimers) clearTimeout(timer)
    this.clockTimers = []
    this.clockRequests.clear()
  }
  private clockProbe = () => {
    if(this.stopped||document.hidden||!this.state.connected)return
    const clientTime=epoch()
    this.clockRequests.add(clientTime)
    this.send({type:'time.sync',clientTime,protocolVersion:1})
  }
  presentationReady() {
    // GPU compilation can delay every response in the initial burst. Add two quiet
    // samples after scene setup without replacing a better estimate from binding.
    if(this.stopped||document.hidden||!this.state.connected)return
    this.clockProbe()
    this.clockTimers.push(setTimeout(this.clockProbe,175))
  }
  private sync() {
    this.stopSync()
    if (document.hidden || !this.state.connected) return
    this.lastSync = performance.now()
    this.clockSamples = 0
    this.bestClockRtt = Infinity
    this.clockProbe()
    // A few staggered replies let a busy network or renderer lose a sample without moving impact.
    for (const delay of [75, 200, 425]) this.clockTimers.push(setTimeout(this.clockProbe, delay))
  }
  private clockReply(clientTime: number, serverTime: number, receivedAt: number) {
    if (!this.clockRequests.delete(clientTime) || !Number.isFinite(serverTime)) return
    const rtt = receivedAt - clientTime
    if (!(rtt >= 0 && rtt < 4000)) return
    this.clockSamples++
    if (rtt < this.bestClockRtt) {
      this.bestClockRtt = rtt
      this.bestClockOffset = serverTime - (clientTime + rtt / 2)
    }
    const confirmed = this.clockSamples >= 2
    performance.clearMarks('rookie:clock-sync')
    performance.mark('rookie:clock-sync', { detail: {
      rttMs: rtt, bestRttMs: this.bestClockRtt, offsetMs: this.bestClockOffset,
      sampleCount: this.clockSamples, confirmed,
    } })
    if (!confirmed) return
    this.clockConfirmed = true
    const playback = this.waitingForClock
    this.waitingForClock = null
    if (playback || this.state.serverOffset !== this.bestClockOffset)
      this.patch({ serverOffset: this.bestClockOffset, ...(playback ? { playback } : {}) })
  }
  private connect() {
    if (this.stopped) return
    const url = new URL('/ws', this.access.server)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(url, INLINE_TRACE_PROTOCOL)
    this.socket = ws
    ws.onopen = () => {
      this.send({
        type: 'match.resume',
        protocolVersion: 1,
        matchId: this.access.matchId,
        reconnectToken: this.access.reconnectToken,
      })
    }
    ws.onmessage = (e) => {
      if (ws === this.socket && !this.stopped) {
        try {
          const now = performance.now()
          const receivedAt = performance.timeOrigin +
            (Number.isFinite(e.timeStamp) && e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now)
          this.receive(JSON.parse(e.data), receivedAt)
        } catch {
          this.patch({ error: 'The room sent unreadable data.' })
        }
      }
    }
    ws.onclose = (e) => {
      if (this.stopped || this.socket !== ws) return
      clearTimeout(this.previewTimer);this.previewTimer=undefined;this.previewDraft=undefined;this.previewAllowed=false
      this.stopSync()
      this.clockConfirmed = false
      if (e.code === 4001 || e.code === 4003) {
        this.patch({
          connected: false,
          opponentCue:undefined,
          busy: false,
          error:
            e.code === 4001
              ? 'Your seat is open in another window.'
              : 'This seat has expired. Return to the clubhouse.',
        })
        return
      }
      const attempt = this.state.attempt + 1
      this.patch({
        connected: false,
        opponentCue:undefined,
        attempt,
        error: 'Connection interrupted. Reconnecting to your seat…',
      })
      this.retryTimer = setTimeout(
        () => this.connect(),
        Math.min(8000, 350 * 2 ** Math.min(5, attempt)),
      )
    }
    ws.onerror = () => {
      if (ws.readyState === WebSocket.OPEN) ws.close()
    }
  }
  private receive(m: Record<string, any>, receivedAt: number) {
    if (m.matchId && m.matchId !== this.access.matchId) return
    if(Number.isFinite(m.serverTime))this.wireClock={server:m.serverTime,received:receivedAt}
    switch (m.type) {
      case 'session.bound': {
        this.previewAllowed=m.cuePreview===true&&m.role==='player'
        this.access = { ...this.access, reconnectToken: m.reconnectToken, seat: m.seat, role:m.role==='spectator'?'spectator':'player' }
        this.persist()
        this.patch({
          connected: true,
          seat: m.seat,
          broadcast:m.role==='spectator'?{delaySeconds:m.delaySeconds??0,opensAt:m.opensAt??null}:undefined,
          attempt: 0,
          error: '',
        })
        this.send({ type: 'session.confirm', protocolVersion: 1 })
        this.sync()
        if(this.watchAt!==null&&this.access.role==='spectator')this.send({type:'spectator.seek',protocolVersion:1,at:this.watchAt})
        if (this.pending) this.send(this.pending)
        return
      }
      case 'cue.preview': {
        const s=this.state.snapshot
        if(s?.authoritativePhase==='AIMING'&&s.rulesState.active===m.seat&&this.state.seat!==m.seat&&s.turnId===m.turnId&&s.revision===m.revision&&Number.isFinite(m.angle))
          this.patch({opponentCue:{turnId:s.turnId,revision:s.revision,angle:m.angle}})
        return
      }
      case 'time.sync': {
        this.clockReply(m.clientTime, m.serverTime, receivedAt)
        return
      }
      case 'observer.wait':
        return
      case 'snapshot': {
        const s = m as RoomSnapshot
        if(s.observer&&(s.watchAt??null)!==this.watchAt)return
        if (this.state.snapshot && s.eventSequence < this.state.snapshot.eventSequence && !(s.observer&&this.watchAt!==null)) return
        const ended = s.authoritativePhase !== 'PLAYBACK' && s.authoritativePhase !== 'SIMULATING'
        if (ended) {
          this.traceAbort?.abort()
          this.fetchingShot = null
          this.waitingForClock = null
        }
        this.patch({
          snapshot: s,
          playback: ended ? null : this.state.playback,
        })
        return
      }
      case 'match.suspended':
        this.patch({ error: 'The authority paused this match. Your score and turn are preserved.' })
        return
      case 'replay.shared': {
        if (!/^[\w-]{16,80}$/.test(m.shotId) || !/^[\w-]{32,128}$/.test(m.token)) return
        const url = new URL('/', this.access.server)
        url.hash = new URLSearchParams({
          replay: m.shotId,
          room: this.access.matchId,
          grant: m.token,
        }).toString()
        this.patch({ sharedLink: url.href })
        return
      }
      case 'shot.ready': {
        if(m.observer&&this.state.snapshot?.currentShotId!==m.shotId)return
        if (performance.now() - this.lastSync > 60000 || (!this.clockConfirmed && performance.now() - this.lastSync > 4000)) this.sync()
        if (this.state.playback?.shotId !== m.shotId && this.fetchingShot !== m.shotId && this.waitingForClock?.shotId !== m.shotId)
          void this.fetchTrace(m)
        return
      }
      case 'command.accepted':
      case 'command.rejected': {
        if (m.commandId && this.pending?.commandId === m.commandId) {
          this.pending = null
          this.persist()
          this.patch({ busy: false })
        }
        if (m.type === 'command.rejected')
          this.patch({
            error: String(m.code || 'Command rejected')
              .replaceAll('_', ' ')
              .toLowerCase(),
          })
        return
      }
      case 'session.error':
      case 'error':
        this.patch({ error: String(m.code || m.message || 'Unable to resume the room.') })
        return
    }
  }
  private async fetchTrace(m: Record<string, any>) {
    this.traceAbort?.abort()
    const abort = new AbortController()
    this.traceAbort = abort
    this.fetchingShot = m.shotId
    this.waitingForClock = null
    try {
      const url = new URL(m.traceUrl, this.access.server)
      const prefix = '/api/rooms/' + encodeURIComponent(this.access.matchId) + '/replays/'
      if (url.origin !== this.access.server || !url.pathname.startsWith(prefix))
        throw Error('Unrecognized replay location.')
      let trace:ShotTrace|undefined
      if(!m.observer&&typeof m.traceGzip==='string'&&Number.isInteger(m.byteLength)&&m.byteLength>0&&
        m.byteLength<=INLINE_TRACE_BYTES&&m.traceGzip.length===4*Math.ceil(m.byteLength/3)){
        try{
          const data=Uint8Array.from(atob(m.traceGzip),char=>char.charCodeAt(0))
          if(data.length===m.byteLength)trace=await decodeTrace(data,m.traceHash)
        }catch{/* A damaged socket attachment gets one authenticated read of the same pinned trace. */}
      }
      if(!trace){
        const r = await fetch(url, {
          headers: { Authorization: 'Bearer ' + this.access.reconnectToken },
          signal: abort.signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
        })
        if (!r.ok) throw Error('Could not load the authoritative shot.')
        trace = await readTraceResponse(r, m.traceHash, m.byteLength)
      }
      if (!abort.signal.aborted && !this.stopped) {
        const playback = { shotId: m.shotId, startAt: m.playbackStartAt, trace }
        if (this.clockConfirmed) this.patch({ playback, error: '' })
        else this.waitingForClock = playback
      }
    } catch (e) {
      if (!abort.signal.aborted && !this.stopped) this.patch({ error: (e as Error).message })
    } finally {
      if (this.traceAbort === abort) this.fetchingShot = null
    }
  }
  command(type: string, extra: Record<string, unknown> = {}) {
    const s = this.state.snapshot
    if (!s || this.pending || !this.state.connected || !s.allowedActions.includes(type)) return
    const wire = {
      protocolVersion: 1,
      type,
      matchId: s.matchId,
      commandId: strokeId(),
      expectedRevision: s.revision,
      turnId: s.turnId,
      configFingerprint: s.configFingerprint,
      ...extra,
    }
    this.pending = wire
    this.persist()
    this.patch({ busy: true, error: '' })
    this.send(wire)
  }
  shareReplay() {
    const shotId = this.state.snapshot?.lastShotId
    if (this.state.connected && this.state.seat && shotId)
      this.send({ type: 'replay.share', protocolVersion: 1, shotId })
  }
  ready = () => this.command('room.ready')
  previewCue(angle:number){
    const s=this.state.snapshot
    if(!this.previewAllowed||!s?.allowedActions.includes('shot.commit')||document.hidden||!Number.isFinite(angle))return
    this.previewDraft={turnId:s.turnId,revision:s.revision,angle:Math.atan2(Math.sin(angle),Math.cos(angle))}
    if(this.previewTimer)return
    const flush=()=>{
      this.previewTimer=undefined
      const d=this.previewDraft,current=this.state.snapshot
      if(!d||!current?.allowedActions.includes('shot.commit')||!this.state.connected||this.state.busy||document.hidden||current.turnId!==d.turnId||current.revision!==d.revision)return
      this.previewAt=performance.now()
      this.send({type:'cue.preview',protocolVersion:1,...d})
    }
    const remaining=440-(performance.now()-this.previewAt)
    if(remaining<=0)flush()
    else this.previewTimer=setTimeout(flush,remaining)
  }
  commit = (shot: Shot, d: Declaration) =>
    this.command('shot.commit', {
      shot: { ...shot, elevationRadians: 0, declaration: wireDeclaration(d) },
    })
  place = (x: number, y: number) => this.command('cue.place', { x, y })
  choose = (choice: Choice) => this.command('decision.choose', { choice })
  claimFrame = () => this.command('match.claim_frame')
  vote = () => this.command('match.rematch_vote')
  dispose(forget = false) {
    this.stopped = true
    clearTimeout(this.previewTimer)
    this.stopSync()
    this.waitingForClock = null
    clearTimeout(this.retryTimer)
    this.traceAbort?.abort()
    this.socket?.close()
    document.removeEventListener('visibilitychange', this.watchReturn)
    this.subs.clear()
    if (forget)
      try {
        sessionStorage.removeItem(key)
      } catch {}
  }
}

/** The native application owns the child process and closes it on quit. */
export async function startNativeRoomService(server: string) {
  const bridge = window.webkit?.messageHandlers?.rookieHost
  if (
    !window.__ROOKIE_NATIVE_OFFLINE__ ||
    !bridge ||
    normalize(server) !== (window.__ROOKIE_MATCH_SERVICE__ || 'http://127.0.0.1:4191')
  )
    return
  try {
    const r = await fetch(server + '/api/health', { signal: AbortSignal.timeout(600) })
    if (r.ok && (await r.json()).service === 'rookie-private') return
  } catch {}
  await new Promise<void>((resolve, reject) => {
    const done = (code: string) => {
      clearTimeout(timer)
      window.removeEventListener('rookie:service', receive)
      if (code === 'READY') resolve()
      else
        reject(
          Error(
            code === 'NODE_MISSING'
              ? 'Install Node 22.13 or later to start a private table on this Mac.'
              : code === 'DATABASE_OFFLINE'
                ? 'Start local PostgreSQL to open a private table on this Mac.'
                : code === 'PORT_BUSY'
                  ? 'Another service has port 4191. Close it or choose a different match service.'
                  : 'The local match service could not start. Check PostgreSQL and the match service address.',
          ),
        )
    }
    const receive = (e: Event) => done((e as CustomEvent<string>).detail)
    const timer = setTimeout(() => done('START_FAILED'), 8000)
    window.addEventListener('rookie:service', receive)
    bridge.postMessage('start-private')
  })
}

export async function readTraceResponse(r: Response, hash: string, expectedBytes?: number) {
  const size = Number(r.headers.get('content-length'))
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 14 * 1024 * 1024 ||
    (expectedBytes !== undefined && expectedBytes !== size) ||
    !r.body
  )
    throw Error('Unexpected shot size.')
  const bytes = new Uint8Array(size),
    reader = r.body.getReader()
  let written = 0
  while (true) {
    const part = await reader.read()
    if (part.done) break
    if (written + part.value.length > size) {
      await reader.cancel()
      throw Error('Oversized replay.')
    }
    bytes.set(part.value, written)
    written += part.value.length
  }
  if (written !== size) throw Error('Incomplete replay.')
  return decodeTrace(bytes, hash)
}
export async function readSharedReplay(link: string, signal: AbortSignal):Promise<{trace:ShotTrace;presentation?:PrivateTable}> {
  const url = new URL(link),
    p = new URLSearchParams(url.hash.slice(1))
  const match = p.get('room') || '',
    shot = p.get('replay') || '',
    grant = p.get('grant') || ''
  if (!/^[a-f0-9-]{36}$/i.test(match) || !/^[-\w]{16,80}$/.test(shot) || !/^[-\w]{32,128}$/.test(grant))
    throw Error('Invalid replay invitation.')
  const path=normalize(url.origin) + '/api/rooms/' + match + '/replays/' + shot
  const options:RequestInit={
    headers: { Authorization: 'Bearer ' + grant },
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    signal,
  }
  const [r,metadata]=await Promise.all([fetch(path,options),fetch(path+'/meta',options).catch(()=>null)])
  if (!r.ok)
    throw Error(
      'This replay is unavailable. A delayed broadcast must reach the shot before its replay opens.',
    )
  const trace=await verifiedReplay(r)
  // Original replay links remain playable on authorities predating presentation metadata.
  if(!metadata?.ok)return {trace}
  const data=await metadata.json()
  if(data.matchId!==match||data.shotId!==shot||data.sport!==trace.sport||data.traceVersion!==1||data.traceHash!==r.headers.get('x-trace-sha256'))
    throw Error('Replay details do not match this stroke.')
  const table=data.matchConfig?.presentation
  const presentation:PrivateTable|undefined=data.matchConfig?.ranked?{venue:'arena',timber:'walnut',cloth:'match'}:isPrivateTable(table)?table:undefined
  return {trace,presentation}
}
function verifiedReplay(r:Response) {
  const hash = r.headers.get('x-trace-sha256') || ''
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Missing replay fingerprint.')
  return readTraceResponse(r, hash)
}
