import { type ShotTrace } from '../domain'
import type { AimState, TableView } from '../renderer/src'
import { sampleShot } from '../physics/sample'
import { cueStroke } from './cue-stroke'
import { backswing,deliveryMs,deliveryGap } from './measured-stroke'
import { liveFraming } from '../renderer/src/live-framing'
import { tableSounds } from '../audio/room'
import { TableAudio } from '../audio'
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
/** One server-timed playback segment. Returning players skip elapsed sound and sample the authoritative path. */
export function playSchedule(
  view: TableView,
  audio: TableAudio,
  trace: ShotTrace,
  startAt: number,
  serverNow: () => number,
  onTime?: (t: number) => void,
  rate: 1 | 0.5 = 1,
) {
  const events = tableSounds(trace),
    stroke = cueStroke(trace, matchMedia('(prefers-reduced-motion: reduce)').matches)
  const drawGap=backswing(100*(Math.max(0,trace.shot.cueSpeedMps-.15)/6.35)**(1/1.45))
  const approach=deliveryMs(drawGap,trace.shot.cueSpeedMps)
  const sideline=!onTime&&!matchMedia('(prefers-reduced-motion: reduce)').matches?liveFraming(trace):null
  let frame = 0,
    timer: ReturnType<typeof setTimeout> | undefined,
    cancelled = false,
    showingCue = true,
    firstMotion = true,
    settled = false,
    deadlinePerformanceMs = 0
  const cueAim = (offset: number, visible: boolean): AimState => ({
    ...stroke.base,
    pullback: offset,
    visible,
  })
  function draw() {
    frame = 0
    if (cancelled || document.hidden) return
    const beforeRenderMs = performance.now()
    const seconds = (beforeRenderMs - deadlinePerformanceMs) * rate / 1000
    onTime?.(clamp(seconds, 0, trace.duration))
    if (seconds < 0) {
      const retreat=deliveryGap(drawGap,trace.shot.cueSpeedMps,approach+seconds*1000)
      view.setAim(cueAim(retreat, true))
    } else {
      const balls = seconds >= trace.duration ? trace.settled : sampleShot(trace, seconds)
      view.setBalls(balls,seconds<trace.duration?{trace,seconds,rate,live:!onTime}:undefined)
      if(sideline)view.followPlay(sideline(seconds))
      if (seconds < stroke.end || showingCue) {
        const pose = stroke.pose(seconds, balls)
        showingCue = pose.visible
        view.setAim(pose)
      }
    }
    view.presentFrame()
    if (firstMotion && seconds >= 0) {
      firstMotion = false
      performance.clearMarks('rookie:network-first-motion')
      performance.mark('rookie:network-first-motion', {
        detail: { wallMs: Date.now(), sampleMs: seconds * 1000, beforeRenderMs, renderSubmitMs: performance.now() - beforeRenderMs },
      })
    }
    if (seconds < trace.duration) frame = requestAnimationFrame(draw)
    else settled=true
  }
  function resume() {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    audio.stop()
    if (cancelled || document.hidden) return
    // Latch one local monotonic deadline for both audio and picture until hide/seek/rejoin.
    const now = performance.now(), elapsed = serverNow() - startAt, offset = elapsed * rate
    deadlinePerformanceMs = now - elapsed
    performance.clearMarks('rookie:playback-segment')
    performance.mark('rookie:playback-segment', { detail: { startAt, deadlinePerformanceMs, traceReadyLeadMs: -offset } })
    if (offset < trace.duration * 1000)
      audio.schedule(events, Math.max(0, offset), rate, Math.max(0, -elapsed), deadlinePerformanceMs,view.microphone)
    if (offset < 0) view.setBalls(trace.initial)
    if (offset < -180) {
      view.setAim(cueAim(drawGap, true))
      view.presentFrame()
      timer = setTimeout(draw, -offset - 175)
    } else draw()
  }
  document.addEventListener('visibilitychange', resume)
  resume()
  return () => {
    cancelled = true
    view.clearExposure()
    if(sideline)view.followPlay(null)
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    if(settled && !document.hidden)audio.finishSegment();else audio.stop()
    document.removeEventListener('visibilitychange', resume)
  }
}
