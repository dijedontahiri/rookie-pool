import aruco from 'js-aruco2'
import { MARKER_ID, measureMarker, type Point, type Sight } from './tracking.ts'

/** The white quiet zone on a dark screen produces a second real outline. The library's 10px
 * duplicate threshold discards the black outline of small tags. Keep edges more than 2.5px apart. */
class ScreenTagDetector extends aruco.AR.Detector {
  notTooNear(candidates: Point[][]) {
    return super.notTooNear(candidates, 2.5)
  }
}
export function screenTagReader() {
  const detector = new ScreenTagDetector({
    dictionaryName: 'ARUCO_MIP_36h12',
    maxHammingDistance: 3,
  })
  return (frame: ImageData): Sight | null => {
    const hits = detector
      .detect(frame)
      .filter((t) => t.id === MARKER_ID)
      .sort((a, b) => a.hammingDistance - b.hammingDistance)
    if (!hits.length) return null
    const first = hits[0],
      centre = (c: Point[]) =>
        c.reduce((p, q) => ({ x: p.x + q.x / 4, y: p.y + q.y / 4 }), {
          x: 0,
          y: 0,
        }),
      origin = centre(first.corners)
    if (
      hits.slice(1).some((tag) => {
        const p = centre(tag.corners)
        return Math.hypot(p.x - origin.x, p.y - origin.y) > 4
      })
    )
      return null
    return measureMarker(first.corners, frame.width, frame.height)
  }
}
