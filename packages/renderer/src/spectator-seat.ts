import { roomBounds, type VenueId } from '../../domain/club-room'
import { world } from './geometry'

// Dimensions of the physical landing and bench, measured from the Foundry's east wall.
export const worksStand={station:.82,wallInset:1.12,deckHeight:.72,eyeAboveDeck:1.17} as const

export function seatedEye(halfWidth:number,halfLength:number,venue:VenueId){
  const room=roomBounds(halfWidth,halfLength,venue)
  if(venue==='foundry')return world(room.width-worksStand.wallInset,worksStand.station,room.floor+worksStand.deckHeight+worksStand.eyeAboveDeck)
  if(venue==='club')return world(room.width-.63,room.length-1.30,room.floor+1.17)
  return world(room.width-1.51,.82,room.floor+1.70)
}
