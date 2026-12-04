import {useFriends,Friends} from './FriendDesk'
import {menuArrows} from '../../../packages/ui/menu-keys'
import {Wordmark} from '../../../packages/ui/controls'
import {BroadcastOpening} from '../../../packages/ui/BroadcastPlayback'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Check, Play } from 'lucide-react'
import type { Seat } from '../../../packages/rules/model'
import type { Sport } from '../../../packages/domain'
import { TableAudio } from '../../../packages/audio'
import { PhoneEntry,TVEntry } from '../../../packages/ui/PhoneCue'
import { OnlineCourt } from '../../../packages/ui/OnlineCourt'
import {
  RoomClient,
  createRoom,
  startNativeRoomService,
  inviteLink,
  joinRoom,
  lastRoom,
  type Access,
  type ObserverPolicy,
} from './room'
import { RoomLink } from '../../../packages/ui/RoomLink'
import { seatName } from '../../../packages/ui/match-identity'
import { savedVenue, venues, venueIds } from '../../../packages/domain/club-room'
import { isPrivateTable, type PrivateTable } from '../../../packages/domain/private-table'
import { lengthTitle, type MatchSetup } from '../../../packages/domain/match-setup'
import { tableDress } from '../../../packages/domain/table-finish'
import { club } from '../../../packages/club/store'
import {findOpponent} from './quick-play'
import { Flag as NationFlag } from '../../../packages/ui/circuit/Identity'
import './private.css'

// Browsers only allow AudioContext resume in a trusted gesture. Begin in the lobby,
// including passive listeners. A blocked device must still be able to play silently.
function prepareEffects(audio: TableAudio) {
  if (!audio.ready) void audio.unlock().catch(() => {})
}
function QueueWait({ waiting }: { waiting: boolean }) {
  const [since] = useState(Date.now)
  const [seconds,setSeconds] = useState(0)
  useEffect(()=>{
    const timer = setInterval(()=>setSeconds(Math.floor((Date.now()-since)/1000)),1000)
    return ()=>clearInterval(timer)
  },[since])
  return <div className="queue-wait"><span role="status">{waiting ? 'Waiting for another player…' : 'Connecting…'}</span>
    <time aria-live="off">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</time></div>
}
function Lobby({ room, leave, configure, audio, wifi,shareWifi,wifiError }: { room: RoomClient; leave: () => void; configure:()=>void; audio: TableAudio;wifi:string;shareWifi:()=>void;wifiError:string }) {
  const net = useSyncExternalStore(room.subscribe, room.get),
    snap = net.snapshot
  const [tableState, setTableState] = useState('loading')
  const [tableAttempt, setTableAttempt] = useState(0)
  const prepared = tableState === 'ready'
  const [concede, setConcede] = useState<'frame'|'match'|null>(null),
    [menu, setMenu] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const address=wifi?{...room.access,server:wifi}:room.access
  const invite = room.access.inviteToken ? inviteLink(address) : ''
  const watch = room.access.watchToken ? inviteLink(address, true) : ''
  const spectator = room.access.role === 'spectator'
  const started = snap && snap.authoritativePhase !== 'LOBBY'
  useLayoutEffect(() => {
    const element = panel.current
    if (element && !element.contains(document.activeElement)) {
      const target = element.querySelector<HTMLButtonElement>('button.room-primary:enabled') ?? element
      target.focus({ preventScroll: true })
    }
  }, [started, menu, net.connected, snap?.revision])
  useEffect(() => {
    if (!menu) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      if (event.repeat) return
      if (concede) setConcede(null)
      else setMenu(false)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [menu, concede])
  useEffect(() => {
    const native = () => setMenu(true)
    window.addEventListener('rookie:native-pause', native)
    return () => window.removeEventListener('rookie:native-pause', native)
  }, [])
  if(spectator&&!snap)return <BroadcastOpening now={room.broadcastNow} opensAt={net.broadcast?.opensAt} delay={net.broadcast?.delaySeconds}
    connected={net.connected} error={net.error} leave={leave}/>
  return (
    <>
      {snap && <div className={started&&!menu?'active-network-table':'standby-network-table'} inert={!started||menu}><OnlineCourt key={tableAttempt} forceWebGL2={tableAttempt>0} inLobby={!started||menu} room={room} audio={audio} onMenu={() => setMenu(true)} onExit={leave} onSetup={configure} onPrepared={setTableState} /></div>}
      {(!started || menu) && (
        <div className={'private-scene'+(snap?' over-court':'')}>
          <section ref={panel} tabIndex={-1} className="private-panel dressing-room" aria-label="Private table lobby"
            onKeyDown={e => menuArrows(e.nativeEvent, e.currentTarget)}>
            <div className="private-kicker">
              <Wordmark/>
              {snap ? snap.sport === 'snooker' ? 'Snooker' : 'American 8-ball' : spectator ? 'Match broadcast' : 'Match room'}
            </div>
            <h1>{menu ? 'Match menu' : spectator?'Match broadcast':room.access.quick?'Match table':'Private table'}</h1>
            {snap && <>
              <div className="fixture-line"><span>{venues[isPrivateTable(snap.matchConfig.presentation)?snap.matchConfig.presentation.venue:snap.matchConfig.ranked?'arena':savedVenue()].name}</span>
                <span>{snap.matchConfig.targetWins === 1 ? snap.sport === 'pool' ? 'Single rack' : 'Single frame' : 'First to ' + snap.matchConfig.targetWins}</span>
                <span>{snap.sport === 'pool' ? snap.matchConfig.poolCalls === 'black' ? 'Call the eight' : 'Tournament calls' : snap.rulesState.sixRed ? 'Six reds' : '15 reds'}</span>
              </div>
              {menu && started && !snap.rulesState.winner && <p className="room-status" role="status">Online play continues while this menu is open.</p>}
              <div className="seat-sheet">{(['A','B'] as const).map(side =>
                <section className="team-sheet" aria-label={'Team ' + side} key={side}>
                  <h2>{snap.rulesState.doubles ? 'Team ' : 'Side '}{side}</h2>
                  {snap.seats.filter(s => s.seat[0] === side).map(s =>
                    <div className="lineup-seat" key={s.seat}>
                      <b className="seat-index">{s.seat}</b>
                      <span className="seat-person"><strong className="room-seat-name" dir="auto">{s.player && <NationFlag code={s.player.country}/>}
                        {s.player?.name ?? (s.seat === net.seat ? 'You' : s.joined ? 'Player ' + s.seat : 'Open seat')}</strong>
                        <small>{s.seat === net.seat && s.player ? 'You · ' : ''}{s.joined ? s.connected === false ? 'Reconnecting' :
                          s.ready ? 'Ready' : 'At the table' : 'Waiting'}</small></span>
                      {s.ready && <Check size={15} aria-label="Ready"/>}
                    </div>)}
                </section>)}</div>
              {!started && <div className="ready-summary">
                <span>{snap.rulesState.doubles ? snap.sport === 'pool' ? 'Partners alternate strokes' : 'Partners alternate visits' : 'Opening player'}</span>
                <strong>{snap.rulesState.doubles ? 'Opens · ' : ''}{seatName(snap.rulesState,snap.rulesState.active,Object.fromEntries(snap.seats.map(s=>[s.seat,s.player])))}</strong>
              </div>}
              {!started && (tableState === 'loading' || prepared
                ? <p className="room-status" role="status">{!net.connected ? 'Reconnecting to your seat' : !prepared ? 'Preparing your table' : snap.seats.filter(s=>s.ready).length + ' of ' + snap.seats.length + ' ready'}</p>
                : <div><p role="alert">{tableState}</p><button className="room-secondary" onClick={()=>{setTableState('loading');setTableAttempt(n=>n+1)}}>Retry table graphics</button></div>)}
            </>}
            {snap && !started && spectator && <p role="status">Waiting for play.</p>}
            {!started && !spectator && (
              <button
                className="room-primary"
                disabled={
                  !prepared || !snap?.allowedActions.includes('room.ready') ||
                  !net.connected ||
                  net.busy ||
                  snap.seats.find((s) => s.seat === net.seat)?.ready
                }
                onClick={() => {prepareEffects(audio);void room.ready()}}
              >
                <Play />
                {snap?.seats.find((s) => s.seat === net.seat)?.ready ? 'Ready to play' : 'Ready'}
              </button>
            )}
            {started && (
              <button className="room-primary" onClick={() => setMenu(false)}>
                <Play /> Return to play
              </button>
            )}
            {(invite && !started || watch) && <div className="share-passes">
              {invite && !started && <>
                {!wifi&&['127.0.0.1','localhost','[::1]'].includes(new URL(room.access.server).hostname)&&<button className="room-secondary" onClick={shareWifi}>Invite over Wi-Fi</button>}
                {wifiError&&<p role="alert">{wifiError}</p>}
                <RoomLink title="Invite players" label="Player invitation" copyLabel="Copy invitation" field="invite-link" value={invite}/></>}
              {watch && <RoomLink title="Invite spectators" label="Spectator invitation" copyLabel="Copy spectator invitation" field="watch-link" value={watch}/>}
            </div>}
            <TVEntry onClick={()=>{if(started)setMenu(false)}}/>{!spectator && <PhoneEntry onClick={()=>{if(started)setMenu(false)}}/>}
            {started && menu && snap.lastShotId && net.seat && (
              <>
                <button className="room-secondary" onClick={() => room.shareReplay()}>
                  Share last replay
                </button>
                {net.sharedLink && <RoomLink key={net.sharedLink} title="Share replay" label="Read-only replay" copyLabel="Copy replay invitation"
                  field="shared-link" value={net.sharedLink} reveal/>}
              </>
            )}
            {started && menu && snap.allowedActions.includes('match.concede') && (
              <div className="concession">
                {concede ? (
                  <>
                    <p>
                      {snap.rulesState.doubles?'Both partners must confirm. ':''}Your opponent will win this {concede==='match'?'match':snap.sport==='pool'?'rack':'frame'}.
                    </p>
                    <button
                      className="room-secondary"
                      onClick={() => {
                        setConcede(null)
                        setMenu(false)
                        room.command('match.concede', { scope: concede, confirmed: true })
                      }}
                    >
                      Confirm concession
                    </button>
                    <button className="room-secondary" onClick={() => setConcede(null)}>
                      Keep playing
                    </button>
                  </>
                ) : (
                  <><button className="room-secondary" onClick={() => setConcede('frame')}>Concede {snap.sport==='pool'?'rack':'frame'}</button>
                    {Number(snap.matchConfig.targetWins)>1&&<button className="room-secondary" onClick={()=>setConcede('match')}>Concede match</button>}</>
                )}
              </div>
            )}
            {!snap && !net.error && <p role="status">{spectator ? 'Connecting to the broadcast…' : 'Connecting to your seat…'}</p>}
            {net.error && <p role="alert">{net.error}</p>}
            <button className="room-back" onClick={leave}>
              <ArrowLeft /> Back to clubhouse
            </button>
          </section>
        </div>
      )}
    </>
  )
}
export function PrivateRoom({ onBack,quick=false,initial=null }: { onBack: () => void;quick?:boolean;initial?:MatchSetup|null }) {
  const [friendsOpen,setFriendsOpen]=useState(location.hash.startsWith('#friends='))
  const [friendSeat,setFriendSeat]=useState<Access|null>(()=>{const prior=lastRoom();return prior?.viaFriends?prior:null})
  const [room, setRoom] = useState<RoomClient | null>(null),
    active = useRef<RoomClient | null>(null),
    mounted = useRef(true)
  const [audio] = useState(() => new TableAudio())
  const profile = useSyncExternalStore(club.subscribe,club.get)
  const [sharePlayer,setSharePlayer] = useState(false)
  const identityChoice = <label className="room-player-choice"><input type="checkbox" checked={sharePlayer} onChange={e=>setSharePlayer(e.target.checked)}/>
    <NationFlag code={profile.player.country}/> Show {profile.player.name} at this table</label>
  const [requestedSeat, setRequestedSeat] = useState<Seat | ''>('')
  const [format, setFormat] = useState<'singles' | 'doubles'>(initial?.opponent==='doubles'?'doubles':'singles'),
    [observers, setObservers] = useState<ObserverPolicy>('disabled')
  const [sport, setSport] = useState<Sport>(initial?.sport??'pool'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [prior] = useState(lastRoom),
    [invite, setInvite] = useState(() => (location.hash.startsWith('#room=') ? location.href : ''))
  const [showJoin, setShowJoin] = useState(!!invite),
    [config, setConfig] = useState(false)
  const [quickMode,setQuickMode]=useState(quick),[waiting,setWaiting]=useState(false),[wifi,setWifi]=useState('')
  const [strict,setStrict]=useState(initial?.rules==='tournament')
  const [targetWins,setTargetWins]=useState<1|2|3>(initial?.targetWins??1)
  const [table,setTable]=useState<PrivateTable>(()=>({...initial?.dress??tableDress(),venue:initial?.venue??savedVenue()}))
  const search=useRef<AbortController|null>(null),lease=useRef<WebSocket|null>(null)
  const [server, setServer] = useState(() =>
    location.port === '4175' || window.__ROOKIE_NATIVE_OFFLINE__
      ? window.__ROOKIE_MATCH_SERVICE__ || 'http://127.0.0.1:4191'
      : location.origin,
  )
  const friends=useFriends(server,access=>{void act(async()=>access)})
  const act = async (fn: () => Promise<Access>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      prepareEffects(audio)
      const access = await fn()
      if (!mounted.current) return
      const client = new RoomClient(access)
      active.current = client
      history.replaceState(null, '', location.pathname + location.search + '#table=' + encodeURIComponent(access.matchId))
      setRoom(client)
    } catch (e) {
      if (mounted.current && !(e instanceof DOMException&&e.name==='AbortError'))
        setError(
          e instanceof TypeError
            ? 'The private match service could not be reached. Check its address.'
            : (e as Error).message,
        )
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      active.current?.dispose()
      search.current?.abort()
      lease.current?.close()
      audio.dispose()
    }
  }, [audio])
  const leave = () => {
    if (/^#(room|quick|table|friends)=/.test(location.hash))
      history.replaceState(null, '', location.pathname + location.search)
    onBack()
  }
  function returnToFriends(){
    const current=active.current
    if(current){
      const finished=current.get().snapshot?.authoritativePhase==='FINISHED'
      setFriendSeat(finished?null:current.access)
      current.dispose(finished);active.current=null;setRoom(null)
    }
    setFriendsOpen(true);history.replaceState(null,'',location.pathname+location.search+'#friends=1')
    friends.send({t:'refresh'})
  }
  useEffect(()=>{
    const follow=()=>{if(location.hash.startsWith('#friends=')&&active.current)returnToFriends()}
    window.addEventListener('hashchange',follow);return ()=>window.removeEventListener('hashchange',follow)
  },[friends.send])
  async function shareWifi(){
    if(lease.current){lease.current.close();lease.current=null;setWifi('');return}
    try{
      await startNativeRoomService(server)
      if(!mounted.current||lease.current)return
      const ws=new WebSocket(new URL(server).origin.replace(/^http/,'ws')+'/wifi');lease.current=ws
      ws.onmessage=e=>{if(!mounted.current)return;const msg=JSON.parse(e.data);if(msg.error)setError(msg.error);else setWifi(msg.origin)}
      ws.onerror=()=>{if(mounted.current)setError('Wi-Fi sharing needs the local match service on this computer.')}
      ws.onclose=()=>{if(lease.current===ws){lease.current=null;if(mounted.current)setWifi('')}}
    }catch(e){if(mounted.current)setError((e as Error).message)}
  }
  const resume = () => {
    if (prior) void act(async () => { await startNativeRoomService(prior.server); return prior })
  }
  const configureNext=()=>{
    const current=active.current,s=current?.get().snapshot
    if(!current||!s||s.authoritativePhase!=='FINISHED')return
    setSport(s.sport);setFormat(s.rulesState.doubles?'doubles':'singles')
    setTargetWins(s.matchConfig.targetWins===3?3:s.matchConfig.targetWins===2?2:1)
    setStrict(s.sport==='pool'&&s.matchConfig.poolCalls!=='black')
    const policy=s.matchConfig.observerPolicy as {access?:string;delaySeconds?:number}|undefined
    setObservers(policy?.access==='private'?policy.delaySeconds?'delayed':'live':'disabled')
    if(isPrivateTable(s.matchConfig.presentation))setTable(s.matchConfig.presentation)
    current.dispose();active.current=null;setRoom(null);setQuickMode(false);setShowJoin(false);setError('')
    history.replaceState(null,'',location.pathname+location.search)
  }
  if (room) return <Lobby room={room} configure={configureNext} leave={room.access.viaFriends?returnToFriends:leave} audio={audio} wifi={wifi} shareWifi={()=>void shareWifi()} wifiError={error} />
  if(friendsOpen)return <main className="private-scene"><section className="private-panel"><Wordmark/><h1>Friends club</h1>
    {friendSeat&&<button className="room-secondary" onClick={()=>void act(async()=>friendSeat)}>Return to your match</button>}
    <Friends desk={friends} wifi={wifi} local={/^(localhost|127[.]0[.]0[.]1)$/.test(location.hostname)||!!window.__ROOKIE_NATIVE_OFFLINE__} shareWifi={()=>void shareWifi()}/>
    {error&&<p role="alert">{error}</p>}<button className="room-back" onClick={()=>{friends.close();if(location.hash.startsWith('#friends='))leave();else setFriendsOpen(false)}}><ArrowLeft/>Back to clubhouse</button>
  </section></main>
  const returning = new URLSearchParams(location.hash.slice(1)).get('table')
  const directInvite=location.hash.startsWith('#room=')&&invite===location.href
  const watchInvite=new URLSearchParams(invite.split('#')[1]??'').has('watch')
  if (returning) {
    const saved = prior?.matchId === returning ? prior : null
    return <main className="private-scene"><section className="private-panel" aria-label="Return to table"
      onKeyDown={e=>menuArrows(e.nativeEvent,e.currentTarget)}>
      <Wordmark/><h1>{saved ? 'Return to your table' : 'Invitation needed'}</h1>
      {saved ? <button className="room-primary" autoFocus disabled={busy} onClick={resume}>
        <Play/>{saved.role === 'spectator' ? 'Resume broadcast' : 'Resume my seat'}</button>
        : <p>Open a player or spectator invitation to join this table.</p>}
      {busy && <p role="status">Reconnecting…</p>}{error && <p role="alert">{error}</p>}
      <button className="room-back" onClick={leave}><ArrowLeft/> Back to clubhouse</button>
    </section></main>
  }
  return (
    <main className="private-scene">
      <section className="private-panel" aria-label="Private matches" onKeyDown={e=>menuArrows(e.nativeEvent,e.currentTarget)}>
        <Wordmark/>
        <h1>{quickMode?'Quick match':showJoin ? directInvite ? watchInvite?'Match broadcast':'Take your seat' : 'Join a table' : 'Invitation table'}</h1>
        {quickMode?<><div className="room-picker" aria-label="Discipline">
          {(['pool','snooker'] as const).map(v=><button key={v} disabled={busy} aria-pressed={v===sport} onClick={()=>setSport(v)}>{v==='pool'?'American 8-ball':'Snooker'}</button>)}
          </div>{!busy&&identityChoice}
          {busy?<><QueueWait waiting={waiting}/>
            <button className="room-secondary" onClick={()=>search.current?.abort()}>Cancel search</button></>:
            <button className="room-primary" onClick={()=>{const controller=new AbortController();search.current=controller;setWaiting(false)
              void act(async()=>{await startNativeRoomService(server)
                return {...await findOpponent(server,sport,sharePlayer?profile.player:undefined,controller.signal,()=>setWaiting(true)),quick:true}
              })}}><Play/> Find opponent</button>}
          {!busy&&<button className="room-secondary" onClick={()=>setQuickMode(false)}>Invitation table</button>}
        </>:showJoin ? (
          <>
            {!directInvite&&<label className="room-field">
              Invitation
              <input
                autoFocus
                type="url"
                value={invite}
                placeholder="Paste an invitation"
                onChange={(e) => setInvite(e.target.value)}
              />
            </label>}
            {invite.includes('&format=doubles') && (
              <fieldset className="room-options"><legend>Team and seat</legend>
                <div className="room-picker seat-options">
                  {([['','Next open seat'],['A2','A2 · Host’s partner'],['B1','B1 · Opposing side'],['B2','B2 · Opposing partner']] as const)
                    .map(([id,name]) => <button key={id} aria-pressed={requestedSeat === id}
                      onClick={() => setRequestedSeat(id)}>{name}</button>)}
                </div>
              </fieldset>
            )}
            {!watchInvite && identityChoice}
            <button
              className="room-primary"
              disabled={!invite || busy}
              onClick={() => void act(() => joinRoom(invite, requestedSeat || undefined, sharePlayer?profile.player:undefined))}
            >
              <Play />
              {watchInvite ? 'Watch table' : 'Join table'}
            </button>
            {!directInvite&&<button
              className="room-secondary"
              onClick={() => {
                setShowJoin(false)
                setError('')
              }}
            >
              Create a new table
            </button>}
          </>
        ) : (
          <>
            <div className="room-picker" aria-label="Discipline">
              {(['pool', 'snooker'] as const).map((v) => (
                <button key={v} autoFocus={v === sport} aria-pressed={v === sport} onClick={() => setSport(v)}>
                  {v === 'pool' ? '8-ball' : 'Snooker'}
                </button>
              ))}
            </div>
            <div className="room-picker" aria-label="Match format">
              {(['singles', 'doubles'] as const).map((v) => (
                <button key={v} aria-pressed={format === v} onClick={() => setFormat(v)}>
                  {v === 'singles' ? 'Singles' : 'Doubles'}
                </button>
              ))}
            </div>
            <fieldset className="room-options"><legend>Match length</legend><div className="room-picker">
              {([1,2,3] as const).map(n=><button key={n} aria-pressed={targetWins===n} onClick={()=>setTargetWins(n)}>{lengthTitle(sport,n)}</button>)}
            </div></fieldset>
            <details className="room-options"><summary>{venues[table.venue].name}</summary><div className="room-picker" aria-label="Venue">
              {venueIds.map(venue=><button key={venue} aria-pressed={venue===table.venue} onClick={()=>setTable({...table,venue})}>{venues[venue].name}</button>)}
            </div></details>
            <fieldset className="room-options"><legend>Spectators</legend>
              <div className="room-picker">
                {([['disabled','Closed'],['live','Private live'],['delayed','Delayed broadcast']] as const)
                  .map(([policy,name]) => <button key={policy} aria-pressed={observers === policy}
                    onClick={() => setObservers(policy)}>{name}</button>)}
              </div>
            </fieldset>
            {sport==='pool'&&<details className="room-options"><summary>Pool rules</summary>
              <label className="room-player-choice"><input type="checkbox" checked={strict} onChange={e=>setStrict(e.target.checked)}/> Tournament calls on every shot</label>
              {strict?'Declare each ball and pocket, or a safety.':'Choose a pocket only for the eight.'}
            </details>}
            {identityChoice}
            <button
              className="room-primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await startNativeRoomService(server)
                  return createRoom(server, sport, format, observers, sharePlayer?profile.player:undefined,strict,{presentation:table,targetWins})
                })
              }
            >
              <Play /> Create table
            </button>
            <button
              className="room-secondary"
              onClick={() => {
                setShowJoin(true)
                setError('')
              }}
            >
              Join with an invitation
            </button>
            <button
              className="room-secondary"
              onClick={() => setConfig(!config)}
              aria-expanded={config}
            >
              Match service
            </button>
            {config && (
              <><label className="room-field">
                Service address
                <input type="url" value={server} onChange={(e) => setServer(e.target.value)} />
              </label></>
            )}
          </>
        )}
        {!showJoin&&(['127.0.0.1','localhost','[::1]'].includes(location.hostname)||location.hostname.endsWith('.localhost'))&&<div className="wifi-share">
          <button className="room-secondary" onClick={()=>void shareWifi()}>{wifi?'Close Wi-Fi table':'Open table on my Wi-Fi'}</button>
          {wifi&&<label className="room-field">Open on the other device<input readOnly value={wifi+'/#quick=1'} onFocus={e=>e.currentTarget.select()}/></label>}
        </div>}
        {!showJoin&&<button className="room-secondary" onClick={()=>setFriendsOpen(true)}>Friends &amp; leaderboard</button>}
        {prior && (!directInvite||((prior.role==='spectator')===watchInvite)) &&
          (!invite || new URLSearchParams(location.hash.slice(1)).get('room') === prior.matchId) && (
            <button
              className="room-secondary"
              disabled={busy}
              onClick={resume}
            >
              {prior.role==='spectator'?'Resume broadcast':'Resume my seat'}
            </button>
          )}
        {busy && <p role="status">Connecting…</p>}
        {error && <p role="alert">{error}</p>}
        <button className="room-back" onClick={leave}>
          <ArrowLeft /> Back to clubhouse
        </button>
      </section>
    </main>
  )
}
