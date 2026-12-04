import { screenTagReader } from '../../packages/phone/detector'
import { fineAimStep } from '../../packages/ui/cue-keys'
import { OpticalCue } from '../../packages/phone/tracking'
import {
  validStatus,
  type CueChoice,
  type CueStatus,
  type CueInput,
} from '../../packages/phone/protocol'
declare global {
  interface Window {
    rookieCueSocket?: () => WebSocket
    rookieCueHaptic?: (strength:number) => void
  }
}
const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
const button = (id: string) => el<HTMLButtonElement>(id)
const video = el<HTMLVideoElement>('video'),
  power = el<HTMLInputElement>('power'),
  setup = el<HTMLDialogElement>('setup'),
  desk = el<HTMLDialogElement>('desk')
const spinSheet=el<HTMLDialogElement>('spin-sheet'),optionsSheet=el<HTMLDialogElement>('options-sheet')
const fieldSheet=el<HTMLDialogElement>('field-sheet'),fieldValue=el<HTMLInputElement>('field-value')
let fieldId=''
let pendingChoice=0,choiceTimer=0
type ChoicePress = {
  button: HTMLButtonElement
  pointerId: number
  revision: number
  menu: string
  option?: CueChoice
}
let pressedChoice: ChoicePress | null = null
let choicesOpen=false
let feedback=true
try { feedback=localStorage.getItem('rookie-cue-feedback')!=='off' } catch {}
function pulse(ms:number) {
  if (!feedback || document.hidden) return
  if (window.rookieCueHaptic) window.rookieCueHaptic(ms)
  else navigator.vibrate?.(ms)
}
let deskPhase='off',deskLocked=false,deskArmed=false
const optical = new OpticalCue(),
  capture = document.createElement('canvas'),
  pixels = capture.getContext('2d', { willReadFrequently: true })!
let detector: ReturnType<typeof screenTagReader> | undefined,
  stream: MediaStream | null = null,
  captureTimer = 0,
  cameraRequest = 0,
  cameraStarting = false
let socket: WebSocket | undefined,
  seq = 0,
  paired = false,
  stopped = false,
  retry = 0,
  retryTimer = 0,
  fine = false
const idleStatus: CueStatus = {
  choices: [],
  rev: 0,
  aim: false,
  shoot: false,
  label: 'Waiting for the table',
  power: 42,
  side: 0,
  top: 0,
}
let status=idleStatus
let serverClock = 0,
  localClock = 0
const stampedTime = () =>
  Math.round(serverClock + performance.now() - localClock)
const keyStore = 'rookie-cue-key',
  invitation = location.hash.slice(1).split('~')
let key = invitation[0],
  nativeRoute = invitation.length === 3 ? invitation.slice(1).join('~') : ''
try {
  if (nativeRoute) sessionStorage.setItem('rookie-cue-route', nativeRoute)
  else if(!key) nativeRoute = sessionStorage.getItem('rookie-cue-route') ?? ''
  else sessionStorage.removeItem('rookie-cue-route')
} catch {}
try {
  if (!key) key = sessionStorage.getItem(keyStore) ?? ''
} catch {}
const connection = fetch('/connection.json')
  .then(async (r) => {
    if (!r.ok) throw Error()
    return (await r.json()) as {
      secureOrigin: string
      fingerprint: string
      label: string
    }
  })
  .catch(() => null)
function hint(s: string) {
  el('hint').textContent = s
}
function send(m: unknown) {
  if (paired && socket?.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify(m))
}
type Adjustment = Extract<CueInput, {kind:'aim'|'power'|'spin'}>
const pending = new Map<Adjustment['kind'], Adjustment>()
const unacknowledged = new Map<number, {input:Adjustment; expires:number}>()
let flushTimer = 0, expiryTimer = 0, shootTimer = 0, firedRevision = -1
let drag: number | null = null, wheelX: number | null = null
let touchDraw:{id:number;start:number;revision:number;power:number|null}|null=null
let spinPointer:number|null=null
let pointerEndedAt=-Infinity
const wrap = (radians:number) => Math.atan2(Math.sin(radians), Math.cos(radians))
function discard() {
  clearTimeout(choiceTimer);pendingChoice=0
  pressedChoice = null
  clearTimeout(flushTimer)
  clearTimeout(expiryTimer)
  clearTimeout(shootTimer)
  flushTimer = expiryTimer = shootTimer = 0
  pending.clear()
  unacknowledged.clear()
  drag = wheelX = null
  spinPointer=null
  if(touchDraw){pointerEndedAt=performance.now();touchDraw=null;delete button('shoot').dataset.draw}
  optical.cancel()
  if(deskArmed)send({t:'desk-control',action:'release'})
  if(spinSheet.open)spinSheet.close()
  if(fieldSheet.open)fieldSheet.close()
}
function paintDraft() {
  let bearing = status.bearing ?? 0, strength = status.power, side = status.side, top = status.top
  const apply = (input:Adjustment) => {
    if (input.kind === 'aim') bearing += input.delta
    else if (input.kind === 'power') strength = input.value
    else { side = input.side; top = input.top }
  }
  for (const sent of unacknowledged.values()) apply(sent.input)
  for (const input of pending.values()) apply(input)
  const degrees = wrap(bearing) * 180 / Math.PI
  const angle = Math.abs(degrees) < .005 ? '0.00' : degrees.toFixed(2)
  for (const dial of [el('aim'), el('wheel')]) dial.setAttribute('aria-valuenow', angle)
  el('bearing').textContent = angle + '°'
  el('wheel').style.setProperty('--wheel-offset', (degrees * 14) % 12 + 'px')
  power.value = String(strength)
  el('strength').textContent = Math.round(strength) + '%'
  for (const spot of document.querySelectorAll<HTMLElement>('#spin i,.spin-preview i')){
    spot.style.left = 50 + side * 43 + '%'
    spot.style.top = 50 - top * 43 + '%'
  }
}
function expireMissingEchoes() {
  expiryTimer = 0
  const now = performance.now()
  for (const [id, sent] of unacknowledged) {
    if (sent.expires > now) {
      expiryTimer = window.setTimeout(expireMissingEchoes, Math.ceil(sent.expires - now))
      break
    }
    unacknowledged.delete(id)
  }
  paintDraft()
}
function transmit(input:CueInput) {
  const id = ++seq
  if (input.kind !== 'shoot' && input.kind !== 'choice') {
    unacknowledged.set(id, {input, expires:performance.now() + 950})
    if (!expiryTimer) expiryTimer = window.setTimeout(expireMissingEchoes, 950)
  }
  send({t:'input', at:stampedTime(), rev:status.rev, seq:id, input})
}
function scheduleFlush() {
  if (!flushTimer) flushTimer = window.setTimeout(() => flush(false), 40)
}
function flush(finish = true) {
  clearTimeout(flushTimer)
  flushTimer = 0
  if (!paired || document.hidden) { discard(); return }
  for (const [kind, input] of pending) {
    if (input.kind !== 'aim') {
      transmit(input)
      pending.delete(kind)
      continue
    }
    let remaining = input.delta
    do {
      const delta = Math.max(-.55, Math.min(.55, remaining))
      if (delta) transmit({kind:'aim', delta})
      remaining -= delta
    } while (finish && Math.abs(remaining) > 1e-9)
    if (Math.abs(remaining) > 1e-9) pending.set('aim', {kind:'aim', delta:remaining})
    else pending.delete(kind)
  }
  if (pending.size) scheduleFlush()
}
function control(input: CueInput) {
  if (!paired || document.hidden) return
  if (input.kind === 'choice') {
    const id = input.id
    if (!pendingChoice && status.choices.some(c=>c.id===id)) {
      flush();transmit(input);pendingChoice=seq
      choiceTimer=window.setTimeout(()=>{pendingChoice=0;paint()},1000)
      paint()
    }
    return
  }
  if (!status.aim || firedRevision === status.rev) return
  if (input.kind === 'shoot') {
    if (!status.shoot) return
    firedRevision = status.rev
    flush()
    transmit(input)
    const shotSequence = seq
    shootTimer = window.setTimeout(() => {
      if (status.shoot && (status.ack ?? 0) < shotSequence) {
        firedRevision = -1
        paint()
      }
    }, 1000)
    paint()
    return
  }
  const old = pending.get('aim')
  if (input.kind === 'aim' && old?.kind === 'aim')
    input = {kind:'aim', delta:Math.max(-2 * Math.PI, Math.min(2 * Math.PI, old.delta + input.delta))}
  pending.set(input.kind, input)
  paintDraft()
  scheduleFlush()
}
let priorChoices = ''
function unchangedMenuOption(press: ChoicePress | null, state: CueStatus) {
  const option = press?.option
  return option?.selected !== undefined && !state.game && !state.table && !state.aim &&
    press?.menu === state.label && state.choices.some(next =>
      next.id === option.id && next.label === option.label && next.selected === option.selected)
}
// Mobile browsers can deliver a touch click to a new button after the original
// DOM node was replaced under the thumb. Only confirm the control that was pressed.
function choiceButton(button: HTMLButtonElement, activate: () => void) {
  button.onpointerdown = event => {
    if (event.isPrimary && event.button === 0) {
      const option = !status.game && !status.table && !status.aim ?
        status.choices.find(choice => choice.id === button.dataset.cue && choice.selected !== undefined) : undefined
      pressedChoice = {button, pointerId:event.pointerId, revision:status.rev, menu:status.label, option}
    }
  }
  button.onpointercancel = event => {
    if (pressedChoice?.pointerId === event.pointerId) pressedChoice = null
  }
  button.onclick = event => {
    const press = pressedChoice
    pressedChoice = null
    const pointerClick = event.detail > 0 || ('pointerType' in event && !!event.pointerType)
    const sameButton = press?.button === button && press.revision === status.rev
    const sameOption = press?.option?.id === button.dataset.cue && unchangedMenuOption(press,status)
    if (pointerClick && !sameButton && !sameOption) return
    activate()
  }
}
function paint() {
  const active = paired && status.aim && firedRevision !== status.rev,
    camera = !!stream
  el('aim-panel').dataset.tracking = String(camera && optical.locked)
  if (!camera || !optical.locked) el('tag-ring').hidden = true
  el('link').dataset.up = String(paired)
  const game=paired?(status.game??status.table):undefined
  const placing=paired&&status.choices.some(c=>c.id==='place-up')
  const showRegion=placing||status.required==='place'
  const region=status.game?.region
  const area=region==='D'?'Inside the D':region==='kitchen'?'Behind the head string':region==='playing_surface'?'On the cloth':undefined
  el('discipline').textContent=game?[(game.sport==='pool'?'8-ball':'Snooker'),showRegion&&area?area:game.target,status.game?.striker].filter(Boolean).join('  ·  '):'Phone cue'
  const sent=paired&&status.aim&&firedRevision===status.rev
  el('status').textContent=paired?(sent?'Shot sent':active&&status.shoot?'Your shot':status.label):stopped?'Pair controller':key?'Connecting to table':'Pair controller'
  if(placing)el('status').textContent=status.choices.some(c=>c.id==='place-confirm')?'Place the white':'Choose a clear spot'
  const view=paired&&status.choices.some(c=>c.id==='table-view')
  button('view').hidden=!view
  el('board').hidden=!game
  el('methods').hidden=!paired
  button('shoot').disabled = !active || !status.shoot || (camera && !optical.locked)
  power.disabled = !active
  for (const id of ['spin','spin-open','centre','fine','nudge-left','nudge-right']) button(id).disabled = !active
  for (const id of ['aim','wheel']) el(id).setAttribute('aria-disabled', String(!active))
  paintDraft()
  button('desk-option').disabled=!paired
  button('desk-stroke').disabled=!active || !status.shoot || deskPhase!=='active' || !deskLocked
  button('desk-stroke').dataset.armed=String(deskArmed)
  button('desk-stroke').textContent=deskArmed?'Pull back, then push toward the camera':'Hold for a motion stroke'
  el('desk-state').textContent = deskPhase==='unavailable' ? 'The computer camera is unavailable. Return to touch to play.' :
    deskPhase==='starting' || deskPhase==='request' ? 'Choose Use computer camera on the game screen.' :
    !status.aim ? status.label : deskLocked ? 'Tracking. Move sideways to aim. Hold below, draw back and push forward to shoot.' :
    'Face this square toward the computer camera.'
  const choices = paired ? status.choices.filter(c=>c.id!=='table-view') : [],
    signature = JSON.stringify(choices)
  if (signature !== priorChoices) {
    priorChoices = signature
    const group = el('choices')
    group.replaceChildren(
      ...choices.map((choice) => {
        const b = document.createElement('button')
        b.textContent = choice.label
        b.dataset.cue = choice.id
        if(choice.selected!==undefined)b.setAttribute('aria-pressed',String(choice.selected))
        choiceButton(b, () => {
          if(choice.field===undefined){control({kind:'choice',id:choice.id});return}
          fieldId=choice.id;fieldValue.value=choice.field;el('field-label').textContent=choice.label
          fieldSheet.showModal();fieldValue.focus();fieldValue.select()
        })
        return b
      }),
    )
  }
  for(const choice of el('choices').querySelectorAll('button'))choice.disabled=!!pendingChoice
  button('view').disabled=!!pendingChoice
  const required=status.required??(!status.shoot&&status.aim?choices.find(c=>c.id==='call'||c.id==='colour')?.id:undefined)
  const deciding=choices.length>0&&(!status.aim||!!required&&firedRevision!==status.rev)
  el('choices').dataset.placement=String(placing)
  for(const item of el('choices').querySelectorAll<HTMLButtonElement>('button'))item.toggleAttribute('data-required',item.dataset.cue===required)
  button('actions-toggle').hidden=deciding
  button('actions-toggle').setAttribute('aria-expanded',String(choicesOpen))
  el('actions').hidden=!choices.length
  el('choices').hidden=!choices.length||(!deciding&&!choicesOpen)
  if(deciding)el('board').hidden=true
  document.body.dataset.deciding = String(deciding)
  button('touch').setAttribute('aria-pressed', String(!camera))
  button('camera').setAttribute('aria-pressed', String(camera))
  button('fine').setAttribute('aria-pressed', String(fine))
  button('camera').disabled = !paired || cameraStarting
  el('aim-hint').textContent = camera
    ? optical.locked
      ? 'Camera locked'
      : 'Find the square on the table screen'
    : 'Swipe to aim'
  button('stroke').hidden = !camera
  button('stroke').disabled = !active || !status.shoot || !optical.locked
  button('stroke').dataset.armed = String(optical.armed)
  button('stroke').textContent = optical.armed
    ? 'Draw back, then push forward'
    : 'Hold for a motion stroke'
  button('recenter').hidden = !camera
  button('target').hidden = !camera
}
choiceButton(button('view'),()=>control({kind:'choice',id:'table-view'}))
button('actions-toggle').onclick=()=>{choicesOpen=!choicesOpen;paint()}
button('spin-open').onclick=()=>spinSheet.showModal()
button('spin-done').onclick=()=>spinSheet.close()
button('options').onclick=()=>optionsSheet.showModal()
button('options-done').onclick=()=>optionsSheet.close()
function displayFeedback(){
  const b=button('haptics');b.hidden=typeof window.rookieCueHaptic!=='function'&&typeof navigator.vibrate!=='function'
  b.setAttribute('aria-pressed',String(feedback));b.querySelector('span')!.textContent=feedback?'On':'Off'
}
button('field-cancel').onclick=()=>fieldSheet.close()
el<HTMLFormElement>('field-form').onsubmit=e=>{
  e.preventDefault()
  control({kind:'choice',id:fieldId,text:fieldValue.value.slice(0,40)})
  fieldSheet.close()
}
button('haptics').onclick=()=>{feedback=!feedback;try{localStorage.setItem('rookie-cue-feedback',feedback?'on':'off')}catch{};displayFeedback();pulse(12)}
displayFeedback()
function stopCamera() {
  cameraRequest++
  cameraStarting = false
  clearTimeout(captureTimer)
  const was = !!stream
  if (stream)
    for (const track of stream.getTracks()) {
      track.onended = null
      track.stop()
    }
  optical.regrip(false)
  stream = null
  video.srcObject = null
  video.hidden = true
  optical.lose()
  if (was) send({ t: 'mode', camera: false })
  paint()
}
function leaveDesk(notify=true) {
  if (notify && deskPhase!=='off') send({t:'desk-control',action:'off'})
  deskPhase='off'; deskLocked=deskArmed=false
  if (desk.open) desk.close()
  paint()
}
function requestDesk() {
  if (!paired) return
  if(optionsSheet.open)optionsSheet.close()
  if (setup.open) setup.close()
  stopCamera()
  deskPhase='request'; deskArmed=deskLocked=false
  if (!desk.open) desk.showModal()
  paint()
  send({t:'desk-control',action:'request'})
}
button('desk-request').onclick=button('desk-option').onclick=requestDesk
button('desk-touch').onclick=()=>leaveDesk()
desk.addEventListener('cancel',e=>{e.preventDefault();leaveDesk()})
const deskStroke=button('desk-stroke')
deskStroke.onpointerdown=e=>{
  if (!e.isPrimary || e.button!==0 || deskStroke.disabled) return
  e.preventDefault();deskStroke.setPointerCapture(e.pointerId)
  send({t:'desk-control',action:'arm',rev:status.rev,at:stampedTime()})
}
deskStroke.onlostpointercapture=()=>send({t:'desk-control',action:'release'})
deskStroke.onkeydown=e=>{
  if ((e.key===' ' || e.key==='Enter') && !e.repeat && !deskStroke.disabled) {
    e.preventDefault();send({t:'desk-control',action:'arm',rev:status.rev,at:stampedTime()})
  }
}
deskStroke.onkeyup=e=>{if (e.key===' ' || e.key==='Enter') send({t:'desk-control',action:'release'})}
function lostSocket() {
  discard()
  paired = false
  status=idleStatus
  firedRevision=-1
  if(optionsSheet.open)optionsSheet.close()
  leaveDesk(false)
  stopCamera()
  el('link').textContent = stopped ? 'Disconnected' : 'Reconnecting'
  paint()
}
function connect() {
  if (
    stopped ||
    document.hidden ||
    (socket && socket.readyState <= WebSocket.OPEN)
  )
    return
  if (!/^(?:[\w-]{32}|\d{6})$/.test(key)) {
    el('code-entry').hidden=false
    el('link').textContent = 'Scan the game QR'
    hint('Open Phone cue on the game screen and scan its QR code.')
    paint()
    return
  }
  const ws =
    window.rookieCueSocket?.() ??
    new WebSocket(location.origin.replace(/^http/, 'ws') + '/cue')
  socket = ws
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', key, controls:2 }))
  ws.onerror = () => {}
  ws.onmessage = (e) => {
    if (socket !== ws) return
    let m
    try {
      m = JSON.parse(e.data)
    } catch {
      return
    }
    if ((m.t === 'paired' || m.t === 'clock') && typeof m.time === 'number') {
      serverClock = m.time
      localClock = performance.now()
    }
    if (m.t === 'paired' && typeof m.key === 'string') {
      paired = true
      el('code-entry').hidden=true
      retry = 0
      seq = 0
      key = m.key
      try {
        sessionStorage.setItem(keyStore, key)
        history.replaceState(null, '', location.pathname + location.search)
      } catch {}
      el('link').textContent = 'Connected'
      hint(
        location.protocol === 'https:'
          ? 'Tap Camera to enable the rear camera.'
          : '',
      )
      paint()
    } else if (m.t === 'desk-status' && ['off','request','starting','active','unavailable'].includes(m.phase)) {
      if (m.phase==='off') leaveDesk(false)
      else if (desk.open) {deskPhase=m.phase;deskLocked=!!m.locked;deskArmed=!!m.armed;paint()}
    } else if (m.t === 'marker' && typeof m.large === 'boolean') {
      button('target').setAttribute('aria-pressed', String(m.large))
      button('target').textContent = m.large
        ? 'Smaller target'
        : 'Larger target'
    } else if (m.t === 'state' && validStatus(m.state)) {
      if (status.rev !== m.state.rev) {
        // A venue load or another radio selection can redraw the same still-available setup option.
        const retained = unchangedMenuOption(pressedChoice,m.state) ? pressedChoice : null
        discard()
        pressedChoice = retained
        choicesOpen=false
        firedRevision=-1
        optical.centre()
      }
      status = m.state
      if(pendingChoice&&(status.ack??0)>=pendingChoice){clearTimeout(choiceTimer);pendingChoice=0}
      for (const id of unacknowledged.keys())
        if (status.ack === undefined || id <= status.ack) unacknowledged.delete(id)
      if (!unacknowledged.size) { clearTimeout(expiryTimer); expiryTimer = 0 }
      paint()
    }
  }
  ws.onclose = (e) => {
    if (socket !== ws) return
    socket = undefined
    if (e.code === 4001) {
      stopped = true
      el('code-entry').hidden=false
      hint('Open Phone cue on the game screen to pair again.')
      try {
        sessionStorage.removeItem(keyStore)
      } catch {}
    }
    lostSocket()
    if (!stopped && !document.hidden && retry < 7) {
      retryTimer = window.setTimeout(
        connect,
        Math.min(4000, 350 * 2 ** retry++),
      )
    } else if (!stopped)
      hint('Reconnect to the same Wi-Fi and reopen the QR code.')
  }
}
function scan() {
  if (!stream || document.hidden) return
  if (video.readyState >= 2 && video.videoWidth) {
    const t = performance.now(),
      scale = Math.min(1, 600 / Math.max(video.videoWidth, video.videoHeight)),
      w = Math.round(video.videoWidth * scale),
      h = Math.round(video.videoHeight * scale)
    if (capture.width !== w || capture.height !== h) {
      capture.width = w
      capture.height = h
      optical.lose()
    }
    try {
      pixels.drawImage(video, 0, 0, w, h)
      const sight = detector!(pixels.getImageData(0, 0, w, h)),
        was = optical.locked,
        armed = optical.armed
      const motion = optical.sample(sight, t, fine ? 0.29 : 2.05)
      if (sight && optical.locked) {
        const ring = el('tag-ring'),
          view = el('aim'),
          cover = Math.max(view.clientWidth / w, view.clientHeight / h),
          side = sight.size * w * cover + 8
        ring.hidden = false
        ring.style.width = ring.style.height = side + 'px'
        ring.style.left =
          view.clientWidth / 2 + (sight.x - 0.5) * w * cover + 'px'
        ring.style.top =
          view.clientHeight / 2 + ((sight.y ?? 0.5) - 0.5) * h * cover + 'px'
        ring.style.transform =
          'translate(-50%,-50%) rotate(' + (sight.angle ?? 0) + 'rad)'
      }
      if (!optical.locked && armed)
        hint('Tracking lost. The stroke was cancelled.')
      if (motion.delta !== undefined && status.aim)
        control({ kind: 'aim', delta: motion.delta })
      if (motion.power !== undefined)
        control({ kind: 'power', value: motion.power })
      if (motion.fire) {
        control({ kind: 'shoot' })
        hint('Stroke played.')
        pulse(22)
      }
      if (was !== optical.locked || armed !== optical.armed) paint()
    } catch {
      stopCamera()
      hint('Camera tracking stopped. Touch controls are ready.')
      return
    }
  }
  captureTimer = window.setTimeout(scan, status.aim ? 50 : 135)
}
async function camera() {
  if (stream || cameraStarting || !paired) return
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    const info = await connection
    if (!info?.secureOrigin) {
      hint(
        'Camera access is unavailable on this connection. Touch controls are ready.',
      )
      return
    }
    const secureLink=el<HTMLAnchorElement>('https-link')
    secureLink.hidden=true
    const app = el<HTMLAnchorElement>('ios-app')
    app.hidden = !/iPhone|iPad/.test(navigator.userAgent) || !nativeRoute
    if (!app.hidden)
      app.href =
        'rookiecue://pair?code=' +
        encodeURIComponent(location.origin + '/#' + key + '~' + nativeRoute)
    el('fingerprint').textContent = info.label + ' · ' + info.fingerprint
    if(!setup.open)setup.showModal()
    el('camera-check').textContent='Checking this phone’s camera connection…'
    const ticket=++cameraRequest
    try {
      const response=await fetch(info.secureOrigin+'/camera-ready',{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(3400)})
      if(!response.ok||!(await response.json()).camera)throw Error()
      if(ticket!==cameraRequest||!setup.open||!paired)return
      secureLink.href=info.secureOrigin+'/#'+key
      secureLink.hidden=false
      el('camera-check').textContent='Your camera connection is ready. Open it, then tap Camera and allow access.'
    }catch{
      if(ticket!==cameraRequest||!setup.open)return
      el('camera-check').textContent='Touch is ready to play. For motion, let the computer camera track your phone. Face the square on your screen toward the computer.'
    }
    return
  }
  const ticket = ++cameraRequest
  cameraStarting = true
  paint()
  try {
    const acquired = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 960 },
        height: { ideal: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
      audio: false,
    })
    if (ticket !== cameraRequest || !paired || document.hidden) {
      acquired.getTracks().forEach((t) => t.stop())
      return
    }
    stream = acquired
    video.srcObject = stream
    video.hidden = false
    await video.play()
    if (ticket !== cameraRequest) return
    detector ??= screenTagReader()
    cameraStarting = false
    stream.getVideoTracks()[0].onended = () => {
      stopCamera()
      hint('Camera stopped. Touch controls are ready.')
    }
    drag = wheelX = null
    send({ t: 'mode', camera: true })
    hint('Point at the square on the game screen. Turn left or right to aim.')
    paint()
    scan()
  } catch (e) {
    if (ticket !== cameraRequest) return
    stopCamera()
    hint(
      e instanceof DOMException && e.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow the camera in browser settings or use touch.'
        : 'Could not start the rear camera. Touch controls are ready.',
    )
  }
}
button('touch').onclick = () => {
  stopCamera()
  hint('')
}
button('camera').onclick = () => void camera()
button('close-setup').onclick = () => setup.close()
button('check-camera').onclick=()=>void camera()
setup.addEventListener('close',()=>{cameraRequest++;hint('Swipe to aim. Tap Shoot, or pull up from Shoot and release to play.')})
button('fine').onclick = () => {
  fine = !fine
  optical.centre()
  paint()
}
const recenter = button('recenter')
function regrip(held: boolean) {
  optical.regrip(held)
  recenter.setAttribute('aria-pressed', String(held))
  hint(held ? 'Move the phone back to a comfortable position.' : 'Aim centred.')
  paint()
}
recenter.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return
  e.preventDefault()
  recenter.setPointerCapture(e.pointerId)
  regrip(true)
}
recenter.onlostpointercapture = () => regrip(false)
recenter.onkeydown = (e) => {
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault()
    if (!e.repeat) regrip(true)
  }
}
recenter.onkeyup = (e) => {
  if (e.key === ' ' || e.key === 'Enter') regrip(false)
}
button('target').onclick = () =>
  send({
    t: 'marker',
    large: button('target').getAttribute('aria-pressed') !== 'true',
  })
const shootButton=button('shoot')
function deliverTouch(power?:number) {
  if(shootButton.disabled||!paired||document.hidden)return
  optical.cancel()
  if(power!==undefined)control({kind:'power',value:power})
  control({kind:'shoot'})
  pulse(16)
}
shootButton.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0||shootButton.disabled)return
  touchDraw={id:e.pointerId,start:e.clientY,revision:status.rev,power:null}
  shootButton.setPointerCapture(e.pointerId)
}
shootButton.onpointermove=e=>{
  if(!touchDraw||touchDraw.id!==e.pointerId||touchDraw.revision!==status.rev)return
  const distance=touchDraw.start-e.clientY
  if(distance<8&&touchDraw.power===null)return
  touchDraw.power=Math.max(1,Math.min(100,Math.round(distance/1.35)))
  el('strength').textContent=touchDraw.power+'%'
  shootButton.dataset.draw=String(touchDraw.power)
}
shootButton.onpointerup=e=>{
  pointerEndedAt=performance.now()
  const draw=touchDraw
  touchDraw=null;delete shootButton.dataset.draw
  if(!draw||draw.id!==e.pointerId||draw.revision!==status.rev||!status.shoot)return
  const bounds=shootButton.getBoundingClientRect()
  if(draw.power!==null){
    if(draw.start-e.clientY>=8)deliverTouch(draw.power)
  }else if(e.clientX>=bounds.left&&e.clientX<=bounds.right&&e.clientY>=bounds.top&&e.clientY<=bounds.bottom){
    deliverTouch()
  }
  paint()
}
shootButton.onpointercancel=shootButton.onlostpointercapture=()=>{
  if(!touchDraw)return
  touchDraw=null;delete shootButton.dataset.draw;pointerEndedAt=performance.now();paint()
}
shootButton.onclick = event => {
  // Keyboard and assistive activation can generate only a click. Every pointer stroke requires
  // its original press, ownership revision and uninterrupted connection at pointer release.
  if(event.detail===0&&!(event as PointerEvent).pointerType&&performance.now()-pointerEndedAt>600)deliverTouch()
}
const stroke = button('stroke')
stroke.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0 || stroke.disabled || !optical.arm())
    return
  e.preventDefault()
  stroke.setPointerCapture(e.pointerId)
  hint('Keep holding. Release to cancel.')
  paint()
}
function cancelStroke() {
  if (optical.armed) hint('Stroke cancelled. Hold again when ready.')
  optical.cancel()
  paint()
}
stroke.onpointerup = cancelStroke
stroke.onpointercancel = cancelStroke
stroke.onlostpointercapture = cancelStroke
power.oninput = () => {
  const value = Number(power.value)
  el('strength').textContent = value + '%'
  control({ kind: 'power', value })
}
const aim = el('aim'), wheel = el('wheel')
function aimBy(delta: number) {
  if (status.aim && delta) control({ kind:'aim', delta })
}
aim.onpointerdown = (e) => {
  if (!e.isPrimary || !status.aim || stream) return
  drag = e.clientX
  aim.setPointerCapture(e.pointerId)
}
aim.onpointermove = (e) => {
  if (drag === null || !aim.hasPointerCapture(e.pointerId)) return
  const dx = e.clientX - drag
  drag = e.clientX
  aimBy((-dx / aim.clientWidth) * (fine ? 0.28 : 2.3))
}
aim.onlostpointercapture = aim.onpointercancel = () => { drag = null }
wheel.onpointerdown = (e) => {
  if (!e.isPrimary || !status.aim) return
  wheelX = e.clientX
  wheel.setPointerCapture(e.pointerId)
}
wheel.onpointermove = (e) => {
  if (wheelX === null || !wheel.hasPointerCapture(e.pointerId)) return
  const dx = e.clientX - wheelX
  wheelX = e.clientX
  aimBy(-dx / wheel.clientWidth * .085)
}
wheel.onlostpointercapture = wheel.onpointercancel = () => { wheelX = null }
button('nudge-left').onclick = () => aimBy(fineAimStep)
button('nudge-right').onclick = () => aimBy(-fineAimStep)
for (const dial of [aim, wheel]) dial.onkeydown = (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    aimBy((e.key === 'ArrowLeft' ? 1 : -1) * (dial === wheel || fine ? fineAimStep : .006))
  }
}
const spin = button('spin')
function offset(e: PointerEvent) {
  const r = spin.getBoundingClientRect(),
    x = (e.clientX - r.left - r.width / 2) / (r.width * 0.43),
    y = (r.top + r.height / 2 - e.clientY) / (r.height * 0.43),
    scale = Math.min(1, 0.8199 / (Math.hypot(x, y) || 1))
  control({ kind: 'spin', side: x * scale, top: y * scale })
}
spin.onpointerdown = (e) => {
  if (!e.isPrimary||spin.disabled) return
  spinPointer=e.pointerId
  spin.setPointerCapture(e.pointerId)
  offset(e)
}
spin.onpointermove = (e) => {
  if (spinPointer===e.pointerId&&spin.hasPointerCapture(e.pointerId)) offset(e)
}
spin.onlostpointercapture=spin.onpointercancel=()=>{spinPointer=null}
button('centre').onclick = () => control({ kind: 'spin', side: 0, top: 0 })
button('exit').onclick = () => {
  stopped = true
  if(optionsSheet.open)optionsSheet.close()
  discard()
  leaveDesk()
  clearTimeout(retryTimer)
  stopCamera()
  send({ t: 'leave' })
  socket?.close()
  try {
    sessionStorage.removeItem(keyStore)
  } catch {}
  hint('Open Phone cue at the table to play again.')
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    leaveDesk()
    discard()
    stopCamera()
    clearTimeout(retryTimer)
  } else {
    retry = 0
    if (paired) send({ t: 'sync' })
    connect()
  }
})
function interruptGesture(){
  discard()
  optical.centre()
  if(deskPhase==='active')send({t:'desk-control',action:'release'})
  paint()
}
window.addEventListener('blur',interruptGesture)
window.addEventListener('orientationchange',interruptGesture)
matchMedia('(orientation: portrait)').addEventListener('change',interruptGesture)
window.addEventListener('pagehide', () => {
  leaveDesk()
  discard()
  stopCamera()
  socket?.close()
})
el<HTMLFormElement>('code-entry').onsubmit=e=>{e.preventDefault();const pin=el<HTMLInputElement>('phone-pin').value.trim();if(!/^\d{6}$/.test(pin))return;key=pin;stopped=false;retry=0;connect()}
window.addEventListener('pageshow', connect)
paint()
connect()
