import type {Ball,Sport} from '../domain/index.ts'
import {colourName,poolTargets,type Declaration,type Match} from '../rules/index.ts'
import type {Seat} from '../rules/model.ts'
import type {CueTable,CueBalls,CueGame,CueRequirement} from './protocol'
export function tableCoordinates(balls:readonly Ball[]):CueBalls{return balls.filter(b=>!b.pocketed).map(b=>[b.id,Math.round(1000*b.x),Math.round(1000*b.y)])}
export function phoneRequirement(issue: string | null): CueRequirement | undefined {
  switch (issue) {
    case 'INVALID_PLACEMENT': return 'place'
    case 'NOMINATION_REQUIRED': return 'colour'
    case 'INVALID_FREE_BALL': return 'free'
    case 'DECLARATION_REQUIRED':
    case 'EIGHT_POCKET_REQUIRED':
    case 'INVALID_CALL': return 'call'
    default: return undefined
  }
}
export function phoneVisit(match:Match,seat:Seat|null,moving:boolean):string {
  if (!seat) return 'Waiting for a seat'
  if (seat===match.active) return moving?'Your shot in play':'Your turn'
  if (match.doubles&&seat[0]===match.side) return moving?'Partner shooting':'Partner’s turn'
  return moving?'Opponent shooting':'Opponent’s turn'
}
export function phoneGame(sport: Sport, match?: Match | null, declaration: Declaration = {}): CueGame {
  if (!match) return {sport, target:'Practice'}
  if (match.winner) return {sport, target:''}
  const region = match.inHand ?? undefined
  if (sport === 'snooker') {
    let target = 'Red'
    if (match.ballOn === 'colour') {
      target = declaration.nomination === undefined ? 'Colour' : colourName(declaration.nomination)
    } else if (typeof match.ballOn === 'number') {
      target = colourName(match.ballOn)
    }
    if (declaration.freeBall !== undefined) {
      const id = declaration.freeBall
      const nominee = id <= 15 ? 'Red ' + id : colourName(id)
      target = nominee + ' as ' + target.toLowerCase()
    } else if (match.freeBall) {
      target += ' · Free ball available'
    }
    return {sport, target, region}
  }
  let target = 'Open table'
  if (match.isBreak) target = 'Break'
  else if (declaration.safety) target = 'Safety'
  else if (declaration.call) {
    const {ball, pocket} = declaration.call
    const pocketName = pocket[0].toUpperCase() + pocket.slice(1).replace('-', ' ')
    target = (ball === 8 ? '8-ball' : 'Ball ' + ball) + ' · ' + pocketName
  } else if (poolTargets(match, declaration.temporaryClaim).includes(8)) {
    target = '8-ball'
  } else {
    const group = match.groups[match.side]
    if (group) target = group[0].toUpperCase() + group.slice(1)
  }
  return {sport, target, region}
}
/** Older installed controllers still expect this data. Current remotes get only the legal target. */
export function phoneTable(sport:Sport,balls:readonly Ball[],match:Match|null|undefined,shots=0,pots=0,guide:CueTable['guide']='off'):CueTable{
  const score=!match?shots+' shots · '+pots+' pots':sport==='snooker'?match.score.A+' – '+match.score.B:
    match.isBreak?'Opening rack':match.removed.filter(id=>id>0&&id!==8).length+' potted'
  return {...phoneGame(sport,match),score,guide,balls:tableCoordinates(balls)}
}
