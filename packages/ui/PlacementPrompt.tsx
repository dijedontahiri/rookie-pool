import type { RefObject } from 'react'
import { CircleDot, X } from 'lucide-react'
import type { Region } from '../rules/model'

export function PlacementPrompt({prompt,region,onCancel}:{
  prompt:RefObject<HTMLDivElement|null>;region:Region;onCancel?:()=>void
}){
  const where=region==='D'?'inside the D':region==='kitchen'?'behind the head string':'on the cloth'
  return <div ref={prompt} className="placement" role="status">
    <CircleDot aria-hidden="true"/>
    <span className="placement-ready">Choose a spot {where}</span>
    <span className="placement-blocked">Choose a clear spot {where}</span>
    <span className="placement-off">Point to the cloth or use the arrow keys</span>
    {onCancel&&<button type="button" data-cue-command="place-cancel" data-cue-label="Cancel placement" aria-label="Cancel placement" onClick={onCancel}><X/></button>}
  </div>
}
