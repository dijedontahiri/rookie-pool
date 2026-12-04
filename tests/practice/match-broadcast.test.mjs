import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snookerOutlook } from '../../packages/rules/snooker-outlook.ts'
import { initialMatch, settleFacts, nextFrame, decideMatch } from '../../packages/rules/index.ts'
import {
  advanceBroadcast,
  broadcastRecord,
  displayedWins,
  frameInSeries,
  matchReels,
  pointsAvailable,
  snookerResult,
  startBroadcastSeries,
} from '../../packages/domain/match-broadcast.ts'

function play(match, first, pots, record, declaration = {}) {
  const facts = {
    first,
    pots: pots.map((ball) => ({ ball })),
    offTable: [],
    distinctObjectRails: [],
    railAfterContact: true,
  }
  const next = settleFacts(match, facts, declaration)
  return [next, advanceBroadcast(match, next, record, declaration, 'stroke')]
}
test('team stroke counts survive break decisions, stay immutable and reset at an agreed rematch', () => {
  const start = initialMatch('pool',true)
  const first = startBroadcastSeries(start)
  const [short, shortRecord] = play(start, [], [], first)
  assert.deepEqual(shortRecord.stats,{sport:'pool',shots:{A:1,B:0},fouls:{A:0,B:0}})
  assert.deepEqual(first.stats.shots,{A:0,B:0})
  const rerack = decideMatch(short,'RERACK_SELF_BREAK')
  const choice = advanceBroadcast(short,rerack,shortRecord)
  assert.deepEqual(choice.stats,shortRecord.stats)
  const [scratch, scratched] = play(rerack,[],[0],choice)
  assert.equal(scratch.foul,true)
  assert.deepEqual(scratched.stats,{sport:'pool',shots:{A:1,B:1},fouls:{A:0,B:1}})
  const conceded = {...scratch,winner:'A',reasons:['CONCEDED']}
  const ended = advanceBroadcast(scratch,conceded,scratched)
  assert.deepEqual(ended.stats,scratched.stats)
  const next = nextFrame(conceded)
  const continued = advanceBroadcast(conceded,next,ended)
  assert.equal(frameInSeries(next,continued),2)
  assert.deepEqual(continued.stats,ended.stats)
  const rematch = startBroadcastSeries(next,continued)
  assert.equal(frameInSeries(next,rematch),1)
  assert.deepEqual(displayedWins(next,rematch),{A:0,B:0})
  assert.deepEqual(rematch.stats,first.stats)
  assert.equal(broadcastRecord(start,{...first,stats:{...first.stats,fouls:{A:1,B:0}}}).stats,undefined)
  assert.equal(advanceBroadcast(start,short,broadcastRecord(start),{},'stroke').stats,undefined)
})

test('match points include earlier frames and foul awards while the high break uses only scored visits', () => {
  const start = initialMatch('snooker')
  const [red,r1] = play(start,[1],[1],startBroadcastSeries(start))
  const [black,r2] = play(red,[21],[21],r1,{nomination:21})
  const firstEnd = {...black,winner:'A',reasons:['CONCEDED']}
  const frame2 = nextFrame(firstEnd)
  const current = advanceBroadcast(firstEnd,frame2,advanceBroadcast(black,firstEnd,r2))
  const [foul,r3] = play(frame2,[],[],current)
  assert.equal(foul.side,'A')
  assert.deepEqual(foul.score,{A:4,B:0})
  assert.deepEqual(snookerResult(foul,r3,false),{points:{A:4,B:0},highs:{A:0,B:0}})
  assert.deepEqual(snookerResult(foul,r3,true),{points:{A:12,B:0},highs:{A:8,B:0}})
  const otherEnd = {...foul,winner:'B',reasons:['CONCEDED']}
  const fresh = nextFrame(otherEnd)
  const reset = startBroadcastSeries(fresh,advanceBroadcast(otherEnd,fresh,r3))
  assert.deepEqual(snookerResult(fresh,reset,true),{points:{A:0,B:0},highs:{A:0,B:0}})
  assert.equal(frameInSeries(fresh,reset),1)
  const legacy = broadcastRecord(foul)
  assert.equal(legacy.stats,undefined)
  assert.deepEqual(snookerResult(foul,legacy,true).points,foul.score)
})

test('a fresh race in a legacy room starts at rack one even if earlier winners were never stored', () => {
  const old = { ...initialMatch('pool'), frame:6, winner:'B' }
  const reopened = nextFrame(old)
  const inherited = advanceBroadcast(old,reopened)
  assert.equal(displayedWins(reopened,inherited),null)
  const fresh = startBroadcastSeries(reopened,inherited)
  assert.equal(frameInSeries(reopened,fresh),1)
  assert.deepEqual(displayedWins(reopened,fresh),{A:0,B:0})
  const won = {...reopened,winner:'B'}
  const next = nextFrame(won)
  const continued = advanceBroadcast(won,next,fresh)
  assert.equal(continued.wins,null)
  assert.equal(frameInSeries(next,continued),2)
  assert.deepEqual(displayedWins(next,continued),{A:0,B:1})
  assert.equal(broadcastRecord(next,{...continued,seriesTally:{firstFrame:8,wins:{A:9,B:9}}}).seriesTally,undefined)
})
test('all 36 accepted strokes in a 147 account for individual balls, points left and one frame win', () => {
  let match = initialMatch('snooker'),
    record = broadcastRecord(match)
  assert.equal(pointsAvailable(match), 147)
  for (let red = 1; red <= 15; red++) {
    ;[match, record] = play(match, [red], [red], record)
    assert.equal(pointsAvailable(match), 147 - match.breakPoints)
    assert.equal(record.visit[0], red)
    ;[match, record] = play(match, [21], [21], record, { nomination: 21 })
    assert.equal(record.visit[6], red)
    assert.equal(pointsAvailable(match), 147 - match.breakPoints)
  }
  for (let color = 16; color <= 21; color++) [match, record] = play(match, [color], [color], record)
  assert.equal(match.score.A, 147)
  assert.equal(pointsAvailable(match), null)
  assert.deepEqual(record.visit, [15, 1, 1, 1, 1, 1, 16])
  assert.deepEqual(matchReels(match, record), { mode: 'match', left: 1, right: 0, unit:'frames' })
  assert.deepEqual(displayedWins(match, record), { A: 1, B: 0 })
  const next = nextFrame(match),
    nextRecord = advanceBroadcast(match, next, record)
  assert.deepEqual(displayedWins(next, nextRecord), { A: 1, B: 0 })
  assert.deepEqual(advanceBroadcast(next, next, nextRecord), nextRecord)
  assert.deepEqual(nextRecord.visit, [0, 0, 0, 0, 0, 0, 0])
})
test('free balls credit the ball on and open foul decisions suspend ordinary remaining-point estimates', () => {
  let m = initialMatch('snooker', true),
    r = broadcastRecord(m)
  ;[m, r] = play({ ...m, freeBall: true }, [20], [20], r, { freeBall: 20 })
  assert.equal(m.reds, 15)
  assert.equal(r.visit[0], 1)
  assert.equal(r.visit[5], 0)
  ;[m, r] = play(m, [20], [20], r, { nomination: 20 })
  assert.equal(r.visit[5], 1)
  assert.equal(m.breakPoints, 7)
  assert.equal(m.active, 'A1')
  ;[m, r] = play(m, [21], [], r)
  assert.equal(m.foul, true)
  assert.equal(m.score.B, 7)
  assert.equal(m.breakPoints, 0)
  assert.equal(pointsAvailable(m), null)
  assert.deepEqual(r.visit, [0, 0, 0, 0, 0, 0, 0])
  const resumed = decideMatch(m, 'TAKE_TABLE')
  assert.equal(pointsAvailable(resumed), 147)
  assert.equal(pointsAvailable({ ...resumed, freeBall: true }), 147)
})
test('rack wins stay independent of assigned-group balls and legacy frames never acquire invented results', () => {
  const m = initialMatch('pool', true),
    r = broadcastRecord(m)
  const mid = { ...m, score: { A: 6, B: 4 }, groups: { A: 'solids', B: 'stripes' } }
  assert.deepEqual(matchReels(mid, r), { mode: 'match', left: 0, right: 0 })
  const won = { ...mid, winner: 'B' }
  assert.deepEqual(matchReels(won, advanceBroadcast(mid, won, r)), { mode: 'match', left: 0, right: 1 })
  const next = nextFrame(won),
    nextRecord = advanceBroadcast(won, next, r)
  assert.deepEqual(matchReels(next, nextRecord), { mode: 'match', left: 0, right: 1 })
  assert.equal(matchReels(next), null)
  assert.equal(matchReels(next, { ...nextRecord, wins: { A: 9, B: 2 } }), null)
  const old = { ...initialMatch('snooker'), breakPoints: 8 }
  assert.equal(broadcastRecord(old).visit, null)
})
test('a last-black tie waits for the actual draw before showing the seven remaining points', () => {
  const m = { ...initialMatch('snooker'), isBreak: false, ballOn: 21, reds: 0, score: { A: 40, B: 47 } }
  const [tie, r] = play(m, [21], [21], broadcastRecord(m))
  assert.equal(tie.winner, null)
  assert.equal(pointsAvailable(tie), null)
  assert.equal(r.visit[6], 0)
  const next = decideMatch(tie, 'START_B1')
  assert.equal(pointsAvailable(next), 7)
})

test('S18–S21. Scoring outlook follows the ball on, the decision and the side entitled to the free ball', () => {
  const fresh = initialMatch('snooker')
  const remaining = (m, ordinary, free, needed = 0) => assert.deepEqual(snookerOutlook(m), {
    ordinaryMaximumRemaining: ordinary, maximumWithCurrentFreeBall: free, penaltyPointsNeededToTie: needed,
  })
  const lastRed = { ...fresh, reds: 0, ballOn: 'colour' }
  remaining(lastRed, 34, 34)
  const [missed] = play(lastRed, [21], [], undefined, {nomination:21})
  assert.equal(missed.ballOn, 16)
  remaining(missed, 27, 27)
  remaining({ ...fresh, freeBall:true }, 147, 155)
  const pink = { ...fresh, reds:0, ballOn:20, removed:Array.from({length:19},(_,i)=>i+1), score:{A:0,B:24} }
  remaining(pink, 13, 13, 11)
  remaining({ ...pink, freeBall:true }, 13, 19, 5)
  remaining({ ...pink, ballOn:21, freeBall:true, removed:[...pink.removed,20] }, 7, 7, null)
  const foul = settleFacts({...pink,score:{A:24,B:0}}, {
    first:[21], pots:[], offTable:[], railAfterContact:false, distinctObjectRails:[], freeBallAvailable:true,
  })
  assert.equal(snookerOutlook(foul), null)
  remaining(decideMatch(foul,'TAKE_TABLE'), 13, 19)
  const returned = decideMatch(foul,'OPPONENT_PLAYS_LEFT')
  assert.equal(returned.freeBall, false)
  remaining(returned, 13, 13)
})

test('frame high breaks exclude foul points, survive a visit handover and count the black that forces a draw', () => {
  let m = initialMatch('snooker',true), r = broadcastRecord(m)
  ;[m,r] = play(m,[1],[1],r)
  ;[m,r] = play(m,[21],[21],r,{nomination:21})
  ;[m,r] = play(m,[21],[],r)
  assert.deepEqual(m.score,{A:8,B:7})
  assert.deepEqual(r.highBreaks,{A:8,B:0})
  const final = {...m,side:'A',active:'A1',ballOn:21,reds:0,breakPoints:6,pending:[],score:{A:30,B:37}}
  const [tie,after] = play(final,[21],[21],{...r,highBreaks:{A:8,B:5}})
  assert.deepEqual(tie.score,{A:37,B:37})
  assert.equal(tie.breakPoints,0)
  assert.deepEqual(after.highBreaks,{A:13,B:5})
  assert.deepEqual(broadcastRecord(final).highBreaks,{A:null,B:null})
  const next=nextFrame({...tie,winner:'A'})
  assert.deepEqual(advanceBroadcast({...tie,winner:'A'},next,after).highBreaks,{A:0,B:0})
})
