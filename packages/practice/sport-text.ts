import type { Match } from '../rules'
export const seatName=(m:Match)=>m.doubles?'Seat '+m.active:'Player '+m.side
export const matchTitle=(m:Match)=>m.sport==='pool'?(m.doubles?'Scotch doubles':'American 8-ball'):(m.doubles?'Four-handed snooker':'Snooker singles')
const descriptions:Record<string,string>={
  FRAME_CLAIMED:'Frame claimed with only black remaining',FRAME_AWARDED_ON_BLACK:'Frame awarded with only black remaining',
  EIGHT_POCKET_REQUIRED:'Choose a pocket for the eight',OPEN_TABLE_POT:'Groups assigned',
  SCRATCH:'Cue ball pocketed',BALL_OFF_TABLE:'Ball off the table',WRONG_FIRST_CONTACT:'Failed to contact a ball on first',
  NO_RAIL_AFTER_CONTACT:'No cushion or pot after first contact',EIGHT_OFF_TABLE:'Eight driven off the table',
  EARLY_EIGHT:'Eight potted before group clearance',EIGHT_WITH_FOUL:'Eight potted on a foul',FINAL_BLACK:'Final black decides the frame',
  CALLED_EIGHT:'Called eight pocketed',EIGHT_WRONG_POCKET:'Eight missed its called pocket',LEGAL_BREAK_POT:'Legal break pot',
  INSUFFICIENT_BREAK_SPREAD:'Dry break reached fewer than four object-ball rails',DRY_BREAK:'Dry break',EIGHT_ON_BREAK:'Eight pocketed on the break',
  GROUPS_ASSIGNED:'Called pot assigns groups',CALLED_POT:'Called pot',SAFETY_DECLARED:'Safety ends the visit',VISIT_ENDED:'Visit ended',
  LEGAL_POT:'Legal pot',PUSH_STROKE:'Touching ball pushed',WRONG_BALL_POTTED:'Ball not on was potted',RESPOTTED_BLACK_DRAW:'Tied frame. Draw for the re-spotted black',
  DECLARATION_REQUIRED:'Call a ball and pocket or declare a safety',NOMINATION_REQUIRED:'Nominate a colour before striking',
  INVALID_CALL:'Select an available target and pocket',INVALID_PLACEMENT:'Place the cue ball in the permitted region',
  BAD_PLAY_FROM_KITCHEN:'Cue ball failed to cross the head string before a kitchen contact',BALL_IN_HAND_KITCHEN:'Take cue ball behind the head string',
  RERACK_SELF_BREAK:'Re-rack and break',RERACK_OPPONENT_BREAK:'Re-rack for opponent',TAKE_TABLE:'Play as left',
  TAKE_WITH_FREE_BALL:'Agree the entire D is snookered · claim free ball',
  OPPONENT_PLAYS_LEFT:'Ask offender to play again',REPLACE_AND_REPLAY:'Replace balls and replay',
  SPOT_EIGHT_AND_CONTINUE:'Spot eight and continue',SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN:'Spot eight with cue ball in hand',
  BALL_IN_HAND_PLAYING_SURFACE:'Place cue ball anywhere',STALEMATE_RERACK:'Re-rack after stalemate',
}
export function explainRule(code:string):string {
  if(code.startsWith('START_'))return 'Start with '+code.slice(6)
  return descriptions[code]??code.toLowerCase().replaceAll('_',' ')
}
