// Small procedural meshes and scene helpers shared by the Dove scripts, so
// the placeholders need no imported art. Not a component. Units are cm.

function newBuilder(): MeshBuilder {
  const builder = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3 },
    { name: "texture0", components: 2 }
  ])
  builder.topology = MeshTopology.Triangles
  builder.indexType = MeshIndexType.UInt16
  return builder
}

/** A flat ring lying in the XZ plane with outer radius 1. Scale X and Z by the radius in cm. */
export function buildRing(thickness: number = 0.1, segments: number = 48): RenderMesh {
  const builder = newBuilder()
  const inner = 1 - thickness
  for (let s = 0; s <= segments; s++) {
    const a = (s / segments) * Math.PI * 2
    const c = Math.cos(a)
    const sn = Math.sin(a)
    builder.appendVerticesInterleaved([c * inner, 0, sn * inner, 0, 1, 0, s / segments, 0])
    builder.appendVerticesInterleaved([c, 0, sn, 0, 1, 0, s / segments, 1])
  }
  for (let s = 0; s < segments; s++) {
    const a = s * 2
    const b = a + 1
    const c = a + 2
    const d = a + 3
    // Both windings, so the ring shows from above and below.
    builder.appendIndices([a, b, c, c, b, d, a, c, b, c, d, b])
  }
  builder.updateMesh()
  return builder.getMesh()
}

/** A sphere of diameter 1 centred on the origin. */
export function buildSphere(rows: number = 10, segments: number = 16): RenderMesh {
  const builder = newBuilder()
  for (let r = 0; r <= rows; r++) {
    const t = (r / rows) * Math.PI
    const radius = Math.sin(t)
    const y = -Math.cos(t)
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2
      const x = radius * Math.cos(a)
      const z = radius * Math.sin(a)
      builder.appendVerticesInterleaved([x * 0.5, y * 0.5, z * 0.5, x, y, z, s / segments, r / rows])
    }
  }
  const stride = segments + 1
  for (let r = 0; r < rows; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * stride + s
      const b = a + 1
      const c = a + stride
      const d = c + 1
      builder.appendIndices([a, c, b, b, c, d, a, b, c, b, d, c])
    }
  }
  builder.updateMesh()
  return builder.getMesh()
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
