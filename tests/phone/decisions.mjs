import assert from 'node:assert/strict'
import test from 'node:test'
import {createLayout} from '../../packages/domain/index.ts'
import {initialMatch} from '../../packages/rules/model.ts'
import {checkStroke} from '../../packages/rules/club.ts'
import {validStatus} from '../../packages/phone/protocol.ts'
import {phoneGame,phoneRequirement,phoneTable,phoneVisit} from '../../packages/phone/table.ts'

test('the actual referee issue selects the compulsory control on the phone',()=>{
  const balls=createLayout('snooker','rack')
  const snooker={...initialMatch('snooker'),ballOn:'colour',isBreak:false,inHand:null}
  assert.equal(phoneRequirement(checkStroke(snooker,balls,{})),'colour')
  assert.equal(phoneRequirement(checkStroke(snooker,balls,{nomination:19})),undefined)
  const missingWhite=balls.map(ball=>ball.id===0?{...ball,pocketed:true}:ball)
  assert.equal(phoneRequirement(checkStroke({...snooker,inHand:'D'},missingWhite,{})),'place')
  const pool={...initialMatch('pool'),isBreak:false,inHand:null}
  assert.equal(phoneRequirement(checkStroke(pool,createLayout('pool','rack'),{})),'call')
  assert.equal(phoneRequirement(checkStroke({...pool,poolCalls:'black'},createLayout('pool','rack'),{})),undefined)
})

test('target captions follow nominations, including a red named as a free ball for a colour',()=>{
  const m={...initialMatch('snooker'),ballOn:'colour',inHand:'D',freeBall:true}
  assert.deepEqual(phoneGame('snooker',m,{nomination:19,freeBall:3}),{sport:'snooker',target:'Red 3 as blue',region:'D'})
  assert.equal(phoneGame('snooker',m).target,'Colour · Free ball available')
  const reds={...m,ballOn:'red'}
  assert.equal(phoneGame('snooker',reds,{freeBall:16}).target,'Yellow as red')
})

test('pool targets follow calls, cleared groups, safety and position entitlement',()=>{
  const m={...initialMatch('pool'),isBreak:false,inHand:'playing_surface',groups:{A:'solids',B:'stripes'}}
  assert.equal(phoneGame('pool',m).target,'Solids')
  assert.equal(phoneGame('pool',{...m,removed:[1,2,3,4,5,6,7]}).target,'8-ball')
  assert.equal(phoneGame('pool',m,{safety:true}).target,'Safety')
  assert.deepEqual(phoneGame('pool',m,{call:{ball:2,pocket:'side-left'}}),{sport:'pool',target:'Ball 2 · Side left',region:'playing_surface'})
})

test('current status accepts known regions and compulsory actions, plus older sessions',()=>{
  const base={choices:[],rev:4,aim:false,shoot:false,label:'Place white',power:42,side:0,top:0}
  const game={sport:'pool',target:'Break',region:'kitchen'}
  assert.ok(validStatus({...base,game,required:'place'}))
  assert.ok(validStatus({...base,game:{sport:'pool',target:'Break'}}))
  assert.ok(validStatus({...base,table:phoneTable('pool',createLayout('pool','rack'),initialMatch('pool'))}))
  assert.equal(validStatus({...base,game:{...game,region:'elsewhere'}}),false)
  assert.equal(validStatus({...base,game,required:'invented'}),false)
  assert.ok(validStatus({...base,game:{...game,striker:'Maya'}}))
  assert.equal(validStatus({...base,game:{...game,striker:'x'.repeat(23)}}),false)
})

test('own, partner and opponent states follow the accepted seat in either sport',()=>{
  for(const sport of ['pool','snooker']){
    const m={...initialMatch(sport,true),active:'A2'}
    assert.equal(phoneVisit(m,'A2',true),'Your shot in play')
    assert.equal(phoneVisit(m,'A1',false),'Partner’s turn')
    assert.equal(phoneVisit(m,'A1',true),'Partner shooting')
    assert.equal(phoneVisit(m,'B1',false),'Opponent’s turn')
    assert.equal(phoneVisit(m,'B2',true),'Opponent shooting')
    assert.equal(phoneVisit(m,null,false),'Waiting for a seat')
  }
})
