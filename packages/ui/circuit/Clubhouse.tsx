import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  Coins,
  Crosshair,
  Flag as Pennant,
  Focus,
  Trophy,
  UsersRound,
} from 'lucide-react'
import {
  cups,
  cupById,
  countryName,
  findFinish,
  type Cup,
  type CupId,
} from '../../club/catalog'
import {
  bracketPairs,
  champion,
  enter,
  equip,
  finished,
  fixtureName,
  namedPlayer,
  podium,
  resultsFor,
  setsWon,
  slotOf,
  turn,
  withdraw,
  type Career,
  type Player,
  type Run,
} from '../../club/career'
import { club } from '../../club/store'
import { drillById } from '../../practice/drills'
import { ClubMark,Wordmark } from '../controls'
import { CountryPicker, Flag } from './Identity'
import { TrophyView } from './TrophyView'
import { CueShowroom } from './CueShowroom'
import { TrophyFilm } from './TrophyFilm'
import type { ClubPage } from './use-tour'
import './circuit.css'

type Props = {
  page: ClubPage
  cupId: CupId
  select: (id: CupId) => void
  open: (page: ClubPage) => void
  close: () => void
  play: (run: Run) => void
  sound: () => void
}
export function StageDialog({
  title,
  close,
  children,
  kind = '',
}: {
  title: string
  close: () => void
  children: ReactNode
  kind?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      className={'dialog circuit-ui ' + kind}
      ref={ref}
      data-circuit-remote
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      {children}
    </dialog>
  )
}
function Mast({ title, close, credits }: { title: string; close: () => void; credits?: number }) {
  return (
    <header className="circuit-mast">
      <button
        className="circuit-back"
        data-cue-command="club-back"
        data-cue-label="Back"
        aria-label="Back to clubhouse"
        onClick={close}
      >
        <ArrowLeft />
      </button>
      <span className="circuit-brand">
        <ClubMark /><Wordmark/>
      </span>
      <span className="mast-slash" />
      <span className="mast-page">{title}</span>
      {credits !== undefined && (
        <span className="credit-balance">
          <Coins size={15} />
          {credits} <small>CR</small>
        </span>
      )}
    </header>
  )
}
const sportName = (cup: Cup) => (cup.sport === 'pool' ? 'American 8-ball' : 'Snooker')
const photo = (cup: Cup) => ({ backgroundImage: `url("/circuit/${cup.id}.webp")` })
function Bracket({ run }: { run: Run }) {
  return (
    <div className="cup-bracket">
      {bracketPairs(run).map((pair, i) => (
        <section key={i}>
          <h4>{fixtureName(run, i)}{run.setsToWin?' · Sets':''}</h4>
          {pair.map((player, n) => (
            <div
              key={n}
              className={player != null && run.fixtures[i] === player ? 'bracket-winner' : ''}
            >
              {player === null ? (
                <span>Winner of semifinal {n + 1}</span>
              ) : (
                <>
                  <Flag code={run.players[player].country} />
                  {run.players[player].name}
                  {run.fixtureScores?.[i] && <b>{run.fixtureScores[i][n]}</b>}
                  {run.fixtures[i] === player && <Check size={13} />}
                </>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
function Roster({
  profile,
  onStart,
  busy,
}: {
  profile: Career
  onStart: (g: Player[],setsToWin:1|2) => void
  busy: boolean
}) {
  const [size, setSize] = useState(4),
    [setsToWin,setSetsToWin]=useState<1|2>(1),
    [guests, setGuests] = useState<Player[]>(
      [2, 3, 4].map((n) => ({ name: 'Player ' + n, country: 'club' })),
    )
  const set = (i: number, patch: Partial<Player>) =>
    setGuests((g) => g.map((p, k) => (k === i ? { ...p, ...patch } : p)))
  return (
    <div className="roster">
      <div className="circuit-switch" aria-label="Draw size">
        {[2, 4].map((n) => (
          <button key={n} aria-pressed={n === size} onClick={() => setSize(n)}>
            {n} players
          </button>
        ))}
      </div>
      <div className="circuit-switch" role="group" aria-label="Match length">
        {([1,2] as const).map(n=><button key={n} aria-pressed={n===setsToWin} onClick={()=>setSetsToWin(n)}>
          {n===1?'One set':'Best of three sets'}
        </button>)}
      </div>
      <div className="roster-seat seed">
        <Flag code={profile.player.country} />
        <strong>{profile.player.name}</strong>
        <small>Your player</small>
      </div>
      {guests.slice(0, size - 1).map((guest, i) => (
        <div className="roster-seat" key={i}>
          <label>
            <span>Player {i + 2}</span>
            <input
              maxLength={22}
              aria-label={'Player ' + (i + 2) + ' name'}
              value={guest.name}
              onChange={(e) => set(i, { name: e.target.value })}
            />
          </label>
          <CountryPicker
            label={'Country · Player ' + (i + 2)}
            value={guest.country}
            onChange={(country) => set(i, { country })}
          />
        </div>
      ))}
      <p>
        Both players shoot the same three stations in each set. Ties go to paired sudden death.
        {setsToWin===2&&' The opening player alternates each set. Two sets win the match.'}
      </p>
      <button
        className="tour-primary"
        disabled={busy}
        onClick={() => onStart(guests.slice(0, size - 1),setsToWin)}
      >
        Start knockout <ArrowRight />
      </button>
    </div>
  )
}
export function Clubhouse({ page, cupId, select, open, close, play, sound }: Props) {
  const profile = useSyncExternalStore(club.subscribe, club.get),
    cup = cupById(cupId)
  const [sub, setSub] = useState<'browse' | 'roster' | 'draw' | 'inspect' | 'results' | 'withdraw'>(
      'browse',
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [name, setName] = useState(profile.player.name),
    [nation, setNation] = useState(profile.player.country),
    [saved, setSaved] = useState(false)
  useEffect(() => {
    setName(profile.player.name)
    setNation(profile.player.country)
  }, [profile.player.name, profile.player.country])
  const solo = profile.runs[slotOf(cupId, 'solo')],
    draw = profile.runs[slotOf(cupId, 'knockout')],
    lastTitle = profile.honours[cupId]
  const results = resultsFor(profile, cupId),
    [retiring, setRetiring] = useState<Run | null>(null)
  const retire = (run: Run) => {
    setRetiring(run)
    setSub('withdraw')
    sound()
  }
  const currentSolo = solo && !finished(solo),
    currentDraw = draw && !finished(draw)
  function go(dest: ClubPage) {
    setSub('browse')
    setError('')
    open(dest)
  }
  function back() {
    if (sub !== 'browse') {
      setSub('browse')
      setError('')
      sound()
    } else close()
  }
  function choice(id: CupId) {
    select(id)
    sound()
    setSub('browse')
    setError('')
  }
  async function write(change: (p: Career) => void, after?: (p: Career) => void) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const updated = await club.update(change)
      sound()
      after?.(updated)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save on this device.')
    } finally {
      setBusy(false)
    }
  }
  function start(format: 'solo' | 'knockout', guests: Player[] = [],setsToWin:1|2=1) {
    const key = strokeId()
    void write(
      (c) => {
        enter(c, cupId, format, guests, key,setsToWin)
      },
      (c) => play(c.runs[slotOf(cupId, format)]!),
    )
  }
  const header =
    page === 'tour'
      ? 'Cup Tour'
      : page === 'player'
        ? 'My player'
        : page === 'shop'
          ? 'Cue shop'
          : 'Trophy cabinet'
  return (
    <StageDialog title={header} close={back} kind={'club-' + page}>
      <div
        className={'circuit-stage ' + (sub === 'inspect' ? 'inspecting' : '')}
        style={{ '--cup-accent': cup.accent } as CSSProperties}
      >
        <Mast
          title={sub === 'inspect' ? 'Trophy inspection' : header}
          close={back}
          credits={profile.credits}
        />
        {sub === 'inspect' ? (
          <>
            <TrophyView cup={cup} />
            <div className="inspect-caption">
              <Flag code={cup.country} />
              <h2>{cup.name}</h2>
              <span>{lastTitle ? 'In your cabinet' : 'Cup Tour collection'}</span>
            </div>
          </>
        ) : page === 'tour' ? (
          <>
            <TrophyFilm key={cup.id} cup={cup} moving={sub === 'browse'} />
            <div
              className={'tour-copy ' + (sub === 'roster' ? 'setup-copy' : '')}
              key={cup.id + sub}
            >
              <div className="host-line">
                <Flag code={cup.country} />
                {cup.city} <i /> {countryName(cup.country)}
              </div>
              <h1>{cup.name}</h1>
              {sub === 'results' ? (
                <>
                  <h2>Roll of honour</h2>
                  <ol className="cup-history">
                    {results.map((item) => (
                      <li key={item.key}>
                        <Flag code={item.player.country} />
                        <div>
                          <b>{item.player.name}</b>
                          <small>
                            {item.format === 'solo'
                              ? 'Solo cup · ' + item.strokes + ' strokes'
                              : item.seats +
                                '-player knockout' +
                                (item.score ? ' · Final ' + item.score.join(' – ')+(item.sets?' sets':'') : '')}
                            {item.bestSolo&&(item.bestSolo.previous===null?' · First finish':' · Personal best')}
                          </small>
                        </div>
                        {item.at && (
                          <time dateTime={new Date(item.at).toISOString()}>
                            {new Date(item.at).toLocaleDateString(undefined, {
                              day: 'numeric',
                              month: 'short',
                            })}
                          </time>
                        )}
                      </li>
                    ))}
                  </ol>
                </>
              ) : sub === 'withdraw' && retiring ? (
                <>
                  <h2>Withdraw from this {retiring.format === 'solo' ? 'solo cup' : 'draw'}?</h2>
                  <p className="result-description">
                    The current entry will end. You can start again from the first station.
                  </p>
                  <div className="tour-action-row withdrawal">
                    <button className="tour-primary" onClick={() => setSub('browse')}>
                      Keep entry
                    </button>
                    <button
                      className="tour-secondary"
                      disabled={busy}
                      onClick={() =>
                        void write(
                          (c) => withdraw(c, retiring),
                          () => setSub('browse'),
                        )
                      }
                    >
                      Withdraw entry
                    </button>
                  </div>
                </>
              ) : sub === 'roster' ? (
                <>
                  <h2>Local knockout</h2>
                  <Roster profile={profile} onStart={(g,sets) => start('knockout', g,sets)} busy={busy} />
                </>
              ) : sub === 'draw' && draw ? (
                <>
                  <h2>Knockout draw</h2>
                  <Bracket run={draw} />
                  <button
                    className="tour-primary"
                    disabled={busy}
                    onClick={() => (currentDraw ? play(draw) : setSub('roster'))}
                  >
                    {currentDraw ? 'Resume knockout' : 'New knockout'} <ArrowRight />
                  </button>
                  {currentDraw && (
                    <button className="withdraw-link" onClick={() => retire(draw)}>
                      Withdraw draw
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p className="tour-discipline">
                    {sportName(cup)} <i /> Three stations
                  </p>
                  <ol className="station-list">
                    {cup.stations.map((id, i) => (
                      <li key={id}>
                        <span className={currentSolo && i < solo.cleared ? 'done' : ''}>
                          {currentSolo && i < solo.cleared ? (
                            <Check size={12} />
                          ) : (
                            String(i + 1).padStart(2, '0')
                          )}
                        </span>
                        {drillById(id)!.name}
                      </li>
                    ))}
                  </ol>
                  <div className="tour-action-row">
                    <button
                      className="tour-primary"
                      data-cue-command="enter-solo-cup"
                      disabled={busy}
                      onClick={() => start('solo')}
                    >
                      {currentSolo
                        ? 'Resume solo cup'
                        : lastTitle
                          ? 'Play solo cup again'
                          : 'Enter solo cup'}
                      <ArrowRight />
                    </button>
                    <button
                      className="tour-secondary"
                      onClick={() => {
                        setSub(draw ? 'draw' : 'roster')
                        sound()
                      }}
                    >
                      <UsersRound size={17} />
                      {currentDraw ? 'Knockout draw' : 'Local knockout'}
                    </button>
                  </div>
                  <div className="cup-prize">
                    <Trophy size={15} />
                    {lastTitle
                      ? 'In your trophy cabinet'
                      : cup.reward + ' club credits for your first title'}
                  </div>
                  {currentSolo && (
                    <button className="withdraw-link" onClick={() => retire(solo)}>
                      Withdraw solo entry
                    </button>
                  )}
                </>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
            {sub === 'browse' && (
              <>
                <button
                  className="inspect-action"
                  onClick={() => {
                    setSub('inspect')
                    sound()
                  }}
                >
                  <Focus size={17} /> Inspect trophy
                </button>
                <footer className="event-footer">
                  <div className="event-strip" aria-label="Tour events">
                    {cups.map((c) => (
                      <button
                        key={c.id}
                        data-cue-command={'cup-' + c.id}
                        data-cue-label={c.name}
                        aria-pressed={c.id === cupId}
                        onClick={() => choice(c.id)}
                      >
                        <Flag code={c.country} />
                        <span>
                          <small>{sportName(c)}</small>
                          <strong>{c.name}</strong>
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="event-links">
                    {results.length > 0 && (
                      <button
                        className="cabinet-link"
                        onClick={() => {
                          setSub('results')
                          sound()
                        }}
                      >
                        <Clock3 size={15} /> Results
                      </button>
                    )}
                    <button className="cabinet-link" onClick={() => go('cabinet')}>
                      <Trophy size={16} /> Trophy cabinet
                    </button>
                  </div>
                </footer>
              </>
            )}
          </>
        ) : page === 'shop' ? (
          <CueShowroom profile={profile} busy={busy} error={error} sound={sound} buy={id=>void write(c=>equip(c,id))}/>
        ) : page === 'player' ? (
          <div className="player-layout">
            <section className="player-pass">
              <div className="pass-top">
                <ClubMark />
                <span>ROOKIE Club</span>
              </div>
              <div className="pass-number" aria-hidden="true">
                {profile.player.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((s) => Array.from(s)[0])
                  .join('')
                  .toUpperCase()}
              </div>
              <div className="pass-name">
                <Flag code={profile.player.country} />
                <h2>{profile.player.name}</h2>
                <p>{countryName(profile.player.country)}</p>
              </div>
              <div className="pass-stats">
                <span>
                  <b>{Object.values(profile.honours).reduce((s, h) => s + (h?.wins ?? 0), 0)}</b>
                  Titles
                </span>
                <span>
                  <b>{profile.shots}</b>Cup shots
                </span>
                <span>
                  <b>{profile.successes}</b>Successful shots
                </span>
              </div>
            </section>
            <section className="player-edit">
              <h1>My player</h1>
              <p className="profile-save-location">
                Player and cup results are saved on this device.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void write(
                    (c) => {
                      c.player = namedPlayer(name, nation)
                    },
                    () => setSaved(true),
                  )
                }}
              >
                <label className="player-field">
                  <span>Display name</span>
                  <input
                    value={name}
                    maxLength={22}
                    onChange={(e) => {
                      setName(e.target.value)
                      setSaved(false)
                    }}
                  />
                </label>
                <CountryPicker
                  value={nation}
                  onChange={(value) => {
                    setNation(value)
                    setSaved(false)
                  }}
                />
                <button type="submit" className="tour-primary" disabled={busy}>
                  {saved ? 'Player saved' : 'Save player'} {saved ? <Check /> : <ArrowRight />}
                </button>
              </form>
              {error && <p role="alert">{error}</p>}
              <div className="profile-links">
                <button onClick={() => go('cabinet')}>
                  <Trophy />
                  Trophy cabinet
                  <ChevronRight />
                </button>
                <button onClick={() => go('shop')}>
                  <Crosshair />
                  Cue shop <small>{findFinish(profile.equipped).name}</small>
                  <ChevronRight />
                </button>
              </div>
            </section>
          </div>
        ) : (
          <div className="cabinet-body">
            <div className="cabinet-heading">
              <div className="host-line">ROOKIE Club</div>
              <h1>Trophy cabinet</h1>
              <p>
                {Object.keys(profile.honours).length} of {cups.length} cups collected
              </p>
            </div>
            <div className="trophy-shelf">
              {cups.map((c) => (
                <button
                  key={c.id}
                  className={'cabinet-item ' + (profile.honours[c.id] ? 'collected' : '')}
                  onClick={() => {
                    select(c.id)
                    setSub('inspect')
                    sound()
                  }}
                >
                  <img src={'/circuit/' + c.id + '.webp'} alt="" />
                  <div>
                    <Flag code={c.country} />
                    <h2>{c.name}</h2>
                    <span>
                      {profile.honours[c.id]
                        ? 'Won by ' + profile.honours[c.id]!.player.name
                        : 'Available on tour'}
                    </span>
                    {profile.honours[c.id]?.bestSolo && (
                      <small>Best solo · {profile.honours[c.id]!.bestSolo} strokes</small>
                    )}
                  </div>
                </button>
              ))}
            </div>
            <button className="tour-secondary" onClick={() => go('tour')}>
              Enter Cup Tour <ArrowRight />
            </button>
          </div>
        )}
      </div>
    </StageDialog>
  )
}
export function CupHUD({ run }: { run: Run }) {
  const cup = cupById(run.cup),
    next = turn(run),
    p = run.players[next.player],
    duel = run.format === 'knockout',
    cards=run.setCards?.[run.fixtures.length]??[],
    sets=setsWon(cards)
  return (
    <section className="cup-score" aria-label="Cup scoreboard">
      <div className="cup-score-title">
        <Trophy size={14} />
        {cup.name}
        <span>{duel ? next.fixture+(run.setsToWin?' · Set '+(cards.length+1):'') : 'Solo cup'}</span>
      </div>
      <div className="cup-striker">
        <Flag code={p.country} />
        <b>{p.name}</b>
        <small>{next.stage < 3 ? 'Station ' + (next.stage + 1) + '/3' : 'Sudden death'}</small>
      </div>
      {duel && (
        <div className="cup-score-pair">
          {(bracketPairs(run)[run.fixtures.length] as number[]).map((id, i) => (
            <span key={i}>
              {run.players[id].name} <b>{next.score[i]}</b>{run.setsToWin&&<small>{sets[i]} {sets[i]===1?'set':'sets'}</small>}
            </span>
          ))}
        </div>
      )}
    </section>
  )
}
export function CupResult({
  run,
  play,
  leave,
}: {
  run: Run
  play: (r: Run) => void
  leave: (p: ClubPage) => void
}) {
  const cup = cupById(run.cup),
    r = run.last!,
    winner = champion(run),
    p = run.players[winner ?? r.player],
    done = winner !== null
  const award = done ? podium(run) : null
  const next = done ? null : turn(run)
  const [inspecting, setInspecting] = useState(false)
  if (inspecting)
    return (
      <StageDialog title="Trophy inspection" close={() => setInspecting(false)}>
        <div className="circuit-stage">
          <TrophyView cup={cup} />
          <Mast title="Trophy inspection" close={() => setInspecting(false)} />
          <div className="inspect-caption">
            <Flag code={p.country} />
            <h2>{cup.name}</h2>
            <span>Won by {p.name}</span>
          </div>
        </div>
      </StageDialog>
    )
  return (
    <StageDialog
      title={done ? 'Cup awarded' : 'Cup result'}
      close={() => leave('tour')}
      kind={'cup-result ' + (done ? 'ceremony' : '')}
    >
      <div className="circuit-stage" style={{ '--cup-accent': cup.accent } as CSSProperties}>
        {done ? (
          <TrophyFilm cup={cup} kind="award-film" />
        ) : (
          <div className="tour-photo result-photo" style={photo(cup)} />
        )}
        <Mast title={cup.name} close={() => leave('tour')} />
        {done && (
          <button className="inspect-action award-inspect" onClick={() => setInspecting(true)}>
            <Focus size={17} /> Inspect trophy
          </button>
        )}
        <div className="tour-copy result-copy">
          <div className="host-line">
            {done ? <Trophy size={18} /> : <Pennant size={18} />}{' '}
            {done
              ? 'Cup champion'
              : run.format === 'solo'
                ? 'Station result'
                : 'Knockout scorecard'}
          </div>
          <h1>
            {done
              ? p.name
              : r.fixtureWinner !== null
                ? run.players[r.fixtureWinner].name + ' advances'
                : r.setWinner!==undefined ? run.players[r.setWinner].name+' wins the set'
                : r.hit
                  ? 'Station cleared'
                  : 'Station missed'}
          </h1>
          <div className="winner-identity">
            <Flag code={p.country} />
            {done ? countryName(p.country) : p.name}
          </div>
          <p className="result-description">
            {done
              ? cup.name +
                ' · ' +
                (run.format === 'solo'
                  ? run.strokes + ' strokes'
                  : 'Local knockout' +
                    (award?.score
                      ? ' · ' + award.score.join(' – ') + (award.sets?' sets':'') + ' vs ' + award.opponent?.name
                      : ''))
              : r.note}
          </p>
          {done&&(run.stationStrokes||award?.sets)&&<ol className="award-card" aria-label={award?.sets?'Final set scores':'Strokes by station'}>
            {(award?.sets??run.stationStrokes??[]).map((value,i)=><li key={i} style={{'--order':i} as CSSProperties}>
              <small>{typeof value==='number'?drillById(cup.stations[i])!.name:'Set '+(i+1)}</small>
              <b>{typeof value==='number'?value:value.join(' – ')}</b>
            </li>)}
          </ol>}
          {done&&r.bestSolo&&<p className="personal-best">{r.bestSolo.previous===null?'First solo finish':
            'New personal best · '+(r.bestSolo.previous-run.strokes)+' '+(r.bestSolo.previous-run.strokes===1?'stroke':'strokes')+' better'}</p>}
          {r.credits > 0 && (
            <p className="award-credit">
              <Coins size={16} /> +{r.credits} club credits
            </p>
          )}
          {next && (
            <p className="next-station">
              Up next{' '}
              <strong>
                {run.setsToWin?'Set '+((run.setCards?.[run.fixtures.length]?.length??0)+1)+' · ':''}
                {run.format === 'knockout' ? run.players[next.player].name + ' · ' : ''}
                {drillById(next.station)!.name}
              </strong>
            </p>
          )}
          <div className="tour-action-row">
            <button
              className="tour-primary"
              data-cue-command="cup-advance"
              onClick={() => (done ? leave(winner === 0 ? 'cabinet' : 'tour') : play(run))}
            >
              {done
                ? winner === 0
                  ? 'View trophy cabinet'
                  : 'Return to tour'
                : run.format === 'solo'
                  ? !r.hit
                    ? 'Retry station'
                    : 'Next station'
                  : 'Hand over cue'}{' '}
              <ArrowRight />
            </button>
            {done && (
              <button className="tour-secondary" onClick={() => leave('shop')}>
                Cue shop <ChevronRight />
              </button>
            )}
          </div>
        </div>
      </div>
    </StageDialog>
  )
}
import {strokeId} from '../../domain/identifiers'
