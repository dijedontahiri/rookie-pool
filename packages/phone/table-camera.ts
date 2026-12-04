import { screenTagReader } from './detector'
import { OpticalCue, type Movement } from './tracking'

export class TableCamera {
  private readonly video = document.createElement('video')
  private readonly canvas = document.createElement('canvas')
  private readonly pixels = this.canvas.getContext('2d', {willReadFrequently:true})!
  private readonly read = screenTagReader()
  private readonly optical = new OpticalCue()
  private stream?: MediaStream
  private timer = 0
  private revision = -1
  private enabled = false
  private closed = false
  constructor(private readonly move:(motion:Movement,revision:number)=>void,
    private readonly signal:(locked:boolean,armed:boolean)=>void, private readonly failed:()=>void) {}
  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:'user'},width:{ideal:640},height:{ideal:480},frameRate:{ideal:20,max:24}}, audio:false,
    })
    if (this.closed) { stream.getTracks().forEach(t=>t.stop()); return }
    this.stream = stream
    stream.getVideoTracks()[0].onended = this.failed
    this.video.muted = this.video.playsInline = true
    this.video.srcObject = stream
    await this.video.play()
  }
  turn(enabled:boolean, revision:number) {
    if (this.closed || (this.enabled === enabled && this.revision === revision)) return
    this.enabled = enabled
    this.revision = revision
    clearTimeout(this.timer)
    this.optical.lose()
    this.signal(false,false)
    if (enabled) this.timer = window.setTimeout(this.scan,0)
  }
  hold(down:boolean) {
    if (down) { if (this.enabled) this.optical.arm() }
    else this.optical.cancel()
    this.signal(this.optical.locked,this.optical.armed)
  }
  private scan = () => {
    if (this.closed || !this.enabled || document.hidden) return
    try {
      const {videoWidth:w,videoHeight:h,readyState} = this.video
      if (w && h && readyState >= 2) {
        const scale = Math.min(1,512/w,384/h)
        const width = Math.round(w*scale), height = Math.round(h*scale)
        if (this.canvas.width !== width || this.canvas.height !== height) {
          this.canvas.width = width
          this.canvas.height = height
        }
        this.pixels.drawImage(this.video,0,0,width,height)
        const oldLock=this.optical.locked,oldArm=this.optical.armed
        // A front-facing computer camera sees the player's right on the left of its image.
        const motion=this.optical.sample(this.read(this.pixels.getImageData(0,0,width,height)),performance.now(),2.05)
        if (oldLock!==this.optical.locked || oldArm!==this.optical.armed)
          this.signal(this.optical.locked,this.optical.armed)
        if (motion.delta!==undefined || motion.power!==undefined || motion.fire) this.move(motion,this.revision)
      }
    } catch { this.failed(); return }
    if (this.enabled && !this.closed) this.timer=window.setTimeout(this.scan,52)
  }
  stop() {
    this.closed = true
    clearTimeout(this.timer)
    this.optical.lose()
    for (const track of this.stream?.getTracks() ?? []) { track.onended=null; track.stop() }
    this.video.pause()
    this.video.srcObject=null
  }
}
