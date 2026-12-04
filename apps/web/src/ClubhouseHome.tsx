import { useState } from 'react'
import { ArrowUpRight, CircleDot, Flag as FlagIcon, Play, Settings2, Target, Users } from 'lucide-react'
import { venues, type VenueId } from '../../../packages/domain/club-room'
import { lengthTitle, type MatchSetup } from '../../../packages/domain/match-setup'
import { Wordmark } from '../../../packages/ui/controls'
import { Flag } from '../../../packages/ui/circuit/Identity'
import { PhoneEntry, TVEntry } from '../../../packages/ui/PhoneCue'

type Props = {
  setup: MatchSetup
  venue: VenueId
  player: { name: string; country: string }
  play(): void
  run(): void
  online(): void
  practice(): void
  profile(): void
  settings(): void
  arm(): void
  move(): void
}

export function ClubhouseHome(props: Props) {
  const [selected, select] = useState(0)
  const { setup, player } = props
  const opponent = setup.opponent === 'computer'
    ? { club: 'Club computer', league: 'League computer', expert: 'Expert computer' }[setup.difficulty]
    : setup.opponent === 'doubles' ? 'Local doubles' : 'Local singles'
  const modes = [
    { id: 'play', label: 'Play', icon: Play, group: 'Match table', title: setup.sport === 'pool' ? ['American', '8-ball'] : ['Full-size', 'snooker'], detail: opponent + ' · ' + lengthTitle(setup.sport, setup.targetWins), action: props.play },
    { id: 'pocket-run', label: 'Pocket Run', icon: CircleDot, group: 'Solo challenge', title: ['Pocket', 'Run'], detail: 'Three called pockets. Two tries at each shot.', action: props.run },
    { id: 'friends', label: 'Online', icon: Users, group: 'Multiplayer', title: ['Invitation', 'table'], detail: 'Meet a friend for singles or doubles.', action: props.online },
    { id: 'training', label: 'Practice', icon: Target, group: 'Practice', title: ['Training', 'ground'], detail: 'Work on cuts, spin and cue-ball position.', action: props.practice },
  ].filter(mode => mode.id !== 'friends' || import.meta.env.MODE !== 'demo')
  const active = modes[selected]

  return <section className="title-screen lobby27 clubhouse-home" aria-label="Clubhouse" data-phone-menu>
    <header className="home-mast">
      <div className="home-lockup"><img src="/club.svg" width="38" height="38" alt=""/><Wordmark/></div>
      <div className="home-devices"><TVEntry onClick={props.arm}/><PhoneEntry onClick={props.arm}/></div>
    </header>
    <div className="home-feature-copy" key={active.id}>
      <p className="home-category">{active.group}</p>
      <h1>{active.title[0]}<br/><em>{active.title[1]}</em></h1>
      <p className="home-format">{active.detail}</p>
    </div>
    <nav className="title-actions lobby-actions home-controls" aria-label="Game modes" data-match-tiles onFocusCapture={props.move}>
      <div className="home-modes">
        {modes.map(({id, label, icon: Icon, action}, index) => <button key={id} type="button"
          autoFocus={index === 0} data-cue-command={id} data-cue-label={label}
          data-selected={selected === index || undefined} onFocus={() => select(index)}
          onPointerEnter={event => { if (event.pointerType !== 'touch') select(index) }} onClick={action}>
          <Icon className="mode-icon" aria-hidden="true"/><span>{label}</span><ArrowUpRight className="mode-arrow" aria-hidden="true"/>
        </button>)}
      </div>
      <div className="home-meta"><span className="home-venue">{venues[props.venue].name}</span>
        <div><button type="button" data-cue-command="profile" data-cue-label="Profile" aria-label="Profile" onClick={props.profile}>
          {player.country === 'club' ? <FlagIcon/> : <Flag code={player.country}/>}<span>{player.name}</span></button>
          <button type="button" data-cue-command="settings" onClick={props.settings}><Settings2/><span>Settings</span></button></div>
      </div>
    </nav>
  </section>
}
