const form = document.querySelector('#join')
const waiting = document.querySelector('#waiting')
const video = document.querySelector('#screen')
const message = document.querySelector('#message')
const listen = document.querySelector('#listen')
const transport = document.querySelector('#transport')
let socket, peer, share, lastPlayback = ''

function send(packet) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(packet))
}
function stopPicture() {
  if (peer) { peer.ontrack = null; peer.close(); peer = null }
  share = undefined; lastPlayback = ''
  video.pause(); video.srcObject = null; video.hidden = true; transport.hidden = true
}
function playback(playing) {
  if (!peer || !video.srcObject) return
  const muted = video.muted || video.volume === 0
  const audio = video.srcObject.getAudioTracks().some(track => track.readyState === 'live' && !track.muted && track.enabled)
  const state = JSON.stringify([playing, muted, audio])
  if (state !== lastPlayback) {
    lastPlayback = state
    send({t:'playback', share, playing, muted, audio})
  }
  transport.hidden = playing || document.hidden
  if (!transport.hidden) listen.focus({preventScroll:true})
}
async function play() {
  const current = peer
  if (!current || !video.srcObject || document.hidden) return
  try {
    await video.play()
    if (current === peer) playback(!video.paused && !document.hidden)
  } catch {
    if (current === peer) playback(false)
  }
}
listen.onclick = () => { void play() }
video.addEventListener('playing', () => playback(!document.hidden))
video.addEventListener('pause', () => { if (video.paused) playback(false) })
video.addEventListener('ended', () => playback(false))
video.addEventListener('volumechange', () => playback(!video.paused && !document.hidden))
document.addEventListener('visibilitychange', () => {
  if (!peer) return
  if (document.hidden) { playback(false); video.pause() }
  else void play()
})
async function offer(sdp, id) {
  stopPicture()
  const pc = new RTCPeerConnection({iceServers:[]})
  peer = pc; share = id
  pc.ontrack = event => {
    if (peer !== pc) return
    if ('jitterBufferTarget' in event.receiver) { try { event.receiver.jitterBufferTarget = 40 } catch {} }
    if (event.track.kind === 'audio') {
      const update = () => { if (peer === pc) playback(!video.paused && !document.hidden) }
      for (const name of ['mute','unmute','ended']) event.track.addEventListener(name,update)
    }
    if (video.srcObject !== event.streams[0]) video.srcObject = event.streams[0]
    video.hidden = false
    if (document.hidden) playback(false)
    else void play()
  }
  pc.onicecandidate = event => {
    if (!event.candidate && peer === pc) send({t:'answer', share:id, sdp:pc.localDescription.sdp})
  }
  await pc.setRemoteDescription({type:'offer', sdp})
  if (peer === pc) await pc.setLocalDescription(await pc.createAnswer())
}
function showJoin(reason) {
  stopPicture(); waiting.hidden = true; form.hidden = false
  const input = form.querySelector('input')
  input.value = ''; input.focus({preventScroll:true}); message.textContent = reason
}
form.onsubmit = event => {
  event.preventDefault()
  if (typeof RTCPeerConnection === 'undefined') { message.textContent = 'This browser needs WebRTC. Connect a display with HDMI or screen mirroring.'; return }
  const key = form.querySelector('input').value
  socket?.close()
  const ws = new WebSocket(location.origin.replace(/^http/,'ws') + '/display'); socket = ws
  ws.onopen = () => { if (socket === ws) send({t:'join', key, playback:1}) }
  ws.onmessage = async event => {
    if (socket !== ws) return
    const packet = JSON.parse(event.data)
    if (packet.t === 'paired') {
      form.hidden = true; waiting.hidden = false; message.textContent = ''
      waiting.querySelector('p').textContent = 'Choose Share game on the computer.'
    }
    if (packet.t === 'offer') {
      try { await offer(packet.sdp, packet.share) }
      catch { if (socket === ws && share === packet.share) { stopPicture(); waiting.querySelector('p').textContent = 'This browser could not decode the picture. Choose Share game again on the computer.' } }
    }
    if (packet.t === 'stop') { stopPicture(); waiting.querySelector('p').textContent = 'Choose Share game on the computer.' }
  }
  ws.onclose = event => {
    if (socket !== ws) return
    socket = null; showJoin(event.reason || 'Connection ended. Enter the current TV code to reconnect.')
  }
  document.documentElement.requestFullscreen?.().catch(() => {})
}
window.addEventListener('pagehide', () => { const prior=socket; socket=null; prior?.close(); stopPicture() })
window.addEventListener('pageshow', event => { if (event.persisted) showJoin('Enter the current code on the game screen to reconnect.') })
