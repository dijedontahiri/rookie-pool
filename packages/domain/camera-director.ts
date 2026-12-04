export type CameraMode = 'player' | 'broadcast' | 'overhead' | 'cue' | 'seated'
export type CameraRole = 'striker' | 'watching' | 'handover' | 'replay'

export const cameraNames: Record<CameraMode,string> = {
  player: 'Player', broadcast: 'Broadcast', overhead: 'Overhead', cue: 'Cue view', seated: 'Seat view',
}
const aimViews: CameraMode[] = ['player','broadcast','overhead','cue']
const watchViews: CameraMode[] = ['broadcast','seated','overhead']
const watchKey='rookie-opponent-camera-v1'
const fixedKey='rookie-fixed-shot-camera'
let fixed=false
export function fixedShotCamera(){
  try{const saved=localStorage.getItem(fixedKey);if(saved!==null)fixed=saved==='on'}catch{}
  return fixed
}
export function setFixedShotCamera(value:boolean){
  fixed=value
  try{localStorage.setItem(fixedKey,value?'on':'off')}catch{}
  window.dispatchEvent(new Event(fixedKey))
}
export function watchFixedShotCamera(update:()=>void){
  window.addEventListener(fixedKey,update)
  return ()=>window.removeEventListener(fixedKey,update)
}

/** Preferences belong to this screen. Match authority and the opponent's aim never own its camera. */
export class CameraDirector {
  private aim: CameraMode = 'player'
  private watch: CameraMode = 'broadcast'
  private replay: CameraMode = 'broadcast'
  constructor() {
    try {
      const saved=localStorage.getItem(watchKey) as CameraMode
      if(watchViews.includes(saved))this.watch=saved
    }catch{}
  }
  view(role:CameraRole):CameraMode {
    if(role==='handover')return 'broadcast'
    if(role==='watching')return this.watch
    if(role==='replay')return this.replay
    return this.aim
  }
  select(role:CameraRole,mode:CameraMode) {
    if(role==='watching'&&watchViews.includes(mode)){
      this.watch=mode
      try{localStorage.setItem(watchKey,mode)}catch{}
    }else if(role==='striker'&&aimViews.includes(mode))this.aim=mode
    else if(role==='replay')this.replay=mode
    return this.view(role)
  }
  next(role:CameraRole):CameraMode {
    const options=role==='watching'?watchViews:aimViews
    return this.select(role,options[(options.indexOf(this.view(role))+1)%options.length])
  }
}
