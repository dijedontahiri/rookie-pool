import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import type { Draft } from '../practice/session'
import { validInput, type CueInput, type CueStatus } from '../phone/protocol'

import {DisplayShare} from './display-share'
import type {TableView} from '../renderer/src'
import type {Ball} from '../domain'
import {tableCoordinates} from '../phone/table'
import type { TableCamera } from '../phone/table-camera'
import type { Movement } from '../phone/tracking'
type DeskPhase = 'off' | 'request' | 'starting' | 'active' | 'unavailable'
type LocalAction = { id: string; label: string; selected?:boolean; field?:string; run: (text?:string) => void }
type Court = {
  game?:CueStatus['game']
  required?:CueStatus['required']
  legacyTable?:()=>CueStatus['table']
  changeView?:()=>void
  context: boolean
  choices?: () => LocalAction[]
  turn: string
  aim: boolean
  shoot: boolean
  label: string
  draft: Draft
  change: (patch: Partial<Draft>) => void
  strike: () => void
}
type Screen = {
  shown: boolean
  phase: 'idle' | 'starting' | 'invite' | 'paired' | 'reconnect' | 'error'
  url: string
  phonePin:string
  displayUrl:string
  displayPin:string
  displayConnected:boolean
  displaySharing:boolean
  displayStatus:string
  fingerprint: string
  certLabel: string
  error: string
  camera: boolean
  legacy: boolean
  beacon: boolean
  large: boolean
  desk: DeskPhase
}
const initial: Screen = {
  shown: false,
  phase: 'idle',
  url: '',
  phonePin:'',displayUrl:'',displayPin:'',displayConnected:false,displaySharing:false,displayStatus:'',
  fingerprint: '',
  certLabel: '',
  error: '',
  camera: false,
  legacy: false,
  beacon: false,
  large: false,
  desk: 'off',
}
const neutral: Draft = { angle: 0, power: 42, top: 0, side: 0 }
class PhoneCue {
  private cast=new DisplayShare(message=>{if(this.socket?.readyState===1)this.socket.send(JSON.stringify(message))},
    (displayStatus,displaySharing)=>this.update({displayStatus,displaySharing}),
    ()=>{this.scene='';this.publish()})
  private lastMotion=-Infinity
  motion=(balls:Ball[])=>{
    if(!this.screen.legacy||this.screen.phase!=='paired'||this.screen.shown||this.socket?.readyState!==1||this.socket.bufferedAmount>8192)return
    const now=performance.now();if(now-this.lastMotion<95)return
    this.lastMotion=now;this.socket.send(JSON.stringify({t:'motion',rev:this.rev,balls:tableCoordinates(balls)}))
  }
  shareDisplay=()=>void this.cast.start()
  stopDisplay=()=>this.cast.stop()
  disconnectDisplay=()=>{
    this.cast.stop()
    if(this.screen.phase==='paired'||this.screen.phase==='reconnect')this.socket?.send(JSON.stringify({t:'display-disconnect'}))
    else this.end()
  }
  replacePhone=()=>{if(this.socket?.readyState===1)this.socket.send(JSON.stringify({t:'replace-phone'}))}
  private screen: Screen = { ...initial }
  private listeners = new Set<() => void>()
  private socket?: WebSocket
  private source?: () => Court
  private ticket = 0
  private rev = 0
  private scene = ''
  private menuScope:Element|null = null
  private menuPage = 0
  private lastState = ''
  private lastSent = { time: 0, revision: -1, ack: -1, shoot: false }
  private draftTimer = 0
  private fired = -1
  private acknowledged = 0
  private watch?: MutationObserver
  private startup = 0
  private nativeReady?: EventListener
  private tracker?: TableCamera
  private cameraTicket = 0
  private deskStatus = ''
  private signalDesk = (locked = false, armed = false) => {
    const packet = JSON.stringify({ t:'desk-status', phase:this.screen.desk, locked, armed })
    if (this.socket?.readyState === WebSocket.OPEN && packet !== this.deskStatus) {
      this.deskStatus = packet
      this.socket.send(packet)
    }
  }
  stopDesk = (phase:DeskPhase = 'off') => {
    this.cameraTicket++
    this.tracker?.stop()
    this.tracker = undefined
    if (this.screen.desk !== phase) this.update({desk:phase})
    this.signalDesk()
  }
  private moveDesk = (motion:Movement,revision:number) => {
    const now=this.publish()
    if (!now?.c || !now.state.aim || now.state.rev !== revision || this.screen.desk!=='active') return
    const patch:Partial<Draft>={}
    if (motion.delta !== undefined) {
      const angle=now.c.draft.angle + motion.delta
      patch.angle = Math.atan2(Math.sin(angle),Math.cos(angle))
    }
    if (motion.power !== undefined) patch.power=motion.power
    if (Object.keys(patch).length) now.c.change(patch)
    if (motion.fire && now.state.shoot) { this.fired=revision; now.c.strike() }
    this.publish()
  }
  startDesk = async () => {
    if (this.screen.desk!=='request' || this.screen.phase!=='paired' || document.hidden) return
    const ticket=++this.cameraTicket
    this.update({desk:'starting'})
    this.signalDesk()
    try {
      const {TableCamera}=await import('../phone/table-camera')
      if (ticket!==this.cameraTicket) return
      const tracker=new TableCamera(this.moveDesk,this.signalDesk,()=>this.stopDesk('unavailable'))
      this.tracker=tracker
      await tracker.start()
      if (ticket!==this.cameraTicket) return
      this.update({desk:'active',shown:false})
      this.signalDesk()
      this.publish()
    } catch {
      if (ticket===this.cameraTicket) this.stopDesk('unavailable')
    }
  }
  private visibility = () => {
    if (document.hidden && this.screen.desk !== 'off') this.stopDesk()
    this.publish()
  }
  private stopStartup() {
    window.clearTimeout(this.startup)
    if (this.nativeReady)
      window.removeEventListener('rookie:phone-service', this.nativeReady)
    this.nativeReady = undefined
  }
  private stopNative() {
    if (window.__ROOKIE_NATIVE_OFFLINE__)
      window.webkit?.messageHandlers?.rookieHost?.postMessage('stop-phone')
  }
  get = () => this.screen
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private update(patch: Partial<Screen>) {
    this.screen = { ...this.screen, ...patch }
    for (const fn of this.listeners) fn()
  }
  mount(source: () => Court) {
    this.source = source
    this.scene = ''
    this.publish()
    return () => {
      if (this.source === source) {
        this.source = undefined
        this.scene = ''
        this.publish()
      }
    }
  }
  publish = () => {
    if (
      this.screen.phase !== 'paired' ||
      this.socket?.readyState !== WebSocket.OPEN
    )
      return
    const c = this.source?.(),
      d = c?.draft ?? neutral
    const dialog = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1),
      circuit = dialog?.matches('[data-circuit-remote],[data-phone-menu]') ? dialog : null,
      picker = dialog?.matches('.table-picker') ? dialog : null
    const blocked =
      this.screen.shown || document.hidden || (!!dialog && !picker && !circuit)
    const aim = !!c?.aim && !blocked && !picker && !circuit,
      shoot = aim && !!c?.shoot
    const actions = new Map<string, LocalAction>()
    const title = [...document.querySelectorAll<HTMLElement>('[data-phone-menu]:not(dialog), .title-screen .title-actions')]
      .filter(el=>!el.closest('dialog,[inert],[hidden]')&&el.getClientRects().length).at(-1)
    const menuScope=circuit??picker??title??null
    if (menuScope!==this.menuScope) { this.menuScope=menuScope;this.menuPage=0 }
    if (this.screen.shown && !document.hidden) {
      actions.set('return-table', {
        id: 'return-table',
        label: 'Return to game',
        run: this.dismiss,
      })
    } else if ((c?.context || title || circuit) && !blocked) {
      const surface=circuit??picker??title??document
      for (const button of surface.querySelectorAll<HTMLButtonElement>('button[data-cue-command]')) {
        if (
          button.disabled ||
          button.closest('[inert]') ||
          !button.getClientRects().length ||
          getComputedStyle(button).visibility === 'hidden'
        )
          continue
        const id = button.dataset.cueCommand!,
          label = (
            button.dataset.cueLabel ||
            button.innerText.trim() ||
            button.getAttribute('aria-label') ||
            ''
          ).slice(0, 100)
        const pressed=button.getAttribute('aria-pressed')??button.getAttribute('aria-selected')??button.getAttribute('aria-checked')??button.getAttribute('aria-expanded')
        if (label) actions.set(id, { id, label, selected:pressed===null?undefined:pressed==='true', run: () => button.click() })
      }
      if(circuit&&!this.screen.legacy){
        for(const level of circuit.querySelectorAll<HTMLInputElement>('input[type=range][data-cue-level]')){
          if(level.disabled||!level.getClientRects().length)continue
          const label=level.getAttribute('aria-label')||'Level'
          for(const direction of [-1,1]){
            const floor=Number(level.min)||0,ceiling=Number(level.max)||100
            const value=Math.round((Number(level.value)-floor)/(ceiling-floor)*100)
            const next=Math.min(100,Math.max(0,value+direction*10))
            if(value===next)continue
            const id=level.dataset.cueLevel+(direction>0?'-up':'-down')
            actions.set(id,{id,label:label+' '+value+'% '+(direction>0?'↑':'↓'),run:()=>{
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(level,String(floor+next/100*(ceiling-floor)))
              level.dispatchEvent(new Event('input',{bubbles:true}))
            }})
          }
        }
        for(const input of circuit.querySelectorAll<HTMLInputElement>('input[data-cue-text]')){
          if(input.disabled||!input.getClientRects().length)continue
          const id=input.dataset.cueText!,label=input.getAttribute('aria-label')||'Name'
          actions.set(id,{id,label,field:input.value.slice(0,40),run:text=>{
            if(text===undefined||!input.isConnected)return
            // Dispatch through the controlled input's normal React change path.
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,text)
            input.dispatchEvent(new Event('input',{bubbles:true}))
          }})
        }
      }
      if (!picker && !title && !circuit)
        for (const action of c?.choices?.() ?? [])
          actions.set(action.id, action)
    }
    const placing=actions.has('place-up')
    if(placing)for(const id of actions.keys())if(!id.startsWith('place-'))actions.delete(id)
    if(c?.changeView&&!placing&&!title&&!dialog&&!blocked)
      actions.set('table-view',{id:'table-view',label:'Change table view',run:c.changeView})
    // Expanded settings can contain more controls than one bounded wire message.
    // Keep the way into/out of the match within thumb reach on every page.
    if (actions.size>16) {
      const pinned=[...actions.values()].filter(a=>a.id==='start-match'||a.id==='back-to-lobby'||a.id==='setup-options'||a.field!==undefined)
      const other=[...actions.values()].filter(a=>!pinned.includes(a))
      const perPage=16-pinned.length-2
      const pages=Math.ceil(other.length/perPage)
      this.menuPage=Math.min(this.menuPage,pages-1)
      actions.clear()
      for (const action of [...pinned,...other.slice(this.menuPage*perPage,(this.menuPage+1)*perPage)])
        actions.set(action.id,action)
      if (this.menuPage>0) actions.set('menu-prev',{id:'menu-prev',label:'Previous options',run:()=>{this.menuPage--}})
      if (this.menuPage<pages-1) actions.set('menu-next',{id:'menu-next',label:'More options',run:()=>{this.menuPage++}})
    } else this.menuPage=0
    const choices = [...actions.values()].map(({ id, label, selected, field }) => ({id,label,selected,field}))
    const required=!blocked&&!menuScope&&c?.required&&actions.has(c.required)?c.required:undefined
    const signature = JSON.stringify([c?.turn, aim, shoot, blocked, choices,required,c?.game?.target,c?.game?.region])
    if (this.scene !== signature) {
      this.scene = signature
      this.rev++
    }
    const state: CueStatus = {
      rev: this.rev,
      aim,
      shoot: shoot && this.fired !== this.rev,
      choices,required,game:c?.game,table:this.screen.legacy?c?.legacyTable?.():undefined,
      label: document.hidden
        ? 'Bring the game back on screen'
        : this.screen.shown ? 'Return to the game when ready'
        : blocked ? 'Menu open on the table'
        : (circuit?.getAttribute('aria-label') ?? picker?.getAttribute('aria-label') ??
          c?.label ??
          'Waiting for a table'),
      bearing: Math.atan2(Math.sin(d.angle), Math.cos(d.angle)),
      ack: this.acknowledged,
      power: d.power,
      side: d.side,
      top: d.top,
    }
    const next = JSON.stringify(state)
    if (next !== this.lastState) {
      const now = performance.now()
      const urgent = !this.lastState || state.rev !== this.lastSent.revision ||
        this.acknowledged !== this.lastSent.ack || state.shoot !== this.lastSent.shoot
      const delay = 40 - (now - this.lastSent.time)
      if (urgent || delay <= 0) {
        clearTimeout(this.draftTimer)
        this.draftTimer = 0
        this.lastState = next
        this.lastSent = { time: now, revision: state.rev, ack: this.acknowledged, shoot: state.shoot }
        this.socket.send(JSON.stringify({ t: 'state', state }))
      } else if (!this.draftTimer) {
        // Coalesce desktop aim changes. Turn, stroke permission and input acknowledgements are immediate.
        this.draftTimer = window.setTimeout(() => {
          this.draftTimer = 0
          this.publish()
        }, Math.ceil(delay))
      }
    }
    if (this.screen.desk==='active') this.tracker?.turn(aim,this.rev)
    const beacon = this.screen.camera && aim
    if (this.screen.beacon !== beacon) this.update({ beacon })
    return { c, state, actions }
  }
  private input(rev: number, sequence: number, input: CueInput) {
    const fresh = this.publish()
    if (!fresh || rev !== fresh.state.rev || !validInput(input)) return
    this.acknowledged = sequence
    if (input.kind === 'choice') {
      const action=fresh.actions.get(input.id)
      if(action&&(action.field===undefined)===(input.text===undefined))flushSync(()=>action.run(input.text))
      this.publish()
      return
    }
    if (!fresh.c || !fresh.state.aim) return
    const { c, state } = fresh
    switch (input.kind) {
      case 'aim':
        c.change({
          angle: Math.atan2(
            Math.sin(c.draft.angle + input.delta),
            Math.cos(c.draft.angle + input.delta),
          ),
        })
        break
      case 'power':
        c.change({ power: Math.round(input.value) })
        break
      case 'spin':
        c.change({ side: input.side, top: input.top })
        break
      case 'shoot':
        if (state.shoot) {
          this.fired = rev
          c.strike()
        }
        break
    }
    this.publish()
  }
  setLarge = (large: boolean) => {
    this.update({ large })
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify({ t: 'marker', large }))
  }
  private stopWatching() {
    clearTimeout(this.draftTimer)
    this.draftTimer = 0
    this.watch?.disconnect()
    this.watch = undefined
    document.removeEventListener('visibilitychange', this.visibility)
  }
  private watchDialogs() {
    this.stopWatching()
    this.watch = new MutationObserver(this.publish)
    this.watch.observe(document.body, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
      attributeFilter: ['open', 'disabled', 'data-fit', 'data-cue-label', 'aria-pressed', 'aria-selected', 'aria-checked', 'aria-expanded', 'value'],
    })
    document.addEventListener('visibilitychange', this.visibility)
  }
  open = () => {
    if (this.screen.phase === 'starting') { this.update({shown:true});return }
    if (
      this.socket &&
      this.socket.readyState <= WebSocket.OPEN &&
      this.screen.phase !== 'error'
    ) {
      this.update({ shown: true })
      this.publish()
      return
    }
    const ticket = ++this.ticket
    this.update({ ...initial, shown: true, phase: 'starting' })
    this.scene = ''
    this.lastState = ''
    const fail = (message: string) => {
      if (ticket !== this.ticket) return
      this.stopDesk()
      this.stopStartup()
      this.cast.stop(false)
      this.stopNative()
      this.stopWatching()
      this.update({
        phase: 'error',
        error: message,
        url: '',
        camera: false,
        beacon: false,
      })
      this.socket?.close()
    }
    const connect = (url: string) => {
      if (ticket !== this.ticket) return
      const ws = new WebSocket(url)
      this.socket = ws
      ws.onmessage = (e) => {
        if (ticket !== this.ticket) return
        let m
        try {
          m = JSON.parse(e.data)
        } catch {
          return
        }
        if (m.t === 'invite') {
          this.stopStartup()
          this.update({
            phase: 'invite',
            url: m.url,phonePin:m.phonePin??'',displayUrl:m.displayUrl??'',displayPin:m.displayPin??'',
            fingerprint: m.fingerprint,
            certLabel: m.label,
          })
        } else if(m.t==='phone-invite'){
          this.stopDesk();this.stopWatching()
          this.update({phase:'invite',url:m.url,phonePin:m.phonePin,camera:false,beacon:false})
        } else if(m.t==='display'){
          if(!m.up)this.cast.stop(false)
          this.update({displayConnected:m.up===true,displayPin:m.pin??this.screen.displayPin})
        } else if(m.t==='display-answer'&&typeof m.sdp==='string'){
          void this.cast.answer(m.sdp,m.share)
        } else if(m.t==='display-playback'&&typeof m.playing==='boolean'){
          this.cast.receiverPlayback(m.playing,m.muted===true,m.audio===true,m.share)
        } else if(m.t==='display-playing'){
          this.cast.receiverPlayback(true,false,true,m.share)
        } else if (m.t === 'phone') {
          this.stopDesk()
          this.deskStatus=''
          this.update({
            phase: m.up ? 'paired' : 'reconnect',
            legacy:m.up===true&&m.controls!==2,
            url: '',
            camera: false,
            beacon: false,
          })
          this.acknowledged = 0
          this.scene = ''
          this.lastState = ''
          if (m.up) {
            this.watchDialogs()
            this.publish()
            this.setLarge(this.screen.large)
          } else this.stopWatching()
        } else if (m.t === 'marker' && typeof m.large === 'boolean') {
          this.setLarge(m.large)
        } else if (m.t === 'desk-control' && this.screen.phase==='paired') {
          if (m.action==='request' && !document.hidden && this.screen.desk!=='active' && this.screen.desk!=='starting') {
            this.update({desk:'request',shown:true,camera:false,beacon:false})
            this.signalDesk()
            this.publish()
          } else if (m.action==='off') {
            const prompted=['request','starting','unavailable'].includes(this.screen.desk)
            this.stopDesk()
            if (prompted) this.dismiss()
          }
          else if (m.action==='release') this.tracker?.hold(false)
          else if (m.action==='arm' && this.screen.desk==='active') {
            const s=this.publish()?.state
            if (s?.shoot && s.rev===m.rev && Math.abs(Date.now()-m.at)<=900) this.tracker?.hold(true)
          }
        } else if (m.t === 'mode') {
          if (m.camera) this.stopDesk()
          this.update({ camera: !!m.camera })
          this.publish()
        } else if (
          m.t === 'input' &&
          Number.isFinite(m.at) &&
          Math.abs(Date.now() - m.at) <= 900
        )
          this.input(m.rev, m.seq, m.input)
        else if (m.t === 'error') fail(m.message)
      }
      ws.onerror = () =>
        fail(
          'The local controller service is unavailable. Open the local ROOKIE game or Mac app and try again.',
        )
      ws.onclose = () => {
        if (ticket !== this.ticket || this.screen.phase === 'error') return
        this.cast.stop(false)
        this.stopDesk()
        this.stopWatching()
        this.stopStartup()
        this.stopNative()
        this.update({
          ...initial,
          shown: this.screen.shown,
          phase: this.screen.shown ? 'error' : 'idle',
          error: 'Phone session ended.',
        })
      }
    }
    this.startup = window.setTimeout(
      () =>
        fail('The local controller did not start. Check Wi-Fi and try again.'),
      14000,
    )
    if (window.__ROOKIE_NATIVE_OFFLINE__) {
      const started = (event: Event) => {
        const port = (event as CustomEvent<number>).detail
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          fail('The native phone service needs the Mac’s Node installation.')
          return
        }
        connect('ws://127.0.0.1:' + port + '/cue/host')
      }
      this.nativeReady = started
      window.addEventListener('rookie:phone-service', started, { once: true })
      window.webkit?.messageHandlers?.rookieHost?.postMessage('start-phone')
    } else connect(location.origin.replace(/^http/, 'ws') + '/cue/host')
  }
  dismiss = () => {
    if (['request','starting','unavailable'].includes(this.screen.desk)) this.stopDesk()
    if (['starting','invite','paired','reconnect'].includes(this.screen.phase) || this.screen.displayConnected) {
      this.update({ shown: false })
      this.publish()
    } else this.end()
  }
  end = () => {
    this.ticket++
    this.cast.stop(false)
    this.stopDesk()
    this.stopStartup()
    this.stopWatching()
    this.socket?.close()
    this.socket = undefined
    this.update({ ...initial })
    this.stopNative()
  }
}
export const phoneCue = new PhoneCue()
window.addEventListener('pagehide', () => {
  if (phoneCue.get().phase !== 'idle') phoneCue.end()
})
export function usePhoneCourt(read: () => Court,view?:TableView|null) {
  const ref = useRef(read)
  useLayoutEffect(() => {
    ref.current = read
    phoneCue.publish()
  })
  useLayoutEffect(() => phoneCue.mount(() => ref.current()), [])
  const legacy = useSyncExternalStore(phoneCue.subscribe,()=>phoneCue.get().legacy)
  useLayoutEffect(()=>legacy?view?.onTableMotion(phoneCue.motion):undefined,[view,legacy])
}
