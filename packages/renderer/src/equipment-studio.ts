import { Scene } from '@babylonjs/core/scene'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector'
import { CubeTexture } from '@babylonjs/core/Materials/Textures/cubeTexture'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { chooseEngine } from './index'
import { createCueModel } from './cue'
import { createRest } from './rest'
import { finish, walnut } from './materials'
import { tiledMap } from './surfaces'
import { cueMeasurements, restTypes, type RestId, type Inspection } from '../../club/tools'
import { budgets, onPictureChange, pictureMode, pixelSize, resolveDetail } from './quality'
import type { Sport } from '../../domain'

export type Product =
  | { kind: 'cue'; finish: string; sport: Sport; view: Inspection }
  | { kind: 'rest'; id: RestId }

export async function equipmentStudio(
  canvas: HTMLCanvasElement,
  product: Product,
  signal: AbortSignal,
  onLost: () => void,
) {
  const requested = new URLSearchParams(location.search).get('backend')
  const { engine, backend, renderer } = await chooseEngine(
    canvas,
    requested === 'webgl2' || requested === 'webgpu' ? requested : 'auto',
  )
  if (signal.aborted) {
    engine.dispose()
    return
  }
  const scene = new Scene(engine)
  let frame = 0,
    disposed = false,
    observer: ResizeObserver | undefined,
    unsubscribe: (() => void) | undefined
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    observer?.disconnect()
    unsubscribe?.()
    scene.dispose()
    engine.dispose()
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    engine.onContextLostObservable.addOnce(() => {
      if (!disposed) {
        dispose()
        onLost()
      }
    })
    scene.useRightHandedSystem = true
    scene.skipPointerMovePicking = true
    scene.clearColor = new Color4(0.024, 0.035, 0.032, 1)
    scene.environmentTexture = CubeTexture.CreateFromPrefilteredData(
      new URL('../assets/club-studio.env', import.meta.url).href,
      scene,
    )
    scene.environmentIntensity = 0.61
    scene.imageProcessingConfiguration.toneMappingEnabled = true
    scene.imageProcessingConfiguration.toneMappingType = 1
    scene.imageProcessingConfiguration.exposure = 1.12
    const camera = new FreeCamera('Bench inspection lens', new Vector3(0, 0.14, 0.35), scene)
    camera.minZ = 0.00065
    camera.maxZ = 12
    camera.fov = 0.5
    camera.inputs.clear()
    const fill = new HemisphericLight('Bench bounce', new Vector3(-0.2, 1, 0.18), scene)
    fill.groundColor = Color3.FromHexString('#635d53')
    fill.diffuse = Color3.FromHexString('#e3ecf1')
    fill.intensity = 0.49
    const key = new DirectionalLight(
      'Broad workshop window',
      new Vector3(0.36, -0.76, -0.43).normalize(),
      scene,
    )
    key.position.set(-0.95, 1.95, 1.1)
    key.intensity = 1.72
    key.diffuse = Color3.FromHexString('#fff1da')
    key.shadowMinZ = 0.07
    key.shadowMaxZ = 4.5
    key.shadowFrustumSize = 1.9
    const rim = new DirectionalLight('Cool return from the case', new Vector3(0.18, -0.24, 0.96), scene)
    rim.diffuse = Color3.FromHexString('#c1dadc')
    rim.intensity = 0.68
    let quality = resolveDetail(pictureMode(), renderer)
    const shadows = new ShadowGenerator(budgets[quality].staticShadow, key)
    shadows.usePercentageCloserFiltering = true
    shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM
    shadows.bias = 0.00012
    shadows.normalBias = 0.00027
    shadows.setDarkness(0.29)
    const fabric = finish(scene, 'fir green baize lining', '#334440', 0.96)
    const nap = tiledMap(scene, new URL('../assets/worsted-wool.webp', import.meta.url).href)
    nap.uScale = 14
    nap.vScale = 4
    fabric.albedoTexture = nap
    fabric.metallicF0Factor = 0.13
    const caseWood = walnut(scene),
      channel = finish(scene, 'leather case edging', '#343932', 0.6)
    const metal = finish(scene, 'satin brass case bead', '#a68f67', 0.36, 0.83)
    const velvet = finish(scene, 'fitted case cloth', '#7c8b78', 0.95)
    const lining = tiledMap(scene, new URL('../assets/arena-wool-color.webp', import.meta.url).href)
    const pile = tiledMap(scene, new URL('../assets/arena-wool-normal.webp', import.meta.url).href, true)
    pile.level = 0.25
    velvet.albedoTexture = lining
    velvet.bumpTexture = pile
    velvet.metallicF0Factor = 0.24
    velvet.sheen.isEnabled = true
    velvet.sheen.intensity = 0.31
    velvet.sheen.color = Color3.FromHexString('#729084').toLinearSpace()
    // A padded channel gives the cue continuous contact and casts two soft shoulders at a grazing angle.
    const crossSection = [
      [-0.19, 0.009],
      [-0.175, 0.017],
      [-0.118, 0.018],
      [-0.101, 0.023],
      [-0.086, 0.029],
      [-0.072, 0.027],
      [-0.059, 0.018],
      [-0.046, 0.018],
      [-0.036, 0.025],
      [-0.029, 0.03],
      [-0.021, 0.031],
      [-0.017, 0.028],
      [-0.012, 0.017],
      [0, 0.012],
      [0.012, 0.017],
      [0.017, 0.028],
      [0.021, 0.031],
      [0.029, 0.03],
      [0.036, 0.025],
      [0.046, 0.018],
      [0.068, 0.018],
      [0.095, 0.023],
      [0.126, 0.02],
      [0.171, 0.015],
      [0.191, 0.009],
    ]
    const pos: number[] = [],
      normal: number[] = [],
      uv: number[] = [],
      ind: number[] = []
    for (let row = 0; row < 10; row++) {
      const x = -0.89 + (row * 1.78) / 9
      for (const [i, [z, y]] of crossSection.entries()) {
        pos.push(x, y, z)
        uv.push((x + 0.89) / 0.145, (z + 0.19) / 0.145)
        if (row < 9 && i < crossSection.length - 1) {
          const a = row * crossSection.length + i,
            b = a + crossSection.length
          ind.push(a, a + 1, b, b, a + 1, b + 1)
        }
      }
    }
    VertexData.ComputeNormals(pos, ind, normal, { useRightHandedSystem: true })
    if (normal[1] < 0) {
      for (let i = 0; i < ind.length; i += 3) [ind[i + 1], ind[i + 2]] = [ind[i + 2], ind[i + 1]]
      normal.length = 0
      VertexData.ComputeNormals(pos, ind, normal, { useRightHandedSystem: true })
    }
    const padding = new Mesh('pressed velvet cue cradle', scene),
      cover = new VertexData()
    Object.assign(cover, { positions: pos, normals: normal, uvs: uv, indices: ind })
    cover.applyToMesh(padding)
    padding.material = velvet
    padding.receiveShadows = true

    function box(
      name: string,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: typeof fabric,
    ) {
      const mesh = CreateBox(name, { width: w, height: h, depth: d }, scene)
      mesh.position.set(x, y, z)
      mesh.material = mat
      mesh.receiveShadows = true
      mesh.isPickable = false
      return mesh
    }
    box('Studio felt bench', 7, 0.06, 6, 0, -0.044, 0, fabric)
    box('Inset tray bottom', 1.8, 0.012, 0.39, 0, -0.007, 0, velvet)
    for (const sign of [-1, 1]) {
      box('Waxed wood tray sill', 1.82, 0.038, 0.025, 0, 0.012, sign * 0.197, caseWood)
      box('Brass lid bead', 1.8, 0.003, 0.002, 0, 0.0316, sign * 0.19, metal)
      box('Stitched rebated edge', 1.77, 0.013, 0.01, 0, 0.012, sign * 0.177, channel)
      box('Tray end', 0.025, 0.031, 0.393, sign * 0.898, 0.003, 0, caseWood)
    }
    const supports = [-0.46, 0.48].map((x) =>
      box('Suede cue support', 0.034, 0.027, 0.082, x, 0.012, 0, channel),
    )
    const cue = createCueModel(scene)
    cue.node.rotationQuaternion = Quaternion.RotationAxis(new Vector3(0, 0, 1), -Math.PI / 2)
    // Match the different shaft and grip diameters at the two saddles.
    supports[0].position.y += 0.002
    supports[1].position.y -= 0.005
    cue.node.position.set(-0.736, 0.034, 0)
    let rest: ReturnType<typeof createRest> | undefined,
      restId: RestId | undefined,
      current = product
    let turn = 0.0,
      tilt = 0.0,
      zoom = 1,
      pointer: number | null = null,
      lastX = 0,
      lastY = 0,
      ready = false,
      frames = 0
    const subject = new Vector3()
    function pose() {
      let span = 0.28,
        az = 0.84,
        el = 0.52
      if (current.kind === 'cue') {
        const spec = cueMeasurements[current.sport],
          view = current.view
        const station =
          view === 'Full cue'
            ? 0.736
            : view === 'Joint'
              ? spec.joint
              : view === 'Tip'
                ? 0.013
                : spec.splice
        subject.set(-0.736 + station, 0.034, 0)
        span =
          view === 'Full cue'
            ? 1.75
            : view === 'Joint'
              ? 0.108
              : view === 'Tip'
                ? 0.054
                : current.sport === 'snooker'
                  ? 0.224
                  : 0.195
        if (view === 'Tip') {
          az = -0.68
          el = 0.42
        }
        if (view === 'Full cue') {
          az = 0.12
          el = 0.73
        }
      } else {
        const spec = restTypes[current.id]
        subject.set(0, spec.support * 0.53, -spec.reach * 0.5)
        span = current.id === 'swan' ? 0.32 : 0.265
        az = 2.54
        el = 0.39
      }
      const aspect = Math.max(0.4, canvas.clientWidth / Math.max(1, canvas.clientHeight))
      const radius = (span / (2 * Math.tan(camera.fov / 2) * Math.min(aspect, 2.4))) * zoom
      const a = az + turn,
        e = Math.max(0.13, Math.min(1.46, el + tilt))
      camera.position.set(
        subject.x + radius * Math.sin(a) * Math.cos(e),
        subject.y + radius * Math.sin(e),
        subject.z + radius * Math.cos(a) * Math.cos(e),
      )
      camera.upVector
        .set(current.kind === 'rest' ? 0 : current.view === 'Full cue' ? -0.105 : -0.34, 1, 0)
        .normalize()
      camera.setTarget(subject)
    }
    const webKitSurface = backend === 'WebGPU' && /AppleWebKit/.test(navigator.userAgent)
      && !/(?:Chrome|Chromium|Edg)\//.test(navigator.userAgent)
    // WebKit can retain the previous Metal drawable when an event-driven canvas goes idle.
    const syncPixel = webKitSurface ? document.createElement('canvas') : null
    if (syncPixel) syncPixel.width = syncPixel.height = 1
    const syncContext = syncPixel?.getContext('2d', { willReadFrequently: true })
    let remainingPaints = 0
    let selectedSubject = ''
    function draw() {
      frame = 0
      if (disposed || document.hidden || !ready) return
      pose()
      engine.beginFrame()
      scene.render()
      engine.endFrame()
      canvas.dataset.frames = String(++frames)
      remainingPaints = Math.max(0, remainingPaints - 1)
      if (remainingPaints) frame = requestAnimationFrame(draw)
      else if (scene.isReady()) {
        // A single-pixel copy commits the completed canvas layer without a continuous render loop.
        if (syncContext) {
          syncContext.drawImage(canvas, 0, 0, 1, 1, 0, 0, 1, 1)
          syncContext.getImageData(0, 0, 1, 1)
        }
        canvas.dataset.subject = selectedSubject
      }
      if (!scene.isReady()) scene.executeWhenReady(invalidate)
    }
    function invalidate() {
      if (disposed || !ready || document.hidden) return
      // On Metal the submitted swap-chain image can lag the material and lens by one frame.
      // Coalesce inputs, present the latest state once more, then leave the display asleep.
      remainingPaints = webKitSurface ? 2 : 1
      if (!frame) frame = requestAnimationFrame(draw)
    }
    function productChanged(next: Product) {
      current = next
      turn = 0
      tilt = 0
      zoom = 1
      padding.setEnabled(next.kind === 'cue')
      cue.node.setEnabled(next.kind === 'cue')
      for (const m of supports) m.setEnabled(next.kind === 'cue')
      if (next.kind === 'cue') {
        cue.show(next.sport)
        cue.setFinish(next.finish)
        rest?.root.setEnabled(false)
      } else {
        if (restId !== next.id) {
          rest?.dispose()
          rest = createRest(scene, next.id)
          restId = next.id
        }
        rest!.root.position.y = -0.001
        rest!.root.setEnabled(true)
      }
      const map = shadows.getShadowMap()!
      map.renderList = (next.kind === 'cue' ? cue.node : rest!.root)
        .getChildMeshes()
        .filter((mesh) => mesh.isEnabled())
      map.refreshRate = 0
      map.resetRefreshCounter()
      selectedSubject =
        next.kind === 'cue' ? [next.sport, next.finish, next.view].join('/') : next.id
      invalidate()
    }
    function resize() {
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (w < 1 || h < 1) return
      engine.setSize(...pixelSize(w, h, quality))
      invalidate()
    }
    function navigate(dx: number, dy: number) {
      turn += dx
      tilt = Math.max(-0.68, Math.min(1.16, tilt + dy))
      invalidate()
    }
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (pointer !== null || e.button !== 0) return
        pointer = e.pointerId
        lastX = e.clientX
        lastY = e.clientY
        canvas.setPointerCapture(pointer)
      },
      { signal },
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (pointer !== e.pointerId) return
        navigate((e.clientX - lastX) * 0.008, (e.clientY - lastY) * 0.005)
        lastX = e.clientX
        lastY = e.clientY
      },
      { signal },
    )
    canvas.addEventListener(
      'lostpointercapture',
      () => {
        pointer = null
      },
      { signal },
    )
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (pointer === e.pointerId) canvas.releasePointerCapture(pointer)
      },
      { signal },
    )
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        zoom = Math.max(0.59, Math.min(1.75, zoom * Math.exp(Math.sign(e.deltaY) * 0.11)))
        invalidate()
      },
      { passive: false, signal },
    )
    canvas.addEventListener(
      'keydown',
      (e) => {
        const keys: Record<string, [number, number]> = {
          ArrowLeft: [-0.16, 0],
          ArrowRight: [0.16, 0],
          ArrowUp: [0, 0.1],
          ArrowDown: [0, -0.1],
        }
        if (keys[e.key]) {
          e.preventDefault()
          e.stopPropagation()
          navigate(...keys[e.key])
        }
        if (e.key === 'Home') {
          e.preventDefault()
          productChanged(current)
        }
      },
      { signal },
    )
    document.addEventListener('visibilitychange', invalidate, { signal })
    unsubscribe = onPictureChange(() => {
      quality = resolveDetail(pictureMode(), renderer)
      if (shadows.mapSize !== budgets[quality].staticShadow)
        shadows.mapSize = budgets[quality].staticShadow
      const map = shadows.getShadowMap()!
      map.refreshRate = 0
      map.resetRefreshCounter()
      resize()
    })
    observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()
    productChanged(product)
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        scene.whenReadyAsync(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(Error('Equipment materials timed out')), 15000)
        }),
      ])
    } finally {
      clearTimeout(timeout)
    }
    if (disposed) return
    canvas.dataset.graphics = backend
    ready = true
    draw()
    return { select: productChanged }
  } catch (e) {
    dispose()
    throw e
  }
}
