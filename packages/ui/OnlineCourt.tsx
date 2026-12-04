import {phoneGame,phoneRequirement,phoneTable,phoneVisit} from '../phone/table'
import {Keyboard as KeyboardIcon} from 'lucide-react'
import {useMinimalTable,useTableInput} from './use-table-input'
import {KeyboardControls} from './KeyboardControls'
import {Dialog} from './controls'
import {activateCueChoice,refereeKeys,useBindings,useCueKeyboard} from './use-cue-keyboard'
import {keyLabel} from './cue-keys'
import {broadcastRecord,displayedWins,frameInSeries,matchReels,seriesFinished,type BroadcastRecord} from '../domain/match-broadcast'
import {isPrivateTable} from '../domain/private-table'
import {tableDress,type TableDress} from '../domain/table-finish'
import {savedVenue,venues} from '../domain/club-room'
import { useLayoutEffect } from 'react'
import { usePhoneCourt } from './phone-host'
import { openingDraft } from '../practice/opening'
import { playSchedule } from '../practice/play-schedule'
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { Aperture, Camera, Spline, Pause, Volume2, VolumeX, CircleDot, RotateCcw,History } from 'lucide-react'
import type { RoomClient } from '../../apps/web/src/room'
import { powerToSpeed, type Ball, type ShotTrace } from '../domain'
import { sampleShot } from '../physics/sample'
import { createTableView, type TableView } from '../renderer/src'
import {CameraDirector,cameraNames} from '../domain/camera-director'
import {WatchAngle} from './WatchAngle'
import {BroadcastTimeline} from './BroadcastPlayback'
import { replayDirector } from '../renderer/src/replay-director'
import { TableAudio } from '../audio'
import { canPlace, type Declaration, type Match } from '../rules'
import {checkStroke} from '../rules/club'
import {readControls,rememberControls} from '../domain/control-preferences'
import {readMatchSetup} from '../domain/match-setup'
import {cueAppearance} from '../club/appearance'
import {matchComment,openingComment} from '../audio/commentary'
import {addressedColour} from '../practice/nomination'
import { explainRule } from '../practice/sport-text'
import { ShotCalls } from './ShotCalls'
import { FrameResult, RulingPanel } from './MatchInterval'
import { Scoreboard, StrokeConsole, TableDetails } from './TableHUD'
import { usePlacement } from './use-placement'
import { PlacementPrompt } from './PlacementPrompt'
import { useCueGrip } from './use-cue-grip'
import {ShotTarget} from './ShotTarget'
import { ShotAdjustment } from './ShotAdjustment'
import { StrokeMeter } from './StrokeMeter'
import { backswing, type MeasuredStroke } from '../practice/measured-stroke'
import { startAim, dragAim, type AimGesture } from './table-aim'
import './online-court.css'

const makeDraft = (balls: Ball[], opening?: 'pool' | 'snooker') => {
  if (opening) return openingDraft(opening, balls)
  const cue = balls.find((b) => b.id === 0 && !b.pocketed),
    object = balls.find((b) => b.id > 0 && !b.pocketed)
  return {
    angle: cue && object ? Math.atan2(cue.x - object.x, object.y - cue.y) : 0,
    side: 0,
    top: 0,
    power: 42,
  }
}
export function OnlineCourt({
  room,
  onMenu,
  onExit,
  onSetup,
  onPrepared,
  audio,
  inLobby = false,
  forceWebGL2 = false,
}: {
  inLobby?: boolean
  forceWebGL2?: boolean
  room: RoomClient
  onMenu: () => void
  onExit: () => void
  onSetup?:()=>void
  onPrepared: (state: string) => void
  audio: TableAudio
}) {
  const net = useSyncExternalStore(room.subscribe, room.get),
    snap = net.snapshot,
    m = snap?.rulesState
  const canvas = useRef<HTMLCanvasElement>(null),
    view = useRef<TableView | null>(null)
  const keysMap=useBindings()
  const [keyboardMode,setKeyboardMode]=useTableInput()
  const [keysOpen,setKeysOpen]=useState(false),[clean,setClean]=useMinimalTable()
  const [ready, setReady] = useState(false),
    [lost, setLost] = useState(false),
    [restart, setRestart] = useState(0)
  const [notice, setNotice] = useState(''),
    [fine, setFine] = useState(false),
    [placementChoice,setPlacementChoice]=useState<{turn:string;open:boolean}|null>(null)
  const pendingPlacement=useRef<{turn:string;revision:number;x:number;y:number}|null>(null)
  const [director]=useState(()=>new CameraDirector()),[,refreshCamera]=useState(0)
  const [muted, setMuted] = useState(()=>audio.isMuted)
  const [draft, setDraft] = useState(() => makeDraft(snap?.balls ?? [], m?.isBreak ? snap?.sport : undefined)),
    [declaration, setDeclaration] = useState<Declaration>({})
  const [sent, setSent] = useState(false),
    sentId = useRef('')
  const [fallbackTable]=useState(()=>({venue:savedVenue(),...tableDress()}))
  const presentation=snap?.matchConfig.presentation
  const privateTable=isPrivateTable(presentation)?presentation:fallbackTable
  const venue=snap?.matchConfig.ranked?'arena':privateTable.venue
  const timber:TableDress['timber']=snap?.matchConfig.ranked?'walnut':privateTable.timber
  const cloth:TableDress['cloth']=snap?.matchConfig.ranked?'match':privateTable.cloth
  const [graphicsError, setGraphicsError] = useState('')
  useEffect(() => {
    onPrepared(graphicsError || (lost ? 'Graphics connection interrupted.' : ready ? 'ready' : 'loading'))
  }, [ready, lost, graphicsError, onPrepared])
  const [lastTrace, setLastTrace] = useState<{ shotId:string; trace:ShotTrace; before?:Match; broadcast?:BroadcastRecord; declaration?:Declaration } | null>(null)
  const [review, setReview] = useState<{ shot: string; offset: number; paused: boolean } | null>(
    null,
  )
  const [reviewRate, setReviewRate] = useState<1 | 0.5>(1)
  const reviewTime = useRef(0),
    scrubber = useRef<HTMLInputElement>(null)
  const reviewRead=useRef<AbortController|null>(null)
  const [readingReview,setReadingReview]=useState(false)
  const heldAt=snap?.watchAt??null
  const reviewEdge=useRef(0)
  const audibleStroke=useRef('')
  useEffect(()=>{
    setReadingReview(false)
    return ()=>{reviewRead.current?.abort();reviewRead.current=null}
  },[room,snap?.turnId,snap?.lastShotId])
  const reviewLens = useRef<ReturnType<typeof replayDirector> | null>(null)
  const manualReplayCamera = useRef(false)
  const drag = useRef<AimGesture | null>(null)
  const [guide, setGuide] = useState(()=>readControls().guide)
  const toggleGuide=()=>{const next=!guide;setGuide(next);rememberControls({guide:next})}
  const [personalCue]=useState(()=>readMatchSetup().cue)
  useEffect(()=>{
    const previous=cueAppearance.currentOverride()
    cueAppearance.override(snap?.matchConfig.ranked?'house':personalCue)
    return ()=>cueAppearance.override(previous)
  },[personalCue,snap?.matchConfig.ranked])
  const isActor = !!m && net.seat === m.active,
    available = !!snap && net.connected && ready && !lost && !net.busy
  const allowed = (action: string) => available && !!snap?.allowedActions.includes(action)
  const motion =
    snap?.authoritativePhase === 'PLAYBACK' || snap?.authoritativePhase === 'SIMULATING'
  const reviewing = !!(
    review &&
    lastTrace &&
    review.shot === lastTrace.shotId &&
    ((!motion&&snap?.lastShotId===lastTrace.shotId)||(heldAt!==null&&snap?.currentShotId===lastTrace.shotId))
  )
  const cameraRole=reviewing?'replay':isActor&&!m?.winner?'striker':'watching'
  useEffect(()=>setReview(null),[snap?.turnId,net.seat])
  const white=snap?.balls.find(b=>b.id===0)
  const placementTurn=!!(snap&&isActor&&ready&&!lost&&net.connected&&!inLobby&&!reviewing&&
    snap.authoritativePhase==='AIMING'&&snap.allowedActions.includes('cue.place')&&m?.inHand)
  const mustPlace=placementTurn&&!!m?.inHand&&!!snap&&
    (!white||white.pocketed||!canPlace(m.sport,snap.balls,white,m.inHand))
  const placing=placementTurn&&(placementChoice&&placementChoice.turn===snap?.turnId?placementChoice.open:mustPlace)
  function setPlacing(open:boolean){if(snap)setPlacementChoice({turn:snap.turnId,open})}
  const camera=mustPlace&&!placing?'overhead':director.view(cameraRole)
  const aimAllowed =
    allowed('shot.commit') &&
    isActor &&
    !sent &&
    !placing &&
    !mustPlace &&
    !reviewing &&
    snap?.authoritativePhase === 'AIMING'
  const grip=useCueGrip(view.current,aimAllowed&&!inLobby,draft.power,power=>setDraft(d=>({...d,power})))
  const selected = net.playback
  const playing =
    selected && snap?.currentShotId === selected.shotId && snap.authoritativePhase === 'PLAYBACK'
      ? selected
      : null
  const onlinePhase = snap?.authoritativePhase
  const addressed=snap&&m?addressedColour(m,snap.balls,declaration,draft.angle):declaration
  const draftIssue = mustPlace ? 'INVALID_PLACEMENT' : aimAllowed && snap && m ? checkStroke(m, snap.balls, addressed) : null
  const spokenShot=useRef('')
  const introducedFrame=useRef('')
  useEffect(()=>{
    audio.room(!inLobby&&!reviewing&&heldAt===null&&ready&&net.connected&&!lost?venue:null)
    return ()=>audio.room(null)
  },[inLobby,reviewing,heldAt,ready,net.connected,lost,venue,audio])
  useEffect(()=>{
    if(inLobby||reviewing||!ready||!net.connected||room.access.role!=='player'||onlinePhase!=='AIMING'||!m?.isBreak||!snap)return
    const frame=snap.matchId+'/'+m.frame
    if(introducedFrame.current===frame)return
    introducedFrame.current=frame
    void audio.comment(openingComment(snap.sport,frameInSeries(m,broadcastRecord(m,snap.broadcast))),'entrance')
  },[inLobby,reviewing,ready,net.connected,room,onlinePhase,m?.isBreak,m?.frame,snap?.matchId,snap?.sport,snap?.broadcast,audio])
  useEffect(()=>{
    if(!inLobby&&!reviewing&&heldAt===null&&!playing&&net.connected&&!lost&&m&&lastTrace?.before&&snap?.lastShotId===lastTrace.shotId&&spokenShot.current!==lastTrace.shotId&&
      (!snap.observer||audibleStroke.current===lastTrace.shotId)){
      spokenShot.current=lastTrace.shotId
      const wins=displayedWins(m,snap.broadcast)
      const target=snap.matchConfig.targetWins
      void audio.comment(matchComment(lastTrace.before,m,lastTrace.trace,!!m.winner&&!!wins&&typeof target==='number'&&wins[m.winner]>=target))
    }
    if(heldAt!==null||inLobby||reviewing||!net.connected||lost){audibleStroke.current='';audio.silenceVoice()}
  },[m,playing,heldAt,reviewing,inLobby,net.connected,lost,snap?.lastShotId,lastTrace,audio])
  function arm() {
    audio.setMuted(muted)
    if (!audio.ready) void audio.unlock()
  }
  function action(fn: () => unknown) {
    setNotice('')
    try {
      return Promise.resolve(fn()).catch((e) => {
        setNotice(String(e))
        setSent(false)
        sentId.current = ''
      })
    } catch (e) {
      setNotice(String(e))
      setSent(false)
      sentId.current = ''
      return Promise.resolve()
    }
  }
  const permittedPlacement=(x:number,y:number)=>!!snap&&!!m?.inHand&&canPlace(m.sport,snap.balls,{x,y},m.inHand)
  function placeWhite(x:number,y:number) {
    if(!snap||!allowed('cue.place')||pendingPlacement.current)return
    if(!permittedPlacement(x,y)){setNotice('Choose a clear spot in the permitted area.');return}
    pendingPlacement.current={turn:snap.turnId,revision:snap.revision,x,y}
    void action(()=>room.place(x,y))
  }
  const placement=usePlacement(view.current,snap?.sport??'pool',placing?m?.inHand??null:null,white,permittedPlacement,placeWhite)
  useEffect(()=>{
    const pending=pendingPlacement.current
    if(!pending||!snap||pending.turn!==snap.turnId||snap.revision<=pending.revision||!white||
      white.pocketed||white.x!==pending.x||white.y!==pending.y)return
    pendingPlacement.current=null
    setPlacementChoice({turn:snap.turnId,open:false})
  },[snap?.turnId,snap?.revision,white])
  function submit(stroke=draft) {
    if (!snap || !m || !aimAllowed) return
    // The handset may finish a fine adjustment and commit before a React paint.
    const submitted=addressedColour(m,snap.balls,declaration,stroke.angle)
    if(checkStroke(m,snap.balls,submitted))return
    const id = snap.matchId + '/' + snap.revision + '/' + snap.turnId
    if (sentId.current === id) return
    sentId.current = id
    setSent(true)
    arm()
    view.current?.setAim({
      ...stroke,
      power: stroke.power / 100,
      visible: true,
      guide: false,
      pullback: backswing(stroke.power),
    })
    void action(() =>
      room.commit(
        {
          aimRadians: Math.atan2(Math.sin(stroke.angle), Math.cos(stroke.angle)),
          tipSide: stroke.side,
          tipTop: stroke.top,
          cueSpeedMps: powerToSpeed(stroke.power),
        },
        submitted,
      ),
    )
  }
  const phoneDraft = useRef(draft)
  function deliver(stroke?:MeasuredStroke){
    if(!aimAllowed)return
    const shot=stroke?{...phoneDraft.current,power:stroke.power}:phoneDraft.current
    if(stroke){phoneDraft.current=shot;setDraft(shot)}
    submit(shot)
  }
  useLayoutEffect(() => { phoneDraft.current = draft }, [draft])
  usePhoneCourt(() => {
    const live = room.get()
    const aim = !!aimAllowed && !inLobby && !document.hidden && live.connected && !live.busy &&
      live.snapshot?.revision === snap?.revision
    const phoneMatch = reviewing && lastTrace?.before ? lastTrace.before : m
    const game = phoneMatch && !inLobby ? phoneGame(phoneMatch.sport,phoneMatch,reviewing ? lastTrace?.declaration : isActor ? addressed : undefined) : undefined
    if (game && phoneMatch) {
      if (phoneMatch.winner && net.seat) {
        const won = phoneMatch.winner === net.seat[0]
        game.target = phoneMatch.doubles ? (won ? 'Your team won' : 'Your team lost') : (won ? 'You won' : 'You lost')
      } else if (!phoneMatch.winner && (reviewing || !isActor)) {
        game.striker = snap?.seats.find(s => s.seat === phoneMatch.active)?.player?.name
      }
    }
    return {
      context: !inLobby && live.connected && !live.busy && room.access.role === 'player' && !motion,
      game,
      required:phoneRequirement(draftIssue),
      legacyTable:()=>snap&&!inLobby?phoneTable(snap.rulesState.sport,snap.balls,snap.rulesState,0,0,guide&&snap.matchConfig.assistance==='casual-short'?'short':'off'):undefined,
      changeView:!inLobby&&live.connected&&room.access.role==='player'&&(!m?.winner||reviewing)?()=>cycle():undefined,
      choices: placement.phoneChoices,
      turn: [snap?.matchId, snap?.turnId, snap?.revision, reviewing].join('/'),
      aim,
      shoot: aim && !draftIssue,
      label: inLobby ? 'Match menu' : room.access.role === 'spectator' ? 'Spectating' :
        !live.connected ? 'Reconnecting to table' : reviewing ? 'Replay' : m?.winner ? (seriesOver?'Match complete':m.sport==='pool'?'Rack complete':'Frame complete') :
        m&&(motion||!isActor) ? phoneVisit(m,net.seat,motion) : sentId.current ? 'Shot sent' : placing ? 'Place the white' :
        draftIssue ? explainRule(draftIssue) : aim ? 'Your turn' : 'Waiting for play',
      draft: phoneDraft.current,
      change: patch => {
        phoneDraft.current = { ...phoneDraft.current, ...patch }
        setDraft(phoneDraft.current)
      },
      strike: () => submit(phoneDraft.current),
    }
  },view.current)
  useEffect(() => () => audio.stop(), [audio])
  useEffect(() => {
    const snapshot = room.get().snapshot,
      element = canvas.current
    if (!snapshot || !element) return
    let dead = false,
      instance: TableView | undefined
    setReady(false)
    setLost(false)
    setGraphicsError('')
    const initial = makeDraft(snapshot.balls, snapshot.rulesState?.isBreak ? snapshot.sport : undefined)
    void createTableView(element, {
      sport: snapshot.sport,venue,
      backend: restart || forceWebGL2 ? 'webgl2' : 'auto',
      initial: {
        camera:director.view(snapshot.rulesState?.active===room.get().seat?'striker':'watching'),
        balls: snapshot.balls,
        aim: { ...initial, power: initial.power / 100, visible: false },
      },
      onContext: (s) => {
        if (!dead) {
          setLost(s === 'lost')
          if (s === 'lost') audio.stop()
        }
      },
    })
      .then((v) => {
        instance = v
        if (dead) {
          v.dispose()
          return
        }
        view.current = v
        v.dressTable({timber,cloth})
        room.presentationReady()
        setReady(true)
      })
      .catch((e) => {
        if (!dead)
          setGraphicsError(e instanceof Error ? e.message : 'Graphics initialization failed.')
      })
    return () => {
      dead = true
      instance?.dispose()
      if (view.current === instance) view.current = null
    }
  }, [room, snap?.matchId, snap?.sport, venue, timber, cloth, restart, forceWebGL2])
  useEffect(() => {
    if (!snap) return
    setDraft(makeDraft(snap.balls, snap.rulesState?.isBreak ? snap.sport : undefined))
    setDeclaration(snap.declaration ?? {})
    pendingPlacement.current=null
    setPlacementChoice(null)
    setSent(false)
    sentId.current = ''
    setNotice('')
    drag.current = null
  }, [snap?.matchId, snap?.turnId])
  useEffect(() => {
    if (net.error || !net.connected) {
      setSent(false)
      sentId.current = ''
      pendingPlacement.current=null
      if(!net.connected)setPlacementChoice(null)
      drag.current = null
    }
  }, [net.error, net.connected])
  useEffect(() => {
    if (!snap || !ready || lost || playing || reviewing) return
    const v = view.current
    if (!v) return
    v.setBalls(snap.balls)
  }, [
    ready,
    lost,
    snap?.revision,
    snap?.matchId,
    snap?.authoritativePhase,
    playing?.shotId,
    reviewing,
  ])
  useEffect(() => {
    const v = view.current
    if (!v || !ready || lost || playing || reviewing) return
    const preparing = isActor && (sent || onlinePhase === 'SIMULATING')
    const observed=!isActor&&net.connected&&onlinePhase==='AIMING'&&net.opponentCue?.turnId===snap?.turnId&&net.opponentCue?.revision===snap?.revision?net.opponentCue:undefined
    v.setAim({
      ...draft,
      power: draft.power / 100,
      angle:observed?.angle??draft.angle,
      visible: !!(aimAllowed || preparing || observed),
      precision: fine,
      guide: guide && !!aimAllowed && snap?.matchConfig.assistance === 'casual-short',
      pullback: preparing ? backswing(draft.power) : undefined,
    })
  }, [
    ready,
    lost,
    draft,
    guide,
    fine,
    aimAllowed,
    sent,
    isActor,
    onlinePhase,
    net.opponentCue,
    net.connected,
    snap?.revision,
    playing?.shotId,
    reviewing,
  ])
  useEffect(()=>{
    if(aimAllowed)room.previewCue(draft.angle)
  },[room,aimAllowed,draft.angle,snap?.turnId,snap?.revision])
  const displayedScore=reviewing?lastTrace?.before:m
  const displayedBroadcast=reviewing?lastTrace?.broadcast:snap?.broadcast
  useEffect(() => {
    if(!ready)return
    const visiblePlayers=Object.fromEntries((snap?.seats??[]).filter(s=>s.player).map(s=>[s.seat,s.player!]))
    view.current?.setClubScore(displayedScore?matchReels(displayedScore,displayedBroadcast,visiblePlayers):null,!reviewing)
  },[ready,reviewing,displayedScore,displayedBroadcast,snap?.seats])
  useEffect(() => {
    if (ready) view.current?.setCamera(camera)
  }, [ready, camera])
  useEffect(() => {
    const v = view.current
    if (!v || !playing || !ready || lost) return

    setReview(null)
    // Capture only this recipient's already-released pre-stroke score. A late trace can exist without it.
    const before=snap?.currentShotId===playing.shotId?snap:undefined
    setLastTrace(previous=>previous?.trace===playing.trace?previous:{shotId:playing.shotId,trace:playing.trace,before:before?.rulesState,broadcast:before?.broadcast,declaration:before?.declaration??undefined})
    if(heldAt!==null){
      const second=Math.min(playing.trace.duration,Math.max(0,(heldAt-playing.startAt)/1000))
      audio.stop()
      v.setAim({...draft,power:0,visible:false})
      v.setBalls(sampleShot(playing.trace,second))
      v.presentFrame()
      performance.clearMarks('rookie:broadcast-hold')
      performance.mark('rookie:broadcast-hold',{detail:{shotId:playing.shotId,second}})
      return
    }
    audibleStroke.current=playing.shotId
    return playSchedule(v, audio, playing.trace, playing.startAt, () => room.serverNow())
  }, [room, playing?.shotId, playing?.startAt, heldAt, ready, lost])
  useEffect(() => {
    const v = view.current
    if (!v || !ready || lost || !reviewing || !lastTrace) return
    const lens = replayDirector(lastTrace.trace, v)
    reviewLens.current = lens
    manualReplayCamera.current = false
    return () => {
      if (view.current === v) lens(null)
      reviewLens.current = null
    }
  }, [ready, lost, reviewing, lastTrace])
  useEffect(() => {
    const v = view.current
    if (!v || !ready || lost || !reviewing || !review || !lastTrace) return
    const trace = lastTrace.trace
    reviewTime.current = review.offset
    const tick = (t: number) => {
      reviewTime.current = t
      if (!manualReplayCamera.current) reviewLens.current?.(t)
      if (scrubber.current) scrubber.current.value = String(t)
    }
    if (review.paused) {
      audio.stop()
      v.setAim({ ...draft, power: draft.power / 100, visible: false })
      v.setBalls(sampleShot(trace, review.offset))
      tick(review.offset)
      v.presentFrame()
      return
    }

    const began = performance.now() - review.offset * 1000 / reviewRate
    let hiddenAt = document.hidden ? performance.now() : 0,
      hiddenTime = 0
    const freeze = () => {
      if (document.hidden) {
        if (!hiddenAt) hiddenAt = performance.now()
      } else if (hiddenAt) {
        hiddenTime += performance.now() - hiddenAt
        hiddenAt = 0
      }
    }
    document.addEventListener('visibilitychange', freeze)
    const stop = playSchedule(
      v,
      audio,
      trace,
      began,
      () => (hiddenAt || performance.now()) - hiddenTime,
      t => {
        tick(t)
        if (t >= trace.duration) setReview({ ...review, paused: true, offset: trace.duration })
      },
      reviewRate,
    )
    return () => {
      stop()
      document.removeEventListener('visibilitychange', freeze)
    }
  }, [ready, lost, reviewing, review, reviewRate, lastTrace])
  useEffect(() => {
    if (ready) view.current?.showStage(inLobby ? 'match' : !reviewing && heldAt === null && onlinePhase === 'FINISHED' ? 'result' : null)
  }, [ready, inLobby, reviewing, heldAt, onlinePhase])
  const cycle = () => {
    if (reviewing) {
      manualReplayCamera.current = true
      reviewLens.current?.(null)
    }
    director.next(cameraRole);refreshCamera(value=>value+1)
  }
  const spin = (side: number, top: number) => {
    const norm = Math.max(1, Math.hypot(side, top) / 0.82)
    setDraft((d) => ({ ...d, side: side / norm, top: top / norm }))
  }
  const mute = () => {
    audio.setMuted(!muted)
    rememberControls({muted:!muted})
    setMuted(!muted)
    if (muted) void audio.unlock()
  }
  useCueKeyboard({
    onKeyboard:()=>setKeyboardMode(true),
    active: !inLobby && ready && !lost && !placing && !keysOpen && !m?.pending.length,
    blocked: () => grip.active,
    canAim: !!aimAllowed,
    sightContext: [snap?.matchId,m?.active].join('/'),
    turn: [snap?.matchId, snap?.turnId, snap?.revision, onlinePhase, reviewing].join('/'),
    fine,
    view: view.current,
    draft: () => phoneDraft.current,
    update: (next) => {
      phoneDraft.current = next
      setDraft(next)
    },
    command(a,stroke) {
      switch (a) {
        case 'shoot':
          deliver(stroke)
          break
        case 'centre':
          if (aimAllowed) {
            phoneDraft.current = { ...phoneDraft.current, side: 0, top: 0 }
            setDraft(phoneDraft.current)
          }
          break
        case 'fine':
          if (aimAllowed) setFine((v) => !v)
          break
        case 'camera':
          cycle()
          break
        case 'guide':
          if (snap?.matchConfig.assistance === 'casual-short') toggleGuide()
          break
        case 'clean':
          setClean((v) => !v)
          break
        case 'mute':
          mute()
          break
        case 'replay':
          if(!motion&&!reviewing&&heldAt===null)void playLast()
          break
        case 'target':
          if(aimAllowed)activateCueChoice(canvas.current,['target'])
          break
        case 'call':
          if (aimAllowed) activateCueChoice(canvas.current, ['free', 'colour', 'call'])
          break
        case 'safety':
          if (aimAllowed) activateCueChoice(canvas.current, ['safety'])
          break
        case 'place':
          if (allowed('cue.place')) activateCueChoice(canvas.current, ['place'])
          break
      }
    },
  })
  useEffect(() => {
    if (!inLobby && ready && !keysOpen && document.activeElement === document.body)
      view.current?.focusTable()
  }, [inLobby, ready, keysOpen, snap?.revision, placing])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        inLobby ||
        keysOpen ||
        canvas.current?.closest('[inert]') ||
        document.querySelector('dialog[open],.private-scene') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return
      if (grip.active) {
        if (e.key === 'Escape') grip.cancel()
        e.preventDefault()
        return
      }
      if (
        e.target instanceof Element &&
        e.target.closest('input,textarea,select,[contenteditable=true]')
      )
        return
      if (refereeKeys(e, canvas.current)) return
      if (!(e.target instanceof HTMLButtonElement) && placement.key(e)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (e.repeat) return
        if (reviewing) setReview(null)
        else if (placing) setPlacing(false)
        else onMenu()
      }
      if (e.key === '?' && !e.repeat) setKeysOpen(true)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  function release(e: PointerEvent<HTMLCanvasElement>) {
    if(grip.up(e))return
    const g = drag.current
    drag.current = null
    if (!g || g.id !== e.pointerId || g.dragged || Math.hypot(e.clientX-g.x,e.clientY-g.y)>6 || view.current?.cameraMoving()) return
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      return
    const p = view.current?.pick(e.clientX, e.clientY)
    if (!p || !snap) return
    if (placing && allowed('cue.place')) {
      placeWhite(p.x,p.y)
      return
    }
    const ball = snap.balls.find((b) => !b.id && !b.pocketed)
    if (aimAllowed && ball && Math.hypot(ball.x - p.x, ball.y - p.y) > 0.022)
      setDraft((d) => ({ ...d, angle: Math.atan2(ball.x - p.x, p.y - ball.y) }))
  }
  const spectator = !net.seat || !['A1', 'A2', 'B1', 'B2'].includes(net.seat)
  const observerDelay = Number(
    (snap?.matchConfig.observerPolicy as { delaySeconds?: number } | undefined)?.delaySeconds ?? 0,
  )
  const seriesTarget=typeof snap?.matchConfig.targetWins==='number'?snap.matchConfig.targetWins:1
  const seriesOver=!!m&&seriesFinished(m,snap?.broadcast,seriesTarget)
  const voteCount = snap?.seats.filter((s) => s.rematch).length ?? 0
  const voted = snap?.seats.some((s) => s.seat === net.seat && s.rematch)
  const players = Object.fromEntries((snap?.seats ?? []).filter(s=>s.player).map(s=>[s.seat,s.player!]))
  const indicatorWhite=!inLobby&&!spectator&&!reviewing&&!motion&&net.connected&&onlinePhase==='AIMING'&&snap?.balls.find(b=>b.id===0&&!b.pocketed)
  const pendingReplay = lastTrace && snap?.lastShotId === lastTrace.shotId ? lastTrace : null
  const holdBroadcast=()=>{
    reviewEdge.current=Math.floor(room.broadcastNow())
    room.seekBroadcast(reviewEdge.current)
  }
  const followBroadcast=()=>{
    reviewRead.current?.abort()
    setReview(null)
    if(spectator)room.seekBroadcast(null)
  }
  const playLast = async () => {
    const id=snap?.lastShotId
    if (!id||motion||reviewRead.current) return
    arm()
    if(spectator&&heldAt===null)holdBroadcast()
    if(!pendingReplay){
      const request=new AbortController()
      reviewRead.current=request;setReadingReview(true);setNotice('')
      try{
        const stroke=await room.readLastShot(id,AbortSignal.any([request.signal,AbortSignal.timeout(15000)]))
        if(request.signal.aborted||room.get().snapshot?.lastShotId!==id)return
        setLastTrace({shotId:id,...stroke})
      }catch(e){
        if(!request.signal.aborted){setNotice((e as Error).message);if(spectator)room.seekBroadcast(null)}
        return
      }finally{
        if(reviewRead.current===request){reviewRead.current=null;setReadingReview(false)}
      }
    }
    setReviewRate(1)
    setReview({ shot:id, offset:0, paused:false })
  }
  const sideLabel = m?.doubles ? 'Team' : 'Side'
  const label = !net.connected
    ? 'Reconnecting'
    : onlinePhase === 'SUSPENDED'
      ? 'Match suspended'
      : m?.winner
        ? sideLabel + ' ' + m.winner + ' wins'
        : spectator
          ? observerDelay
            ? 'Delayed broadcast'
            : 'Private live broadcast'
          : m?.active === net.seat
            ? 'Your turn'
            : 'At the table · ' + (m?.active ?? '')
  return (
    <main
      className={'game online-court' + (motion ? ' in-motion' : '')+(clean?' clean-view':'')+(keyboardMode?' keyboard-table':'')}
      data-seat={net.seat}
      data-active={m?.active}
      data-phase={onlinePhase}
      onPointerDownCapture={arm}
      onKeyDownCapture={arm}
    >
      <StrokeMeter/>
      {aimAllowed && <ShotAdjustment active={clean && keyboardMode && !inLobby} draft={draft}/>}
      <section className="world" aria-label="Private match table">
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label={'Online billiards table. '+keyLabel(keysMap.left)+' and '+keyLabel(keysMap.right)+' aim. '+keyLabel(keysMap.shoot)+' shoots.'}
          onPointerDown={(e) => {
            arm()
            const v = view.current
            if (e.button !== 0 || !v || v.cameraMoving() || (!aimAllowed && !placing)) return
            if(grip.down(e))return
            drag.current = startAim(
              e,
              v,
              snap?.balls.find((b) => b.id === 0),
              draft.angle,
            )
            if (drag.current) {
              e.currentTarget.focus({ preventScroll: true })
              e.currentTarget.setPointerCapture(e.pointerId)
            }
          }}
          onPointerLeave={()=>placement.leave()}
          onPointerMove={(e) => {
            if(placing){placement.hover(e.clientX,e.clientY);return}
            if(grip.move(e))return
            const g = drag.current,
              v = view.current
            if (!g || !v || !aimAllowed || placing) return
            if (v.cameraMoving()) {
              drag.current = null
              return
            }
            const angle = dragAim(
              g,
              e,
              v,
              snap?.balls.find((b) => b.id === 0),
              v.aimCamera(),
              fine,
            )
            if (angle !== null) setDraft((d) => ({ ...d, angle }))
          }}
          onPointerUp={release}
          onPointerCancel={() => {
            grip.cancel()
            drag.current = null
          }}
          onLostPointerCapture={() => {
            grip.cancel()
            drag.current = null
          }}
        />
        <div className="film-grade" />
      </section>
      {(!net.connected || onlinePhase === 'SUSPENDED') && <div className="network-state" role="status">
        {net.connected ? 'Match suspended' : 'Reconnecting to the table'}{snap?.recoveryReason ? ' · ' + snap.recoveryReason : ''}
      </div>}
      <div className="online-score-area">
        {(!reviewing||displayedScore)&&<Scoreboard
          sport={snap?.sport ?? 'pool'}
          match={displayedScore} broadcast={displayedBroadcast}
          declaration={reviewing ? lastTrace?.declaration : !motion && isActor ? addressed : snap?.declaration ?? undefined}
          activity={heldAt!==null&&!reviewing?'Broadcast paused':!reviewing && motion ? onlinePhase === 'SIMULATING' ? 'Preparing shot' : 'Shot in play' : undefined}
          observer={spectator}
          indicator={view.current&&indicatorWhite?{view:view.current,white:indicatorWhite}:undefined}
          placing={!reviewing&&placing}
          seriesTarget={typeof snap?.matchConfig.targetWins === 'number' ? snap.matchConfig.targetWins : undefined}
          seat={net.seat}
          players={players}
          scope={
            reviewing ? (spectator&&observerDelay ? 'Replay · '+observerDelay+'s delay' : 'Replay') : spectator
              ? observerDelay
                ? observerDelay + 's delay'
                : 'Live'
              : m?.doubles
                ? 'Doubles'
                : 'Singles'
          }
        />}
        {!motion &&
          !reviewing &&
          m &&
          !spectator &&
          !m.winner &&
          !m.pending.length &&
          !placing && (aimAllowed || sent || mustPlace) && (
            <div className="online-declarations">
              {allowed('match.claim_frame') && <button type="button" data-cue-command="claim-frame" onClick={room.claimFrame}>Claim frame</button>}
              {allowed('cue.place') && (
                <button data-cue-command="place" aria-label="Place white" title="Place white" onClick={() => {setNotice('');setPlacing(true)}}><CircleDot size={15}/><span>Place white</span></button>
              )}
              {!inLobby && aimAllowed && view.current && <ShotCalls key={snap?.turnId}
                match={m} declaration={declaration} balls={snap!.balls} view={view.current} onDeclare={setDeclaration} />}
            </div>
          )}
      </div>
      {placing&&!inLobby&&m?.inHand&&<PlacementPrompt prompt={placement.prompt} region={m.inHand}
        onCancel={()=>{setNotice('');setPlacing(false)}}/>}
      <div className="venue-bug">
        {(!m?.winner || reviewing || heldAt!==null || spectator) && <div>
          <b>{venues[venue].name}</b>
          {(reviewing || spectator) && <span>{reviewing ? 'Replay' : observerDelay ? observerDelay + 's minimum delay' : 'Live observer'}</span>}
        </div>}
        {(!m?.winner||reviewing||heldAt!==null) && <TableDetails visible={!clean} shortcut={keyLabel(keysMap.clean)} onToggle={()=>setClean(v=>!v)}/>}
        {!inLobby&&!reviewing&&heldAt===null&&!m?.winner&&!isActor&&ready&&!keysOpen&&<WatchAngle compact seated={camera==='seated'} change={()=>{director.select('watching',camera==='seated'?'broadcast':'seated');refreshCamera(value=>value+1)}}/>}
        {spectator&&snap?.broadcastFrom&&heldAt===null&&!reviewing&&<button className="pause-icon" aria-label="Pause broadcast" title="Pause broadcast" onClick={holdBroadcast}><History/></button>}
        <button className="pause-icon" aria-label="Match menu" onClick={onMenu}>
          <Pause />
        </button>
      </div>
      {!motion && !reviewing && heldAt===null && (
        <div className={'online-turn'+(notice||net.error||snap?.recoveryReason||!net.connected?' table-error':'')} aria-live="polite">
          <b>{label}</b>
          {(net.error || notice || snap?.recoveryReason) && (
            <p role="status">{net.error || notice || snap?.recoveryReason}</p>
          )}
          {m && m.pending.length > 0 && !m.winner && <div className="online-choices">
            <RulingPanel match={m} players={players} disabled={!allowed('decision.choose')}
              choose={!spectator && m.active === net.seat ? c=>void action(()=>room.choose(c)) : undefined}/>
          </div>}
          {m?.winner && onlinePhase === 'FINISHED' && <FrameResult match={m} players={players} broadcast={snap?.broadcast}
            next={!spectator && snap?.allowedActions.includes('match.rematch_vote') ? ()=>void action(()=>room.vote()) : undefined}
            seriesOver={seriesOver} disabled={voted || !allowed('match.rematch_vote')}
            nextLabel={voted ? (seriesOver?'Rematch votes ':'Ready ')+voteCount+'/'+snap!.seats.length : seriesOver?'Vote for rematch':'Ready for next '+(m.sport==='pool'?'rack':'frame')}
            setup={!spectator&&!snap?.matchConfig.ranked&&seriesOver?onSetup:undefined} replay={snap?.lastShotId ? playLast : undefined} exit={onExit} focus={!inLobby}/>}
          {snap?.lastShotId && !m?.winner && (
            <button
              className="online-choice last-shot" aria-label="Replay last shot" title="Replay last shot" data-cue-command="replay"
              data-shot-id={snap.lastShotId} disabled={readingReview} onClick={playLast}
            >
              <RotateCcw size={15}/><span>Replay last shot</span>
            </button>
          )}
        </div>
      )}
      {(aimAllowed || sent) && !motion && !reviewing && (
        <StrokeConsole
          online
          draft={draft}
          disabled={!aimAllowed}
          issue={draftIssue ? explainRule(draftIssue) : null}
          preparing={sent}
          onPower={(power) => setDraft((d) => ({ ...d, power }))}
          onSpin={spin}
          view={view.current} onShoot={deliver}
        />
      )}
      {reviewing && review && lastTrace && (
        <div className="replay-bar">
          <span>REPLAY</span>
          <button
            onClick={() =>
              setReview({
                ...review,
                offset: reviewTime.current >= lastTrace.trace.duration ? 0 : reviewTime.current,
                paused: !review.paused,
              })
            }
          >
            {review.paused ? 'Play' : 'Pause'}
          </button>
          <input
            ref={scrubber}
            aria-label="Private replay timeline"
            type="range"
            min="0"
            max={lastTrace.trace.duration}
            step=".001"
            defaultValue={review.offset}
            onChange={(e) => setReview({ ...review, paused: true, offset: +e.target.value })}
          />
          <button aria-label="Replay speed" onClick={() => {
            setReview({...review,offset:reviewTime.current})
            setReviewRate(reviewRate === 1 ? 0.5 : 1)
          }}>{reviewRate}×</button>
          <button aria-label={'Replay camera: ' + cameraNames[camera]} onClick={cycle}><Camera/></button>
          <button data-cue-command="back-to-match" onClick={followBroadcast}>Back to match</button>
        </div>
      )}
      {!inLobby&&heldAt!==null&&snap?.broadcastFrom&&!reviewing&&<BroadcastTimeline from={snap.broadcastFrom} at={heldAt} edge={Math.max(reviewEdge.current,heldAt)}
        seek={at=>room.seekBroadcast(at)} follow={followBroadcast} loading={readingReview}
        play={playing&&lastTrace?.shotId===playing.shotId?()=>{
          arm();setReviewRate(1);setReview({shot:playing.shotId,offset:Math.max(0,(heldAt-playing.startAt)/1000),paused:false})
        }:undefined}/>}
      <div className="command-line table-tools">
        {aimAllowed&&!inLobby&&!keysOpen&&snap&&view.current&&<ShotTarget key={snap.matchId+'/'+snap.turnId+'/'+snap.revision}
          view={view.current} sport={snap.sport} balls={snap.balls} angle={draft.angle} match={m} declaration={declaration}
          shortcut={keyLabel(keysMap.target)} onAim={angle=>{phoneDraft.current={...phoneDraft.current,angle};setDraft(phoneDraft.current)}}/>}
        <button
          className="camera-cycle"
          title={'Cycle camera ('+keyLabel(keysMap.camera)+')'}
          aria-label={'Camera: ' + cameraNames[camera]}
          onClick={cycle}
        >
          <Camera />
          <span>{cameraNames[camera]}</span>
        </button>
        {isActor && !motion && (
          <>
            <button
              aria-label="Fine aim"
              title={'Fine aim ('+keyLabel(keysMap.fine)+' or hold Shift)'}
              aria-pressed={fine}
              onClick={() => setFine((v) => !v)}
            >
              <Aperture />
            </button>
            {snap?.matchConfig.assistance === 'casual-short' && (
              <button
                aria-label="Aim guide"
                title="Aim guide"
                aria-pressed={guide}
                onClick={toggleGuide}
              >
                <Spline />
              </button>
            )}
          </>
        )}
        <button aria-label={muted ? 'Enable effects' : 'Mute effects'} onClick={mute}>
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
        <button aria-label="Keyboard controls" title="Keyboard controls (?)" onClick={()=>setKeysOpen(true)}><KeyboardIcon/></button>
      </div>
      {(!ready || lost || graphicsError) && (
        <div className="recovery" role="status">
          <h2>{graphicsError || lost ? 'Graphics interrupted' : 'Preparing the table'}</h2>
          {(lost || graphicsError) && (
            <>
              <p>{graphicsError || 'Restoring the graphics device.'}</p>
              <button className="primary" onClick={() => setRestart((v) => v + 1)}>
                Restart graphics
              </button>
            </>
          )}
        </div>
      )}
      {keysOpen&&<Dialog name="Keyboard controls" onClose={()=>setKeysOpen(false)}><KeyboardControls/></Dialog>}
    </main>
  )
}
export default OnlineCourt
