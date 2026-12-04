import { Children, isValidElement, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { hudLayouts, useHudLayout, type HudLayout } from './hud-layout'
import { venues, type VenueId } from '../domain/club-room'
import type { Sport } from '../domain'
import previewPoints from './hud-preview-points.json'
import {useInterfacePreference} from './interface-preferences'
import {AudioBus,LobbyToneOption,SubtitleOption} from './AudioMix'
import {changeMix,defaultMix} from '../audio/mix'

const pages = {
  Visual: ['hud','guide','scoreSize','contrast','fixedShotCamera','films','entrances'],
  Controls: import.meta.env.MODE === 'demo' ? ['powerMeter','keyboard','fastPlay'] : ['powerMeter','keyboard','phone','fastPlay'],
  Audio: ['effects','volume','table','ui','room','lobbyTone','commentary','voiceLevel','subtitles','audition'],
  System: ['quality','screen','backend','cache'],
} as const
type Page = keyof typeof pages
type Topic = (typeof pages)[Page][number]
const topics:Record<Topic,readonly [string,string]> = {
  hud: ['Match HUD','Show the score strip, an indicator above the white, or both. Open table details at any time for the full score.'],
  guide: ['Aim guide','Show the contact and the initial path of the object ball. Tournament tables set their own assistance.'],
  scoreSize: ['Match score size','Set the size of player names, points and frames.'],
  contrast: ['High contrast interface','Give the scoreboard and menus a solid background.'],
  films: ['Menu motion','Play the opening camera move and the cup presentations.'],
  fixedShotCamera:['Stable shot camera','Keep the table in a fixed broadcast shot throughout ball travel.'],
  entrances: ['Table introductions','Follow the camera into the arena before play. You can skip the introduction.'],
  powerMeter: ['Cue power meter','Keep the adjustable power slider and percentage visible in the Score only layout. You can also adjust power with the keyboard.'],
  keyboard: ['Keyboard controls','Change the keys for aim, power, tip contact and shot delivery.'],
  fastPlay: ['Fast Play','Shorten the computer’s preparation between strokes. Ball speed and scoring stay the same.'],
  phone: ['Phone cue','Scan the table code to pair a handset for touch or camera control.'],
  effects: ['Game audio','Mute or unmute the complete game mix.'],
  table:['Table effects','Set the level of the cue, balls, cushions and pockets.'],
  ui:['Menu sounds','Set the level of navigation and selection sounds.'],
  room:['Room ambience','Set the level of the venue during play. It drops when the commentator speaks.'],
  lobbyTone:['Lobby ambience','Keep a quiet room tone behind the clubhouse and selection screens.'],
  subtitles:['Commentary subtitles','Show the commentator’s words on the table, including during muted play.'],
  volume: ['Master volume','Adjust the level of table impacts, menu sounds and voices together.'],
  commentary: ['Match commentary','Hear a broadcaster call selected moments in the match.'],
  voiceLevel: ['Commentary level','Set the voice level relative to cue strikes and ball contacts.'],
  audition: ['Hear the mix','Hear a cue strike, ball contact and the match announcer with your current audio settings.'],
  quality: ['Picture quality','Set the render resolution, shadows, close-camera focus and shutter blur. Auto adapts to this device.'],
  screen: ['Display mode','Switch between a window and the full display.'],
  backend: ['Graphics backend','The graphics API drawing this table.'],
  cache: ['Offline play','Keep both tables, match play, replays and sounds on this device.'],
}
const pageNames=Object.keys(pages) as Page[]
const layouts=Object.keys(hudLayouts) as HudLayout[]

export function SettingsDesk({children,venue,sport,points,names,striker,power,onLayout,sound,endAudition,restore}:{
  children:ReactNode;venue:VenueId;sport:Sport;points:readonly [number|string,number|string];names:readonly [string,string];striker:string;power:number
  onLayout:()=>void;sound:(kind:'move'|'confirm')=>void;endAudition:()=>void;restore:(page:'Visual'|'Audio')=>void
}) {
  const [page,setPage]=useState<Page>('Visual')
  const [topic,setTopic]=useState<Topic>('hud')
  const [layout,setLayout]=useHudLayout()
  const [powerMeter,setPowerMeter]=useInterfacePreference('powerMeter')
  const previewPoint=previewPoints[venue][sport]
  const rows=useRef<HTMLDivElement>(null)
  const tabs=useRef<HTMLDivElement>(null)
  const change=(next:Page)=>{
    if(next===page)return
    if(page==='Audio')endAudition()
    setPage(next);setTopic(pages[next][0]);sound('confirm')
  }
  const choose=(step:number)=>{
    setLayout(layouts[(layouts.indexOf(layout)+step+layouts.length)%layouts.length])
    onLayout();sound('confirm')
  }
  const visit=(next:Topic)=>{
    if(topic!==next){setTopic(next);sound('move')}
  }
  const movePage=(next:Page)=>{
    change(next);tabs.current?.querySelector<HTMLElement>('[data-page="'+next+'"]')?.focus()
  }
  const keyboard=(e:KeyboardEvent<HTMLDivElement>)=>{
    const target=e.target as HTMLElement
    const inTabs=Boolean(target.closest('[role=tablist]'))
    if((inTabs&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key))||['PageUp','PageDown'].includes(e.key)){
      e.preventDefault();e.stopPropagation()
      const index=pageNames.indexOf(page)
      const next=e.key==='Home'?0:e.key==='End'?pageNames.length-1:(index+(['PageUp','ArrowLeft'].includes(e.key)?-1:1)+pageNames.length)%pageNames.length
      movePage(pageNames[next]);return
    }
    const row=target.closest<HTMLElement>('[data-option]')
    if(row?.dataset.option==='hud'&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();e.stopPropagation();choose(e.key==='ArrowRight'?1:-1);return
    }
    if(!['ArrowUp','ArrowDown'].includes(e.key))return
    const items=Array.from(rows.current?.querySelectorAll<HTMLElement>('[data-option]')??[]).map(el=>
      el.matches('button:enabled')?el:el.querySelector<HTMLElement>('input:enabled,button:enabled:not([tabindex="-1"])')).filter((el):el is HTMLElement=>Boolean(el))
    if(!items.length)return
    e.preventDefault();e.stopPropagation()
    const index=items.findIndex(el=>el.closest('[data-option]')===row),next=index+(e.key==='ArrowDown'?1:-1)
    if(next<0&&!inTabs){tabs.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus();return}
    items[Math.min(items.length-1,Math.max(0,next))].focus()
  }
  const options=new Map<string,ReactNode>()
  for(const child of Children.toArray(children))if(isValidElement<{'data-option'?:string}>(child)&&child.props['data-option'])options.set(child.props['data-option'],child)
  const rowTopic=(target:EventTarget)=>target instanceof Element?target.closest<HTMLElement>('[data-option]')?.dataset.option as Topic:undefined
  return <div className="settings-desk" onKeyDown={keyboard}>
    <div className="desk-tabs" ref={tabs} role="tablist" aria-label="Game settings categories">
      {pageNames.map(name=><button type="button" id={'settings-tab-'+name} data-cue-command={'tab-'+name.toLowerCase()} key={name} role="tab" aria-selected={page===name}
        aria-controls="settings-options" tabIndex={page===name?0:-1} data-page={name} onClick={()=>change(name)}>{name}</button>)}
    </div>
    <div className="settings-rows" id="settings-options" ref={rows} role="tabpanel" aria-labelledby={'settings-tab-'+page}
      onFocusCapture={e=>{const next=rowTopic(e.target);if(next)visit(next)}}
      onPointerMove={e=>{if(e.pointerType!=='mouse')return;const next=rowTopic(e.target);if(next)visit(next)}}
      onClick={e=>{
        const el=e.target as HTMLElement,row=el.closest<HTMLElement>('[data-option]')
        if(!row||el.closest('button,input,a,label')||row.querySelector('input'))return
        const control=row.querySelector<HTMLButtonElement>('button:enabled:not([tabindex="-1"])')
        control?.focus();control?.click()
      }}>
      {pages[page].map(which=><div className="desk-option" data-selected={which===topic} key={which}>
        {which==='hud'?<div className="setting" data-option="hud"><span>Match HUD</span><div className="hud-choice">
          <button type="button" tabIndex={-1} aria-label="Previous HUD layout" onClick={()=>choose(-1)}><ChevronLeft/></button>
          <button type="button" data-cue-command="settings-score-layout" data-cue-label={'HUD · '+hudLayouts[layout]} aria-label={'HUD layout, '+hudLayouts[layout]} onClick={()=>choose(1)}>{hudLayouts[layout]}</button>
          <button type="button" tabIndex={-1} aria-label="Next HUD layout" onClick={()=>choose(1)}><ChevronRight/></button>
        </div></div>:which==='powerMeter'?<div className="setting" data-option="powerMeter"><span>Cue power meter</span>
          <button type="button" role="switch" aria-label="Cue power meter" aria-checked={powerMeter}
            data-cue-command="settings-cue-power" onClick={()=>setPowerMeter(!powerMeter)}>{powerMeter?'Always visible':'Expand to show'}</button>
        </div>:which==='subtitles'?<SubtitleOption/>:which==='lobbyTone'?<LobbyToneOption/>:
          ['table','ui','room'].includes(which)?<AudioBus bus={which as 'table'|'ui'|'room'}/>:options.get(which)}
      </div>)}
    </div>
    <aside className="settings-context" aria-label="Setting preview">
      <h3>{topics[topic][0]}</h3><p>{topics[topic][1]}</p>
      {['hud','scoreSize','contrast','powerMeter'].includes(topic)&&<div className="desk-preview" aria-label="HUD preview" data-layout={layout} data-sport={sport}
        style={{backgroundImage:'url("/presentation/'+venue+'-'+sport+'.webp")'}}>
        <div className="preview-caption">{venues[venue].name}</div>
        {(powerMeter||layout!=='score')&&<div className="preview-power"><i style={{height:power+'%'}}/><b>{power}%</b></div>}
        {layout!=='score'&&<span className="preview-marker" data-pointer-only={layout==='broadcast'||undefined} style={{left:previewPoint.x+'%',top:'calc('+previewPoint.y+'% - 6px)'}}>{layout==='instruments'?striker:null}</span>}
        {layout!=='instruments'&&<div className="preview-score"><span>{names[0]}</span><b>{points[0]}</b><b>{points[1]}</b><span>{names[1]}</span></div>}
      </div>}
    </aside>
    {(page==='Visual'||page==='Audio')&&<button className="desk-restore" data-cue-command="settings-restore" type="button" aria-label={'Restore '+page.toLowerCase()+' defaults'}
      onClick={()=>{if(page==='Visual')setLayout('score');else changeMix(defaultMix);restore(page);sound('confirm')}}>Restore {page.toLowerCase()} defaults</button>}
  </div>
}
