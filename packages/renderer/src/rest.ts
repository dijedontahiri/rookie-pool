import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { CreateTube } from '@babylonjs/core/Meshes/Builders/tubeBuilder'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Curve3 } from '@babylonjs/core/Maths/math.path'
import { finish } from './materials'
import { tiledMap } from './surfaces'
import { restTypes, type RestId } from '../../club/tools'

type Point3 = [number, number, number]
/** Local Y is height off the cloth. The handle runs along +Z behind the brass head. */
export function createRest(scene: Scene, id: RestId) {
  const spec = restTypes[id],
    root = new TransformNode(spec.name, scene)
  const brass = finish(scene, 'burnished rest brass', '#b89656', 0.3, 0.83)
  const toe = finish(scene, 'moulded rest shoes', '#37342f', 0.71)
  const ash = finish(scene, 'ash rest handle', '#e4caaa', 0.45)
  const grain = tiledMap(scene, new URL('../assets/ash-veneer-color.webp', import.meta.url).href)
  grain.uScale = 0.24
  grain.vScale = 0.32
  ash.albedoTexture = grain
  const parts = new Map<Material, Mesh[]>()
  function attach(mesh: Mesh, mat: Material) {
    mesh.material = mat
    mesh.isPickable = false
    mesh.receiveShadows = true
    const batch = parts.get(mat) ?? []
    batch.push(mesh)
    parts.set(mat, batch)
  }
  function rod(name: string, points: Point3[], r: number, mat: Material = brass, bend = false) {
    const path = points.map((p) => new Vector3(...p))
    attach(
      CreateTube(
        name,
        {
          path: bend ? Curve3.CreateCatmullRomSpline(path, 5).getPoints() : path,
          radius: r,
          tessellation: 14,
          cap: Mesh.CAP_ALL,
        },
        scene,
      ),
      mat,
    )
  }
  function button(p: Point3, r: number, mat: Material = brass) {
    const m = CreateSphere('rounded casting end', { diameter: 2 * r, segments: 8 }, scene)
    m.position.set(...p)
    attach(m, mat)
  }
  const w = spec.span / 2000,
    h = spec.support,
    z = -spec.reach
  const shaftHeight = id === 'cross' ? 0.027 : 0.041
  for (const s of [-1, 1]) {
    const foot: Point3 = [s * (w - 0.005), 0.0048, 0]
    const ankle: Point3 = [s * (w - 0.01), 0.016, 0]
    rod('cloth shoe', [foot, ankle], 0.0047, toe)
    const pad = CreateCylinder(
      'flat heel of cloth shoe',
      { diameterTop: 0.0098, diameterBottom: 0.0105, height: 0.0032, tessellation: 16 },
      scene,
    )
    pad.position.set(foot[0], 0.0016, 0)
    attach(pad, toe)
    button(foot, 0.0048, toe)
    if (id === 'cross')
      rod('diagonal cross tine', [ankle, [0, h - 0.006, 0], [-s * 0.02, h + 0.014, 0]], 0.0045)
    else
      rod(
        'raised casting shoulder',
        [
          ankle,
          [s * (w - 0.014), h * 0.57, 0],
          [s * 0.02, id === 'swan' ? 0.064 : h - 0.013, 0],
          [0, shaftHeight, 0],
        ],
        0.0048,
        brass,
        true,
      )
    const horn: Point3 = [s * 0.019, h + 0.013, z]
    if (id !== 'cross')
      rod('forked cue cradle', [[0, h - 0.005, z], [s * 0.008, h - 0.001, z], horn], 0.0044, brass, true)
    button(horn, 0.0047)
  }
  if (id === 'spider')
    rod(
      'spider crown pillar',
      [
        [0, shaftHeight, 0],
        [0, h - 0.005, z],
      ],
      0.0055,
    )
  if (id === 'extended')
    rod(
      'projecting spider neck',
      [
        [0, shaftHeight, 0],
        [0, 0.07, -0.019],
        [0, h - 0.005, z],
      ],
      0.006,
      brass,
      true,
    )
  if (id === 'swan')
    rod(
      'forward swan arch',
      [
        [0, shaftHeight, 0.012],
        [0, 0.073, -0.01],
        [0, 0.118, -0.046],
        [0, 0.126, -0.083],
        [0, 0.108, -0.122],
        [0, h - 0.005, z],
      ],
      0.0059,
      brass,
      true,
    )
  rod(
    'threaded rest socket',
    [
      [0, shaftHeight, -0.005],
      [0.0015, shaftHeight + 0.003, 0.04],
    ],
    0.0083,
  )
  rod(
    'tapered rest stock',
    [
      [0.0015, shaftHeight + 0.003, 0.04],
      [0.03, shaftHeight + 0.031, 0.44],
      [0.109, shaftHeight + 0.106, 1.43],
    ],
    0.008,
    ash,
  )
  rod(
    'rubber heel',
    [
      [0.1084, shaftHeight + 0.105, 1.422],
      [0.11, shaftHeight + 0.107, 1.445],
    ],
    0.0082,
    toe,
  )
  for (const [material, meshes] of parts) {
    const mesh = Mesh.MergeMeshes(meshes, true, true)!
    mesh.name = spec.name + ' ' + material.name
    mesh.material = material
    mesh.parent = root
    mesh.isPickable = false
  }
  const anchors = {
    cue_support: [0, h, z],
    foot_left: [-w + 0.005, 0, 0],
    foot_right: [w - 0.005, 0, 0],
  } as const
  for (const [name, coords] of Object.entries(anchors)) {
    const anchor = new TransformNode(name, scene)
    anchor.position.set(coords[0], coords[1], coords[2])
    anchor.parent = root
  }
  return {
    root,
    dispose() {
      root.dispose()
      brass.dispose(false, true)
      toe.dispose(false, true)
      ash.dispose(false, true)
    },
  }
}
