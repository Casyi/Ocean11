// Squish.ts
// Makes any thing in the weird world pokable and stretchable:
//   poke (a short touch or click)  -> it squashes and wobbles back, with a sound
//   pinch and pull                 -> it stretches along the pull
//   pull too far                   -> it bursts into bits of itself, then grows back
// In the editor, holding the mouse on it stretches it more and more until it bursts.
//
//   Squish.add(holder, radiusCm, model, sphereMesh)
// `holder` is the thing's root (its scale is owned by Squish); `model` is the child that holds its
// visuals (hidden while burst). Pieces are small spheres in the thing's own material.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Sounds } from "../Core/Scripts/Sounds"

const TAP_SEC = 0.35
const BURST_AT = 2.3 // stretch factor that bursts it
const REGROW_SEC = 2.6
const PIECES = 14

type Piece = { o: SceneObject; v: vec3; t: number; s: number }

export class SquishThing {
  holder: SceneObject
  model: SceneObject
  radius: number
  sphere: RenderMesh | null
  base: vec3
  private stretchHeard = false
  private pressT = -1
  private pressAt: vec3 | null = null
  private pull = vec3.zero()
  private stretch = 1
  private wobble = 0
  private wobbleV = 0
  private burstT = -1
  private pieces: Piece[] = []
  private editor = false
  onBurst: (() => void) | null = null
  /** Bits for things made without a sphere mesh (the dove): set by the world scripts. */
  static defaultSphere: RenderMesh | null = null
  /** A size that changes (a growing bird): its touch radius in cm, asked every frame. */
  radiusFn: (() => number) | null = null
  private shape: SphereShape | null = null
  onPoke: (() => void) | null = null

  constructor(holder: SceneObject, radius: number, model: SceneObject, sphere: RenderMesh | null, interactive: boolean = true) {
    this.holder = holder
    this.model = model
    this.radius = radius
    this.sphere = sphere
    this.base = holder.getTransform().getLocalScale()
    try {
      this.editor = global.deviceInfoSystem.isEditor()
    } catch (e) {}
    if (!interactive) return
    const grip = global.scene.createSceneObject("SquishGrip")
    grip.setParent(holder)
    const collider = grip.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    // The grip lives under the scaled holder: its radius is in the holder's units.
    const sx = Math.max(0.0001, this.base.x)
    shape.radius = radius / sx
    collider.shape = shape
    this.shape = shape
    const inter = grip.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7
    inter.colliders = [collider]
    inter.onTriggerStart.add((e: any) => {
      if (this.burstT >= 0) return
      this.pressT = 0
      this.stretchHeard = false
      this.pressAt = this.point(e)
      this.pull = vec3.zero()
    })
    inter.onTriggerUpdate.add((e: any) => {
      if (this.pressT < 0) return
      const p = this.point(e)
      if (p && this.pressAt) this.pull = p.sub(this.pressAt)
      if (!this.stretchHeard && this.pull.length > 6) {
        this.stretchHeard = true
        Sounds.play("stretch", this.holder.getTransform().getWorldPosition())
      }
    })
    const end = () => {
      if (this.pressT < 0) return
      const tap = this.pressT < TAP_SEC && this.pull.length < 4
      this.pressT = -1
      if (tap) this.poke()
      else {
        // Let go: it snaps back with a wobble.
        this.wobble = this.stretch - 1
        this.wobbleV = 0
        this.stretch = 1
        this.pull = vec3.zero()
      }
    }
    inter.onTriggerEnd.add(end)
    inter.onTriggerCanceled.add(end)
  }

  /** For an owner that handles the touch itself: how long it has been held still (0 = let go). */
  holdStill(sec: number): void {
    if (this.burstT >= 0) return
    if (sec <= TAP_SEC) {
      if (this.stretch > 1) {
        this.wobble = this.stretch - 1
        this.wobbleV = 0
        this.stretch = 1
      }
      return
    }
    this.stretch = 1 + ((sec - TAP_SEC) * 0.9 * this.radius) / Math.max(1, this.radius)
    if (this.stretch >= BURST_AT) this.burst()
  }

  isBurst(): boolean {
    return this.burstT >= 0
  }

  poke(): void {
    this.wobble = -0.35
    this.wobbleV = 0
    Sounds.play("hatch_pop", this.holder.getTransform().getWorldPosition())
    if (this.onPoke) this.onPoke()
  }

  update(dt: number): void {
    const tr = this.holder.getTransform()
    if (this.radiusFn) {
      this.radius = Math.max(1, this.radiusFn())
      const ws = tr.getWorldScale().x
      if (this.shape && ws > 0.0001) this.shape.radius = this.radius / ws
    }
    if (this.burstT >= 0) {
      this.burstT += dt
      this.updatePieces(dt)
      if (this.burstT > REGROW_SEC) {
        // Grows back from nothing.
        const g = Math.min(1, (this.burstT - REGROW_SEC) / 0.6)
        if (!this.model.enabled) {
          this.model.enabled = true
          Sounds.play("hatch_pop", tr.getWorldPosition())
        }
        const k = 1 - Math.pow(1 - g, 3) * 1 + 0.12 * Math.sin(g * Math.PI)
        tr.setLocalScale(this.base.uniformScale(Math.max(0.01, k)))
        if (g >= 1 && this.pieces.length === 0) {
          this.burstT = -1
          tr.setLocalScale(this.base)
        }
      }
      return
    }
    if (this.pressT >= 0) {
      this.pressT += dt
      let amount = this.pull.length
      // In the editor (a mouse, no pull to speak of): holding stretches it up.
      if (this.editor && this.pressT > TAP_SEC) amount = Math.max(amount, (this.pressT - TAP_SEC) * this.radius * 0.9)
      this.stretch = 1 + amount / Math.max(1, this.radius)
      if (this.stretch >= BURST_AT) {
        this.burst()
        return
      }
    }
    // A damped spring for the wobble.
    this.wobbleV += (-60 * this.wobble - 7 * this.wobbleV) * dt
    this.wobble += this.wobbleV * dt
    const dir = this.pull.length > 2 ? this.pull.normalize() : vec3.up()
    const s = this.stretch + this.wobble
    // Stretch along the pull, thinner across it (roughly keeping its volume).
    const across = 1 / Math.sqrt(Math.max(0.2, s))
    const ax = Math.abs(dir.x)
    const ay = Math.abs(dir.y)
    const az = Math.abs(dir.z)
    const f = (a: number) => across + (s - across) * a
    tr.setLocalScale(new vec3(this.base.x * f(ax), this.base.y * f(ay), this.base.z * f(az)))
  }

  private burst(): void {
    this.pressT = -1
    this.stretch = 1
    this.wobble = 0
    this.wobbleV = 0
    this.pull = vec3.zero()
    this.burstT = 0
    const tr = this.holder.getTransform()
    const at = tr.getWorldPosition()
    Sounds.play("egg_crack", at)
    const mat = this.firstMaterial(this.model)
    this.model.enabled = false
    tr.setLocalScale(this.base)
    if (!this.sphere) this.sphere = SquishThing.defaultSphere
    if (this.sphere) {
      for (let i = 0; i < PIECES; i++) {
        const o = global.scene.createSceneObject("SquishBit")
        const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
        v.mesh = this.sphere
        if (mat) v.mainMaterial = mat
        const s = this.radius * (0.12 + Math.random() * 0.14)
        const dir = new vec3(Math.random() - 0.5, Math.random() * 0.8 + 0.1, Math.random() - 0.5).normalize()
        o.getTransform().setWorldPosition(at.add(dir.uniformScale(this.radius * 0.4)))
        o.getTransform().setWorldScale(new vec3(s, s * 0.8, s).uniformScale(1 / this.sphereSize()))
        this.pieces.push({ o, v: dir.uniformScale(120 + Math.random() * 140), t: 0, s })
      }
    }
    if (this.onBurst) this.onBurst()
  }

  private updatePieces(dt: number): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i]
      p.t += dt
      p.v = p.v.add(new vec3(0, -380 * dt, 0))
      const tr = p.o.getTransform()
      tr.setWorldPosition(tr.getWorldPosition().add(p.v.uniformScale(dt)))
      const k = Math.max(0, 1 - p.t / 1.6)
      tr.setWorldScale(new vec3(p.s, p.s * 0.8, p.s).uniformScale(k / this.sphereSize()))
      if (p.t > 1.6) {
        p.o.destroy()
        this.pieces.splice(i, 1)
      }
    }
  }

  private sphereSize(): number {
    if (!this.sphere) return 1
    const e = this.sphere.aabbMax.sub(this.sphere.aabbMin)
    return Math.max(0.0001, e.x)
  }

  private firstMaterial(o: SceneObject): Material | null {
    const vs = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (const v of vs) if (v.mainMaterial) return v.mainMaterial
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const m = this.firstMaterial(o.getChild(i))
      if (m) return m
    }
    return null
  }

  private point(e: any): vec3 | null {
    const it = e && e.interactor
    if (!it) return null
    if (it.planecastPoint) return it.planecastPoint
    if (it.endPoint) return it.endPoint
    if (it.targetHitInfo && it.targetHitInfo.hit) return it.targetHitInfo.hit.position
    return null
  }

  destroy(): void {
    for (const p of this.pieces) p.o.destroy()
    this.pieces = []
  }
}
