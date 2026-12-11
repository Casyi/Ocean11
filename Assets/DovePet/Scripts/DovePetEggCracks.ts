// DovePetEggCracks.ts
// Glowing cracks on the egg's shell: thin jagged ribbons that lie on the shell, lit warm gold
// from inside, with a soft glow leaking round them. Light reads on the additive SPECS display;
// dark lines would be invisible.
// Stage 1: one zigzag crack round the upper half, running both ways from the front, with a few
// short branches. Stage 2: the crack runs on until it nearly closes round the egg, plus more
// branches. Cracks grow along their length when they appear and breathe slightly.
// Plain class (not a component): DovePetHatchController creates it on the egg slot and calls
// update() each frame. Everything sits under one object parented to the slot, so the cracks move,
// wobble and squash with the egg; destroy() removes them.

import { buildLineTexture, seededRandom } from "../../Behaviour/GroundLines"

const LIFT_CM = 0.16 // the cracks float this far off the shell
const HALO_LIFT_CM = 0.1
const MAIN_HALF_W = 0.27 // half-width of the main crack ribbon (cm)
const BRANCH_HALF_W = 0.18
const HALO_MUL = 4 // the glow is this many times wider than the crack
const EDGE_CM = 0.7 // length of the pointed tip while a crack runs
const GROW_SEC = [0.42, 0.5] // how long each stage takes to run out
const CORE_COLOR = new vec3(1.0, 0.74, 0.3)
const HALO_COLOR = new vec3(1.0, 0.5, 0.12)
const HALO_LEVEL = 0.6
const BREATHE_HZ = 0.7
const STEP_CM = 0.45 // ribbons are split into pieces this long so they hug the shell
const PROFILE_C = 0.09 // how much narrower the top of the egg is than the bottom
const FLAT_V = 0.25 // GroundLines texture: bright core across the strip

type Node = { p: vec3; n: vec3; side: vec3; d: number; w: number }
type Line = Node[]

let lineTexture: Texture | null = null

function smooth(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** One stage of cracks: a core mesh and a glow mesh that open together. */
class CrackStage {
  readonly reach: number
  private lines: Line[]
  private core: MeshBuilder
  private halo: MeshBuilder
  private start = -1
  private done = false
  private grow: number

  constructor(lines: Line[], grow: number) {
    this.lines = lines
    this.grow = grow
    let reach = 0
    for (const l of lines) for (const n of l) reach = Math.max(reach, n.d)
    this.reach = reach
    this.core = newBuilder()
    this.halo = newBuilder()
    let first = 0
    for (const line of lines) {
      for (const n of line) {
        // Closed to begin with: every strip has no width.
        this.core.appendVerticesInterleaved([n.p.x, n.p.y, n.p.z, n.n.x, n.n.y, n.n.z, 0, FLAT_V])
        this.core.appendVerticesInterleaved([n.p.x, n.p.y, n.p.z, n.n.x, n.n.y, n.n.z, 1, FLAT_V])
        this.halo.appendVerticesInterleaved([n.p.x, n.p.y, n.p.z, n.n.x, n.n.y, n.n.z, 0, FLAT_V])
        this.halo.appendVerticesInterleaved([n.p.x, n.p.y, n.p.z, n.n.x, n.n.y, n.n.z, 1, FLAT_V])
      }
      for (let i = 0; i + 1 < line.length; i++) {
        const a = first + i * 2
        const b = a + 2
        // Both windings, so the ribbon shows from either side.
        const quad = [a, a + 1, b + 1, a, b + 1, b, a, b + 1, a + 1, a, b, b + 1]
        this.core.appendIndices(quad)
        this.halo.appendIndices(quad)
      }
      first += line.length * 2
    }
    this.core.updateMesh()
    this.halo.updateMesh()
  }

  coreMesh(): RenderMesh {
    return this.core.getMesh()
  }

  haloMesh(): RenderMesh {
    return this.halo.getMesh()
  }

  open(now: number): void {
    if (this.start < 0) this.start = now
  }

  update(now: number): void {
    if (this.start < 0 || this.done) return
    const u = Math.min(1, (now - this.start) / this.grow)
    const e = 1 - (1 - u) * (1 - u) // fast at first, like a crack running
    this.setReveal(e * (this.reach + EDGE_CM))
    if (u >= 1) this.done = true
  }

  private setReveal(dist: number): void {
    let first = 0
    for (const line of this.lines) {
      for (let i = 0; i < line.length; i++) {
        const n = line[i]
        const open = smooth((dist - n.d) / EDGE_CM)
        const w = n.w * open
        const c = n.p.add(n.n.uniformScale(LIFT_CM))
        const l = c.add(n.side.uniformScale(w))
        const r = c.sub(n.side.uniformScale(w))
        const v = first + i * 2
        this.core.setVertexInterleaved(v, [l.x, l.y, l.z, n.n.x, n.n.y, n.n.z, 0, FLAT_V])
        this.core.setVertexInterleaved(v + 1, [r.x, r.y, r.z, n.n.x, n.n.y, n.n.z, 1, FLAT_V])
        const hw = w * HALO_MUL
        const hc = n.p.add(n.n.uniformScale(HALO_LIFT_CM))
        const hl = hc.add(n.side.uniformScale(hw))
        const hr = hc.sub(n.side.uniformScale(hw))
        this.halo.setVertexInterleaved(v, [hl.x, hl.y, hl.z, n.n.x, n.n.y, n.n.z, 0, FLAT_V])
        this.halo.setVertexInterleaved(v + 1, [hr.x, hr.y, hr.z, n.n.x, n.n.y, n.n.z, 1, FLAT_V])
      }
      first += line.length * 2
    }
    this.core.updateMesh()
    this.halo.updateMesh()
  }
}

export class DovePetEggCracks {
  private root: SceneObject
  private stages: CrackStage[] = []
  private coreMat: Material | null = null
  private haloMat: Material | null = null
  private intensity = 1
  private pulseStart = -10
  // The egg's shape, in the root's space (cm, the slot's axes, +Z toward the viewer).
  private cx = 0
  private cz = 0
  private y0 = 0
  private h = 14
  private rx = 5
  private rz = 5
  private gMax = 1
  private front: vec3 = vec3.zero()

  /**
   * Builds (closed) cracks on the egg slot `egg`, fitted to the egg mesh `visual`.
   * `fallback` is used when the glow material cannot be loaded.
   */
  constructor(egg: SceneObject, visual: RenderMeshVisual | null, fallback: Material | null, seed: number) {
    this.root = global.scene.createSceneObject("EggCracks")
    this.root.setParent(egg)
    const t = this.root.getTransform()
    t.setLocalPosition(vec3.zero())
    t.setLocalRotation(quat.quatIdentity())
    const s = egg.getTransform().getWorldScale()
    t.setLocalScale(new vec3(1 / Math.max(1e-4, s.x), 1 / Math.max(1e-4, s.y), 1 / Math.max(1e-4, s.z)))
    this.measure(visual)
    this.prepareMaterials(fallback)
    const random = seededRandom(seed)
    const [one, two] = this.buildLines(random)
    this.stages.push(new CrackStage(one, GROW_SEC[0]), new CrackStage(two, GROW_SEC[1]))
    const order = visual && !isNull(visual) ? visual.getRenderOrder() + 1 : 1
    for (const st of this.stages) {
      this.addVisual("EggCrackGlow", st.haloMesh(), this.haloMat, order)
      this.addVisual("EggCrackLine", st.coreMesh(), this.coreMat, order + 1)
    }
    this.applyColors(getTime())
  }

  /** Opens stage 1 or 2: its cracks run out from the front. */
  open(stage: number): void {
    const st = this.stages[stage - 1]
    if (st) st.open(getTime())
  }

  /** 1 = normal; higher pours more light out (the build-up just before the shell bursts). */
  setIntensity(k: number): void {
    this.intensity = k
  }

  /** A gentle brightening, to catch the eye when nothing has happened for a while. */
  pulse(): void {
    this.pulseStart = getTime()
  }

  /** World point on the front of the main crack, and the shell's outward direction there. */
  frontPoint(): { at: vec3; out: vec3 } {
    const m = this.root.getTransform().getWorldTransform()
    const at = m.multiplyPoint(this.front)
    const o = m.multiplyPoint(this.front.add(new vec3(0, 0, 1)))
    const out = o.sub(at)
    return { at, out: out.length > 1e-4 ? out.normalize() : vec3.forward() }
  }

  update(): void {
    if (isNull(this.root)) return
    const now = getTime()
    for (const st of this.stages) st.update(now)
    this.applyColors(now)
  }

  destroy(): void {
    if (!isNull(this.root)) this.root.destroy()
  }

  // ---------------------------------------------------------------------------

  private applyColors(now: number): void {
    const breathe = 0.86 + 0.14 * Math.sin(now * Math.PI * 2 * BREATHE_HZ)
    const p = now - this.pulseStart
    const pulse = p >= 0 && p < 1.2 ? 0.5 * Math.sin((p / 1.2) * Math.PI) : 0
    const k = breathe * this.intensity + pulse
    if (this.coreMat) {
      // Over 1 the core turns white-hot.
      const w = Math.max(0, Math.min(1, k - 1))
      const c = vec3.lerp(CORE_COLOR, vec3.one(), w).uniformScale(Math.min(1, k))
      this.coreMat.mainPass.baseColor = new vec4(c.x, c.y, c.z, 1)
    }
    if (this.haloMat) {
      const c = HALO_COLOR.uniformScale(Math.min(1, HALO_LEVEL * k))
      this.haloMat.mainPass.baseColor = new vec4(c.x, c.y, c.z, 1)
    }
  }

  private addVisual(name: string, mesh: RenderMesh, mat: Material | null, order: number): void {
    if (!mat) return
    const obj = global.scene.createSceneObject(name)
    obj.setParent(this.root)
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mesh
    rmv.mainMaterial = mat
    rmv.setRenderOrder(order)
  }

  private prepareMaterials(fallback: Material | null): void {
    let base: Material | null = null
    try {
      base = requireAsset("../../Behaviour/Materials/FootprintGlow.mat") as Material
    } catch (e) {
      base = null
    }
    if (!base || isNull(base)) base = fallback && !isNull(fallback) ? fallback : null
    if (!base) {
      print("[DovePetEggCracks] no glow material - cracks are not drawn")
      return
    }
    if (lineTexture === null) lineTexture = buildLineTexture()
    this.coreMat = base.clone()
    this.haloMat = base.clone()
    for (const m of [this.coreMat, this.haloMat]) {
      try {
        if (lineTexture) m.mainPass.baseTex = lineTexture
        m.mainPass.depthWrite = false
      } catch (e) {}
    }
  }

  /** Fits the egg profile to the mesh's bounds, measured in the root's space. */
  private measure(visual: RenderMeshVisual | null): void {
    if (visual && !isNull(visual) && !isNull(visual.mesh)) {
      const a = visual.mesh.aabbMin
      const b = visual.mesh.aabbMax
      const toWorld = visual.getTransform().getWorldTransform()
      const toRoot = this.root.getTransform().getInvertedWorldTransform()
      let lo = new vec3(1e9, 1e9, 1e9)
      let hi = new vec3(-1e9, -1e9, -1e9)
      for (let i = 0; i < 8; i++) {
        const c = new vec3(i & 1 ? b.x : a.x, i & 2 ? b.y : a.y, i & 4 ? b.z : a.z)
        const p = toRoot.multiplyPoint(toWorld.multiplyPoint(c))
        lo = vec3.min(lo, p)
        hi = vec3.max(hi, p)
      }
      if (hi.y - lo.y > 1) {
        this.cx = (lo.x + hi.x) / 2
        this.cz = (lo.z + hi.z) / 2
        this.y0 = lo.y
        this.h = hi.y - lo.y
        this.rx = (hi.x - lo.x) / 2
        this.rz = (hi.z - lo.z) / 2
      }
    }
    let g = 0
    for (let i = 0; i <= 200; i++) g = Math.max(g, this.rawProfile(-1 + i / 100))
    this.gMax = g
  }

  /** Egg outline (Hugelschaffer): s = -1 at the bottom, 1 at the top. Narrower at the top. */
  private rawProfile(s: number): number {
    const c = PROFILE_C
    return Math.sqrt(Math.max(0, 1 - s * s) / (1 + 4 * c * s + 4 * c * c))
  }

  /** Point on the shell at angle a (0 = front, +Z) and height fraction f (0 bottom, 1 top). */
  private shell(a: number, f: number): { p: vec3; n: vec3 } {
    const g = (ff: number) => this.rawProfile(2 * ff - 1) / this.gMax
    const r = g(f)
    const y = this.y0 + f * this.h
    const p = new vec3(this.cx + Math.sin(a) * this.rx * r, y, this.cz + Math.cos(a) * this.rz * r)
    // Normal of the surface of revolution: outward, tilted by the slope of the outline.
    const df = 0.01
    const dr = ((g(f + df) - g(f - df)) / (2 * df * this.h)) * (this.rx + this.rz) * 0.5
    const n = new vec3(Math.sin(a) / Math.max(0.1, this.rx), -dr / ((this.rx + this.rz) * 0.5), Math.cos(a) / Math.max(0.1, this.rz))
    return { p, n: n.normalize() }
  }

  /** Turns a path of (angle, height) points into ribbon nodes that hug the shell. */
  private toLine(path: { a: number; f: number }[], startD: number, halfW: number, taperStart: boolean): Line {
    const pts: { p: vec3; n: vec3 }[] = []
    for (let i = 0; i < path.length; i++) {
      if (i === 0) {
        pts.push(this.shell(path[0].a, path[0].f))
        continue
      }
      const A = path[i - 1]
      const B = path[i]
      const chord = this.shell(A.a, A.f).p.distance(this.shell(B.a, B.f).p)
      const k = Math.max(1, Math.ceil(chord / STEP_CM))
      for (let j = 1; j <= k; j++) {
        const u = j / k
        pts.push(this.shell(A.a + (B.a - A.a) * u, A.f + (B.f - A.f) * u))
      }
    }
    const line: Line = []
    let d = startD
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) d += pts[i].p.distance(pts[i - 1].p)
      const prev = pts[Math.max(0, i - 1)].p
      const next = pts[Math.min(pts.length - 1, i + 1)].p
      let tan = next.sub(prev)
      tan = tan.length > 1e-5 ? tan.normalize() : vec3.up()
      let side = pts[i].n.cross(tan)
      side = side.length > 1e-5 ? side.normalize() : vec3.right()
      const along = pts.length > 1 ? i / (pts.length - 1) : 0
      // Thin to a point at the far tip (and at the start for branches).
      let w = halfW * (0.35 + 0.65 * Math.pow(1 - along, 0.6))
      if (i === pts.length - 1) w = 0
      if (taperStart) w *= smooth(along / 0.25) * 0.8 + 0.2
      line.push({ p: pts[i].p, n: pts[i].n, side, d, w })
    }
    return line
  }

  /** Zigzag from angle a0 toward a1 around height f0; returns the path. */
  private zigzag(random: () => number, a0: number, a1: number, f0: number, startF: number): { a: number; f: number }[] {
    const path: { a: number; f: number }[] = [{ a: a0, f: startF }]
    const dir = a1 > a0 ? 1 : -1
    let a = a0
    let drift = startF - f0
    let flip = random() < 0.5 ? 1 : -1
    while (dir * (a1 - a) > 0.02) {
      a += dir * (0.15 + random() * 0.12)
      if (dir * (a - a1) > 0) a = a1
      drift = drift * 0.75 + (random() - 0.5) * 0.04
      flip = -flip
      const jag = flip * (0.018 + random() * 0.03)
      path.push({ a, f: Math.min(0.8, Math.max(0.45, f0 + drift + jag)) })
    }
    return path
  }

  /** A short branch from a crack point, mostly up or down the shell. */
  private branch(random: () => number, from: { a: number; f: number }, up: boolean, lenCm: number): { a: number; f: number }[] {
    const path = [from]
    const steps = Math.max(2, Math.round(lenCm / 0.6))
    const df = (0.6 / this.h) * (up ? 1 : -1)
    let a = from.a
    let f = from.f
    let lean = (random() - 0.5) * 0.12
    for (let i = 0; i < steps; i++) {
      lean = lean * 0.6 + (random() - 0.5) * 0.14
      a += lean
      f += df * (0.7 + random() * 0.4)
      path.push({ a, f: Math.min(0.9, Math.max(0.3, f)) })
    }
    return path
  }

  /** Stage 1 and stage 2 lines. Angle 0 faces the viewer. */
  private buildLines(random: () => number): [Line[], Line[]] {
    const f0 = 0.6
    const reach1 = 1.95 // about 112 degrees each way
    const reach2 = 2.95 // about 169 degrees: nearly closed
    const one: Line[] = []
    const two: Line[] = []
    const startF = f0 + (random() - 0.5) * 0.03
    for (const side of [1, -1]) {
      const path1 = this.zigzag(random, 0, side * reach1, f0, startF)
      const line1 = this.toLine(path1, 0, MAIN_HALF_W, false)
      // Full width at the end of stage 1, where stage 2 carries on.
      for (let i = Math.max(0, line1.length - 4); i < line1.length; i++) line1[i].w = MAIN_HALF_W * 0.55
      one.push(line1)
      if (side === 1) this.front = line1[0].p.add(line1[0].n.uniformScale(LIFT_CM))
      // Stage 1 branches: one or two per side.
      const nb = side === 1 ? 2 : 1
      for (let b = 0; b < nb; b++) {
        const k = Math.floor(path1.length * (0.25 + 0.5 * random()))
        const at = path1[Math.min(path1.length - 2, Math.max(1, k))]
        const d = this.toLine(path1.slice(0, path1.indexOf(at) + 1), 0, 0, false)
        const startD = d[d.length - 1].d
        one.push(this.toLine(this.branch(random, at, b % 2 === 0, 1.3 + random() * 1.1), startD, BRANCH_HALF_W, true))
      }
      // Stage 2: the crack runs on round the back.
      const last = path1[path1.length - 1]
      const path2 = this.zigzag(random, last.a, side * reach2, f0, last.f)
      two.push(this.toLine(path2, 0, MAIN_HALF_W * 0.9, false))
      for (let b = 0; b < 2; b++) {
        const k = Math.floor(path2.length * (0.2 + 0.6 * random()))
        const at = path2[Math.min(path2.length - 2, Math.max(1, k))]
        const d = this.toLine(path2.slice(0, path2.indexOf(at) + 1), 0, 0, false)
        two.push(this.toLine(this.branch(random, at, b === 0, 1.2 + random() * 1.2), d[d.length - 1].d, BRANCH_HALF_W, true))
      }
      // And new branches off the first crack, near the front.
      const k = Math.floor(path1.length * (0.15 + 0.35 * random()))
      const at = path1[Math.min(path1.length - 2, Math.max(1, k))]
      two.push(this.toLine(this.branch(random, at, side === -1, 1.6 + random() * 1.2), random() * 1.2, BRANCH_HALF_W, true))
    }
    return [one, two]
  }
}

function newBuilder(): MeshBuilder {
  const mb = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3 },
    { name: "texture0", components: 2 }
  ])
  mb.topology = MeshTopology.Triangles
  mb.indexType = MeshIndexType.UInt16
  return mb
}
