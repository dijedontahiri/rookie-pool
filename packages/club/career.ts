import { cupById, findFinish, validCountry, type CupId } from './catalog.ts'

export type Player = { name: string; country: string }
export function localScorePlayers(player:Player,computer=false) {
  if(computer)return {A1:{...player,name:player.name==='Player One'?'You':player.name},B1:{name:'Computer',country:'club'}}
  return player.name==='Player One'&&player.country==='club'?undefined:{A1:{...player}}
}
export type Format = 'solo' | 'knockout'
export type Slot = `${CupId}/${Format}`
export type Run = {
  key: string
  cup: CupId
  format: Format
  players: Player[]
  strokes: number
  cleared: number
  stationStrokes?: [number,number,number]
  fixtures: number[]
  fixtureScores?: ([number, number] | null)[]
  setsToWin?: 2
  setCards?: [number,number][][]
  turns: boolean[]
  last: StrokeResult | null
}
export type StrokeResult = {
  id: string
  player: number
  hit: boolean
  station: string
  note: string
  fixtureWinner: number | null
  setWinner?: number
  bestSolo?: { previous: number | null }
  credits: number
}
export type Honour = { wins: number; bestSolo: number | null; player: Player; earned: number }
export type Podium = {
  key: string
  player: Player
  format: Format
  seats: number
  strokes: number
  at: number | null
  score: [number, number] | null
  sets?: [number,number][]
  bestSolo?: { previous: number | null }
  opponent?: Player
}
export type Career = {
  schema: 1
  revision: number
  lastCup?: CupId
  player: Player
  credits: number
  owned: string[]
  equipped: string
  shots: number
  successes: number
  history?: Partial<Record<CupId, Podium[]>>
  honours: Partial<Record<CupId, Honour>>
  runs: Partial<Record<Slot, Run>>
}
export const slotOf = (cup: CupId, format: Format): Slot => `${cup}/${format}`
export const newCareer = (): Career => ({
  schema: 1,
  revision: 0,
  player: { name: 'Player One', country: 'club' },
  credits: 100,
  owned: ['house'],
  equipped: 'house',
  shots: 0,
  successes: 0,
  honours: {},
  runs: {},
})
export function namedPlayer(name: string, country: string): Player {
  const clean = Array.from(
    name
      .normalize('NFKC')
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim(),
  )
    .slice(0, 22)
    .join('')
  if (!clean) throw Error('Enter a player name.')
  if (!validCountry(country)) throw Error('Choose a country from the list.')
  return { name: clean, country }
}
export const finished = (run: Run) =>
  run.format === 'solo' ? run.cleared === 3 : run.fixtures.length === run.players.length - 1
export const champion = (run: Run) =>
  finished(run) ? (run.format === 'solo' ? 0 : run.fixtures.at(-1)!) : null
export function bracketPairs(run: Run): (number | null)[][] {
  return run.players.length === 4
    ? [
        [0, 1],
        [2, 3],
        [run.fixtures[0] ?? null, run.fixtures[1] ?? null],
      ]
    : [[0, 1]]
}
export function fixtureName(run: Run, index = run.fixtures.length) {
  return run.players.length === 2 || index === 2
    ? 'Final'
    : index === 0
      ? 'First semifinal'
      : 'Second semifinal'
}
export function scores(turns: readonly boolean[],opener=0) {
  const score: [number, number] = [0, 0]
  turns.forEach((hit, index) => {
    if (hit) score[(opener+Math.floor(index/2)+index%2)%2]++
  })
  return score
}
export function setsWon(cards:readonly [number,number][]) {
  const sets:[number,number]=[0,0]
  for(const [a,b] of cards)sets[a>b?0:1]++
  return sets
}
export function turn(run: Run) {
  if (finished(run)) throw Error('This cup has finished.')
  const cup = cupById(run.cup)
  if (run.format === 'solo')
    return {
      player: 0,
      other: null,
      station: cup.stations[run.cleared],
      stage: run.cleared,
      fixture: 'Solo circuit',
      score: [0, 0] as [number, number],
    }
  const duel = bracketPairs(run)[run.fixtures.length] as [number, number]
  const completedSets=run.setCards?.[run.fixtures.length]?.length??0
  const stage = Math.floor(run.turns.length / 2),
    side = (completedSets+stage+run.turns.length%2)%2
  return {
    player: duel[side],
    other: duel[1 - side],
    station: cup.stations[(stage+completedSets) % 3],
    stage,
    fixture: fixtureName(run),
    score: scores(run.turns,completedSets%2),
  }
}
export function podium(run: Run, at: number | null = null): Podium {
  const id = champion(run)
  if (id === null) throw Error('The final is still in progress.')
  const pair = run.format === 'knockout' ? bracketPairs(run).at(-1) : null
  const opponent = pair?.find((seat) => seat !== null && seat !== id)
  const finalScore = run.fixtureScores?.at(-1)
  const side = pair?.[0] === id ? 0 : 1
  return {
    key: run.key,
    player: { ...run.players[id] },
    format: run.format,
    seats: run.players.length,
    strokes: run.strokes,
    at,
    score: finalScore ? [finalScore[side], finalScore[1 - side]] : null,
    ...(run.setsToWin&&run.setCards?{sets:run.setCards.at(-1)!.map((p):[number,number]=>[p[side],p[1-side]])}:{}),
    ...(run.last?.bestSolo?{bestSolo:run.last.bestSolo}:{}),
    ...(opponent != null ? { opponent: { ...run.players[opponent] } } : {}),
  }
}
function remember(career: Career, run: Run, at: number | null) {
  const history = (career.history ??= {}),
    previous = history[run.cup] ?? []
  if (!previous.some((p) => p.key === run.key))
    history[run.cup] = [podium(run, at), ...previous].slice(0, 16)
}
export function resultsFor(career: Career, cup: CupId) {
  const entries = [...(career.history?.[cup] ?? [])]
  for (const format of ['solo', 'knockout'] as const) {
    const r = career.runs[slotOf(cup, format)]
    if (r && finished(r) && !entries.some((p) => p.key === r.key)) entries.push(podium(r, null))
  }
  return entries
}
export function withdraw(career: Career, run: Run) {
  const slot = slotOf(run.cup, run.format),
    current = career.runs[slot]
  if (!current || finished(current) || current.key !== run.key || current.strokes !== run.strokes)
    throw Error('This entry has changed. Reopen the Cup Tour.')
  delete career.runs[slot]
}
export function enter(career: Career, cup: CupId, format: Format, guests: Player[], key: string,setsToWin:1|2=1) {
  const slot = slotOf(cup, format),
    prior = career.runs[slot]
  if (prior && !finished(prior)) {
    career.lastCup = cup
    return prior
  }
  if (prior) remember(career, prior, null)
  if (format === 'knockout' && ![1, 3].includes(guests.length))
    throw Error('Enter two or four local players.')
  const players = [career.player, ...(format === 'knockout' ? guests : [])].map((p) =>
    namedPlayer(p.name, p.country),
  )
  if (new Set(players.map((p) => p.name.toLocaleLowerCase('en'))).size !== players.length)
    throw Error('Use a different name for each player.')
  const run: Run = {
    key,
    cup,
    format,
    players,
    strokes: 0,
    cleared: 0,
    ...(format==='solo'?{stationStrokes:[0,0,0] as [number,number,number]}:{}),
    fixtures: [],
    fixtureScores: [],
    ...(format==='knockout'&&setsToWin===2?{setsToWin,setCards:[]}:{}),
    turns: [],
    last: null,
  }
  career.lastCup = cup
  career.runs[slot] = run
  return run
}
export type Ticket = { slot: Slot; key: string; strokes: number }
export const ticketFor = (run: Run): Ticket => ({
  slot: slotOf(run.cup, run.format),
  key: run.key,
  strokes: run.strokes,
})
/** Apply one independently settled live stroke inside the career store's read/write transaction. */
export function record(
  career: Career,
  ticket: Ticket,
  shot: { id: string; station: string; hit: boolean; note: string },
  now: number,
) {
  const run = career.runs[ticket.slot]
  if (!run || run.key !== ticket.key) throw Error('Cup entry changed. Reopen the tour.')
  if (run.last?.id === shot.id) return
  if (finished(run) || run.strokes !== ticket.strokes)
    throw Error('This turn was already played. Resume the cup from the tour.')
  const next = turn(run)
  if (next.station !== shot.station)
    throw Error('The table has changed. Resume this cup from the tour.')
  const result: StrokeResult = { ...shot, player: next.player, fixtureWinner: null, credits: 0 }
  run.last = result
  run.strokes++
  if (next.player === 0) {
    career.shots++
    if (shot.hit) career.successes++
  }
  if (run.format === 'solo') {
    if(run.stationStrokes)run.stationStrokes[run.cleared]++
    if (shot.hit) run.cleared++
  } else {
    run.turns.push(shot.hit)
    if (run.turns.length >= 6 && run.turns.length % 2 === 0) {
      const fixture=run.fixtures.length
      const cards=run.setCards?.[fixture]??[]
      const [left,right]=scores(run.turns,cards.length%2)
      if (left !== right) {
        const side=left>right?0:1
        const winner=bracketPairs(run)[fixture][side]!
        run.turns = []
        let margin:[number,number]=[left,right]
        if(run.setsToWin){
          cards.push(margin)
          ;(run.setCards??=[])[fixture]=cards
          result.setWinner=winner
          margin=setsWon(cards)
          if(margin[side]<run.setsToWin)return
        }
        result.fixtureWinner=winner
        ;(run.fixtureScores??=Array(fixture).fill(null)).push(margin)
        run.fixtures.push(winner)
      }
    }
  }
  const winner = champion(run)
  if (winner === null) return
  const previous = career.honours[run.cup]
  if(run.format==='solo'&&run.strokes<(previous?.bestSolo??Infinity))
    result.bestSolo={previous:previous?.bestSolo??null}
  remember(career, run, now)
  if (winner !== 0) return
  result.credits = previous ? 0 : cupById(run.cup).reward
  career.credits += result.credits
  career.honours[run.cup] = {
    wins: (previous?.wins ?? 0) + 1,
    bestSolo:
      run.format === 'solo'
        ? Math.min(previous?.bestSolo ?? Infinity, run.strokes)
        : (previous?.bestSolo ?? null),
    player: { ...run.players[0] },
    earned: previous?.earned ?? now,
  }
}
export function equip(career: Career, id: string) {
  const finish = findFinish(id)
  if (finish.id !== id) throw Error('Choose a cue from the collection.')
  if (!career.owned.includes(id)) {
    if (career.credits < finish.price) throw Error('Earn more club credits in the Cup Tour.')
    career.credits -= finish.price
    career.owned.push(id)
  }
  career.equipped = id
}
