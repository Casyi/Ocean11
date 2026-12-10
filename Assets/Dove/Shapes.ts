// Procedural meshes and scene helpers shared by the Dove scripts, so the
// prototype needs no imported 3D assets. Units are centimetres.

/**
 * Spins a 2D profile around the Y axis. Each profile point is [radius, y],
 * listed from the bottom of the shape to the top.
 */
export function buildLathe(profile: number[][], segments: number = 20): RenderMesh {
  const builder = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3 },
    { name: "texture0", components: 2 }
  ])
  builder.topology = MeshTopology.Triangles
  builder.indexType = MeshIndexType.UInt16

  const rows = profile.length
  for (let r = 0; r < rows; r++) {
    // Normal in the profile plane, from the neighbouring points.
    const prev = profile[Math.max(r - 1, 0)]
    const next = profile[Math.min(r + 1, rows - 1)]
    let nr = next[1] - prev[1]
    let ny = -(next[0] - prev[0])
    const len = Math.sqrt(nr * nr + ny * ny) || 1
    nr /= len
    ny /= len

    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2
      const c = Math.cos(a)
      const sn = Math.sin(a)
      builder.appendVerticesInterleaved([
        profile[r][0] * c, profile[r][1], profile[r][0] * sn,
        nr * c, ny, nr * sn,
        s / segments, r / (rows - 1)
      ])
    }
  }

  const stride = segments + 1
  for (let r = 0; r < rows - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * stride + s
      const b = a + 1
      const c = a + stride
      const d = c + 1
      // Both windings, so the shape shows whichever way the material culls.
      builder.appendIndices([a, c, b, b, c, d, a, b, c, b, d, c])
    }
  }

  builder.updateMesh()
  return builder.getMesh()
}

/** A sphere of diameter 1 centred on the origin. Scale it to make ellipsoids. */
export function buildSphere(): RenderMesh {
  const profile: number[][] = []
  const rows = 12
  for (let i = 0; i <= rows; i++) {
    const t = (i / rows) * Math.PI
    profile.push([0.5 * Math.sin(t), -0.5 * Math.cos(t)])
  }
  return buildLathe(profile)
}

/** An egg of height 1 standing on the origin, fatter at the bottom. */
export function buildEgg(): RenderMesh {
  const profile: number[][] = []
  const rows = 16
  for (let i = 0; i <= rows; i++) {
    const t = (i / rows) * Math.PI
    const radius = 0.37 * Math.sin(t) * (1 + 0.2 * Math.cos(t))
    profile.push([radius, 0.5 - 0.5 * Math.cos(t)])
  }
  return buildLathe(profile)
}

/** A flat ring lying in the XZ plane, outer diameter 1. */
export function buildRing(thickness: number = 0.12): RenderMesh {
  return buildLathe([
    [0.5 - thickness, 0],
    [0.5, 0]
  ], 32)
}

/** Creates a child object that draws the given mesh. */
export function addVisual(
  parent: SceneObject,
  name: string,
  mesh: RenderMesh,
  material: Material,
  position: vec3,
  scale: vec3
): SceneObject {
  const object = global.scene.createSceneObject(name)
  object.setParent(parent)
  object.layer = parent.layer
  const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
  visual.mesh = mesh
  visual.mainMaterial = material
  const transform = object.getTransform()
  transform.setLocalPosition(position)
  transform.setLocalScale(scale)
  return object
}

/** A copy of the material with its baseColor set. */
export function tinted(material: Material, color: vec4): Material {
  const copy = material.clone()
  copy.mainPass.baseColor = color
  return copy
}

/** The enabled perspective camera, which on SPECS is the wearer's head. */
export function findWorldCamera(): SceneObject | null {
  const search = (object: SceneObject): SceneObject | null => {
    if (!object.enabled) return null
    const camera = object.getComponent("Component.Camera")
    if (camera && camera.enabled && camera.type === Camera.Type.Perspective) return object
    const count = object.getChildrenCount()
    for (let i = 0; i < count; i++) {
      const found = search(object.getChild(i))
      if (found) return found
    }
    return null
  }
  const count = global.scene.getRootObjectsCount()
  for (let i = 0; i < count; i++) {
    const found = search(global.scene.getRootObject(i))
    if (found) return found
  }
  return null
}
