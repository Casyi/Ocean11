// SkyWater.ts
// Shapes for the Magritte table, built in code (cm): a lathe (a bottle or a wine glass from its
// side profile) and an endless stream of sky water whose picture flows along it and whose edge
// ripples. Not a component: BreadTable uses it.
//
//   SkyWater.lathe(profile, segments)   profile = [[radius, y], ...] from the bottom up
//   const s = new SkyStream(parent, material); s.update(from, dir, to, t)

const TWO_PI = Math.PI * 2

function builder(): MeshBuilder {
  const mb = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3 },
    { name: "texture0", components: 2 },
  ])
  mb.topology = MeshTopology.Triangles
  mb.indexType = MeshIndexType.UInt16
  return mb
}

function ringIndices(mb: MeshBuilder, rings: number, seg: number): void {
  const idx: number[] = []
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j
      const b = a + seg + 1
      idx.push(a, a + 1, b, a + 1, b + 1, b)
    }
  }
  mb.appendIndices(idx)
}

export const SkyWater = {
  /** A round shape turned from its side profile ([radius, y] cm, bottom to top). */
  lathe(profile: number[][], seg: number = 28): RenderMesh {
    const mb = builder()
    const top = Math.max(0.001, profile[profile.length - 1][1])
    const v: number[] = []
    for (let i = 0; i < profile.length; i++) {
      const [r, y] = profile[i]
      const p0 = profile[Math.max(0, i - 1)]
      const p1 = profile[Math.min(profile.length - 1, i + 1)]
      const dr = p1[0] - p0[0]
      const dy = p1[1] - p0[1]
      const len = Math.max(0.0001, Math.sqrt(dr * dr + dy * dy))
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * TWO_PI
        const c = Math.cos(a)
        const s = Math.sin(a)
        v.push(r * c, y, r * s, (c * dy) / len, -dr / len, (s * dy) / len, j / seg, y / top)
      }
    }
    mb.appendVerticesInterleaved(v)
    ringIndices(mb, profile.length, seg)
    mb.updateMesh()
    return mb.getMesh()
  },

  /** A flat square of `size` cm facing +Z (both sides shown by the material): the sky portal. */
  square(size: number): RenderMesh {
    const mb = builder()
    const h = size / 2
    mb.appendVerticesInterleaved([-h, -h, 0, 0, 0, 1, 0, 0, h, -h, 0, 0, 0, 1, 1, 0, h, h, 0, 0, 0, 1, 1, 1, -h, h, 0, 0, 0, 1, 0, 1])
    mb.appendIndices([0, 1, 2, 0, 2, 3])
    mb.updateMesh()
    return mb.getMesh()
  },

  /** Dresses every mesh under `obj` in a picture (the sky, a photo...): the Magritte trick that
   *  works on anything, like the photo birds. One material per call, shared by its meshes. */
  skin(obj: SceneObject, base: Material, picture: Texture): Material {
    const m = SkyWater.skyMaterial(base, picture)
    const visit = (o: SceneObject) => {
      const n = o.getComponentCount("Component.RenderMeshVisual")
      for (let i = 0; i < n; i++) {
        const v = o.getComponentByIndex("Component.RenderMeshVisual", i) as RenderMeshVisual
        if (v) v.mainMaterial = m
      }
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    visit(obj)
    return m
  },

  /** A see-through glass look (a pale tint, no depth write, both sides). */
  glassMaterial(base: Material): Material {
    const m = base.clone()
    try {
      m.mainPass.baseColor = new vec4(0.82, 0.92, 1, 0.22)
      m.mainPass.blendMode = BlendMode.Normal
      m.mainPass.depthWrite = false
      m.mainPass.twoSided = true
    } catch (e) {}
    return m
  },

  /** The sky as water: the cloudscape picture, both sides. */
  skyMaterial(base: Material, sky: Texture | null): Material {
    const m = base.clone()
    try {
      m.mainPass.baseColor = sky ? new vec4(1, 1, 1, 1) : new vec4(0.5, 0.7, 1, 1)
      if (sky) m.mainPass.baseTex = sky
      m.mainPass.twoSided = true
    } catch (e) {}
    return m
  },
}

const RINGS = 26
const SEG = 10

/** An endless stream of sky water: a thin tube along a curve, its picture sliding down it. */
export class SkyStream {
  readonly obj: SceneObject
  private mb: MeshBuilder

  constructor(parent: SceneObject, material: Material) {
    this.obj = global.scene.createSceneObject("SkyStream")
    this.obj.setParent(parent)
    this.mb = builder()
    const v: number[] = []
    for (let i = 0; i < RINGS * (SEG + 1); i++) v.push(0, 0, 0, 0, 1, 0, 0, 0)
    this.mb.appendVerticesInterleaved(v)
    ringIndices(this.mb, RINGS, SEG)
    this.mb.updateMesh()
    const rmv = this.obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = this.mb.getMesh()
    rmv.mainMaterial = material
  }

  /** From the spout (pouring along dir) to `to`, in world cm (the object stays at the origin). */
  update(from: vec3, dir: vec3, to: vec3, t: number, radiusCm: number = 0.9): void {
    const parentInv = this.obj.getTransform().getInvertedWorldTransform()
    const ctrl = from.add(dir.normalize().uniformScale(Math.min(8, from.distance(to) * 0.35)))
    const pt = (u: number) => {
      const a = vec3.lerp(from, ctrl, u)
      return vec3.lerp(a, vec3.lerp(ctrl, to, u), u)
    }
    for (let i = 0; i < RINGS; i++) {
      const u = i / (RINGS - 1)
      const p = pt(u)
      const q = pt(Math.min(1, u + 0.02))
      const back = pt(Math.max(0, u - 0.02))
      let tan = q.sub(back)
      tan = tan.length > 0.0001 ? tan.normalize() : vec3.down()
      let side = tan.cross(vec3.forward())
      if (side.length < 0.1) side = tan.cross(vec3.right())
      side = side.normalize()
      const up = side.cross(tan).normalize()
      // Thins as it falls (it speeds up), with a ripple running down the stream.
      const thin = 1 - 0.35 * u
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * TWO_PI
        const ripple = 1 + 0.12 * Math.sin(u * 22 - t * 16 + j * 0.9) + 0.05 * Math.sin(u * 47 + t * 9 + j * 2.1)
        const r = radiusCm * thin * ripple
        const n = side.uniformScale(Math.cos(a)).add(up.uniformScale(Math.sin(a)))
        const w = parentInv.multiplyPoint(p.add(n.uniformScale(r)))
        const vIdx = i * (SEG + 1) + j
        this.mb.setVertexInterleaved(vIdx, [w.x, w.y, w.z, n.x, n.y, n.z, j / SEG, u * 1.5 - t * 0.9])
      }
    }
    this.mb.updateMesh()
  }
}
