// DovePetSkyHole.ts
// Steps 2-4 of the walk-up: a crack and a spotlight on the floor at the hatch spot; when the
// wearer walks up, the crack opens onto a bright Magritte sky beneath the floor; an adult dove
// flies through that sky, upside down, and the egg "falls" up through the hole onto the floor.
//
// Owns: every crack / spotlight / hole / sky / adult-bird visual, all created under this
//   object at runtime (prefab-safe, cleared by reset() and destroyed with the area).
// API (DovePetMain drives it):
//   begin(spot, rotation, viewer)  crack + spotlight; opens by itself when the viewer is within
//                                   openRadiusCm (horizontally) of the spot
//   deliver(egg, restPos)           the adult bird crosses the sky and the egg rises out of the
//                                   hole to restPos (world, cm)
//   reset(), isOpen(), isBusy()
//   events: onOpened, onEggDelivered
// Must NOT: pick eggs, hatch, touch UI or audio.

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { sphere } from "./DovePetHatchEffects"

const CRACK_GROW_SEC = 1.4
const OPEN_SEC = 1.6
const BIRD_CROSS_SEC = 3.2
const EGG_RISE_SEC = 1.6
const SKY_DEPTH_CM = 40

const enum Phase {
  Hidden = 0,
  Crack = 1,
  Opening = 2,
  Open = 3,
  Delivering = 4,
  Delivered = 5
}

type Vert = number[]

@component
export class DovePetSkyHole extends BaseScriptComponent {
  @input
  @hint("Plain white material to tint (e.g. DoveEffects); cloned per part")
  baseMaterial: Material

  @input
  @allowUndefined
  @hint("Magritte cloud material for the clouds drifting in the sky (optional; baseMaterial otherwise)")
  cloudMaterial: Material

  @input
  @allowUndefined
  @hint("The adult dove (child of this object, disabled). Its front faces +Z.")
  adultBird: SceneObject

  @input
  @hint("Hole radius (cm)")
  holeRadiusCm: number = 35

  @input
  @hint("The crack opens when the wearer's head is this close to it, measured along the floor (cm)")
  openRadiusCm: number = 95

  @input
  @hint("Spotlight height above the floor (cm)")
  spotlightHeightCm: number = 230

  private onOpenedEvent = new Event<void>()
  readonly onOpened: PublicApi<void> = this.onOpenedEvent.publicApi()
  private onEggDeliveredEvent = new Event<void>()
  readonly onEggDelivered: PublicApi<void> = this.onEggDeliveredEvent.publicApi()

  private phase: Phase = Phase.Hidden
  private phaseStart = 0
  private spot: vec3 = vec3.zero()
  private rotation: quat = quat.quatIdentity()
  private viewer: Transform | null = null

  private root: SceneObject | null = null
  private crack: SceneObject | null = null
  private spotlight: SceneObject | null = null
  private lightPool: SceneObject | null = null
  private hole: SceneObject | null = null
  private clouds: SceneObject[] = []

  private egg: SceneObject | null = null
  private eggRest: vec3 = vec3.zero()
  private eggBaseScale: vec3 = vec3.one()
  private birdBaseScale: vec3 = vec3.one()
  private birdFrom: vec3 = vec3.zero()
  private birdTo: vec3 = vec3.zero()
  private eggLaunched = false

  onAwake(): void {
    if (this.adultBird && !isNull(this.adultBird)) {
      this.birdBaseScale = this.adultBird.getTransform().getLocalScale()
      this.adultBird.enabled = false
    }
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.clearVisuals())
  }

  isOpen(): boolean {
    return this.phase >= Phase.Open
  }

  /** True once the crack has started opening (the spot should no longer move). */
  isBusy(): boolean {
    return this.phase >= Phase.Opening
  }

  /** Crack and spotlight at the spot. Can be called again to move them until the crack opens. */
  begin(spot: vec3, rotation: quat, viewer: Transform | null): void {
    if (this.isBusy()) return
    this.spot = spot
    this.rotation = rotation
    this.viewer = viewer
    if (this.root === null) this.buildVisuals()
    const t = this.root!.getTransform()
    t.setWorldPosition(spot)
    t.setWorldRotation(rotation)
    if (this.phase !== Phase.Crack) {
      this.phase = Phase.Crack
      this.phaseStart = getTime()
      this.hole!.enabled = false
      this.crack!.enabled = true
      this.spotlight!.enabled = true
      this.lightPool!.enabled = true
      this.crack!.getTransform().setLocalScale(vec3.one().uniformScale(0.05))
    }
  }

  /** The adult bird crosses the sky under the floor and the egg rises out of the hole to restPos. */
  deliver(egg: SceneObject, restPos: vec3): void {
    if (this.phase < Phase.Open) return
    this.egg = egg
    this.eggRest = restPos
    this.eggBaseScale = egg.getTransform().getLocalScale()
    this.eggLaunched = false
    // Hide the egg deep in the sky until the bird lets it go.
    egg.getTransform().setWorldPosition(this.spot.add(new vec3(0, -SKY_DEPTH_CM + 6, 0)))
    egg.enabled = false

    // The bird crosses the sky from one side to the other, under the hole, seen through it.
    const right = this.rotation.multiplyVec3(vec3.right())
    const depth = new vec3(0, -SKY_DEPTH_CM * 0.65, 0)
    this.birdFrom = this.spot.add(depth).add(right.uniformScale(-this.holeRadiusCm * 0.75))
    this.birdTo = this.spot.add(depth).add(right.uniformScale(this.holeRadiusCm * 0.75))
    if (this.adultBird && !isNull(this.adultBird)) {
      this.adultBird.enabled = true
    }
    this.phase = Phase.Delivering
    this.phaseStart = getTime()
  }

  /** Hides everything; the next begin() starts from a closed crack again. */
  reset(): void {
    this.phase = Phase.Hidden
    this.egg = null
    if (this.root !== null) this.setAllEnabled(false)
    if (this.adultBird && !isNull(this.adultBird)) this.adultBird.enabled = false
  }

  // --- Timeline ------------------------------------------------------------------

  private onUpdate(): void {
    if (this.phase === Phase.Hidden || this.root === null) return
    const now = getTime()
    const t = now - this.phaseStart

    // The spotlight breathes so it draws the eye.
    if (this.spotlight!.enabled) {
      const pulse = 1 + 0.06 * Math.sin(now * 2.4)
      this.spotlight!.getTransform().setLocalScale(new vec3(pulse, 1, pulse))
    }

    switch (this.phase) {
      case Phase.Crack: {
        // Ugly crack: it grows in jerks, then waits for the wearer to walk up.
        const u = Math.min(1, t / CRACK_GROW_SEC)
        const jerky = Math.floor(u * 7) / 7
        const s = 0.05 + 0.95 * jerky
        this.crack!.getTransform().setLocalScale(new vec3(s, 1, s))
        if (u >= 1 && this.viewerIsNear()) {
          this.phase = Phase.Opening
          this.phaseStart = now
          this.hole!.enabled = true
          this.hole!.getTransform().setLocalScale(new vec3(0.01, 1, 0.01))
        }
        break
      }
      case Phase.Opening: {
        const u = Math.min(1, t / OPEN_SEC)
        const e = 1 - Math.pow(1 - u, 3)
        const shake = u < 0.6 ? 0.04 * Math.sin(now * 60) : 0
        this.hole!.getTransform().setLocalScale(new vec3(Math.max(0.01, e + shake), 1, Math.max(0.01, e + shake)))
        this.crack!.getTransform().setLocalScale(vec3.one().uniformScale(1 + 0.35 * e))
        // The spotlight dims as the sky's own light takes over.
        this.spotlight!.getTransform().setLocalScale(new vec3(1, 1 - 0.85 * e, 1))
        if (u >= 1) {
          this.phase = Phase.Open
          this.phaseStart = now
          this.spotlight!.enabled = false
          // The crack lines and the light pool would draw across the open sky.
          this.crack!.enabled = false
          this.lightPool!.enabled = false
          this.onOpenedEvent.invoke()
        }
        break
      }
      case Phase.Delivering:
        this.updateDelivery(t)
        break
    }
    this.driftClouds(now)
  }

  private updateDelivery(t: number): void {
    // Bird: crosses the sky upside down (the sky is below), flapping.
    const u = Math.min(1, t / BIRD_CROSS_SEC)
    if (this.adultBird && !isNull(this.adultBird)) {
      const bt = this.adultBird.getTransform()
      const pos = vec3.lerp(this.birdFrom, this.birdTo, u).add(new vec3(0, 4 * Math.sin(u * Math.PI * 3), 0))
      const dir = this.birdTo.sub(this.birdFrom).normalize()
      const yaw = Math.atan2(dir.x, dir.z)
      const flap = Math.sin(t * 14)
      const rot = quat
        .angleAxis(yaw, vec3.up())
        .multiply(quat.angleAxis(Math.PI, vec3.forward())) // belly up toward the hole
        .multiply(quat.angleAxis(0.15 * flap, vec3.right()))
      bt.setWorldPosition(pos)
      bt.setWorldRotation(rot)
      const b = this.birdBaseScale
      bt.setLocalScale(new vec3(b.x * (1 + 0.12 * flap), b.y * (1 - 0.05 * flap), b.z))
      if (u >= 1) this.adultBird.enabled = false
    }

    // Egg: let go as the bird passes under the hole, then "falls" up through it.
    const dropAt = BIRD_CROSS_SEC * 0.5
    if (this.egg === null || isNull(this.egg)) return
    const et = this.egg.getTransform()
    if (t < dropAt) return
    if (!this.eggLaunched) {
      this.eggLaunched = true
      this.egg.enabled = true
    }
    const v = Math.min(1, (t - dropAt) / EGG_RISE_SEC)
    const start = this.spot.add(new vec3(0, -SKY_DEPTH_CM * 0.55, 0))
    // Accelerate up, overshoot above the floor, settle onto the rest spot.
    let y: number
    if (v < 0.7) {
      const w = v / 0.7
      y = start.y + (this.eggRest.y + 14 - start.y) * (w * w)
    } else {
      const w = (v - 0.7) / 0.3
      y = this.eggRest.y + 14 * (1 - w) * (1 - w) + 2.5 * Math.sin(w * Math.PI) * (1 - w)
    }
    const xz = vec3.lerp(start, this.eggRest, Math.min(1, v * 1.4))
    et.setWorldPosition(new vec3(xz.x, y, xz.z))
    et.setLocalRotation(quat.angleAxis((1 - v) * 6, vec3.up()))
    const squash = v > 0.95 ? 1 - 0.12 * Math.sin(((v - 0.95) / 0.05) * Math.PI) : 1
    et.setLocalScale(new vec3(this.eggBaseScale.x / squash, this.eggBaseScale.y * squash, this.eggBaseScale.z / squash))
    if (v >= 1 && (u >= 1 || !this.adultBird)) {
      et.setWorldPosition(this.eggRest)
      et.setLocalScale(this.eggBaseScale)
      et.setLocalRotation(quat.quatIdentity())
      this.phase = Phase.Delivered
      this.onEggDeliveredEvent.invoke()
    }
  }

  private viewerIsNear(): boolean {
    if (this.viewer === null || isNull(this.viewer)) return true
    const p = this.viewer.getWorldPosition()
    const dx = p.x - this.spot.x
    const dz = p.z - this.spot.z
    return Math.sqrt(dx * dx + dz * dz) <= this.openRadiusCm
  }

  private driftClouds(now: number): void {
    for (let i = 0; i < this.clouds.length; i++) {
      const a = now * 0.25 + (i * Math.PI * 2) / this.clouds.length
      const r = this.holeRadiusCm * 0.55
      this.clouds[i].getTransform().setLocalPosition(new vec3(Math.cos(a) * r, -SKY_DEPTH_CM + 8 + i * 3, Math.sin(a) * r))
    }
  }

  // --- Visuals -----------------------------------------------------------------

  private buildVisuals(): void {
    const root = global.scene.createSceneObject("DoveSkyHole")
    root.setParent(this.getSceneObject())
    this.root = root

    // Crack: dark jagged branches on the floor.
    this.crack = this.makeObject("Crack", root, this.crackMesh(), this.tinted(new vec4(0.06, 0.05, 0.05, 1)))

    // Spotlight: a soft additive cone from high above, and a warm pool of light on the floor.
    const coneMat = this.tinted(new vec4(0.32, 0.3, 0.22, 1))
    this.makeAdditive(coneMat)
    this.spotlight = this.makeObject("Spotlight", root, this.coneMesh(this.spotlightHeightCm, this.holeRadiusCm * 1.5, 28), coneMat)
    const poolMat = this.tinted(new vec4(0.45, 0.42, 0.3, 1))
    this.makeAdditive(poolMat)
    this.lightPool = this.makeObject("LightPool", root, this.discMesh(this.holeRadiusCm * 1.6, 0.1, 40), poolMat)

    // Hole: a dark jagged rim, a well whose walls fade into sky, and the bright sky below.
    const hole = global.scene.createSceneObject("Hole")
    hole.setParent(root)
    this.hole = hole
    this.makeObject("Rim", hole, this.rimMesh(this.holeRadiusCm, 3.5), this.tinted(new vec4(0.08, 0.07, 0.06, 1)))
    this.makeObject("Well", hole, this.wellMesh(this.holeRadiusCm, SKY_DEPTH_CM, 36), this.tinted(new vec4(0.55, 0.78, 1.25, 1)))
    this.makeObject("Sky", hole, this.discMesh(this.holeRadiusCm * 1.02, -SKY_DEPTH_CM, 40), this.tinted(new vec4(0.6, 0.85, 1.5, 1)))

    const cloudMat = this.cloudMaterial ? this.cloudMaterial : this.tinted(new vec4(1.4, 1.4, 1.4, 1))
    const [sv, si] = sphere(8, 12)
    for (let i = 0; i < 3; i++) {
      const cloud = global.scene.createSceneObject("SkyCloud_" + i)
      cloud.setParent(hole)
      for (let k = 0; k < 4; k++) {
        const puff = this.makeObject("Puff", cloud, this.meshFrom(sv, si), cloudMat)
        const pt = puff.getTransform()
        const s = 2.2 + (k % 2) * 1.0
        pt.setLocalPosition(new vec3((k - 1.5) * 2.4, (k % 2) * 1.1, 0))
        pt.setLocalScale(new vec3(s, s * 0.8, s))
      }
      this.clouds.push(cloud)
    }
    this.setAllEnabled(false)
  }

  private setAllEnabled(on: boolean): void {
    const parts = [this.crack, this.spotlight, this.lightPool, this.hole]
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] !== null && !isNull(parts[i])) parts[i]!.enabled = on
    }
  }

  private clearVisuals(): void {
    if (this.root !== null && !isNull(this.root)) this.root.destroy()
    this.root = null
  }

  private tinted(color: vec4): Material {
    const m = this.baseMaterial.clone()
    m.mainPass.baseColor = color
    return m
  }

  private makeAdditive(m: Material): void {
    try {
      m.mainPass.blendMode = BlendMode.Add
      m.mainPass.depthWrite = false
      m.mainPass.twoSided = true
    } catch (e) {
      print("[DovePetSkyHole] Could not make the spotlight see-through: " + e)
    }
  }

  private makeObject(name: string, parent: SceneObject, mesh: RenderMesh, material: Material): SceneObject {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(parent)
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mesh
    rmv.mainMaterial = material
    return obj
  }

  private meshFrom(verts: number[], idx: number[]): RenderMesh {
    const mb = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 }
    ])
    mb.topology = MeshTopology.Triangles
    mb.indexType = MeshIndexType.UInt16
    mb.appendVerticesInterleaved(verts)
    mb.appendIndices(idx)
    mb.updateMesh()
    return mb.getMesh()
  }

  private build(quads: (cb: (v: Vert[]) => void) => void): RenderMesh {
    const verts: number[] = []
    const idx: number[] = []
    quads((q: Vert[]) => {
      const base = verts.length / 8
      for (let i = 0; i < q.length; i++) verts.push(...q[i])
      if (q.length === 4) idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
      else idx.push(base, base + 1, base + 2)
    })
    return this.meshFrom(verts, idx)
  }

  /** Branching jagged lines radiating from the centre, lying just above the floor (y = 0.2). */
  private crackMesh(): RenderMesh {
    let seed = 7
    const rnd = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const segs: [number, number, number, number, number][] = [] // x0 z0 x1 z1 width
    const branch = (x: number, z: number, ang: number, len: number, w: number, depth: number) => {
      let px = x
      let pz = z
      const steps = 4 + Math.floor(rnd() * 3)
      for (let s = 0; s < steps; s++) {
        ang += (rnd() - 0.5) * 1.1
        const l = len / steps
        const nx = px + Math.cos(ang) * l
        const nz = pz + Math.sin(ang) * l
        segs.push([px, pz, nx, nz, w * (1 - s / (steps + 1))])
        if (depth > 0 && rnd() < 0.35) branch(nx, nz, ang + (rnd() < 0.5 ? 0.9 : -0.9), len * 0.45, w * 0.6, depth - 1)
        px = nx
        pz = nz
      }
    }
    const arms = 7
    for (let i = 0; i < arms; i++) {
      branch(0, 0, (i / arms) * Math.PI * 2 + rnd() * 0.5, this.holeRadiusCm * (0.9 + rnd() * 0.7), 1.3, 2)
    }
    return this.build((quad) => {
      for (let i = 0; i < segs.length; i++) {
        const [x0, z0, x1, z1, w] = segs[i]
        const dx = x1 - x0
        const dz = z1 - z0
        const len = Math.max(1e-4, Math.sqrt(dx * dx + dz * dz))
        const ox = (-dz / len) * w * 0.5
        const oz = (dx / len) * w * 0.5
        const y = 0.2
        // Counter-clockwise seen from above.
        quad([
          [x0 - ox, y, z0 - oz, 0, 1, 0, 0, 0],
          [x0 + ox, y, z0 + oz, 0, 1, 0, 1, 0],
          [x1 + ox, y, z1 + oz, 0, 1, 0, 1, 1],
          [x1 - ox, y, z1 - oz, 0, 1, 0, 0, 1]
        ])
      }
    })
  }

  private discMesh(radius: number, y: number, segs: number): RenderMesh {
    return this.build((tri) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2
        const a1 = ((i + 1) / segs) * Math.PI * 2
        tri([
          [0, y, 0, 0, 1, 0, 0.5, 0.5],
          [Math.cos(a1) * radius, y, Math.sin(a1) * radius, 0, 1, 0, 1, 1],
          [Math.cos(a0) * radius, y, Math.sin(a0) * radius, 0, 1, 0, 0, 0]
        ])
      }
    })
  }

  /** A jagged dark ring around the hole's edge. */
  private rimMesh(radius: number, width: number): RenderMesh {
    const segs = 30
    let seed = 11
    const rnd = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const outer: number[] = []
    for (let i = 0; i < segs; i++) outer.push(radius + width * (0.4 + rnd()))
    return this.build((quad) => {
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs
        const a0 = (i / segs) * Math.PI * 2
        const a1 = (j / segs) * Math.PI * 2
        const y = 0.25
        quad([
          [Math.cos(a0) * radius, y, Math.sin(a0) * radius, 0, 1, 0, 0, 0],
          [Math.cos(a1) * radius, y, Math.sin(a1) * radius, 0, 1, 0, 1, 0],
          [Math.cos(a1) * outer[j], y, Math.sin(a1) * outer[j], 0, 1, 0, 1, 1],
          [Math.cos(a0) * outer[i], y, Math.sin(a0) * outer[i], 0, 1, 0, 0, 1]
        ])
      }
    })
  }

  /** The inside wall of the hole, from the floor down to the sky. */
  private wellMesh(radius: number, depth: number, segs: number): RenderMesh {
    return this.build((quad) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2
        const a1 = ((i + 1) / segs) * Math.PI * 2
        const c0 = Math.cos(a0)
        const s0 = Math.sin(a0)
        const c1 = Math.cos(a1)
        const s1 = Math.sin(a1)
        // Normals point inward, toward the hole's axis.
        quad([
          [c0 * radius, 0, s0 * radius, -c0, 0, -s0, 0, 1],
          [c0 * radius, -depth, s0 * radius, -c0, 0, -s0, 0, 0],
          [c1 * radius, -depth, s1 * radius, -c1, 0, -s1, 1, 0],
          [c1 * radius, 0, s1 * radius, -c1, 0, -s1, 1, 1]
        ])
      }
    })
  }

  /** An open cone from a point high above down to a circle on the floor. */
  private coneMesh(height: number, radius: number, segs: number): RenderMesh {
    return this.build((tri) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2
        const a1 = ((i + 1) / segs) * Math.PI * 2
        tri([
          [0, height, 0, 0, 1, 0, 0.5, 1],
          [Math.cos(a0) * radius, 0.3, Math.sin(a0) * radius, Math.cos(a0), 0.2, Math.sin(a0), 0, 0],
          [Math.cos(a1) * radius, 0.3, Math.sin(a1) * radius, Math.cos(a1), 0.2, Math.sin(a1), 1, 0]
        ])
      }
    })
  }
}
