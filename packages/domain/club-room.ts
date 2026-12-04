export const venues = {
  club: { name: 'ROOKIE Club', setting: 'The evening session', detail: 'Smoked walnut · Brass lantern' },
  foundry: {
    name: 'Foundry Hall',
    setting: 'The old machine works',
    detail: 'Facebrick · Clerestory light',
  },
  arena: {
    name: 'Meridian Arena',
    setting: 'Tournament floor',
    detail: 'Raked seating · Broadcast lights',
  },
} as const
export type VenueId = keyof typeof venues
export const venueIds = Object.keys(venues) as VenueId[]
export function isVenue(value: unknown): value is VenueId {
  return typeof value === 'string' && Object.hasOwn(venues, value)
}
export function savedVenue(): VenueId {
  try {
    const value = localStorage.getItem('rookie-venue')
    if (isVenue(value)) return value
  } catch {}
  return 'arena'
}

/** Physical room extents relative to the centre of the cloth, used by light, camera and sound. */
export function roomBounds(halfTableWidth: number, halfTableLength: number, venue: VenueId = 'club') {
  const extra =
    venue === 'arena' ? [4.85, 4.3, 4.6] : venue === 'foundry' ? [3.3, 3.1, 3.56] : [2.65, 2.49, 2.22]
  return {
    width: halfTableWidth + extra[0],
    length: halfTableLength + extra[1],
    floor: -0.788,
    ceiling: extra[2],
  }
}
