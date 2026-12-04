const key='rookie-controls-v1'
export const DEFAULT_GAME_VOLUME=.72
type Controls={volume:number;muted:boolean;guide:boolean}

export function readControls():Controls {
  let saved:Partial<Controls>={}
  try{saved=JSON.parse(localStorage.getItem(key)??'{}')??{}}catch{}
  return {
    volume:typeof saved.volume==='number'&&Number.isFinite(saved.volume)?Math.max(0,Math.min(1,saved.volume)):DEFAULT_GAME_VOLUME,
    muted:saved.muted===true,
    guide:saved.guide!==false,
  }
}
export function rememberControls(changes:Partial<Controls>){
  try{localStorage.setItem(key,JSON.stringify({...readControls(),...changes}))}catch{}
}
