declare module 'js-aruco2' {
  type Point = { x: number; y: number }
  class Detector {
    constructor(options: { dictionaryName: string; maxHammingDistance: number })
    detect(
      image: ImageData,
    ): { id: number; corners: Point[]; hammingDistance: number }[]
    notTooNear(candidates: Point[][], distance: number): Point[][]
  }
  const aruco: { AR: { Detector: typeof Detector } }
  export default aruco
}
