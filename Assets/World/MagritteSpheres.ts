// MagritteSpheres.ts
// The Magritte world along the walk: floating spheres you can play with. Each has one line of text
// under it saying what to do:
//   "Poke it"              -> it floats off in low gravity, bounces softly, then drifts home;
//   "Pinch and pull"       -> it stretches toward your hand like jelly and wobbles back on release;
//   "Poke to open the sky" -> its surface becomes a Magritte sky (poke again: back).
// Each sphere either stays still, bobs up and down, or drifts in a small circle.
// Whenever the dove starts leading to a place (GameBus.doveLead), three spheres appear beside the
// way there; the oldest go when there are more than maxSpheres. spawnAt(pos) adds one by hand.
//
// @inputs: sphereMesh, sphereMaterial (a PBR material, cloned per sphere), skyTexture,
// labelTemplate (a Text to copy for the line under each sphere).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { GameBus } from "../Core/Scripts/GameBus"
import { Head } from "../Core/Scripts/Head"
import { Floor } from "../Core/Scripts/Floor"
import { Sounds } from "../Core/Scripts/Sounds"

const KINDS = ["float", "stretch", "sky"]
const LABELS: { [k: string]: string } = { float: "Poke it", stretch: "Pinch and pull", sky: "Poke to open the sky" }
const COLORS = [
  new vec4(0.55, 0.75, 0.95, 1), // sky blue
  new vec4(0.55, 0.8, 0.4, 1), // apple green
  new vec4(0.95, 0.85, 0.6, 1), // warm stone
  new vec4(0.95, 0.6, 0.55, 1), // rose
]
const LOW_GRAVITY = 30 // cm/s^2
const FLOAT_SEC = 8
const HOME_SEC = 1.6

interface Sphere {
  kind: string
  root: SceneObject
  body: SceneObject
  visual: RenderMeshVisual
  material: Material
  sky: Material | null
  label: SceneObject | null
  home: vec3
  motion: string // still | bob | drift
  phase: number
  // float
  floating: boolean
  vel: vec3
  pos: vec3
  floatT: number
  returning: number // < 0: not returning, else 0..1
  returnFrom: vec3
  // stretch
  held: boolean
  grab: vec3 | null
  pull: vec3
  wobble: vec3
  wobbleVel: vec3
  // sky
  isSky: boolean
  lastPoke: number
  appear: number
}

@component
export class MagritteSpheres extends BaseScriptComponent {
  @input
  @hint("Sphere mesh (DefaultSphere)")
  sphereMesh: RenderMesh

  @input
  @hint("Material for the spheres, cloned and coloured per sphere")
  sphereMaterial: Material

  @input
  @allowUndefined
  @hint("Magritte sky picture, for the 'open the sky' sphere (the cloudscape)")
  skyTexture: Texture

  @input
  @allowUndefined
  @hint("A Text to copy for the line under each sphere")
  labelTemplate: Text

  @input
  @hint("Sphere diameter, cm")
  diameterCm: number = 22

  @input
  @hint("Most spheres in the world at once; the oldest go first")
  maxSpheres: number = 9

  @input
  @hint("Size of the text, times the template's size")
  labelScale: number = 1.6

  @input
  @hint("On: three spheres appear beside the way each time the dove leads to a place")
  spawnOnLead: boolean = true

  @input
  @hint("TEST: three spheres in front of you 2 s after start (one of each kind)")
  testSpawnAtStart: boolean = false

  private spheres: Sphere[] = []
  private playedListeners: ((kind: string) => void)[] = []

  /** Called with the kind whenever the wearer plays with a sphere. */
  onPlayed(listener: (kind: string) => void): void {
    this.playedListeners.push(listener)
  }

  /** What the line under a sphere of this kind says. */
  static labelFor(kind: string): string {
    return LABELS[kind] || ""
  }
  private meshRadius = 1
  private count = 0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      if (this.sphereMesh) {
        const size = this.sphereMesh.aabbMax.sub(this.sphereMesh.aabbMin)
        this.meshRadius = Math.max(0.0001, Math.max(size.x, size.y, size.z) / 2)
      }
      GameBus.doveLead.add((a) => {
        if (this.spawnOnLead && a && a.target) this.spawnAlong(a.target)
      })
      print("[MagritteSpheres] ready: spheres appear along the dove's way")
      if (this.testSpawnAtStart) {
        const ev = this.createEvent("DelayedCallbackEvent")
        ev.bind(() => {
          for (let i = 0; i < 3; i++) this.spawnAt(Head.inFront(110, -25, (i - 1) * 45), KINDS[i])
        })
        ev.reset(2)
      }
    })
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  /** Three spheres beside the way from the wearer to `target`, left and right in turn. */
  spawnAlong(target: vec3): void {
    const from = Head.position()
    const flat = new vec3(target.x - from.x, 0, target.z - from.z)
    if (flat.length < 50) return
    const dir = flat.normalize()
    const right = dir.cross(vec3.up()).normalize()
    const eyeY = from.y
    const fracs = [0.3, 0.55, 0.8]
    for (let i = 0; i < fracs.length; i++) {
      const side = (i % 2 === 0 ? 1 : -1) * (65 + Math.random() * 30)
      const p = from.add(flat.uniformScale(fracs[i])).add(right.uniformScale(side))
      const y = Math.max(Floor.y() + 60, eyeY - 30 + (Math.random() - 0.5) * 30)
      this.spawnAt(new vec3(p.x, y, p.z), KINDS[(this.count + i) % KINDS.length])
    }
    this.count += fracs.length
    print("[MagritteSpheres] 3 spheres along the way to " + target.toString())
  }

  /** Every sphere goes (the dove leads on: nothing is left behind). */
  clearAll(): void {
    for (const sp of this.spheres) if (sp && !isNull(sp.root)) sp.root.destroy()
    this.spheres = []
  }

  /** One sphere at `pos`. kind: float | stretch | sky (random if empty). */
  spawnAt(pos: vec3, kind: string = ""): void {
    if (!this.sphereMesh || !this.sphereMaterial) {
      print("[MagritteSpheres] no mesh or material")
      return
    }
    if (!kind) kind = KINDS[Math.floor(Math.random() * KINDS.length)]
    while (this.spheres.length >= Math.max(1, this.maxSpheres || 9)) {
      const old = this.spheres.shift()
      if (old && !isNull(old.root)) old.root.destroy()
    }
    const root = global.scene.createSceneObject("Magritte_" + kind)
    root.setParent(this.getSceneObject())
    root.getTransform().setWorldPosition(pos)

    const body = global.scene.createSceneObject("Body")
    body.setParent(root)
    const visual = body.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = this.sphereMesh
    const mat = this.sphereMaterial.clone()
    try {
      mat.mainPass.baseColor = COLORS[Math.floor(Math.random() * COLORS.length)]
    } catch (e) {}
    visual.mainMaterial = mat
    let sky: Material | null = null
    if (kind === "sky" && this.skyTexture) {
      sky = this.sphereMaterial.clone()
      try {
        sky.mainPass.baseColor = new vec4(1, 1, 1, 1)
        sky.mainPass.baseTex = this.skyTexture
      } catch (e) {}
    }
    const s = this.diameterCm / 2 / this.meshRadius
    body.getTransform().setLocalScale(new vec3(s, s, s))

    const collider = root.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = this.diameterCm * 0.6
    collider.shape = shape
    const inter = root.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]

    let label: SceneObject | null = null
    if (this.labelTemplate) {
      label = root.copySceneObject(this.labelTemplate.getSceneObject())
      label.name = "MagritteLabel"
      label.enabled = true
      label.getTransform().setLocalPosition(new vec3(0, -this.diameterCm / 2 - 6, 0))
      label.getTransform().setWorldScale(this.labelTemplate.getSceneObject().getTransform().getWorldScale().uniformScale(this.labelScale || 1.6))
      const t = label.getComponent("Component.Text") as Text
      if (t) t.text = LABELS[kind]
    }

    const motions = ["still", "bob", "drift"]
    const sp: Sphere = {
      kind, root, body, visual, material: mat, sky, label, home: pos,
      motion: motions[Math.floor(Math.random() * motions.length)], phase: Math.random() * 6.28,
      floating: false, vel: vec3.zero(), pos, floatT: 0, returning: -1, returnFrom: pos,
      held: false, grab: null, pull: vec3.zero(), wobble: vec3.zero(), wobbleVel: vec3.zero(),
      isSky: false, lastPoke: -10, appear: 0,
    }
    root.getTransform().setLocalScale(new vec3(0.01, 0.01, 0.01))

    inter.onTriggerStart.add((e) => this.onPress(sp, e))
    inter.onTriggerUpdate.add((e) => {
      if (sp.kind !== "stretch" || !sp.held) return
      const p = this.handPoint(e)
      if (p && sp.grab) sp.pull = p.sub(sp.grab)
    })
    const release = () => {
      if (sp.kind !== "stretch" || !sp.held) return
      sp.held = false
      sp.wobble = sp.pull
      sp.wobbleVel = vec3.zero()
      sp.pull = vec3.zero()
      Sounds.play("card_catch", sp.root)
    }
    inter.onTriggerEnd.add(release)
    inter.onTriggerCanceled.add(release)
    this.spheres.push(sp)
  }

  private onPress(sp: Sphere, e: any): void {
    const now = getTime()
    if (now - sp.lastPoke < 0.5) return // one poke can fire twice
    sp.lastPoke = now
    const at = sp.root.getTransform().getWorldPosition()
    for (const l of this.playedListeners) {
      try {
        l(sp.kind)
      } catch (err) {}
    }
    if (sp.kind === "float") {
      if (sp.floating) return
      const away = new vec3(at.x - Head.position().x, 0, at.z - Head.position().z)
      const push = away.length > 0.01 ? away.normalize().uniformScale(55) : vec3.zero()
      sp.vel = push.add(new vec3((Math.random() - 0.5) * 30, 85, (Math.random() - 0.5) * 30))
      sp.pos = at
      sp.floating = true
      sp.floatT = 0
      sp.returning = -1
      Sounds.play("egg_select", at)
      print("[MagritteSpheres] poked: low gravity")
    } else if (sp.kind === "stretch") {
      sp.held = true
      sp.grab = this.handPoint(e) || at
      sp.pull = vec3.zero()
      Sounds.play("egg_select", at)
    } else {
      sp.isSky = !sp.isSky
      sp.visual.mainMaterial = sp.isSky && sp.sky ? sp.sky : sp.material
      Sounds.play("memory_open", at)
      print("[MagritteSpheres] sky " + (sp.isSky ? "open" : "closed"))
    }
  }

  private handPoint(e: any): vec3 | null {
    const it = e && e.interactor
    if (!it) return null
    if (it.planecastPoint) return it.planecastPoint
    if (it.endPoint) return it.endPoint
    if (it.targetHitInfo && it.targetHitInfo.hit) return it.targetHitInfo.hit.position
    return null
  }

  private update(): void {
    const dt = Math.min(0.05, getDeltaTime())
    const t = getTime()
    const r = this.diameterCm / 2
    for (const sp of this.spheres) {
      if (isNull(sp.root)) continue
      const tr = sp.root.getTransform()
      if (sp.appear < 1) {
        sp.appear = Math.min(1, sp.appear + dt / 0.8)
        const a = sp.appear * sp.appear * (3 - 2 * sp.appear)
        tr.setLocalScale(new vec3(Math.max(0.01, a), Math.max(0.01, a), Math.max(0.01, a)))
      }
      // Where it would be by its own motion.
      let idle = sp.home
      if (sp.motion === "bob") idle = sp.home.add(new vec3(0, Math.sin(t * 2.4 + sp.phase) * 8, 0))
      else if (sp.motion === "drift") idle = sp.home.add(new vec3(Math.cos(t * 0.9 + sp.phase) * 10, Math.sin(t * 1.3 + sp.phase) * 4, Math.sin(t * 0.9 + sp.phase) * 10))

      if (sp.floating) {
        sp.floatT += dt
        if (sp.returning < 0) {
          sp.vel = sp.vel.add(new vec3(0, -LOW_GRAVITY * dt, 0)).uniformScale(1 - 0.25 * dt)
          sp.pos = sp.pos.add(sp.vel.uniformScale(dt))
          const floorY = Floor.y() + r
          if (sp.pos.y < floorY) {
            sp.pos = new vec3(sp.pos.x, floorY, sp.pos.z)
            if (sp.vel.y < 0) sp.vel = new vec3(sp.vel.x * 0.8, -sp.vel.y * 0.6, sp.vel.z * 0.8)
          }
          tr.setWorldPosition(sp.pos)
          tr.setWorldRotation(tr.getWorldRotation().multiply(quat.angleAxis(dt * 1.2, new vec3(0.3, 1, 0.2).normalize())))
          if (sp.floatT > FLOAT_SEC) {
            sp.returning = 0
            sp.returnFrom = sp.pos
          }
        } else {
          sp.returning = Math.min(1, sp.returning + dt / HOME_SEC)
          const k = sp.returning * sp.returning * (3 - 2 * sp.returning)
          tr.setWorldPosition(vec3.lerp(sp.returnFrom, idle, k))
          if (sp.returning >= 1) {
            sp.floating = false
            sp.returning = -1
          }
        }
      } else {
        tr.setWorldPosition(idle)
      }
      if (sp.kind === "sky" && sp.isSky) tr.setWorldRotation(tr.getWorldRotation().multiply(quat.angleAxis(dt * 0.4, vec3.up())))

      if (sp.kind === "stretch") this.updateStretch(sp, dt)
      if (sp.label) sp.label.getTransform().setWorldRotation(Head.faceUser(sp.label.getTransform().getWorldPosition()))
    }
  }

  /** Jelly: stretched toward the hand while held, then a damped wobble back to round. */
  private updateStretch(sp: Sphere, dt: number): void {
    let v: vec3
    if (sp.held) {
      v = sp.pull
      const max = this.diameterCm * 2.5
      if (v.length > max) v = v.normalize().uniformScale(max)
    } else {
      // Spring back to zero with a little overshoot.
      sp.wobbleVel = sp.wobbleVel.add(sp.wobble.uniformScale(-90 * dt)).uniformScale(1 - 5 * dt)
      sp.wobble = sp.wobble.add(sp.wobbleVel.uniformScale(dt))
      v = sp.wobble
    }
    const bt = sp.body.getTransform()
    const base = this.diameterCm / 2 / this.meshRadius
    const len = v.length
    if (len < 0.3) {
      bt.setLocalRotation(quat.quatIdentity())
      bt.setLocalScale(new vec3(base, base, base))
      bt.setLocalPosition(vec3.zero())
      return
    }
    // Long along the pull, thinner across it, the middle moved half the way.
    const along = 1 + len / this.diameterCm
    const across = 1 / Math.sqrt(along)
    const rootRot = sp.root.getTransform().getWorldRotation()
    const localDir = rootRot.invert().multiplyVec3(v.normalize())
    bt.setLocalRotation(quat.rotationFromTo(vec3.up(), localDir))
    bt.setLocalScale(new vec3(base * across, base * along, base * across))
    bt.setLocalPosition(localDir.uniformScale(len * 0.45))
  }
}
