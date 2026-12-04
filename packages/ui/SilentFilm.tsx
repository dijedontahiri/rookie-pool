import { useEffect, useRef } from 'react'
import { useInterfacePreference } from './interface-preferences'

/** The parent paints the poster independently. Decoding a decoration never gates a screen. */
export function SilentFilm({ src, active = true, loop = false }: { src: string; active?: boolean; loop?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [films] = useInterfacePreference('films')
  useEffect(() => {
    const video = ref.current!, reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let request: AbortController | undefined, url = '', frame: number | undefined
    let failed = false, finished = false, disposed = false
    const mayPlay = () => active && films && !document.hidden && !reduce.matches && !disposed && !failed && !finished
    const releaseFrame = () => {
      if (frame !== undefined) video.cancelVideoFrameCallback(frame)
      frame = undefined
    }
    const fail = () => {
      if (disposed) return
      failed = true
      releaseFrame()
      video.pause()
      video.dataset.motion = 'still'
    }
    const reveal = () => {
      if (!mayPlay()) return
      if (typeof video.requestVideoFrameCallback !== 'function') {
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) video.dataset.motion = 'playing'
        return
      }
      releaseFrame()
      frame = video.requestVideoFrameCallback(() => {
        frame = undefined
        if (mayPlay()) video.dataset.motion = 'playing'
      })
    }
    const sync = () => {
      if (!mayPlay()) {
        releaseFrame()
        video.pause()
        video.dataset.motion = finished ? 'complete' : reduce.matches ? 'reduced' : 'still'
        return
      }
      if (url) {
        void video.play().catch(() => { if (mayPlay()) fail() })
        return
      }
      if (request) return
      request = new AbortController()
      // A blob is seekable in both WKWebView's local bundle and the browser's offline cache.
      void fetch(src, {signal:request.signal}).then(async response => {
        if (!response.ok) throw Error('Film unavailable')
        const data = await response.arrayBuffer()
        if (disposed) return
        url = URL.createObjectURL(new Blob([data],{type:'video/mp4'}))
        video.src = url
        sync()
      }).catch(fail)
    }
    const ended = () => { finished = true; video.dataset.motion = 'complete' }
    video.addEventListener('playing',reveal)
    video.addEventListener('ended',ended)
    video.addEventListener('error',fail)
    reduce.addEventListener('change',sync)
    document.addEventListener('visibilitychange',sync)
    sync()
    return () => {
      disposed = true
      request?.abort()
      releaseFrame()
      video.removeEventListener('playing',reveal)
      video.removeEventListener('ended',ended)
      video.removeEventListener('error',fail)
      reduce.removeEventListener('change',sync)
      document.removeEventListener('visibilitychange',sync)
      video.pause()
      video.removeAttribute('src')
      if (url) { video.load(); URL.revokeObjectURL(url) }
      delete video.dataset.motion
    }
  },[src, active, films])
  return <video ref={ref} loop={loop} muted playsInline preload="none" aria-hidden="true" disablePictureInPicture/>
}
