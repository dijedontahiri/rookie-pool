import {Armchair,Camera} from 'lucide-react'
import './watch-angle.css'

export function WatchAngle({seated,change,compact=false}:{seated:boolean;change:()=>void;compact?:boolean}){
  const Icon=seated?Camera:Armchair
  const label=seated?'Broadcast view':'Watch from seat'
  return <button type="button" className={compact?'watch-angle in-toolbar':'watch-angle'} data-cue-command="watch-angle" onClick={change}
    aria-label={label} title={label}>
    <Icon aria-hidden="true" size={17}/>{!compact&&label}
  </button>
}
