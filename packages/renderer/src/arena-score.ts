import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import type { Sport } from '../../domain'
import type { ClubScore } from './club-counter'
import { color, finish } from './materials'

/** A self-lit display facing inward from the gallery wall. Uploads only when the score changes. */
export function arenaScore(scene: Scene, front: number, sport: Sport) {
  const material = finish(scene, 'Meridian scoreboard LED glass', '#d8ebee', 0.33, 0.08)
  const image = new DynamicTexture('Meridian score feed', { width: 1280, height: 448 }, scene, true)
  material.albedoTexture = image
  material.emissiveTexture = image
  material.emissiveColor = color('#dbf1fa').scale(0.84)
  const board = new Mesh('live arena score display', scene),
    geometry = new VertexData()
  const mid = 0.62,
    w = 3.12,
    h = 1.09,
    level = 1.78
  geometry.positions = [
    front,
    level - h / 2,
    -mid + w / 2,
    front,
    level - h / 2,
    -mid - w / 2,
    front,
    level + h / 2,
    -mid - w / 2,
    front,
    level + h / 2,
    -mid + w / 2,
  ]
  geometry.normals = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
  geometry.uvs = [0, 0, 1, 0, 1, 1, 0, 1]
  geometry.indices = [0, 1, 2, 0, 2, 3]
  geometry.applyToMesh(board)
  board.material = material
  board.isPickable = false
  board.metadata = { room: true, artistRoom: true }
  let key = ''
  function set(score: ClubScore | null) {
    const stamp = JSON.stringify([score?.mode, score?.left, score?.right,score?.labels,score?.unit])
    if (key === stamp) return false
    key = stamp
    const c = image.getContext() as CanvasRenderingContext2D
    c.textBaseline = 'middle'
    c.fillStyle = '#101c25'
    c.fillRect(0, 0, 1280, 448)
    c.fillStyle = '#1a323f'
    c.fillRect(0, 0, 1280, 92)
    c.fillStyle = '#85c6d4'
    c.fillRect(0, 91, 1280, 4)
    c.textAlign = 'left'
    c.font = '700 46px "Instrument Sans", Arial'
    c.fillStyle = '#e6f3f4'
    c.fillText('MERIDIAN', 38, 49)
    c.textAlign = 'right'
    c.font = '600 31px "Instrument Sans", Arial'
    c.fillStyle = '#b7d7dd'
    c.fillText(sport === 'pool' ? 'EIGHT BALL' : 'SNOOKER', 1240, 50)
    const practice = score?.mode === 'practice'
    for (const [index, x] of [326, 954].entries()) {
      const value = index === 0 ? score?.left : score?.right
      c.textAlign = 'center'
      c.font = '600 44px "Instrument Sans", Arial'
      c.fillStyle = '#b9ced1'
      const label=practice?(index?'POTS':'SHOTS'):score?.labels?.[index]??(index?'SIDE B':'SIDE A')
      const width=c.measureText(label).width
      if(width>540)c.font='600 '+Math.max(26,Math.floor(44*540/width))+'px "Instrument Sans", Arial'
      c.fillText(label, x, 150, 540)
      c.font = '700 184px "Instrument Sans", Arial'
      c.fillStyle = '#ffdf98'
      c.fillText(value === undefined ? '–' : String(value), x, 277)
    }
    c.fillStyle = '#40525a'
    c.fillRect(638, 131, 4, 216)
    c.fillStyle = '#20303a'
    c.fillRect(0, 377, 1280, 71)
    c.fillStyle = '#d7e8e7'
    c.textAlign = 'center'
    c.font = '600 33px "Instrument Sans", Arial'
    c.fillText(practice ? 'PRACTICE' : sport === 'pool' ? 'RACKS WON' : score?.unit === 'frames' ? 'FRAMES WON' : 'FRAME POINTS', 640, 413)
    image.update()
    return true
  }
  set(null)
  return {
    set,
    advance: () => false,
    dispose() {
      board.dispose()
      material.dispose(false, true)
    },
  }
}
