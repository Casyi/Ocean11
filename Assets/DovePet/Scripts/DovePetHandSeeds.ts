// DovePetHandSeeds.ts
// The first feeding: a small pile of glowing seeds on the floor next to the newly hatched dove.
// The wearer pinches it (up close or with the hand ray) and the seeds stay in that hand until
// the dove has eaten them.
//
// Owns: the seed visuals and their pinch target (created under this object at runtime,
//   prefab-safe).
// API (DovePetMain drives it):
//   show(position)          glowing pile on the floor at position (world, cm), pinchable
//   showCloud(from, hoverAt, cloud?)  a cloud brings the seeds; pass a built cloud (e.g. the
//                           egg's pillow, reshaped) to use it instead of the round one
//   getSeedPosition()       where the seeds are now (in the hand once picked up), or null
//   isHeld()
//   eat()                   the seeds shrink away with a sparkle
//   hide()
//   event: onPickedUp
// Must NOT: move the dove, touch UI or audio.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Interactor, InteractorInputType } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import { PalmState } from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { sphere } from "./DovePetHatchEffects"
import { Head } from "../../Core/Scripts/Head"
import { Sounds } from "../../Core/Scripts/Sounds"

const POP_IN_SEC = 0.4
const EAT_SEC = 0.6
const PINCH_RADIUS_CM = 9
// The apple (Scobel's painted apple, earlier one of the walk's illusions): hand-sized feed.
const APPLE_CM = 9 // across
const APPLE_MODEL_CM = 30 // the model is this big at scale 1
// The treat cloud: flies in to hang in front of the wearer; a hand held under it gets the seeds.
const CLOUD_FLY_SEC = 3.0
const CLOUD_HAND_RADIUS_CM = 20 // palm this close (sideways) under the cloud counts
const CLOUD_HAND_BELOW_MIN_CM = 4
const CLOUD_HAND_BELOW_MAX_CM = 60
const CLOUD_HAND_HOLD_SEC = 0.3 // the hand stays under it this long
const CLOUD_OVER_PALM_CM = 14 // an open palm held out: the little cloud comes to hang this far above it
const SEED_FALL_SEC = 0.45
const CLOUD_LEAVE_SEC = 2.0
const CLOUD_HIT_RADIUS_CM = 16 // pinch/poke the cloud as well (and in the Preview)
const CLOUD_PUFFS: number[][] = [
  [0, 3.4, 0, 5.0], [0.8, 5.4, 0.3, 3.4], [5.2, 2.6, 0.6, 3.6], [-5.0, 2.5, -0.4, 3.7],
  [8.8, 1.8, 0.2, 2.4], [-8.6, 1.7, 0.5, 2.3], [1.8, 4.2, -2.2, 3.2], [-2.2, 3.6, 2.4, 3.2],
  [2.6, 2.4, 3.0, 2.8], [-3.0, 2.2, -3.0, 2.7]
]
const enum Cloud { Off, Flying, Waiting, Falling, Leaving }
// Food rain: glowing seeds keep falling from the cloud while it waits, so it is clear where to
// hold the hand.
const RAIN_DROPS = 14
const RAIN_SPEED_CM = 38 // per second
const RAIN_FALL_CM = 55
const RAIN_EVERY_SEC = 0.12

interface RainDrop {
  obj: SceneObject
  start: vec3
  born: number
  live: boolean
}

/** A fluffy white cloud (puffs, flat underneath) as a child of `parent`, about 20 cm wide. */
export function makePuffCloud(parent: SceneObject, base: Material, name: string): SceneObject {
  const mat = base.clone()
  try {
    if (base.name.indexOf("Cloud") < 0) mat.mainPass.baseColor = new vec4(0.95, 0.97, 1.0, 1)
  } catch (e) {}
  const [sv, si] = sphere(8, 12)
  const verts: number[] = []
  const idx: number[] = []
  for (const [bx, by, bz, r] of CLOUD_PUFFS) {
    const b0 = verts.length / 8
    for (let i = 0; i < sv.length; i += 8) {
      const y = Math.max(sv[i + 1] * r * 0.85 + by, 0.3)
      verts.push(sv[i] * r + bx, y, sv[i + 2] * r + bz, sv[i + 3], sv[i + 4], sv[i + 5], sv[i + 6], sv[i + 7])
    }
    for (let i = 0; i < si.length; i++) idx.push(si[i] + b0)
  }
  const body = global.scene.createSceneObject(name)
  body.setParent(parent)
  const rmv = body.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
  rmv.mesh = meshFrom(verts, idx)
  rmv.mainMaterial = mat
  return body
}

@component
export class DovePetHandSeeds extends BaseScriptComponent {
  @input
  @hint("Plain white material to tint (e.g. DoveEffects); cloned and made to glow")
  baseMaterial: Material

  @input
  @hint("Same gold as B Behaviour's footprints, so the glows match")
  @widget(new ColorWidget())
  glowColor: vec4 = new vec4(1.0, 0.72, 0.1, 1)

  @input
  @hint("Size of the treat cloud (1 = about 20 cm wide)")
  cloudScale: number = 1.4

  private onPickedUpEvent = new Event<void>()
  readonly onPickedUp: PublicApi<void> = this.onPickedUpEvent.publicApi()

  private root: SceneObject | null = null
  private pile: SceneObject | null = null
  private halo: SceneObject | null = null
  private interactable: Interactable | null = null
  private shownAt = 0
  private visible = false
  private held = false
  private hand: "left" | "right" | null = null
  private carrier: Interactor | null = null
  private eatenAt = -1
  private pos: vec3 = vec3.zero()
  private inPalm = false
  // The treat cloud.
  private cloud: SceneObject | null = null
  private cloudHit: Interactable | null = null
  private cloudBody: SceneObject | null = null
  private cloudHitObj: SceneObject | null = null
  private cloudCollider: ColliderComponent | null = null
  // A cloud handed over by showCloud (sized in world cm), shown instead of the round one.
  private adopted: SceneObject | null = null
  private cloudState = Cloud.Off
  private cloudStart = 0
  private cloudFrom: vec3 = vec3.zero()
  private cloudPos: vec3 = vec3.zero()
  private hoverAt: (() => vec3) | null = null
  private handUnderSince = -1
  private fallFrom: vec3 = vec3.zero()
  private rain: RainDrop[] = []
  private rainRoot: SceneObject | null = null
  private lastDrop = 0

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => {
      if (this.root !== null && !isNull(this.root)) this.root.destroy()
    })
  }

  private apple: SceneObject | null = null

  /**
   * A hand-sized apple floats at `position`: pinch it, it stays in the hand, and the dove comes
   * to eat it. False when the apple model is missing (then use the seeds).
   */
  showApple(position: vec3): boolean {
    if (this.root === null) this.build()
    if (this.apple === null) {
      try {
        const prefab = requireAsset("../Apple/Apple.glb") as ObjectPrefab
        const a = prefab.instantiate(this.root)
        a.name = "Apple"
        const t = a.getTransform()
        t.setLocalPosition(new vec3(0, -APPLE_CM * 0.2, 0))
        t.setLocalRotation(quat.quatIdentity())
        t.setLocalScale(t.getLocalScale().uniformScale(APPLE_CM / APPLE_MODEL_CM))
        this.apple = a
      } catch (e) {
        print("[DovePetHandSeeds] no apple model (" + e + "): seeds instead")
        return false
      }
    }
    // The apple replaces the glowing seeds.
    if (this.pile) this.pile.enabled = false
    if (this.halo) this.halo.enabled = false
    this.apple.enabled = true
    this.show(position)
    print("[DovePetHandSeeds] the apple floats in front of the wearer")
    return true
  }

  /** A glowing pile of seeds on the floor at `position`, ready to be pinched. */
  show(position: vec3): void {
    if (this.root === null) this.build()
    this.pos = position
    this.root!.getTransform().setWorldPosition(position)
    this.root!.getTransform().setLocalScale(vec3.one())
    this.root!.enabled = true
    this.interactable!.enabled = true
    this.visible = true
    this.held = false
    this.inPalm = false
    this.hand = null
    this.carrier = null
    this.eatenAt = -1
    this.shownAt = getTime()
  }

  /**
   * A small cloud brings the seeds: it flies from `from` to hang at hoverAt() (called every
   * frame, so it can stay in front of the wearer). The seeds hang under it; a hand held under
   * the cloud (or a pinch/poke on it) gets them, and onPickedUp fires.
   */
  showCloud(from: vec3, hoverAt: () => vec3, cloud: SceneObject | null = null): void {
    if (this.root === null) this.build()
    if (this.cloud === null) this.buildCloud()
    // A handed-over cloud flies from where it is now; an earlier one is done.
    if (this.adopted !== null && !isNull(this.adopted) && this.adopted !== cloud) this.adopted.destroy()
    this.adopted = cloud !== null && !isNull(cloud) ? cloud : null
    if (this.adopted !== null) from = this.adopted.getTransform().getWorldPosition()
    this.show(from.add(new vec3(0, -6, 0)))
    this.interactable!.enabled = false
    this.hoverAt = hoverAt
    this.cloudFrom = from
    this.cloudPos = from
    this.cloudState = Cloud.Flying
    this.cloudStart = getTime()
    this.handUnderSince = -1
    const ct = this.cloud!.getTransform()
    ct.setWorldPosition(from)
    this.cloudBody!.enabled = this.adopted === null
    if (this.adopted !== null) {
      // Hang it under the cloud holder at full size; its base is the holder's origin.
      ct.setWorldRotation(quat.quatIdentity())
      ct.setWorldScale(vec3.one())
      this.adopted.setParentPreserveWorldTransform(this.cloud)
      const at = this.adopted.getTransform()
      at.setLocalPosition(vec3.zero())
      at.setLocalRotation(quat.quatIdentity())
      at.setLocalScale(vec3.one())
      this.adopted.enabled = true
    } else {
      ct.setLocalScale(vec3.one().uniformScale(0.01))
    }
    // The adopted cloud is the egg's pillow reformed: hand-sized, about 9 cm tall.
    this.cloudHitObj!.getTransform().setLocalPosition(new vec3(0, this.adopted !== null ? 4.5 : 2, 0))
    const shape = Shape.createSphereShape()
    shape.radius = this.adopted !== null ? CLOUD_HIT_RADIUS_CM : CLOUD_HIT_RADIUS_CM / Math.max(0.1, this.cloudScale)
    this.cloudCollider!.shape = shape
    this.cloud!.enabled = true
    this.cloudHit!.enabled = true
  }

  /** The cloud's size: a handed-over cloud is already in world cm. */
  private setCloudSize(k: number): void {
    const ct = this.cloud!.getTransform()
    if (this.adopted !== null) ct.setWorldScale(vec3.one().uniformScale(k))
    else ct.setLocalScale(vec3.one().uniformScale(this.cloudScale * k))
  }

  /** Where the treat cloud is, or null when there is none (for "look at it" checks). */
  getCloudPosition(): vec3 | null {
    return this.cloudState === Cloud.Off ? null : this.cloudPos
  }

  hide(): void {
    for (const d of this.rain) {
      d.live = false
      d.obj.enabled = false
    }
    this.cloudState = Cloud.Off
    if (this.cloud !== null) this.cloud.enabled = false
    this.visible = false
    this.held = false
    this.carrier = null
    if (this.root !== null) this.root.enabled = false
  }

  isHeld(): boolean {
    return this.visible && this.held && this.eatenAt < 0
  }

  getSeedPosition(): vec3 | null {
    return this.visible ? this.pos : null
  }

  /** The dove has eaten them: they shrink away. */
  eat(): void {
    if (!this.visible || this.eatenAt >= 0) return
    this.eatenAt = getTime()
    this.interactable!.enabled = false
    Sounds.play("peck", this.pos)
  }

  // ---------------------------------------------------------------------------

  private pickUp(interactor: Interactor): void {
    if (!this.visible || this.held || this.eatenAt >= 0) return
    this.held = true
    this.carrier = interactor
    const t = interactor.inputType
    this.hand = (t & InteractorInputType.LeftHand) !== 0 ? "left" : (t & InteractorInputType.RightHand) !== 0 ? "right" : null
    // Nothing more to pinch: the seeds now live in the hand.
    this.interactable!.enabled = false
    print("[DovePetHandSeeds] Picked up" + (this.hand ? " with the " + this.hand + " hand" : ""))
    this.onPickedUpEvent.invoke()
  }

  /** True while the hand holding the seeds is tracked (always in the Preview). */
  hasHand(): boolean {
    if (global.deviceInfoSystem.isEditor()) return true
    if (this.hand === null) return false
    try {
      const hand = HandInputData.getInstance().getHand(this.hand)
      return !!hand && hand.isTracked()
    } catch (e) {
      return false
    }
  }

  /** Between thumb and index of the hand holding the seeds, a little above the palm. */
  private handHoldPoint(): vec3 | null {
    if (this.hand !== null) {
      try {
        const hand = HandInputData.getInstance().getHand(this.hand)
        if (hand && hand.isTracked()) {
          if (this.inPalm) {
            const palm = hand.getPalmCenter()
            if (palm) return palm.add(new vec3(0, 2.5, 0))
          }
          if (hand.thumbTip && hand.indexTip) {
            return hand.thumbTip.position.add(hand.indexTip.position).uniformScale(0.5)
          }
          const palm = hand.getPalmCenter()
          if (palm) return palm.add(new vec3(0, 3, 0))
        }
      } catch (e) {
        // No hand tracking here (Preview): use the interactor below.
      }
    }
    if (this.carrier !== null && this.carrier.startPoint) {
      // The Preview's hand: a little in front of where its ray starts.
      const dir = this.carrier.direction ? this.carrier.direction.normalize() : vec3.zero()
      return this.carrier.startPoint.add(dir.uniformScale(8))
    }
    return null
  }

  private onUpdate(): void {
    if (!this.visible || this.root === null) return
    const now = getTime()
    const rt = this.root.getTransform()
    this.updateCloud(now)

    if (this.cloudState === Cloud.Flying || this.cloudState === Cloud.Waiting) {
      // The seeds hang just under the cloud.
      this.pos = this.cloudPos.add(new vec3(0, -4, 0))
      rt.setWorldPosition(this.pos)
    } else if (this.cloudState === Cloud.Falling) {
      const u = Math.min(1, (now - this.cloudStart) / SEED_FALL_SEC)
      const to = this.handHoldPoint() ?? this.fallFrom.add(new vec3(0, -25, 0))
      this.pos = vec3.lerp(this.fallFrom, to, u * u)
      rt.setWorldPosition(this.pos)
      if (u >= 1) {
        this.cloudState = Cloud.Leaving
        this.cloudStart = now
        this.held = true
        this.cloudHit!.enabled = false
        print("[DovePetHandSeeds] Seeds dropped into the " + (this.hand ?? "Preview") + " hand")
        this.onPickedUpEvent.invoke()
      }
    } else if (this.held && this.eatenAt < 0) {
      const p = this.handHoldPoint()
      if (p !== null) {
        this.pos = vec3.lerp(this.pos, p, 0.5)
        rt.setWorldPosition(this.pos)
      }
    }

    // Glow: pop in, then a soft pulse; the halo breathes.
    const pop = Math.min(1, (now - this.shownAt) / POP_IN_SEC)
    const pulse = 1 + 0.08 * Math.sin(now * 5)
    let s = (pop < 1 ? Math.sin(pop * Math.PI * 0.5) * (1 + 0.3 * Math.sin(pop * Math.PI)) : 1) * pulse
    if (this.eatenAt >= 0) {
      const u = (now - this.eatenAt) / EAT_SEC
      if (u >= 1) {
        this.hide()
        return
      }
      s *= 1 - u
    }
    rt.setLocalScale(vec3.one().uniformScale(Math.max(0.01, s)))
    if (this.halo) {
      // Breathes gently and always faces the wearer.
      const h = 1 + 0.08 * Math.sin(now * 3)
      const ht = this.halo.getTransform()
      ht.setLocalScale(vec3.one().uniformScale(14 * h))
      const to = Head.position().sub(ht.getWorldPosition())
      if (to.length > 0.01) ht.setWorldRotation(quat.lookAt(to.normalize(), vec3.up()))
    }
    if (this.pile) {
      this.pile.getTransform().setLocalRotation(quat.angleAxis(now * 0.8, vec3.up()))
    }
    if (this.apple && !this.held) {
      // Waiting to be taken: it turns slowly and bobs a little.
      this.apple.getTransform().setLocalRotation(quat.angleAxis(now * 0.6, vec3.up()))
      rt.setWorldPosition(this.pos.add(new vec3(0, 1.2 * Math.sin(now * 2), 0)))
    }
  }

  /** Seeds falling from the cloud while it waits for a hand. */
  private updateRain(now: number): void {
    const raining = this.cloudState === Cloud.Waiting || (this.cloudState === Cloud.Flying && now - this.cloudStart > CLOUD_FLY_SEC * 0.6)
    if (raining && this.rainRoot === null) this.buildRain()
    if (this.rainRoot === null) return
    const size = this.adopted !== null ? 1.1 : this.cloudScale
    const under = this.adopted !== null ? -0.5 : 0
    if (raining && now - this.lastDrop > RAIN_EVERY_SEC) {
      const d = this.rain.find((r) => !r.live)
      if (d) {
        this.lastDrop = now
        const a = Math.random() * Math.PI * 2
        const r = Math.sqrt(Math.random()) * 7 * size
        d.start = this.cloudPos.add(new vec3(Math.cos(a) * r, under, Math.sin(a) * r))
        d.born = now
        d.live = true
        d.obj.enabled = true
      }
    }
    for (const d of this.rain) {
      if (!d.live) continue
      const fall = (now - d.born) * RAIN_SPEED_CM
      if (fall > RAIN_FALL_CM) {
        d.live = false
        d.obj.enabled = false
        continue
      }
      const t = d.obj.getTransform()
      t.setWorldPosition(d.start.add(new vec3(0, -fall, 0)))
      const fade = 1 - Math.max(0, (fall - RAIN_FALL_CM * 0.6) / (RAIN_FALL_CM * 0.4))
      t.setLocalScale(new vec3(0.55, 0.28, 0.3).uniformScale(Math.max(0.05, fade))) // small oval grains
    }
  }

  private buildRain(): void {
    const root = global.scene.createSceneObject("FoodRain")
    root.setParent(this.getSceneObject())
    this.rainRoot = root
    const glow = this.baseMaterial.clone()
    glow.mainPass.baseColor = this.glowColor
    setAdditive(glow)
    const [sv, si] = sphere(4, 6)
    const mesh = meshFrom(sv, si)
    for (let i = 0; i < RAIN_DROPS; i++) {
      const o = global.scene.createSceneObject("Seed")
      o.setParent(root)
      const rmv = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = mesh
      rmv.mainMaterial = glow
      o.enabled = false
      this.rain.push({ obj: o, start: vec3.zero(), born: 0, live: false })
    }
  }

  private updateCloud(now: number): void {
    this.updateRain(now)
    if (this.cloudState === Cloud.Off || this.cloud === null) return
    const ct = this.cloud.getTransform()
    const t = now - this.cloudStart
    const bob = new vec3(0, 1.5 * Math.sin(now * 1.7), 0)
    // An open palm held out: the little cloud comes over the hand and rains the feed into it.
    const palm = this.openPalm()
    const target = palm !== null ? palm.add(new vec3(0, CLOUD_OVER_PALM_CM, 0)) : this.hoverAt ? this.hoverAt() : this.cloudFrom
    if (this.cloudState === Cloud.Flying && !Head.sees(this.cloudPos, 40) && !Head.sees(target, 40)) {
      // Out of view: the cloud waits where it is until the wearer looks.
      this.cloudStart += getDeltaTime()
    } else if (this.cloudState === Cloud.Flying) {
      const u = Math.min(1, t / CLOUD_FLY_SEC)
      const e = u * u * (3 - 2 * u)
      this.cloudPos = vec3.lerp(this.cloudFrom, target, e).add(new vec3(0, 12 * Math.sin(e * Math.PI), 0))
      this.setCloudSize(this.adopted !== null ? 1 : Math.max(0.01, Math.min(1, u * 2.5)))
      if (u >= 1) {
        this.cloudState = Cloud.Waiting
        this.cloudStart = now
      }
    } else if (this.cloudState === Cloud.Waiting) {
      // Stays in front of the wearer, drifting softly.
      this.cloudPos = vec3.lerp(this.cloudPos, target, palm !== null ? 0.12 : 0.04)
      this.setCloudSize(1)
      const hand = this.handUnderCloud()
      if (hand !== null) {
        if (this.handUnderSince < 0) this.handUnderSince = now
        if (now - this.handUnderSince >= CLOUD_HAND_HOLD_SEC) this.dropSeeds(hand, null)
      } else {
        this.handUnderSince = -1
      }
    } else if (this.cloudState === Cloud.Leaving) {
      // Up and away, shrinking.
      const u = Math.min(1, t / CLOUD_LEAVE_SEC)
      this.cloudPos = this.cloudPos.add(new vec3(0, 0.6 + u * 1.5, 0))
      this.setCloudSize(Math.max(0.01, 1 - u))
      if (u >= 1) {
        this.cloudState = Cloud.Off
        this.cloud.enabled = false
      }
    }
    ct.setWorldPosition(this.cloudPos.add(bob))
    if (this.adopted === null) ct.setLocalRotation(quat.angleAxis(now * 0.15, vec3.up()))
  }

  /** The middle of a tracked, open palm turned toward the wearer (held out, palm up), or null. */
  private openPalm(): vec3 | null {
    const sides: ("left" | "right")[] = ["right", "left"]
    for (const side of sides) {
      try {
        const hand = HandInputData.getInstance().getHand(side)
        if (!hand || !hand.isTracked() || hand.isPinching()) continue
        if (hand.palmState !== PalmState.Flat || !hand.isFacingCamera()) continue
        const palm = hand.getPalmCenter()
        if (palm) return palm
      } catch (e) {
        return null
      }
    }
    return null
  }

  /** A tracked palm held under the cloud: "left" / "right", or null. */
  private handUnderCloud(): "left" | "right" | null {
    const sides: ("left" | "right")[] = ["right", "left"]
    for (const side of sides) {
      try {
        const hand = HandInputData.getInstance().getHand(side)
        if (!hand || !hand.isTracked()) continue
        const palm = hand.getPalmCenter()
        if (!palm) continue
        const dx = palm.x - this.cloudPos.x
        const dz = palm.z - this.cloudPos.z
        const below = this.cloudPos.y - palm.y
        if (Math.sqrt(dx * dx + dz * dz) < CLOUD_HAND_RADIUS_CM * Math.max(1, this.cloudScale * 0.8) &&
            below > CLOUD_HAND_BELOW_MIN_CM && below < CLOUD_HAND_BELOW_MAX_CM) {
          return side
        }
      } catch (e) {
        return null
      }
    }
    return null
  }

  /** The seeds fall from the cloud into the hand (or the interactor's, in the Preview). */
  private dropSeeds(hand: "left" | "right" | null, interactor: Interactor | null): void {
    if (this.cloudState !== Cloud.Waiting && this.cloudState !== Cloud.Flying) return
    this.hand = hand
    this.carrier = interactor
    if (hand === null && interactor !== null) {
      const t = interactor.inputType
      this.hand = (t & InteractorInputType.LeftHand) !== 0 ? "left" : (t & InteractorInputType.RightHand) !== 0 ? "right" : null
    }
    this.inPalm = hand !== null
    this.fallFrom = this.pos
    Sounds.play("feed_rain", this.pos)
    this.cloudState = Cloud.Falling
    this.cloudStart = getTime()
  }

  private buildCloud(): void {
    const cloud = global.scene.createSceneObject("TreatCloud")
    cloud.setParent(this.getSceneObject())
    this.cloud = cloud
    const mat = this.baseMaterial.clone()
    mat.mainPass.baseColor = new vec4(0.95, 0.97, 1.0, 1)
    const [sv, si] = sphere(8, 12)
    const verts: number[] = []
    const idx: number[] = []
    for (const [bx, by, bz, r] of CLOUD_PUFFS) {
      const base = verts.length / 8
      for (let i = 0; i < sv.length; i += 8) {
        // Flat underneath, like Magritte's clouds.
        const y = Math.max(sv[i + 1] * r * 0.85 + by, 0.3)
        verts.push(sv[i] * r + bx, y, sv[i + 2] * r + bz, sv[i + 3], sv[i + 4], sv[i + 5], sv[i + 6], sv[i + 7])
      }
      for (let i = 0; i < si.length; i++) idx.push(si[i] + base)
    }
    const body = global.scene.createSceneObject("CloudBody")
    body.setParent(cloud)
    this.cloudBody = body
    const rmv = body.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = meshFrom(verts, idx)
    rmv.mainMaterial = mat

    const hit = global.scene.createSceneObject("CloudHit")
    hit.setParent(cloud)
    this.cloudHitObj = hit
    hit.getTransform().setLocalPosition(new vec3(0, 2, 0))
    const col = hit.createComponent("Physics.ColliderComponent") as ColliderComponent
    this.cloudCollider = col
    const shape = Shape.createSphereShape()
    shape.radius = CLOUD_HIT_RADIUS_CM / Math.max(0.1, this.cloudScale)
    col.shape = shape
    const it = hit.createComponent(Interactable.getTypeName()) as Interactable
    it.targetingMode = 7
    it.onTriggerStart.add((e) => this.dropSeeds(null, e.interactor))
    this.cloudHit = it
    cloud.enabled = false
  }

  private build(): void {
    const root = global.scene.createSceneObject("HandSeeds")
    root.setParent(this.getSceneObject())
    this.root = root

    const glow = this.baseMaterial.clone()
    glow.mainPass.baseColor = this.glowColor
    setAdditive(glow)
    const haloMat = this.baseMaterial.clone()
    const k = 0.55 // the soft glow's centre; it fades out to nothing
    haloMat.mainPass.baseColor = new vec4(this.glowColor.x * k, this.glowColor.y * k, this.glowColor.z * k, 1)
    setAdditive(haloMat)

    // The pile: a few bright beads.
    const [sv, si] = sphere(5, 8)
    const verts: number[] = []
    const idx: number[] = []
    const beads: number[][] = [
      [0, 1.2, 0, 1.1],
      [1.6, 0.8, 0.4, 0.85],
      [-1.4, 0.8, 0.9, 0.8],
      [0.4, 0.8, -1.6, 0.85],
      [-0.7, 2.2, -0.4, 0.75],
      [1.0, 2.0, 1.0, 0.7],
      [-1.6, 0.8, -1.0, 0.7]
    ]
    for (const [bx, by, bz, r] of beads) {
      const base = verts.length / 8
      for (let i = 0; i < sv.length; i += 8) {
        verts.push(sv[i] * r * 1.1 + bx, sv[i + 1] * r * 0.8 + by, sv[i + 2] * r + bz, sv[i + 3], sv[i + 4], sv[i + 5], sv[i + 6], sv[i + 7])
      }
      for (let i = 0; i < si.length; i++) idx.push(si[i] + base)
    }
    this.pile = global.scene.createSceneObject("SeedPile")
    this.pile.setParent(root)
    const rmv = this.pile.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = meshFrom(verts, idx)
    rmv.mainMaterial = glow

    // A soft round glow around it: a quad turned to the wearer, fading to nothing at its edge
    // (no hard-edged ball).
    this.halo = global.scene.createSceneObject("SeedGlow")
    this.halo.setParent(root)
    this.halo.getTransform().setLocalPosition(new vec3(0, 1.5, 0))
    const hv = this.halo.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    hv.mesh = meshFrom(
      [-0.5, -0.5, 0, 0, 0, 1, 0, 0, 0.5, -0.5, 0, 0, 0, 1, 1, 0, 0.5, 0.5, 0, 0, 0, 1, 1, 1, -0.5, 0.5, 0, 0, 0, 1, 0, 1],
      [0, 1, 2, 0, 2, 3]
    )
    try {
      haloMat.mainPass.baseTex = softGlowTexture()
      haloMat.mainPass.twoSided = true
    } catch (e) {}
    hv.mainMaterial = haloMat

    // Pinch target: a sphere a bit bigger than the pile, reachable with the hand ray too.
    const hit = global.scene.createSceneObject("SeedHit")
    hit.setParent(root)
    hit.getTransform().setLocalPosition(new vec3(0, 2, 0))
    const col = hit.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = PINCH_RADIUS_CM + 3 // easy to pinch (the apple is a little bigger than the seeds)
    col.shape = shape
    const it = hit.createComponent(Interactable.getTypeName()) as Interactable
    it.onTriggerStart.add((e) => this.pickUp(e.interactor))
    this.interactable = it
    root.enabled = false
  }
}

let glowTex: Texture | null = null

/** A soft round falloff, bright in the middle and gone at the edge (cached). */
export function softGlowTexture(): Texture {
  if (glowTex === null) {
    const N = 64
    const data = new Uint8Array(N * N * 4)
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const dx = (x + 0.5) / N - 0.5
        const dy = (y + 0.5) / N - 0.5
        const a = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2)
        const v = Math.round(255 * Math.pow(a * a * (3 - 2 * a), 1.6))
        const i = (y * N + x) * 4
        data[i] = v
        data[i + 1] = v
        data[i + 2] = v
        data[i + 3] = v
      }
    }
    glowTex = ProceduralTextureProvider.createWithFormat(N, N, TextureFormat.RGBA8Unorm)
    ;(glowTex.control as ProceduralTextureProvider).setPixels(0, 0, N, N, data)
  }
  return glowTex
}

/** Additive like B Behaviour's FootprintGlow, so it glows the same way on the glasses. */
export function setAdditive(mat: Material): void {
  try {
    mat.mainPass.blendMode = BlendMode.Add
    mat.mainPass.depthWrite = false
  } catch (e) {
    // Opaque is fine too.
  }
}

export function meshFrom(verts: number[], idx: number[]): RenderMesh {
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
