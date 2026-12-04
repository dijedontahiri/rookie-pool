import type {Sport} from './index'
import {isVenue,savedVenue,type VenueId} from './club-room'
import {tableDress,tableFinishes,clothFinishes,type TableDress} from './table-finish'
import {readControls} from './control-preferences'
import {finishes} from '../club/catalog'
import {cueAppearance} from '../club/appearance'

export type Opponent='computer'|'local'|'doubles'
export type MatchSetup={
  sport:Sport; opponent:Opponent; venue:VenueId; difficulty:'club'|'league'|'expert'
  targetWins:1|2|3; rules:'club'|'tournament'; guide:boolean; dress:TableDress; cue:string
}
const key='rookie27-match-setup-v1'
export const sportTitle=(sport:Sport)=>sport==='pool'?'American 8-ball':'Snooker'
export const tableTitle=(sport:Sport)=>sport==='pool'?'9 ft American pool':'12 ft full-size snooker'
export const rulesTitle=(s:Pick<MatchSetup,'sport'|'rules'>)=>s.sport==='snooker'?'15-red snooker':s.rules==='club'?'Club 8-ball':'WPA tournament calls'
export const lengthTitle=(sport:Sport,n:1|2|3)=>n===1?(sport==='pool'?'Single rack':'Single frame'):'First to '+n
export function readMatchSetup():MatchSetup{
  let v:Partial<MatchSetup>={}
  try{v=JSON.parse(localStorage.getItem(key)??'{}')??{}}catch{}
  const d=tableDress()
  return {sport:v.sport==='snooker'?'snooker':'pool',opponent:v.opponent==='local'||v.opponent==='doubles'?v.opponent:'computer',
    venue:isVenue(v.venue)?v.venue:savedVenue(),difficulty:v.difficulty==='expert'||v.difficulty==='club'?v.difficulty:'league',
    targetWins:v.targetWins===2||v.targetWins===3?v.targetWins:1,rules:v.rules==='tournament'?'tournament':'club',
    guide:typeof v.guide==='boolean'?v.guide:readControls().guide,
    dress:{timber:v.dress?.timber&&Object.hasOwn(tableFinishes,v.dress.timber)?v.dress.timber:d.timber,
      cloth:v.dress?.cloth&&Object.hasOwn(clothFinishes,v.dress.cloth)?v.dress.cloth:d.cloth},
    cue:finishes.some(f=>f.id===v.cue)?v.cue!:cueAppearance.get()}
}
export function rememberMatchSetup(value:MatchSetup){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
