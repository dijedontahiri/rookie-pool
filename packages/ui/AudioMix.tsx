import {useSyncExternalStore} from 'react'
import {changeMix,readCaption,readMix,subscribeCaption,subscribeMix,type MixBus} from '../audio/mix'
import './audio-captions.css'

const label:Record<MixBus,string>={table:'Table effects',ui:'Menu sounds',room:'Room ambience'}
export function AudioBus({bus}:{bus:MixBus}){
  const mix=useSyncExternalStore(subscribeMix,readMix)
  return <div className="setting" data-option={bus}><label htmlFor={'level-'+bus}>{label[bus]}</label>
    <input data-cue-level={bus} id={'level-'+bus} aria-label={label[bus]} type="range" min="0" max="100" step="1" value={Math.round(mix[bus]*100)}
      onChange={e=>changeMix({[bus]:Number(e.target.value)/100})}/><output>{Math.round(mix[bus]*100)}%</output></div>
}
export function SubtitleOption(){
  const mix=useSyncExternalStore(subscribeMix,readMix)
  return <div className="setting" data-option="subtitles"><span>Commentary subtitles</span>
    <button type="button" data-cue-command="settings-subtitles" data-cue-label={'Subtitles · '+(mix.subtitles?'On':'Off')} role="switch" aria-label="Commentary subtitles" aria-checked={mix.subtitles}
      onClick={()=>changeMix({subtitles:!mix.subtitles})}>{mix.subtitles?'On':'Off'}</button></div>
}
export function LobbyToneOption(){
  const mix=useSyncExternalStore(subscribeMix,readMix)
  return <div className="setting" data-option="lobbyTone"><span>Lobby ambience</span>
    <button type="button" role="switch" aria-label="Lobby ambience" aria-checked={mix.lobby}
      onClick={()=>changeMix({lobby:!mix.lobby})}>{mix.lobby?'On':'Off'}</button></div>
}
export function CommentaryCaptions(){
  const text=useSyncExternalStore(subscribeCaption,readCaption)
  return text?<div className="table-caption" role="status" aria-live="polite">{text}</div>:null
}
