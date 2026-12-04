import {useLayoutEffect} from 'react'
import { club } from '../../../packages/club/store'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { CommentaryCaptions } from '../../../packages/ui/AudioMix'
import { PhoneOverlay } from '../../../packages/ui/PhoneCue'
import './style.css'
import './presentation.css'
import './table-details.css'
import './match-flow.css'
import './club-presentation.css'
import './playing-strip.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import './tournament.css'
import './match-identity.css'
import './relaunch.css'
import './matchnight.css'
export function mountGame(ready:()=>void){
  void club.load().catch(()=>{})
  function Game(){useLayoutEffect(ready,[]);return <><App/><PhoneOverlay/><CommentaryCaptions/></>}
  createRoot(document.getElementById('root')!).render(<Game/>)
}
