import { Color3 } from '@babylonjs/core/Maths/math.color'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { Scene } from '@babylonjs/core/scene'
import { TABLES, type Ball, type PocketId, type Sport } from '../../domain'
import { ribbons, type XYZ } from './ribbons'

export type TargetSight = { ball?: number; pocket?: PocketId }

/** Short marks on the cloth and on the rail identify a declaration. They never predict a path. */
export function createTargetSights(scene: Scene) {
  const ink = new StandardMaterial('declaration chalk', scene)
  ink.disableLighting = true
  ink.emissiveColor = Color3.White()
  ink.backFaceCulling = false
  ink.disableDepthWrite = true
  ink.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND
  const batch = ribbons(scene, 'declared ball and pocket', ink, 96)
  batch.begin(); batch.finish()
  const chalk = [.98, .85, .52] as const
  let empty = true

  function arc(x: number, y: number, height: number, radius: number, from: number, to: number, width: number) {
    const point = (a: number): XYZ => [x + radius * Math.cos(a), y + radius * Math.sin(a), height]
    const normal = (a: number): XYZ => [width * Math.cos(a), width * Math.sin(a), 0]
    const steps = 18
    for (let i = 0; i < steps; i++) {
      const a = from + (to - from) * i / steps, b = from + (to - from) * (i + 1) / steps
      batch.strip(point(a), point(b), normal(a), normal(b), chalk, .88)
    }
  }
  return {
    update(sport: Sport, balls: readonly Ball[], sight: TargetSight | null) {
      if (!sight && empty) return
      batch.begin()
      const table = TABLES[sport]
      const ball = sight?.ball === undefined ? undefined : balls.find(b => b.id === sight.ball && !b.pocketed)
      if (ball) {
        for (let i = 0; i < 3; i++) {
          const a = i * Math.PI * 2 / 3
          arc(ball.x, ball.y, .0014, table.radius * 1.37, a + .16, a + 1.36, .00155)
        }
      }
      const pocket = sight?.pocket && table.pockets.find(p => p.id === sight.pocket)
      if (pocket) {
        const outward = Math.atan2(Math.sign(pocket.y) * .88, Math.sign(pocket.x))
        arc(pocket.x, pocket.y, .054, .081, outward - .81, outward + .81, .0022)
      }
      empty = !ball && !pocket
      batch.finish()
    },
    dispose() { batch.dispose(); ink.dispose() },
  }
}
