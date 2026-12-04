import {phoneGame,phoneRequirement,phoneTable} from '../../../packages/phone/table'
import { graphicsModes, onPictureChange, pictureMode, setPictureMode } from '../../../packages/renderer/src/quality'
import {useMinimalTable,useTableInput} from '../../../packages/ui/use-table-input'
import {KeyboardControls} from '../../../packages/ui/KeyboardControls'
import {menuArrows} from '../../../packages/ui/menu-keys'
import {activateCueChoice,refereeKeys,useBindings,useCueKeyboard} from '../../../packages/ui/use-cue-keyboard'
import {fineAimStep,keyLabel} from '../../../packages/ui/cue-keys'
import {savedVenue,venues,type VenueId} from '../../../packages/domain/club-room'
import {VenueTour} from '../../../packages/ui/VenueTour'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Aperture,
  Camera as CameraIcon,
  Spline,
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Trophy,
  Coins,
  CircleHelp,
  Flag,
  Grip,
  Layers3,
  Monitor,
  Link2,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  FastForward,
  StepBack,
  Target,
  X,
} from 'lucide-react'
import { PracticeSession } from '../../../packages/practice/session'
import { MatchSetup } from './MatchSetup'
import { FirstLesson, type LessonStep } from './FirstLesson'
import { runFinished } from '../../../packages/practice/pocket-run'
import { PocketRunHUD } from './PocketRunHUD'
import { PlayerProfile } from './PlayerProfile'
import { readMatchSetup, rememberMatchSetup, rulesTitle, lengthTitle, type MatchSetup as MatchOptions } from '../../../packages/domain/match-setup'
import { saveDress, tableDress } from '../../../packages/domain/table-finish'
import { cueAppearance } from '../../../packages/club/appearance'
import { displayedWins } from '../../../packages/domain/match-broadcast'
import {cameraNames as names,fixedShotCamera,setFixedShotCamera,type CameraMode} from '../../../packages/domain/camera-director'
import { DEFAULT_GAME_VOLUME, rememberControls } from '../../../packages/domain/control-preferences'
import { drillById, drills } from '../../../packages/practice/drills'
import { ClubMark, Dialog, Key, Wordmark } from '../../../packages/ui/controls'
import { readLayout, save, stored, type Layout } from '../../../packages/practice/storage'
import { DrillPreview } from '../../../packages/ui/DrillPreview'
import {ShotTarget} from '../../../packages/ui/ShotTarget'
import { TablePicker, ballTargets } from '../../../packages/ui/TablePicker'
import { explainRule } from '../../../packages/practice/sport-text'
import { phoneCue, usePhoneCourt } from '../../../packages/ui/phone-host'
import { PhoneEntry,TVEntry } from '../../../packages/ui/PhoneCue'
import { Clubhouse, CupHUD, CupResult, StageDialog } from '../../../packages/ui/circuit/Clubhouse'
import { useTour, type ClubPage } from '../../../packages/ui/circuit/use-tour'
import { SettingsDesk } from '../../../packages/ui/SettingsDesk'
import { useInterfacePreference } from '../../../packages/ui/interface-preferences'
import { ClubhouseHome } from './ClubhouseHome'
import { cupById } from '../../../packages/club/catalog'
import { fixtureName, localScorePlayers } from '../../../packages/club/career'
import { seatName, sideName } from '../../../packages/ui/match-identity'
import { matchReels } from '../../../packages/domain/match-broadcast'
import { club } from '../../../packages/club/store'
import { Hotseat } from '../../../packages/ui/Hotseat'
import { commentaryEnabled, commentaryLevel, saveCommentaryLevel, DEFAULT_COMMENTARY_LEVEL } from '../../../packages/audio/commentary'
import { SharedReplay } from './SharedReplay'
import './practice-continuation.css'
import {Scoreboard,StrokeConsole,ContinueShot,TableDetails} from '../../../packages/ui/TableHUD'
import { usePlacement } from '../../../packages/ui/use-placement'
import { PlacementPrompt } from '../../../packages/ui/PlacementPrompt'
import { useCueGrip } from '../../../packages/ui/use-cue-grip'
import { ShotAdjustment } from '../../../packages/ui/ShotAdjustment'
import { StrokeMeter } from '../../../packages/ui/StrokeMeter'
import {startAim,dragAim,type AimGesture} from '../../../packages/ui/table-aim'
import { PrivateRoom } from './PrivateRoom'
import { offline } from './offline'
import type { Sport } from '../../../packages/domain'

type Panel =
  | 'club'
  | 'setup'
  | 'profile'
  | 'friends'
  | 'matches'
  | 'training'
  | 'session'
  | 'settings'
  | 'venues'
  | 'help'
  | 'layouts'
  | 'replays'
  | null
declare global {
  interface Window {
    __ROOKIE_MATCH_SERVICE__?: string
    __ROOKIE_NATIVE_OFFLINE__?: boolean
    webkit?: { messageHandlers?: { rookieHost?: { postMessage: (value: string) => void } } }
  }
}
export function App() {
  const [privateTable, setPrivateTable] = useState(() => /^#(room|quick|table|friends)=/.test(location.hash))
  const [networkDefaults,setNetworkDefaults]=useState<MatchOptions|null>(null)
  const [quick,setQuick]=useState(()=>location.hash.startsWith('#quick='))
  const [shared, setShared] = useState(() => new URLSearchParams(location.hash.slice(1)).has('replay'))
  const [link,setLink]=useState(location.hash)
  useEffect(()=>{
    // Opening another invitation in the same tab is a hash navigation.
    const follow=()=>{
      const params=new URLSearchParams(location.hash.slice(1))
      setNetworkDefaults(null);setLink(location.hash);setShared(params.has('replay'));setPrivateTable(params.has('room')||params.has('quick')||params.has('table')||params.has('friends'));setQuick(params.has('quick'))
    }
    window.addEventListener('hashchange',follow)
    return ()=>window.removeEventListener('hashchange',follow)
  },[])
  if (shared && import.meta.env.MODE !== 'demo')
    return (
      <SharedReplay key={link}
        onBack={() => {
          history.replaceState(null, '', location.pathname + location.search)
          setShared(false)
          setPrivateTable(false)
        }}
      />
    )
  return privateTable && import.meta.env.MODE !== 'demo' ? (
    <PrivateRoom key={link} quick={quick} initial={networkDefaults} onBack={() => setPrivateTable(false)} />
  ) : (
    <PracticeGame openPrivate={(find=false,settings=null) => {setNetworkDefaults(settings);setQuick(find);setPrivateTable(true)}} />
  )
}
function PracticeGame({ openPrivate }: { openPrivate: (quick?:boolean,settings?:MatchOptions|null) => void }) {
  const [session] = useState(() => new PracticeSession(readMatchSetup().sport))
  const [films, setFilms] = useInterfacePreference('films')
  const [fixedShots,showFixedShots]=useState(fixedShotCamera)
  function fixCamera(on:boolean){showFixedShots(on);setFixedShotCamera(on)}
  const [contrast, setContrast] = useInterfacePreference('contrast')
  const [largeScore, setLargeScore] = useInterfacePreference('largeScore')
  const [voice,setVoice]=useState(commentaryEnabled)
  const [voiceLevel,setVoiceLevel]=useState(commentaryLevel)
  const s = useSyncExternalStore(session.subscribe, session.get)
  const [venue,setVenue]=useState<VenueId>(savedVenue)
  const keysMap=useBindings()
  const [keyboardMode,setKeyboardMode]=useTableInput()
  const [atTitle, setAtTitle] = useState(true)
  useEffect(()=>{
    const sync=()=>session.lobbyRoom(atTitle&&!document.getElementById('arrival'))
    sync();window.addEventListener('rookie27:front-ready',sync)
    return ()=>window.removeEventListener('rookie27:front-ready',sync)
  },[session,atTitle])
  const [savedSetup,setSavedSetup]=useState(readMatchSetup)
  const [activeSetup,setActiveSetup]=useState<MatchOptions|null>(null)
  const [setupStart,setSetupStart]=useState<MatchOptions|null>(null)
  const [shortIntro,setShortIntro]=useState(false)
  const [lesson,setLesson]=useState<{step:LessonStep;setup:MatchOptions|null;previousCamera:CameraMode}|null>(null)
  const [offerLesson,setOfferLesson]=useState(()=>{try{return localStorage.getItem('rookie27-controls-intro')!=='seen'}catch{return true}})
  const acknowledgeLesson=()=>{
    setOfferLesson(false)
    try{localStorage.setItem('rookie27-controls-intro','seen')}catch{}
  }
  const [intro, setIntro] = useState(false)
  const [showEntrances,setShowEntrances]=useState(()=>{try{return localStorage.getItem('rookie-entrances')!=='off'}catch{return true}})
  const enterFullscreen=()=>{
    if(!window.__ROOKIE_NATIVE_OFFLINE__&&document.fullscreenEnabled&&!document.fullscreenElement&&navigator.userActivation?.isActive)
      void document.documentElement.requestFullscreen().catch(()=>{})
  }
  const [clearTable, setClearTable] = useMinimalTable()
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const introTicket = useRef(0)
  const showingIntro = useRef(false)
  const finishIntro = (skipped:boolean) => {
    if (!showingIntro.current) return
    showingIntro.current = false
    introTicket.current++
    if (revealTimer.current) clearTimeout(revealTimer.current)
    revealTimer.current = null
    if(skipped)session.silenceCommentary()
    session.view?.cancelIntro()
    session.pause('intro', false)
    setIntro(false)
    performance.mark('rookie:intro-end')
  }
  const skipIntro=()=>finishIntro(true)
  const introduce = (abbreviated=false) => {
    setShortIntro(abbreviated)
    const view = session.view
    if (!showEntrances || !view || !['player','broadcast'].includes(session.get().camera) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if(session.get().match?.isBreak)session.entranceVoice()
      return
    }
    const ticket = ++introTicket.current
    showingIntro.current = true
    session.pause('intro', true)
    setIntro(true)
    void view.whenPresented().then(() => {
      if (ticket !== introTicket.current || !showingIntro.current) return
      performance.clearMarks('rookie:intro-start')
      performance.clearMarks('rookie:intro-end')
      performance.mark('rookie:intro-start')
      const duration=abbreviated?1400:session.get().match?3600:2200
      view.introduce(duration)
      if(session.get().match?.isBreak)session.entranceVoice()
      revealTimer.current = setTimeout(()=>finishIntro(false),duration+20)
    }).catch(skipIntro)
  }
  const [archive, setArchive] = useState<Awaited<ReturnType<PracticeSession['replayArchive']>>>([])
  const [panel, setPanel] = useState<Panel>(null)
  useEffect(() => {
    const run = s.run
    if (!run?.feedback || runFinished(run) || s.phase !== 'ready' || s.paused || atTitle || panel) return
    const timer = window.setTimeout(() => {
      const current = session.get()
      if (current.run === run && current.phase === 'ready' && !current.paused && !document.hidden) {
        session.continuePractice()
      }
    }, 1800)
    return () => window.clearTimeout(timer)
  }, [session, s.run, s.phase, s.paused, atTitle, panel])
  useEffect(()=>{
    if(s.phase==='loading'||!session.view)return
    const scene=panel==='setup'?'setup':panel==='venues'?'venue':(panel==='friends'||panel==='matches')?'match':panel==='training'||panel==='layouts'?'practice':panel==='replays'?'replay':panel?'club':atTitle?'home':s.phase==='ready'&&s.match?.winner?'result':null
    session.view.showStage(scene,films)
  },[panel,s.phase,s.match?.winner,session,atTitle,films])
  const [trainingSport, setTrainingSport] = useState<Sport>('pool')
  const [tournamentCalls,setTournamentCalls]=useState(false)
  const canvas = useRef<HTMLCanvasElement>(null),
    stage = useRef<HTMLDivElement>(null)
  const [canvasKey, setCanvasKey] = useState(0)
  useEffect(() => {
    if (canvasKey && canvas.current) session.retryGraphics(canvas.current)
  }, [canvasKey, session])
  const [cache, setCache] = useState<'unknown' | 'saving' | 'complete' | 'error'>('unknown'),
    [progress, setProgress] = useState(0),
    [cacheInfo, setCacheInfo] = useState(''),
    [packBytes, setPackBytes] = useState(0)
  const [pickingLayout, setPickingLayout] = useState(false)
  const [custom, setCustom] = useState<Layout[]>([]),
    [layoutName, setLayoutName] = useState(''),
    [notice, setNotice] = useState('')
  const [manualPause, setManualPause] = useState(false),
    [full, setFull] = useState(false)
  const last=useRef<AimGesture|null>(null)
  const timeline = useRef<HTMLInputElement>(null),
    timeText = useRef<HTMLSpanElement>(null)
  const drill = drillById(s.layout)
  const picture=useSyncExternalStore(onPictureChange,pictureMode)
  const profile = useSyncExternalStore(club.subscribe, club.get)
  const tour = useTour(session, (event, station, entrance) => {
    choose(event.sport, station,undefined,event.venue)
    enterFullscreen()
    if (entrance) introduce()
  })
  const featured=cupById(profile.lastCup??'sheffield')
  const presentedVenue=lesson?.setup?.venue??(tour.active?cupById(tour.active.cup).venue:venue)
  const previewScore=panel==='settings'&&s.match?matchReels(s.match,s.broadcast):null
  const previewPlayers=panel==='settings'&&s.match?localScorePlayers(profile.player,s.computer):undefined
  const openClub = (page: ClubPage) => {
    if(page==='tour')tour.setCup(featured.id)
    close()
    enterFullscreen()
    session.arm()
    tour.open(page)
  }
  const exitCup = (destination: ClubPage) => {
    skipIntro()
    close()
    session.pause('title', true)
    tour.leave(destination)
    session.change(session.get().sport,'rack',undefined,42,venue)
    setAtTitle(true)
  }
  const pairingOpen = useSyncExternalStore(phoneCue.subscribe, () => phoneCue.get().shown)
  const phoneMode = useSyncExternalStore(phoneCue.subscribe, () =>
    phoneCue.get().phase === 'paired' ? ((phoneCue.get().camera || phoneCue.get().desk==='active') ? 'camera' : 'touch') : null)
  useEffect(() => { session.pause('phone-pairing', pairingOpen) }, [session, pairingOpen])
  usePhoneCourt(() => {
    const live = session.get()
    const aim = !atTitle && !intro && !panel && !pickingLayout && session.canAim()
    const issue = session.shotIssue
    const label = atTitle ? 'Take the table to play' : live.placing !== null ? 'Place the white' :
      live.phase === 'replay' ? 'Replay' : live.match?.winner ? (live.sport==='pool'?'Rack complete':'Frame complete') : issue ? explainRule(issue) :
      live.phase === 'playing' || live.phase === 'preparing' ? 'Shot in play' :
      aim ? 'At the table' : 'Waiting for play'
    return {
      context: !atTitle && !intro && !panel && !live.paused && live.phase === 'ready',
      game:atTitle?undefined:phoneGame(live.sport,live.match,session.declaration),
      required:phoneRequirement(issue),
      legacyTable:()=>atTitle?undefined:phoneTable(live.sport,session.balls,live.match,live.shots,live.pots,!live.guide||live.draft.elevation?'off':!live.match||live.sport==='snooker'||live.match.poolCalls==='black'?'full':'short'),
      changeView:!atTitle&&!intro&&!panel&&!pickingLayout?()=>session.cycleCamera():undefined,
      choices: placement.phoneChoices,
      turn: [live.sport, live.layout, live.shots, live.match?.frame, live.match?.revision, live.phase, live.placing].join('/'),
      aim,
      shoot: aim && !issue,
      label,
      draft: live.draft,
      change: patch => session.draft(patch),
      strike: () => { void session.strike() },
    }
  },session.view)
  const locked = !session.canAim()
  const grip=useCueGrip(session.view,!locked&&!atTitle&&!intro&&!panel,s.draft.power,power=>session.draft({power}))
  const placement=usePlacement(session.view,s.sport,s.placing!==null&&!s.paused&&!panel? s.match?.inHand??'playing_surface':null,
    session.balls.find(b=>b.id===s.placing),(x,y)=>session.canPlaceAt(x,y),(x,y)=>session.move(x,y))
  const changePanel = (p: Panel) => {
    if (p === 'training') setTrainingSport(session.get().sport)
    if(panel==='settings'&&p!=='settings')session.endMixPreview()
    session.uiSound(p?'confirm':'back')
    if (p === 'replays')
      void session
        .replayArchive()
        .then(setArchive)
        .catch(() => setNotice('Saved replays are unavailable.'))
    session.arm()
    last.current = null
    session.pause('panel', !!p)
    setPanel(p)
    setNotice('')
  }
  const close = () => changePanel(null)
  const pause = () => {
    const next = !manualPause
    setManualPause(next)
    session.pause('manual', next)
  }
  const finishLesson=()=>{
    if(!lesson)return
    session.camera(lesson.previousCamera)
    if(lesson.setup){cueAppearance.override(null);session.view?.dressTable(tableDress())}
    setLesson(null)
  }
  const returnToTitle = () => {
    session.pause('title', true)
    finishLesson();setActiveSetup(null);cueAppearance.override(null)
    session.change(savedSetup.sport,'rack',undefined,42,venue)
    setAtTitle(true)
    close()
  }
  const openSetup=(initial=savedSetup)=>{
    setSetupStart(initial)
    changePanel('setup')
  }
  const beginMatch=(settings:MatchOptions,abbreviated=false)=>{
    acknowledgeLesson();finishLesson();setActiveSetup(settings);setSavedSetup(settings);setSetupStart(null);rememberMatchSetup(settings)
    setVenue(settings.venue);saveDress(settings.dress);cueAppearance.override(settings.cue)
    try{localStorage.setItem('rookie-venue',settings.venue)}catch{}
    session.arm();setAtTitle(false);session.pause('title',false);clearManual();close()
    if(session.get().guide!==settings.guide)session.guide()
    session.startMatch(settings.sport,settings.opponent==='doubles',{computer:settings.opponent==='computer',
      casual:settings.rules==='club',difficulty:settings.difficulty,venue:settings.venue,targetWins:settings.targetWins})
    session.view?.dressTable(settings.dress)
    performance.clearMarks('rookie:entry');performance.mark('rookie:entry');introduce(abbreviated)
  }
  const nextInSeries=()=>{
    if(!activeSetup){session.rematch();return}
    const m=session.get().match
    if(!m?.winner)return
    const wins=displayedWins(m,session.get().broadcast)
    if(wins&&wins[m.winner]>=activeSetup.targetWins){beginMatch(activeSetup,true);return}
    session.rematch();introduce(true)
  }
  const editFinishedMatch=()=>{
    if(!activeSetup)return
    returnToTitle();openSetup(activeSetup)
  }
  useEffect(()=>{
    if(atTitle||intro||panel||s.paused||s.phase!=='ready'||!session.computerTurn)return
    const timer=setTimeout(()=>void session.playComputer(),180)
    return ()=>{clearTimeout(timer);session.cancelComputer()}
  },[atTitle,intro,panel,s.phase,s.paused,s.match,session])
  const clearManual = () => {
    session.pause('manual', false)
    setManualPause(false)
  }
  const choose = (sport: Sport, id: string, layout?: Layout,room?:VenueId) => {
    finishLesson()
    setAtTitle(false)
    session.pause('title', false)
    clearManual()
    session.change(sport,id,layout,42,room??(lesson?.setup?venue:undefined))
    close()
  }
  const train=(sport:Sport,id:string)=>{
    if(atTitle)enterFullscreen()
    setActiveSetup(null);choose(sport,id)
    if(atTitle&&id!=='pocket-run')introduce()
  }
  const startLesson=(selection:MatchOptions|null=null)=>{
    acknowledgeLesson();setActiveSetup(null)
    if(atTitle)enterFullscreen()
    choose('pool','guided',undefined,selection?.venue??venue)
    if(selection){session.view?.dressTable(selection.dress);cueAppearance.override(selection.cue)}
    setLesson({step:'stroke',setup:selection,previousCamera:session.get().camera})
    if(atTitle)introduce()
  }
  const lessonSetup=()=>{
    const initial=lesson?.setup??savedSetup
    returnToTitle();openSetup(initial)
  }
  const repeatLessonShot=()=>{
    session.change('pool','guided')
    session.view?.focusTable()
  }
  useEffect(() => {
    session.pause('title', true)
    const el = canvas.current!
    const choice = new URLSearchParams(location.search).get('backend')
    void session.mount(el, choice === 'webgl2' || choice === 'webgpu' ? choice : 'auto')
    const visibility = () => {
      last.current = null
      session.pause('hidden', document.hidden)
    }
    const blur = () => {
      last.current = null
    }
    const fullscreen = () => {
      setFull(!!document.fullscreenElement)
      if (!document.fullscreenElement) {
        // Safari reserves Escape in fullscreen and delivers only fullscreenchange to the table.
        if(el.closest('main.game:not(.front-end)')&&!document.querySelector('dialog[open]')){
          skipIntro()
          changePanel('club')
        }
        return
      }
      // WebKit can promote the fullscreen root after a menu has already called showModal.
      // Check the actual hit target so a visible menu also receives the player's first click.
      const modals = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal'))
      const top = modals.at(-1)
      if (!top) return
      const control = top.querySelector('button:not(:disabled)') ?? top
      const rect = control.getBoundingClientRect()
      if (top.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) return
      const focus = document.activeElement
      for (const dialog of modals) {
        dialog.close()
        dialog.showModal()
      }
      if (focus instanceof HTMLElement && focus.closest('dialog:modal')) focus.focus({ preventScroll: true })
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('blur', blur)
    document.addEventListener('fullscreenchange', fullscreen)
    const nativePause = () => {
      if (document.querySelector('dialog[open]')) return
      skipIntro()
      changePanel('club')
    }
    window.addEventListener('rookie:native-pause', nativePause)
    visibility()
    session.timeline = (time, duration) => {
      if (timeline.current) timeline.current.value = String(time / duration)
      if (timeText.current)
        timeText.current.textContent = time.toFixed(1) + ' / ' + duration.toFixed(1) + ' s'
    }
    void stored<Layout[]>('layouts')
      .then((a) => setCustom(a ?? []))
      .catch(() => {})
    if (window.__ROOKIE_NATIVE_OFFLINE__) setCache('complete')
    else
      void offline('status')
        .then((done) => {
          if (done) setCache('complete')
        })
        .catch(() => {})
    if (import.meta.env.PROD)
      void fetch('./offline.json')
        .then((r) => r.json())
        .then((m) => setPackBytes(m.size))
        .catch(() => {})
    return () => {
      introTicket.current++
      showingIntro.current = false
      if (revealTimer.current) clearTimeout(revealTimer.current)
      window.removeEventListener('rookie:native-pause', nativePause)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('blur', blur)
      document.removeEventListener('fullscreenchange', fullscreen)
      session.dispose()
      cueAppearance.override(null)
    }
  }, [session])
  useCueKeyboard({
    active:
      !atTitle &&
      !intro &&
      !panel &&
      !pickingLayout &&
      !tour.page &&
      !tour.result &&
      !tour.problem &&
      !pairingOpen &&
      !s.paused &&
      s.placing === null &&
      !s.match?.pending.length,
    blocked: () => grip.active,
    canAim: session.canAim(),
    turn: [s.sport, s.layout, s.shots, s.match?.revision, s.phase].join('/'),
    sightContext: [s.sport,s.layout,s.match?.active,s.phase==='replay',s.contextLost].join('/'),
    fine: s.fine,
    view: session.view,
    draft: () => session.get().draft,
    update: (d) => session.draft(d),
    onKeyboard: () => setKeyboardMode(true),
    command(action,stroke) {
      const current = session.get()
      switch (action) {
        case 'shoot':
          if (session.continuation) {
            if (!tour.active) session.continuePractice()
          } else if (session.canAim())void session.strike(stroke)
          break
        case 'centre':
          session.draft({ side: 0, top: 0 })
          break
        case 'fine':
          if (session.canAim()) session.fine()
          break
        case 'camera':
          session.cycleCamera()
          break
        case 'guide':
          session.guide()
          break
        case 'clean':
          setClearTable((v) => !v)
          break
        case 'mute':
          session.mute()
          break
        case 'retry':
          if (!tour.active) session.retry()
          break
        case 'replay':
          if (!tour.active && current.phase === 'ready' && current.replay) session.replay()
          break
        case 'target':
          if(session.canAim())activateCueChoice(canvas.current,['target'])
          break
        case 'call':
          if (session.canAim()) activateCueChoice(canvas.current, ['free', 'colour', 'call'])
          break
        case 'safety':
          if (session.canAim()) activateCueChoice(canvas.current, ['safety'])
          break
        case 'place':
          activateCueChoice(canvas.current, ['place'])
          break
      }
    },
  })
  useEffect(() => {
    if (
      !atTitle &&
      !panel &&
      !intro &&
      !pickingLayout &&
      document.activeElement === document.body
    )
      session.view?.focusTable()
  }, [atTitle, panel, intro, pickingLayout, session, s.match?.revision, s.placing, s.phase])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (tour.page || tour.result || tour.problem || phoneCue.get().shown || document.querySelector('.table-picker[open]')) return
      if (grip.active) { if (e.key === 'Escape') grip.cancel(); e.preventDefault(); return }
      if (intro) {
        if (e.key === 'Escape' || e.key === 'Enter' || e.code === 'Space') {
          e.preventDefault()
          skipIntro()
        }
        return
      }
      if (atTitle && !panel) {
        if(menuArrows(e,document.querySelector('.title-actions')))return
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement) && s.phase === 'ready') {
          e.preventDefault()
          openSetup()
        }
        return
      }
      if (
        panel ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return
      if (refereeKeys(e,canvas.current))return
      if (!(e.target instanceof HTMLButtonElement) && placement.key(e)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (e.repeat) return
        if (s.phase === 'replay') {
          session.exitReplay()
          setManualPause(false)
        } else if (session.canCancelPlacement()) session.place(null)
        else changePanel('club')
        return
      }
      if (e.key === '?'&&!e.repeat) changePanel('help')
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const saveOffline = async () => {
    setCache('saving')
    setCacheInfo('')
    try {
      await offline('save', setProgress)
      setCache('complete')
    } catch (e) {
      setCache('error')
      setCacheInfo((e as Error).message)
    }
  }
  const saveLayout = async (l: Layout) => {
    try {
      const valid = readLayout(l)
      const next = [valid, ...custom.filter((x) => x.name !== valid.name)].slice(0, 20)
      await save('layouts', next)
      setCustom(next)
      setLayoutName('')
      setNotice('Layout saved on this device.')
    } catch (e) {
      setNotice((e as Error).message)
    }
  }
  const ready = s.phase === 'ready',
    playback = s.phase === 'playing' || s.phase === 'replay'
  const replayStart=s.phase==='replay'?s.replay?.before:undefined
  const continuation=session.continuation
  const replay = () => {
    close()
    clearManual()
    session.replay()
  }
  return (
    <main
      className={
        'game' +
        (atTitle || s.phase === 'loading' ? ' front-end' : '') + (panel==='venues'?' visiting-venue':'') +
        (intro ? ' introducing' : '') +
        (playback ? ' in-motion' : '') +
        (s.match ? ' match-active' : '') +
        (clearTable ? ' clean-view' : '') + (keyboardMode?' keyboard-table':'') +
        (s.layout === 'rack' && !s.result && !s.error ? ' free-table' : '')
      }
    >
      <StrokeMeter/>
      {!atTitle && !intro && !panel && session.canAim() && <ShotAdjustment active={clearTable && keyboardMode} draft={s.draft}/>}
      <section className="world" aria-label="Playing table" ref={stage}>
        <canvas
          key={canvasKey}
          aria-label={`Interactive billiards table. ${keyLabel(keysMap.left)} and ${keyLabel(keysMap.right)} aim. ${keyLabel(keysMap.shoot)} shoots. Question mark opens controls.`}
          tabIndex={0}
          ref={canvas}
          onPointerDown={(e) => {
            if(e.button!==0||session.view?.cameraMoving()||(!session.canAim()&&s.placing===null))return
            setKeyboardMode(false);session.arm();e.currentTarget.focus({preventScroll:true})
            if(grip.down(e))return
            last.current=startAim(e,session.view,session.balls.find(b=>b.id===0),session.get().draft.angle)
            if(last.current)e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerLeave={()=>placement.leave()}
          onPointerMove={e=>{
            if(s.placing!==null){placement.hover(e.clientX,e.clientY);return}
            if(grip.move(e))return
            const g=last.current,v=session.view
            if(!g||!v||s.placing!==null)return
            if(v.cameraMoving()){last.current=null;return}
            const angle=dragAim(g,e,v,session.balls.find(b=>b.id===0),v.aimCamera(),s.fine)
            if(angle!==null)session.draft({angle})
          }}
          onPointerUp={e=>{
            if(grip.up(e))return
            const g=last.current;last.current=null
            const v=session.view,r=e.currentTarget.getBoundingClientRect()
            if(!g||!v||g.id!==e.pointerId||g.dragged||Math.hypot(e.clientX-g.x,e.clientY-g.y)>6||v.cameraMoving()||s.paused||e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return
            const p=v.pick(e.clientX,e.clientY)
            if(p){if(s.placing!==null)session.move(p.x,p.y);else session.aimPoint(p.x,p.y)}
          }}
          onPointerCancel={() => {
            grip.cancel()
            last.current = null
          }}
          onLostPointerCapture={() => {
            grip.cancel()
            last.current = null
          }}
        />
        <div className="film-grade" />
      </section>
      {tour.active && <CupHUD run={tour.active}/>}
      {!s.match&&!tour.active&&!s.run&&<Scoreboard sport={s.sport} match={replayStart?.match} players={replayStart?.players} broadcast={replayStart?.broadcast} declaration={replayStart?.declaration} shots={replayStart?.shots??s.shots} pots={replayStart?.pots??s.pots} scope={replayStart?'Replay':'Practice'}/>}
      {s.run&&!atTitle&&!panel&&!intro&&!s.paused&&s.phase!=='loading'&&<PocketRunHUD run={s.run} best={s.bestRun} guide={s.guide} leave={returnToTitle}/>}
      {s.phase==='playing'&&!atTitle&&!intro&&!panel&&!s.paused&&
        <button type="button" className="finish-roll" data-cue-command="finish-roll" onClick={()=>session.finishRoll()}><FastForward/>Finish roll</button>}
      <div className="venue-bug">
        {(!s.match?.winner||s.phase==='replay') && <TableDetails visible={!clearTable} shortcut={keyLabel(keysMap.clean)} onToggle={()=>setClearTable(v=>!v)}/>}
        <button
          className="pause-icon"
          aria-label="Pause menu"
          title="Pause menu (Esc)"
          onClick={() => changePanel('club')}
        >
          <Pause />
        </button>
      </div>
      {s.match && <Hotseat session={session} exit={returnToTitle} series={activeSetup?.targetWins} next={nextInSeries}
        setup={activeSetup?editFinishedMatch:undefined}/>}
      {pickingLayout && ready && !s.paused && session.view && <TablePicker view={session.view} title="Move a ball"
        targets={ballTargets(s.sport,session.balls)} onClose={() => { setPickingLayout(false); changePanel('layouts') }}
        onPick={t => { setPickingLayout(false); session.place(t.sight.ball!) }} />}
      {s.placing !== null && !s.paused && !session.computerTurn && <PlacementPrompt prompt={placement.prompt} region={s.match?.inHand??'playing_surface'}
        onCancel={session.canCancelPlacement()?()=>session.place(null):undefined}/>}
      {(!s.run||s.error)&&<div className="lower-left" aria-live="polite">
        <div className="live-label">
          <i />
          {s.phase === 'replay'
            ? 'Instant replay'
            : s.match
              ? 'At the table'
              : tour.active ? cupById(tour.active.cup).name
              : ['rack','custom','opening'].includes(s.layout)
                ? 'Free practice'
                : 'Practice drill'}
        </div>
        {(!s.match || s.match.winner) && <h1>{s.match ? (s.sport==='pool'?'Rack complete':'Frame complete') : session.title}</h1>}
        <p className={'shot-feedback'+(s.error?' table-error':'')}>{s.error || s.result || (tour.active ? drill?.brief : '') || (!s.match && (['opening','guided'].includes(s.layout)?(phoneMode==='camera'?'Aim with your phone. Hold, draw back, then push forward.':phoneMode==='touch'?'Swipe your phone to aim, then tap Shoot.':keyboardMode&&!matchMedia('(pointer: coarse)').matches?keyLabel(keysMap.left)+' '+keyLabel(keysMap.right)+' aim · '+keyLabel(keysMap.stronger)+' '+keyLabel(keysMap.softer)+' power · Tap or draw with '+keyLabel(keysMap.shoot)+'.':'Click the cloth to aim, then shoot.'):drill?.brief)) || ''}</p>
        {s.layout==='jump'&&ready&&!s.completed&&<label className="jump-elevation">Cue elevation <output>{Math.round((s.draft.elevation??Math.PI/4)*180/Math.PI)}°</output>
          <input aria-label="Cue elevation" type="range" min="30" max="60" step="1" value={Math.round((s.draft.elevation??Math.PI/4)*180/Math.PI)} onChange={e=>session.draft({elevation:Number(e.target.value)*Math.PI/180})}/></label>}
        {!tour.active && ready && s.replay && !s.match?.winner && (
          <div className="post-shot">
            {session.canOpenRack&&<button aria-label="Break a full rack" title="Break a full rack" data-cue-command="continue" onClick={()=>session.continuePractice()}><ChevronRight/><span>Break a full rack</span></button>}
            {!s.match && <button title="Retry shot" aria-label="Retry shot" data-cue-command="retry" onClick={() => session.retry()} disabled={!s.canUndo}>
              <RotateCcw />
              <span>Retry shot</span>
            </button>}
            <button aria-label="Watch replay" title="Watch replay" data-cue-command="replay" onClick={replay}>
              <Play />
              <span>Watch replay</span>
            </button>
          </div>
        )}
      </div>}
      {!atTitle&&!intro&&!tour.active&&!lesson&&continuation&&<ContinueShot label={continuation.label} disabled={s.paused} onClick={()=>session.continuePractice()}/>}
      {!atTitle&&!intro&&!tour.page&&!s.handover&&!session.computerTurn&&!playback&&!continuation&&s.placing===null&&!s.match?.pending.length&&!s.match?.winner&&<StrokeConsole draft={s.draft} disabled={locked} issue={session.shotIssue ? explainRule(session.shotIssue) : null} preparing={s.phase==='preparing'}
        view={session.view} coaching={!!lesson} onPower={power=>session.draft({power})} onSpin={(side,top)=>session.draft({side,top})} onElevation={!lesson&&session.canElevate&&s.layout!=='jump'?elevation=>session.draft({elevation}):undefined} onShoot={stroke=>void session.strike(stroke)}/>}
      <div className="command-line table-tools">
        {!atTitle&&!intro&&!panel&&!tour.page&&!tour.result&&!pairingOpen&&session.canAim()&&!session.computerTurn&&session.view&&
          <ShotTarget key={[s.sport,s.layout,s.shots,s.match?.revision].join('/')} view={session.view} sport={s.sport}
            balls={session.balls} angle={s.draft.angle} match={s.match} declaration={s.declaration}
            shortcut={keyLabel(keysMap.target)} onAim={angle=>session.draft({angle})}/>}
        <button className="camera-cycle" title={'Cycle camera ('+keyLabel(keysMap.camera)+')'} aria-label={'Camera: '+names[s.camera]}
          onClick={()=>session.cycleCamera()}><CameraIcon/><span>{names[s.camera]}</span></button>
        <button aria-label="Fine aim" title={'Fine aim ('+keyLabel(keysMap.fine)+' or hold Shift)'} aria-pressed={s.fine} onClick={()=>session.fine()}><Aperture/></button>
        <button aria-label="Aim guide" title={'Aim guide ('+keyLabel(keysMap.guide)+')'} aria-pressed={s.guide} onClick={()=>session.guide()}><Spline/></button>
        <button aria-label="Controls help" title="Keyboard controls (?)" onClick={()=>changePanel('help')}><CircleHelp/></button>
      </div>
      {lesson&&!atTitle&&!panel&&!intro&&s.phase==='ready'&&<FirstLesson step={lesson.step} input={phoneMode?'phone':keyboardMode?'keyboard':'pointer'} keys={keysMap}
        shot={s.shots?s.replay?.before.draft??null:null} camera={names[s.camera]} fromSetup={!!lesson.setup}
        changeView={()=>{session.cycleCamera();session.view?.focusTable()}} repeat={repeatLessonShot}
        advance={()=>{if(lesson.step==='spin')lessonSetup();else{setLesson({...lesson,step:'spin'});repeatLessonShot()}}}
        skip={lesson.setup?lessonSetup:finishLesson}/>}
      {s.phase === 'replay' && (
        <div className="replay-bar" data-phone-menu>
          <span>
            <Play /> REPLAY
          </span>
          <button onClick={pause}>{manualPause ? 'Resume' : 'Pause'}</button>
          <input
            aria-label="Replay timeline"
            ref={timeline}
            type="range"
            min="0"
            max="1"
            step=".001"
            defaultValue="0"
            onChange={(e) => session.seek(+e.target.value)}
          />
          <span ref={timeText} />
          <button aria-label={'Replay camera: ' + names[s.camera]} onClick={()=>session.cycleCamera()}><CameraIcon/></button>
          <button aria-label="Replay speed" onClick={() => session.rate(s.rate === 1 ? 0.5 : 1)}>{s.rate}×</button>
          <button
            onClick={() => {
              session.exitReplay()
              setManualPause(false)
            }}
            aria-label="Exit replay" data-cue-command="back-to-match" data-cue-label="Back to table"
          >
            <X />
          </button>
        </div>
      )}
      {atTitle && !panel && !tour.page && s.phase === 'ready' && (
        <ClubhouseHome setup={savedSetup} venue={venue} player={profile.player}
          play={()=>{enterFullscreen();openSetup()}} run={()=>train('pool','pocket-run')}
          online={()=>changePanel('friends')} practice={()=>changePanel('training')}
          profile={()=>changePanel('profile')} settings={()=>changePanel('settings')}
          arm={()=>session.arm()} move={()=>session.uiSound('move')}/>
      )}
      {panel==='setup'&&session.view&&<MatchSetup view={session.view} value={setupStart??savedSetup}
        original={{sport:s.sport,venue,balls:session.balls}} close={close} play={settings=>beginMatch(settings)}
        online={settings=>{rememberMatchSetup(settings);rememberControls({guide:settings.guide});enterFullscreen();openPrivate(false,settings)}} lesson={offerLesson?startLesson:undefined}/>}
      {tour.page && <Clubhouse key={tour.page} page={tour.page} cupId={tour.cup} select={tour.setCup} open={tour.open} close={tour.close} play={tour.play} sound={()=>session.uiSound()}/>}
      {tour.result && <CupResult run={tour.result} play={tour.play} leave={exitCup}/>}
      {tour.problem && <StageDialog title="Cup result could not be saved" close={()=>exitCup('tour')}>
        <div className="save-problem"><h2>Cup result</h2><p role="alert">{tour.problem}</p>
          <button className="tour-primary" onClick={tour.retry}>Retry saving</button><button className="tour-secondary" onClick={()=>exitCup('tour')}>Return to Cup Tour</button></div></StageDialog>}
      {intro && (
        <div className="venue-intro" data-abbreviated={shortIntro}>
          <div className="entrance-slate">
            <span><ClubMark/>{tour.active?cupById(tour.active.cup).city+' · ':''}{venues[presentedVenue].name}</span>
            <strong>{tour.active?cupById(tour.active.cup).name:s.match ? s.sport === 'pool' ? 'American 8-ball' : 'Snooker' : 'Practice'}</strong>
            {tour.active&&<small>{tour.active.format==='solo'?'Solo circuit':fixtureName(tour.active)+(tour.active.setsToWin?' · Best of three sets':'')}</small>}
            {s.match && <small>{s.match.doubles ? (s.sport === 'pool' ? 'Scotch doubles' : 'Four-handed snooker')
              : s.computer ? (profile.player.name === 'Player One' ? 'You' : profile.player.name) + ' vs Computer' : 'Singles'}</small>}
            {s.match&&activeSetup&&<small>{rulesTitle(activeSetup)} · {lengthTitle(s.sport,activeSetup.targetWins)}</small>}
          </div>
          <button onClick={skipIntro}>
            Skip <Key>Enter</Key>
          </button>
        </div>
      )}
      {s.phase === 'loading' && (
        <div className="boot-screen loading-venue" data-venue={presentedVenue}>
          <img className="loading-room" src={`/presentation/${presentedVenue}-${s.sport}${presentedVenue === 'arena' ? '-loading' : ''}.webp`} alt=""/>
          <div className="boot-logo"><img className="arrival-crest" src="/club.svg" alt=""/><Wordmark/></div>
          <div className="venue-load-card"><p>{s.sport==='pool'?'American 8-ball':'Snooker'}</p>
            <h2>{venues[presentedVenue].name}</h2>
            <div className="boot-status" role="status">
              <span>{['Checking graphics','Preparing the venue','Loading materials','Lighting the table'][s.loadingStep]}</span>
              <progress aria-label="Table loading" max="4" value={s.loadingStep}/>
            </div>
          </div>
        </div>
      )}
      {(s.phase === 'error' || s.contextLost) && (
        <div className="recovery">
          <h2>Graphics interrupted</h2>
          <p>{s.error || 'Practice is paused while the graphics device recovers.'}</p>
          <button onClick={()=>location.reload()}>Return to entry</button>
          <button className="primary" onClick={() => setCanvasKey((key) => key + 1)}>
            Restart with WebGL2
          </button>
        </div>
      )}
      {panel==='venues'&&session.view&&<VenueTour view={session.view} current={venue} close={close} choose={id=>{
        setVenue(id);try{localStorage.setItem('rookie-venue',id)}catch{};close()
      }}/>}
      {panel && panel!=='venues' && panel!=='setup' && (
        <Dialog
          wide={panel === 'training'}
          phoneMenu={['training','club','settings','profile','friends','matches','help'].includes(panel)}
          name={
            {
              club: 'Match menu',
              profile: 'Player profile',
              friends: 'Multiplayer',
              matches: 'Pass and play',
              training: 'Drill library',
              session: 'Session tools',
              settings: 'Game settings',
              help: 'Table controls',
              layouts: 'Saved layouts',
              replays: 'Shot replay',
            }[panel]
          }
          onClose={close}
        >
          {panel==='profile'&&<PlayerProfile close={close}/>}
          {panel === 'club' && tour.active && <div className="pause-list match-tiles" data-match-tiles>
            <button className="resume-action" data-cue-command="resume-play" autoFocus onClick={close}><Play/> Resume play</button>
            <TVEntry onClick={close}/><PhoneEntry onClick={close}/>
            <button onClick={()=>exitCup('tour')}><Trophy/> Return to Cup Tour</button>
          </div>}
          {panel === 'club' && !tour.active && (
            <div className="pause-list match-tiles" data-match-tiles onFocusCapture={()=>session.uiSound('move')}>
              <span className="pause-state">Play paused</span>
              <button className="resume-action" data-cue-command="resume-play" autoFocus onClick={close}>
                <Play /> Resume play
              </button>
              <button data-cue-command="cup-tour" onClick={()=>openClub('tour')}><Trophy/> Cup events</button>
              <button onClick={()=>changePanel('venues')}><SlidersHorizontal/> Venues</button>
              <button data-cue-command="equipment-shop" onClick={()=>openClub('shop')}><CircleDot/> Cue shop</button>
              <button data-cue-command="profile" onClick={()=>changePanel('profile')}><Flag/> Profile</button>
              <button data-cue-command="training" onClick={() => changePanel('training')}>
                <Target /> Practice &amp; drills
              </button>
              <button data-cue-command="friends" onClick={() => changePanel(import.meta.env.MODE === 'demo' ? 'matches' : 'friends')}><Flag/> {import.meta.env.MODE === 'demo' ? 'Pass and play' : 'Multiplayer'}</button>
              <button onClick={() => changePanel('session')}>
                <SlidersHorizontal /> Session tools
              </button>
              <button onClick={() => changePanel('replays')}>
                <StepBack /> Replay room
              </button>
              <button data-cue-command="settings" onClick={() => changePanel('settings')}>
                <Settings2 /> Settings
              </button>
              <TVEntry onClick={close}/><PhoneEntry onClick={close}/>
              <button onClick={() => changePanel('help')}>
                <CircleHelp /> Controls
              </button>
              <button
                data-cue-command="title" onClick={returnToTitle}
              >
                <ArrowLeft /> Title screen
              </button>
            </div>
          )}
          {panel==='friends' && <div className="friend-options match-tiles" data-match-tiles onFocusCapture={()=>session.uiSound('move')}>
            <button autoFocus className="menu-row" data-cue-command="quick-match" data-cue-label="Quick match" onClick={()=>{enterFullscreen();openPrivate(true)}}><Play/>
              <span><b>Quick match</b><small>Find another player for singles.</small></span><ChevronRight/></button>
            <button className="menu-row" data-cue-command="club-friends" data-cue-label="Friends & leaderboard" onClick={()=>{location.hash='friends=1'}}><Flag/><span><b>Friends &amp; leaderboard</b><small>Invite a player from your club.</small></span><ChevronRight/></button>
            {!atTitle&&<button data-cue-command="pass-and-play" data-cue-label="Pass and play" aria-label="Pass and play" className="menu-row" onClick={()=>changePanel('matches')}><Monitor/>
              <span><b>Pass and play</b><small>Take turns on this screen.</small></span><ChevronRight/></button>}
            <button data-cue-command="invite-friend" data-cue-label="Invite a friend" aria-label="Invite a friend" className="menu-row" onClick={()=>{enterFullscreen();openPrivate()}}><Link2/>
              <span><b>Invite a friend</b><small>Create or join a table from separate devices.</small></span><ChevronRight/></button>
          </div>}
          {panel === 'matches' && (
            <>
              <p>
                Pool partners alternate strokes. Snooker partners
                alternate visits.
              </p>
              {(['pool', 'snooker'] as Sport[]).map((sport) => (
                <section className="discipline-select" key={sport}>
                  <h3>{sport === 'pool' ? 'American 8-ball' : 'Snooker'}</h3>
                  {[false, true].map((d) => (
                    <button
                      key={String(d)} data-cue-command={'local-'+sport+'-'+(d?'doubles':'singles')} data-cue-label={(sport==='pool'?'8-ball':'Snooker')+(d?' doubles':' singles')}
                      onClick={() => {
                        beginMatch({...savedSetup,sport,opponent:d?'doubles':'local',rules:tournamentCalls?'tournament':'club'})
                      }}
                    >
                      {d ? 'Four players · Doubles' : 'Two players · Singles'}
                      <Play />
                    </button>
                  ))}
                </section>
              ))}
              <p className="note">
                Club 8-ball calls the pocket on the eight. Snooker applies objective fouls.
              </p>
              <label className="room-player-choice"><input type="checkbox" checked={tournamentCalls} onChange={e=>setTournamentCalls(e.target.checked)}/> Tournament pool calls</label>
            </>
          )}
          {panel === 'training' && (
            <>
              <button className="first-visit-entry" data-cue-command="learn-controls" onClick={()=>startLesson()}><Play/> Learn the controls</button>
              <div className="training-sports">
                {(['pool', 'snooker'] as Sport[]).map((sport) => (
                  <button
                    key={sport}
                    data-cue-command={'train-'+sport}
                    aria-pressed={trainingSport === sport}
                    onClick={() => setTrainingSport(sport)}
                  >
                    {sport === 'pool' ? '8-Ball Pool' : 'Snooker'}
                  </button>
                ))}
              </div>
              <div className="drill-list">
                {trainingSport === 'pool' && (
                  <button data-cue-command="drill-opening" data-cue-label="Opening visit" onClick={() => train('pool', 'opening')}>
                    <DrillPreview sport="pool" drill="opening" />
                    <span><small>Position play</small><b>Opening visit</b></span>
                    <ChevronRight />
                  </button>
                )}
                {drills.filter(d=>!d.sport||d.sport===trainingSport).map((d) => (
                  <button key={d.id} data-cue-command={'drill-'+d.id} data-cue-label={d.name} onClick={() => train(trainingSport, d.id)}>
                    <DrillPreview sport={trainingSport} drill={d.id} />
                    <span>
                      <small>{d.category}</small>
                      <b>{d.name}</b>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
              </div>
              <button className="menu-row" data-cue-command="drill-rack" onClick={() => train(trainingSport, 'rack')}>
                <Grip />
                <span>
                  <b>Free rack</b>
                  <small>
                    {trainingSport === 'pool'
                      ? 'Break a full 15-ball rack.'
                      : 'Start with 15 reds and all six colours.'}
                  </small>
                </span>
                <Play />
              </button>
            </>
          )}
          {panel === 'session' && (
            <>
              <p>
                {s.sport === 'pool' ? 'American 8-ball' : 'Snooker'} practice · {session.title}
              </p>
              <button
                className="menu-row"
                disabled={!s.canUndo || !ready}
                onClick={() => {
                  session.retry()
                  close()
                }}
              >
                <StepBack />
                <span>
                  <b>Undo last shot</b>
                  <small>Restore the balls, aim, spin and power.</small>
                </span>
              </button>
              <button className="menu-row" onClick={() => choose(s.sport, 'rack')}>
                <Grip />
                <span>
                  <b>Reset to a full rack</b>
                  <small>Start a fresh practice session.</small>
                </span>
              </button>
              <button
                className="menu-row"
                disabled={!ready || !!s.match}
                onClick={() => {
                  clearManual()
                  session.place(0)
                  close()
                }}
              >
                <CircleDot />
                <span>
                  <b>Place cue ball</b>
                  <small>Pick a clear position on the cloth.</small>
                </span>
              </button>
              <button
                className="menu-row"
                disabled={!ready || !!s.match}
                onClick={() => changePanel('layouts')}
              >
                <Layers3 />
                <span>
                  <b>Layout workshop</b>
                  <small>Place balls, save and share local layouts.</small>
                </span>
              </button>
              <button className="menu-row" onClick={() => changePanel('training')}>
                <Target />
                <span>
                  <b>Choose a drill</b>
                  <small>Practise a particular shot.</small>
                </span>
              </button>
            </>
          )}
          {panel === 'help' && (
            <>
              <div className="setting">
                <span>Fine aim adjustment</span>
                <div className="nudge">
                  <button
                    aria-label="Nudge aim left"
                    onClick={() => {
                      close()
                      session.draft({ angle: s.draft.angle + fineAimStep })
                    }}
                  >
                    <ChevronLeft />
                  </button>
                  <button
                    aria-label="Nudge aim right"
                    onClick={() => {
                      close()
                      session.draft({ angle: s.draft.angle - fineAimStep })
                    }}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
              <KeyboardControls/>
              <p className="note">Use arrows and Enter for calls and placement. Right-drag to inspect and scroll to zoom. Escape opens the match menu.</p>
              <p className="note">
                Grounded practice supports level strokes. Jump, elevated masse and competitive referee
                decisions are outside this profile.
              </p>
            </>
          )}
          {panel === 'settings' && (
            <SettingsDesk venue={venue} sport={s.sport} power={s.draft.power}
              points={previewScore?[previewScore.left,previewScore.right]:s.match?['–','–']:[0,0]}
              names={s.match?[sideName(s.match,'A',previewPlayers),sideName(s.match,'B',previewPlayers)]:[profile.player.name,'Guest']}
              striker={s.match?seatName(s.match,s.match.active,previewPlayers):profile.player.name}
              onLayout={()=>setClearTable(true)} sound={kind=>session.uiSound(kind)} endAudition={()=>session.endMixPreview()}
              restore={page=>{
                if(page==='Audio'){
                  session.endMixPreview()
                  if(session.get().muted)session.mute()
                  session.volume(DEFAULT_GAME_VOLUME);saveCommentaryLevel(DEFAULT_COMMENTARY_LEVEL);setVoiceLevel(DEFAULT_COMMENTARY_LEVEL);session.voiceLevelChanged();setVoice(true)
                  try{localStorage.setItem('rookie-commentary','on')}catch{}
                }else{
                  setClearTable(true);setContrast(false);setLargeScore(false);setFilms(true);setShowEntrances(true);fixCamera(false)
                  if(!session.get().guide)session.guide()
                  try{localStorage.setItem('rookie-entrances','on')}catch{}
                }
              }}>
              <div className="setting" data-option="keyboard"><span>Keyboard</span><button data-cue-command="settings-controls" onClick={()=>changePanel('help')}>Keyboard controls</button></div>
              <div className="setting" data-option="fastPlay"><span>Computer preparation</span><button data-cue-command="settings-fast-play" data-cue-label={'Computer pace · '+(s.fastPlay?'Fast':'Match')} role="switch" aria-label="Fast Play" aria-checked={s.fastPlay} onClick={()=>session.fastPlay(!s.fastPlay)}>{s.fastPlay?'Fast play':'Match pace'}</button></div>
              <div className="setting" data-option="phone"><span>Controller</span><TVEntry onClick={close}/><PhoneEntry onClick={close}/></div>
              <div className="setting" data-option="screen">
                <span>Display mode</span>
                <button data-cue-command="settings-display"
                  onClick={() => {
                    if (window.__ROOKIE_NATIVE_OFFLINE__)
                      window.webkit?.messageHandlers?.rookieHost?.postMessage('toggle-fullscreen')
                    else if (document.fullscreenElement) void document.exitFullscreen()
                    else
                      void document.documentElement
                        .requestFullscreen()
                        .catch(() => setNotice('Use your browser’s full-screen command.'))
                  }}
                >
                  {full ? 'Exit full screen' : 'Toggle full screen'}
                </button>
              </div>
              <div className="setting" data-option="effects">
                <span>
                  <b>Game audio</b>
                </span>
                <button data-cue-command="settings-audio" data-cue-label={'Game audio · '+(s.muted?'Muted':'On')} onClick={() => session.mute()}>{s.muted ? 'Muted' : 'Sound on'}</button>
              </div>
              <label className="setting" data-option="volume">
                <span>Master volume</span>
                <input
                  aria-label="Master volume" data-cue-level="volume"
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={s.volume}
                  onChange={(e) => session.volume(+e.target.value)}
                />
              </label>
              <div className="setting" data-option="commentary"><span>Match commentary</span><button data-cue-command="settings-commentary" data-cue-label={'Commentary · '+(voice?'On':'Off')} aria-pressed={voice} onClick={()=>{
                try{localStorage.setItem('rookie-commentary',voice?'off':'on')}catch{}
                if(voice)session.silenceCommentary();setVoice(!voice)
              }}>{voice?'On':'Off'}</button></div>
              <div className="setting" data-option="guide">
                <span>
                  <b>Aim guide</b>
                  <small>Contact marks in drills, short line in a match</small>
                </span>
                <button data-cue-command="settings-guide" data-cue-label={'Aim guide · '+(s.guide?'On':'Off')} onClick={() => session.guide()}>{s.guide ? 'Enabled' : 'Off'}</button>
              </div>
              <label className="setting" data-option="voiceLevel"><span>Commentary level</span>
                <input data-cue-level="voice" aria-label="Commentary level" type="range" min="0" max="1" step=".01" value={voiceLevel}
                  onChange={e=>{const value=Number(e.target.value);saveCommentaryLevel(value);setVoiceLevel(value);session.voiceLevelChanged()}}/></label>
              <div className="setting" data-option="audition"><span>Hear the mix</span><button data-cue-command="settings-preview" data-cue-label="Hear the mix" aria-label="Play audio preview"
                disabled={s.muted||s.volume===0} onClick={()=>session.previewMix()}><Play size={14}/> Preview</button></div>
              <div className="setting" data-option="fixedShotCamera"><span>Shot camera</span><button data-cue-command="settings-shot-camera" data-cue-label={'Shot camera · '+(fixedShots?'Fixed':'Follow')} role="switch" aria-label="Stable shot camera" aria-checked={fixedShots} onClick={()=>fixCamera(!fixedShots)}>{fixedShots?'Fixed broadcast':'Follow play'}</button></div>
              <div className="setting" data-option="films"><span>Menu motion</span>
                <button data-cue-command="settings-motion" data-cue-label={'Menu motion · '+(films?'On':'Off')} aria-label="Menu motion" aria-pressed={films} onClick={()=>setFilms(!films)}>{films ? 'On' : 'Off'}</button></div>
              <div className="setting" data-option="contrast"><span>High contrast interface</span>
                <button data-cue-command="settings-contrast" data-cue-label={'High contrast · '+(contrast?'On':'Off')} aria-label="High contrast interface" aria-pressed={contrast} onClick={()=>setContrast(!contrast)}>{contrast ? 'On' : 'Off'}</button></div>
              <div className="setting" data-option="scoreSize"><span>Match score size</span>
                <button data-cue-command="settings-score-size" data-cue-label={'Score size · '+(largeScore?'Large':'Standard')} aria-label="Larger match score" aria-pressed={largeScore} onClick={()=>setLargeScore(!largeScore)}>{largeScore ? 'Large' : 'Standard'}</button></div>
              <div className="setting" data-option="entrances">
                <span>Table introductions</span>
                <button data-cue-command="settings-entrance" data-cue-label={'Introductions · '+(showEntrances?'On':'Off')} aria-pressed={showEntrances} onClick={()=>{const next=!showEntrances;setShowEntrances(next);try{localStorage.setItem('rookie-entrances',next?'on':'off')}catch{}}}>{showEntrances?'On':'Off'}</button>
              </div>
              <div className="setting" data-option="quality"><span>Picture quality</span>
                <button data-cue-command="settings-quality" data-cue-label={'Picture quality · '+picture} aria-label={'Picture quality · '+picture} onClick={()=>setPictureMode(graphicsModes[(graphicsModes.indexOf(picture)+1)%graphicsModes.length])}>{picture[0].toUpperCase()+picture.slice(1)}</button>
              </div>
              <div className="setting" data-option="backend">
                <span>Graphics backend</span>
                <b>{s.backend || 'Checking'}</b>
              </div>
              <button
                className="menu-row" data-cue-command="settings-offline" data-cue-label="Save for offline" data-option="cache"
                disabled={cache === 'saving' || cache === 'complete'}
                onClick={() => void saveOffline()}
              >
                {cache === 'complete' ? <Check /> : <ArrowDownToLine />}
                <span>
                  <b>
                    {cache === 'saving'
                      ? 'Saving ' + Math.floor(progress * 100) + '%'
                      : cache === 'complete'
                        ? 'Saved for offline'
                        : 'Save for offline'}
                  </b>
                  <small>
                    {cacheInfo ||
                      'Store the complete table, both sports and effects' +
                        (packBytes ? ' · ' + (packBytes / 1048576).toFixed(1) + ' MiB' : '')}
                  </small>
                </span>
              </button>
            </SettingsDesk>
          )}
          {panel === 'layouts' && (
            <>
              <button className="menu-row" disabled={!ready} onClick={() => {
                clearManual(); close(); setPickingLayout(true)
              }}><CircleDot /><span><b>Move a ball</b><small>Choose it on the table.</small></span></button>
              <form
                className="layout-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (ready) void saveLayout(session.layout(layoutName.trim()))
                }}
              >
                <input
                  aria-label="Layout name"
                  maxLength={60}
                  placeholder="Layout name"
                  required
                  value={layoutName}
                  onChange={(e) => setLayoutName(e.target.value)}
                />
                <button disabled={!ready}>Save layout</button>
              </form>
              {custom.map((l) => (
                <div className="setting" key={l.name}>
                  <button onClick={() => choose(l.sport, 'custom', l)}>{l.name}</button>
                  <button
                    onClick={() => {
                      const u = URL.createObjectURL(
                        new Blob([JSON.stringify(l)], { type: 'application/json' }),
                      )
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'rookie-layout.json'
                      a.click()
                      setTimeout(() => URL.revokeObjectURL(u), 1000)
                    }}
                  >
                    Export
                  </button>
                </div>
              ))}
              <label className="file-upload">
                Import layout{' '}
                <input
                  type="file"
                  accept=".json"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    try {
                      if (f.size > 16384) throw Error('Layout exceeds 16 KiB.')
                      await saveLayout(readLayout(JSON.parse(await f.text())))
                    } catch (err) {
                      setNotice((err as Error).message)
                    }
                  }}
                />
              </label>
              <p aria-live="polite">{notice}</p>
            </>
          )}
          {panel === 'replays' &&
            (s.replay ? (
              <>
                <p>
                  {s.replay.name} · {s.replay.trace.duration.toFixed(2)} seconds ·{' '}
                  {s.replay.sport === 'pool' ? '8-ball pool' : 'Snooker'}
                </p>
                <div className="key-grid">
                  {s.replay.trace.events
                    .filter((e) => e.type !== 'settled')
                    .slice(0, 24)
                    .map((e, i) => (
                      <div key={i}>
                        <span>
                          {
                            {
                              cue: 'Cue strike',
                              ball: 'Ball contact',
                              cushion: 'Cushion contact',
                              landing: 'Cloth landing',
                              pocket: 'Pocket drop',
                              settled: 'Settled',
                            }[e.type]
                          }
                        </span>
                        <Key>{e.time.toFixed(2)} s</Key>
                      </div>
                    ))}
                </div>
                <button className="primary" onClick={replay} disabled={!ready}>
                  <Play /> Play last shot
                </button>
              </>
            ) : (
              <p>
                The first completed stroke will appear here with its real event timeline. You can replay
                it from any camera.
              </p>
            ))}
          {panel === 'replays' && archive.length > 0 && (
            <section className="archives">
              <h3>Saved on this device</h3>
              {archive.map((a) => (
                <div className="setting" key={a.id}>
                  <span>
                    <b>{a.name}</b>
                    <small>
                      {a.sport} · {a.duration.toFixed(1)} s · {new Date(a.createdAt).toLocaleString()}
                    </small>
                  </span>
                  <button
                    onClick={async () => {
                      if (await session.watchSaved(a.id)) {
                        setAtTitle(false)
                        session.pause('title', false)
                        clearManual()
                        close()
                      }
                    }}
                  >
                    Watch
                  </button>
                  <button
                    onClick={async () => {
                      if (await session.retrySaved(a.id)) {
                        setAtTitle(false)
                        session.pause('title', false)
                        clearManual()
                        close()
                      }
                    }}
                  >
                    Retry
                  </button>
                </div>
              ))}
            </section>
          )}
          {panel !== 'club' && (
            <button className="back-menu" data-cue-command="back-to-lobby" onClick={() => panel==='matches'?changePanel('friends'):atTitle?close():changePanel('club')}>
              <ArrowLeft /> {panel==='matches'?'Multiplayer':atTitle?'Title screen':'Clubhouse'}
            </button>
          )}
        </Dialog>
      )}
    </main>
  )
}
