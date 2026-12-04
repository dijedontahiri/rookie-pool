import { Scene } from '@babylonjs/core/scene'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { CubeTexture } from '@babylonjs/core/Materials/Textures/cubeTexture'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import { finish, painted } from './materials'
import { chooseEngine } from './index'
import type { CupId } from '../../club/catalog'

/** A temporary product camera. Entry, direct input and resizing are the only frame producers. */
export async function trophyStudio(canvas: HTMLCanvasElement, id: CupId, signal: AbortSignal) {
  const requested = new URLSearchParams(location.search).get('backend')
  const { engine, backend } = await chooseEngine(
    canvas,
    requested === 'webgl2' || requested === 'webgpu' ? requested : 'auto',
  )
  if (signal.aborted) {
    engine.dispose()
    return
  }
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  scene.clearColor = new Color4(0.048, 0.07, 0.062, 1)
  scene.environmentTexture = CubeTexture.CreateFromPrefilteredData(
    new URL('../assets/club-studio.env', import.meta.url).href,
    scene,
  )
  scene.environmentIntensity = 0.69
  scene.imageProcessingConfiguration.toneMappingEnabled = true
  const camera = new FreeCamera('Trophy inspection', new Vector3(0, 1.3, 3), scene)
  camera.inputs.clear()
  camera.minZ = 0.05
  camera.maxZ = 20
  camera.fov = 0.53
  const fill = new HemisphericLight('Gallery diffusion', new Vector3(0.2, 1, 0.1), scene)
  fill.intensity = 0.25
  const key = new DirectionalLight('High gallery light', new Vector3(-0.7, -0.8, -0.6), scene)
  key.intensity = 0.85
  key.diffuse = new Color3(1, 0.9, 0.75)
  key.position.set(2.3, 4.4, 2.6)
  key.direction = new Vector3(-2.3, -3.9, -2.6).normalize()
  key.shadowMinZ = 0.2
  key.shadowMaxZ = 9
  key.shadowFrustumSize = 3.5
  const shadows = new ShadowGenerator(1024, key)
  shadows.usePercentageCloserFiltering = true
  shadows.filteringQuality = 1
  shadows.bias = 0.00025
  shadows.normalBias = 0.004
  const walls = CreateCylinder(
    'Fluted gallery lining',
    { height: 5.3, diameter: 13, tessellation: 96, sideOrientation: Mesh.BACKSIDE },
    scene,
  )
  walls.position.y = 1.75
  const lining = finish(scene, 'Ribbed gallery panels', '#ffffff', 0.86)
  const swatch = id === 'osaka' ? [45, 34, 34] : id === 'sheffield' ? [29, 40, 47] : [31, 42, 34]
  const ribs = painted(scene, 'Gallery panel relief', 128, 64, (ctx) => {
    const pixels = ctx.createImageData(128, 64)
    for (let x = 0; x < 128; x++)
      for (let y = 0; y < 64; y++) {
        const edge = Math.exp(-((x - 3) ** 2) / 7) * 15 - Math.exp(-((x - 9) ** 2) / 23) * 16
        for (let c = 0; c < 3; c++)
          pixels.data[(y * 128 + x) * 4 + c] =
            swatch[c] + edge + 2 * Math.sin(x * 0.55 + 0.07 * Math.cos(y / 9))
        pixels.data[(y * 128 + x) * 4 + 3] = 255
      }
    ctx.putImageData(pixels, 0, 0)
  })
  ribs.uScale = 64
  lining.albedoTexture = ribs
  walls.material = lining
  const floor = CreateCylinder(
    'Studio floor',
    { height: 0.12, diameter: 13, tessellation: 96 },
    scene,
  )
  floor.position.y = -0.4
  floor.material = finish(scene, 'Gallery floor', '#1b251e', 0.8)
  const skirt = CreateCylinder(
    'Ebonised gallery dais',
    { height: 0.3, diameter: 2.1, tessellation: 96 },
    scene,
  )
  skirt.position.y = -0.195
  skirt.material = finish(scene, 'Turned oak edge', '#20251f', 0.35, 0.13)
  const trim = CreateCylinder(
    'Podium lip',
    { height: 0.009, diameter: 2.108, tessellation: 96 },
    scene,
  )
  trim.position.y = -0.09
  trim.material = finish(scene, 'Patinated rim', '#8b7752', 0.38, 0.72)
  const deck = CreateCylinder(
    'Felt rostrum',
    { height: 0.095, diameter: 2.12, tessellation: 80 },
    scene,
  )
  deck.position.y = -0.045
  deck.material = finish(scene, 'Woolled presentation pad', '#222822', 0.86, 0.01)
  deck.receiveShadows = true
  const target = new Vector3(0, id === 'sheffield' ? 0.9 : 0.78, 0)
  let disposed = false,
    frame = 0,
    frames = 0,
    yaw = 0.26,
    pitch = 0.19,
    arrival = 0,
    drag: null | { x: number; y: number; id: number } = null
  let observer: ResizeObserver | undefined
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    observer?.disconnect()
    document.removeEventListener('visibilitychange', visibility)
    scene.dispose()
    engine.dispose()
  }
  function draw(now: number) {
    frame = 0
    if (disposed || document.hidden) return
    const t = arrival ? Math.min(1, (now - arrival) / 900) : 1
    const angle = yaw + (1 - t) ** 3 * 0.67
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
    const dist = (id === 'sheffield' ? 3.85 : 3.45) * Math.max(1, 0.85 / aspect)
    camera.position.set(
      Math.sin(angle) * dist * Math.cos(pitch),
      target.y + dist * Math.sin(pitch),
      Math.cos(angle) * dist * Math.cos(pitch),
    )
    camera.setTarget(target)
    engine.beginFrame()
    scene.render()
    engine.endFrame()
    canvas.dataset.frames = String(++frames)
    if (t < 1) invalidate()
  }
  function invalidate() {
    if (!disposed && !frame && !document.hidden) frame = requestAnimationFrame(draw)
  }
  function visibility() {
    if (document.hidden) {
      cancelAnimationFrame(frame)
      frame = 0
      arrival = 0
      drag = null
    } else invalidate()
  }
  try {
    const asset = await LoadAssetContainerAsync('/circuit/' + id + '.glb', scene, {
      pluginExtension: '.glb',
    })
    if (signal.aborted) {
      asset.dispose()
      dispose()
      return
    }
    asset.addAllToScene()
    for (const mesh of asset.meshes)
      if (mesh.getTotalVertices() > 0) shadows.addShadowCaster(mesh, false)
    await scene.whenReadyAsync()
    if (signal.aborted) {
      dispose()
      return
    }
    canvas.dataset.backend = backend
    function resize() {
      engine.setSize(
        Math.max(1, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 1.5))),
        Math.max(1, Math.round(canvas.clientHeight * Math.min(devicePixelRatio, 1.5))),
      )
      invalidate()
    }
    observer = new ResizeObserver(resize)
    observer.observe(canvas)
    canvas.onpointerdown = (e) => {
      if (e.button !== 0) return
      arrival = 0
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId }
      canvas.setPointerCapture(e.pointerId)
    }
    canvas.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId) return
      yaw -= (e.clientX - drag.x) * 0.011
      pitch = Math.max(-0.03, Math.min(0.63, pitch + (e.clientY - drag.y) * 0.005))
      drag.x = e.clientX
      drag.y = e.clientY
      invalidate()
    }
    canvas.onlostpointercapture = () => {
      drag = null
    }
    canvas.onkeydown = (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        arrival = 0
        yaw += (e.key === 'ArrowLeft' ? 1 : -1) * 0.22
        invalidate()
      }
    }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', dispose, { once: true })
    arrival = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : performance.now()
    resize()
    return dispose
  } catch (error) {
    dispose()
    if (!signal.aborted) throw error
  }
}
