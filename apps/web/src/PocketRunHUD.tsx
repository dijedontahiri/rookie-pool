import { Check, Minus } from 'lucide-react'
import { runFinished, runPoints, runStations, type PocketRun } from '../../../packages/practice/pocket-run'

export function PocketRunHUD({run,best,guide,leave}:{run:PocketRun;best?:number;guide:boolean;leave:()=>void}){
  const {station,attempt,scores,feedback}=run
  const shot=runStations[station],finished=runFinished(run)
  const pocket=shot.pocket.startsWith('side')?'middle':'corner'
  return <section className="run-board" aria-label="Pocket Run score" aria-live="polite">
    <header><span>Pocket Run</span><b>{runPoints(run)} <small>/ 6</small></b></header>
    <ol aria-label="Shot scores">{runStations.map((item,i)=><li key={item.name}
      data-active={i===station&&!finished||undefined} data-scored={scores[i]!==undefined||undefined}
      aria-label={item.name+', '+(scores[i]===undefined?'unplayed':scores[i]+' points')}>
      {scores[i]===undefined?i+1:scores[i]===0?<Minus/>:<><Check/>{scores[i]}</>}
    </li>)}</ol>
    <h2>{finished?'Run complete':shot.name}</h2>
    <p>{finished?(best===undefined?'All three shots played.':'Personal best '+best+' / 6')
      :feedback||'Pot the '+shot.number+' in the marked '+pocket+' pocket.'}</p>
    {!finished&&!feedback&&<small>{attempt===1?'First try · 2 points':'Last try · 1 point'}</small>}
    {!finished&&!feedback&&guide&&run.previousLine&&<small className="last-cut-key">Dashed line shows your last cut.</small>}
    {finished&&<><small>{feedback}</small><button type="button" data-cue-command="finish-run" onClick={leave}>Clubhouse</button></>}
  </section>
}
