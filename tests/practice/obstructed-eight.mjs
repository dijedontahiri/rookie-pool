import {powerToSpeed} from '../../packages/domain/index.ts'
import {createPlayingMatch,adjudicateStroke} from '../../packages/rules/snooker-frame.ts'

export async function obstructedEight(solve) {
  const match={...createPlayingMatch('pool',false,true,true),revision:4,isBreak:false,inHand:null,
    groups:{A:'solids',B:'stripes'},removed:[1,5,6,7,9,10,11,12,13,14,15],score:{A:4,B:7}}
  const balls=[[0,-.4,-.41],[8,.43,0],[2,-.33,-.31],[3,-.11,.52],[4,.22,-.60]]
    .map(([id,x,y])=>({id,x,y,pocketed:false}))
  const trace=await solve({sport:'pool',balls,shot:{aimRadians:0,cueSpeedMps:powerToSpeed(1),tipSide:0,tipTop:0}})
  return {balls:trace.settled,match:adjudicateStroke(match,trace,{}),foulStroke:trace.resultHash}
}
