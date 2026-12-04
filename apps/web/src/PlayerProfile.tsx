import {useState,useSyncExternalStore} from 'react'
import {club} from '../../../packages/club/store'
import {namedPlayer} from '../../../packages/club/career'
import {CountryPicker} from '../../../packages/ui/circuit/Identity'
export function PlayerProfile({close}:{close:()=>void}){
  const {player}=useSyncExternalStore(club.subscribe,club.get)
  const [name,setName]=useState(player.name),[country,setCountry]=useState(player.country)
  const [error,fail]=useState(''),[busy,setBusy]=useState(false)
  return <form className="player27" onSubmit={async e=>{
    e.preventDefault();if(busy)return;setBusy(true);fail('')
    try{const person=namedPlayer(name,country);await club.update(profile=>{profile.player=person});close()}
    catch(problem){fail(problem instanceof Error?problem.message:'Your player could not be saved.');setBusy(false)}
  }}>
    <label>Player name<input aria-label="Player name" data-cue-text="player-name" autoComplete="off" maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>
    <CountryPicker value={country} onChange={setCountry}/>
    {error&&<p role="alert">{error}</p>}<button className="start-match" data-cue-command="save-player" type="submit" disabled={busy}>{busy?'Saving…':'Save player'}</button>
  </form>
}
