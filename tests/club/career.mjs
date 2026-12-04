import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countries, countryName, cups } from '../../packages/club/catalog.ts'
import {
  bracketPairs,
  champion,
  enter,
  equip,
  finished,
  namedPlayer,
  newCareer,
  record,
  resultsFor,
  ticketFor,
  turn,
  withdraw,
} from '../../packages/club/career.ts'

const guest = (n) => namedPlayer('Guest ' + n, ['jp', 'mk', 'gb-eng'][n - 1])
function stroke(career, run, hit) {
  const command = {
    id: run.key + '-' + run.strokes,
    station: turn(run).station,
    hit,
    note: hit ? 'Cleared' : 'Missed',
  }
  const ticket = ticketFor(run)
  record(career, ticket, command, 1000 + run.strokes)
  return { ticket, command }
}
test('All available flags have display names and profile identity is checked', () => {
  assert.equal(new Set(countries).size, countries.length)
  for (const code of countries) assert.ok(countryName(code))
  assert.equal(countryName('gb-eng'), 'England')
  assert.deepEqual(namedPlayer('  Alex\u0000 Vale  ', 'mk'), { name: 'Alex Vale', country: 'mk' })
  assert.throws(() => namedPlayer('   ', 'jp'))
  assert.throws(() => namedPlayer('Alex', 'unknown'))
})
test('A missed solo stroke resumes the same table and each first title pays once', () => {
  const c = newCareer()
  for (const event of cups) {
    const r = enter(c, event.id, 'solo', [], event.id)
    stroke(c, r, false)
    assert.equal(turn(r).station, event.stations[0])
    assert.equal(enter(c, event.id, 'solo', [], 'redundant'), r)
    for (const id of event.stations) {
      assert.equal(turn(r).station, id)
      stroke(c, r, true)
    }
    assert.equal(champion(r), 0)
    assert.equal(c.honours[event.id].bestSolo, 4)
    assert.equal(r.last.credits, event.reward)
    const second = enter(c, event.id, 'solo', [], event.id + '-second')
    for (let i = 0; i < 3; i++) stroke(c, second, true)
    assert.equal(c.honours[event.id].wins, 2)
    assert.equal(c.honours[event.id].bestSolo, 3)
    assert.equal(second.last.credits, 0)
  }
  assert.equal(c.credits, 100 + cups.reduce((n, x) => n + x.reward, 0))
  assert.equal(c.shots, 21)
  assert.equal(c.successes, 18)
})
test('Duplicates, stale turns, changed stations and old competitions cannot count a shot twice', () => {
  const c = newCareer(),
    r = enter(c, 'vardar', 'solo', [], 'first'),
    { ticket, command } = stroke(c, r, true)
  record(c, ticket, command, 20)
  assert.equal(r.strokes, 1)
  assert.throws(() => record(c, ticket, { ...command, id: 'other' }, 50), /already played/)
  assert.throws(
    () => record(c, ticketFor(r), { ...command, id: 'next', station: 'wrong' }, 50),
    /table has changed/,
  )
  stroke(c, r, true)
  stroke(c, r, true)
  enter(c, 'vardar', 'solo', [], 'second')
  assert.throws(() => record(c, ticket, command, 50), /entry changed/)
  assert.equal(c.credits, 260)
})
test('A four-person draw matches the same station, switches opener and carries actual winners through the bracket', () => {
  const c = newCareer(),
    r = enter(c, 'sheffield', 'knockout', [guest(1), guest(2), guest(3)], 'draw')
  const seats = [
      [0, 1, 1, 0, 0, 1],
      [2, 3, 3, 2, 2, 3],
      [1, 3, 3, 1, 1, 3],
    ],
    winners = [1, 3, 3]
  for (let f = 0; f < 3; f++) {
    const enterAgain = enter(c, 'sheffield', 'knockout', [], 'other')
    assert.equal(enterAgain, r)
    for (let i = 0; i < 6; i++) {
      const next = turn(r)
      assert.equal(next.player, seats[f][i])
      assert.equal(next.station, cups[1].stations[Math.floor(i / 2)])
      stroke(c, r, next.player === winners[f])
    }
    assert.equal(r.last.fixtureWinner, winners[f])
  }
  assert.deepEqual(bracketPairs(r), [
    [0, 1],
    [2, 3],
    [1, 3],
  ])
  assert.equal(champion(r), 3)
  assert.deepEqual(r.fixtureScores, [
    [0, 3],
    [0, 3],
    [0, 3],
  ])
  const entry = resultsFor(c, 'sheffield')[0]
  assert.equal(entry.player.name, 'Guest 3')
  assert.equal(entry.seats, 4)
  assert.deepEqual(entry.score, [3, 0])
  assert.equal(entry.opponent.name, 'Guest 1')
  enter(c, 'sheffield', 'knockout', [guest(2)], 'next')
  assert.equal(resultsFor(c, 'sheffield')[0].key, 'draw')
  assert.equal(c.shots, 3)
  assert.equal(c.credits, 100)
  assert.equal(c.honours.sheffield, undefined)
})
test('A tied final always gives both players a sudden-death stroke before settling', () => {
  const c = newCareer(),
    r = enter(c, 'osaka', 'knockout', [guest(1)], 'two')
  for (let i = 0; i < 6; i++) stroke(c, r, true)
  assert.equal(finished(r), false)
  assert.equal(turn(r).stage, 3)
  assert.equal(turn(r).player, 1)
  stroke(c, r, false)
  assert.equal(finished(r), false)
  stroke(c, r, true)
  assert.equal(champion(r), 0)
  assert.equal(c.honours.osaka.bestSolo, null)
  assert.equal(c.credits, 400)
})
test('Invalid brackets and unaffordable finishes leave ownership and credits intact', () => {
  const c = newCareer()
  assert.throws(() => enter(c, 'vardar', 'knockout', [c.player], 'repeat'), /different name/)
  assert.throws(() => enter(c, 'vardar', 'knockout', [], 'empty'), /two or four/)
  assert.throws(() => equip(c, 'nocturne'))
  assert.throws(() => equip(c, 'absent'))
  assert.deepEqual(c.owned, ['house'])
  equip(c, 'meridian')
  equip(c, 'meridian')
  equip(c, 'house')
  equip(c, 'meridian')
  assert.equal(c.credits, 10)
  assert.equal(c.equipped, 'meridian')
  assert.deepEqual(c.owned, ['house', 'meridian'])
})

test('Withdrawing abandons only the matching uncompleted entry and preserves earned titles', () => {
  const c = newCareer(),
    r = enter(c, 'vardar', 'solo', [], 'one')
  for (let i = 0; i < 3; i++) stroke(c, r, true)
  const again = enter(c, 'vardar', 'solo', [], 'two'),
    stale = structuredClone(again)
  stroke(c, again, false)
  assert.throws(() => withdraw(c, stale))
  withdraw(c, again)
  assert.equal(c.runs['vardar/solo'], undefined)
  assert.equal(c.honours.vardar.wins, 1)
  assert.equal(resultsFor(c, 'vardar').length, 1)
  assert.equal(c.credits, 260)
})

test('Championship sets alternate the opener, resolve paired sudden death and resume mid-set',()=>{
  let career=newCareer(),run=enter(career,'vardar','knockout',[guest(1)],'best-of-three',2)
  for(const [set,winner] of [1,0,0].entries()){
    assert.equal(turn(run).player,set%2)
    assert.equal(turn(run).station,cups[0].stations[set])
    for(let i=0;i<6;i++){
      stroke(career,run,set===0||turn(run).player===winner)
      if(set===1&&i===2){
        career=JSON.parse(JSON.stringify(career))
        run=enter(career,'vardar','knockout',[],'resumed')
        assert.deepEqual(run.setCards,[[[3,4]]])
      }
    }
    if(set===0){
      assert.equal(turn(run).stage,3)
      for(let i=0;i<2;i++)stroke(career,run,turn(run).player===winner)
    }
    assert.equal(run.last.setWinner,winner)
    assert.equal(run.last.fixtureWinner,set===2?winner:null)
  }
  assert.deepEqual(run.fixtureScores,[[2,1]])
  const result=resultsFor(career,'vardar')[0]
  assert.deepEqual(result.sets,[[3,4],[3,0],[3,0]])
  assert.equal(result.strokes,20);assert.equal(career.credits,260)
})
test('A four-player championship starts each semifinal and the final with a fresh set score',()=>{
  const career=newCareer(),run=enter(career,'osaka','knockout',[guest(1),guest(2),guest(3)],'bracket',2)
  for(const [i,winner] of [1,2,2].entries()){
    for(let shot=0;shot<12;shot++)stroke(career,run,turn(run).player===winner)
    assert.equal(run.fixtures[i],winner)
    assert.deepEqual(run.fixtureScores[i],winner===2&&i===1?[2,0]:[0,2])
  }
  assert.equal(champion(run),2);assert.equal(resultsFor(career,'osaka')[0].opponent.name,'Guest 1')
  assert.equal(career.credits,100)
})
test('Solo scorecards keep real station attempts and distinguish first, improved and equalled records',()=>{
  const c=newCareer()
  for(const [i,attempts] of [[2,2,1],[1,2,1],[1,2,1]].entries()){
    const run=enter(c,'sheffield','solo',[],'solo-'+i)
    for(const n of attempts){for(let j=1;j<n;j++)stroke(c,run,false);stroke(c,run,true)}
    assert.deepEqual(run.stationStrokes,attempts)
    assert.deepEqual(resultsFor(c,'sheffield')[0].bestSolo,[{previous:null},{previous:5},undefined][i])
  }
  const old=enter(c,'vardar','solo',[],'old');delete old.stationStrokes
  for(let i=0;i<3;i++)stroke(c,old,true)
  assert.equal(old.stationStrokes,undefined);assert.equal(c.honours.vardar.bestSolo,3)
})
