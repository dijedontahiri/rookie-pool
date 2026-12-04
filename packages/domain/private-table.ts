import {isVenue,type VenueId} from './club-room.ts'
import {tableFinishes,clothFinishes,type TableDress} from './table-finish.ts'

/** Presentation is part of a new private room's saved agreement. Physical profiles are separate. */
export type PrivateTable = TableDress & { venue:VenueId }
export function isPrivateTable(value:unknown):value is PrivateTable{
  if(!value||typeof value!=='object')return false
  const v=value as Partial<PrivateTable>
  return Object.keys(v).length===3&&isVenue(v.venue)&&typeof v.timber==='string'&&Object.hasOwn(tableFinishes,v.timber)
    &&typeof v.cloth==='string'&&Object.hasOwn(clothFinishes,v.cloth)
}
