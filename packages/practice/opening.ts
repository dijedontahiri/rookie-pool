import { TABLES, type Ball, type Sport } from '../domain/index.ts'

/** Address the rack by its geometry. The player can change every part of the stroke. */
export function openingDraft(sport: Sport, balls: readonly Ball[]) {
  const white = balls.find(b => !b.id && !b.pocketed)
  const objects = balls.filter(b => b.id > 0 && !b.pocketed && (sport === 'pool' || b.id <= 15))
  const pool = sport === 'pool'
  const draft = { angle: 0, power: pool ? 82 : 74, side: 0, top: 0 }
  if (!white || !objects.length) return draft
  const flank = white.x > 0 ? 1 : -1
  const target = objects.reduce((best, b) =>
    (pool ? b.y < best.y : flank * b.x > flank * best.x) ? b : best)
  const dx = white.x - target.x, dy = target.y - white.y
  const bearing = Math.atan2(dx, dy)
  // Feather the outside red, leaving the line of the centrally spotted colours clear.
  const offset = pool ? 0 : -flank * Math.asin(Math.min(1, 1.8 * TABLES.snooker.radius / Math.max(.001, Math.hypot(dx, dy))))
  return { ...draft, angle: bearing + offset }
}
