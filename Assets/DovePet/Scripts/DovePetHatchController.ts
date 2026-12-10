// DovePetHatchController.ts
// Owns: the hatch sequence (egg drop -> wobble -> crack -> baby dove pop -> procedural idle),
// the per-element dove tint (one cloned material shared by every RenderMeshVisual under babyDove),
// and the onEggLanded / onCrack / onHatched events other modules use for audio and prompts.
// @inputs: babyDove, doveMaterial (optional), grassTint, fireTint, waterTint, wobbleCount,
//          hatchDelaySec, dropHeightCm, proceduralIdle.
// Produces: onEggLanded, onCrack, onHatched(EggElement), playHatch(), resetAll(), isPlaying().
// Must NOT: import UIKit or *UI.ts, create Text, play audio (emit events instead), or restore
// egg transforms (DovePetEggPicker.resetEggs does that).
// Lifecycle: onAwake touches only own inputs (validate, capture dove base scale, disable dove,
// bind UpdateEvent). Everything else runs when playHatch() is called by a sibling.

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { EggElement } from "./DovePetSceneContracts"

const enum Stage {
  Idle = 0,
  Drop = 1,
  Wobble = 2,
  Crack = 3,
  Pop = 4,
  DoveIdle = 5
}

const DROP_SEC = 0.45
const SQUASH_SEC = 0.12
const CRACK_SEC = 0.5
const CRACK_SHRINK_SEC = 0.2
const POP_SEC = 0.45
const WOBBLE_ACTIVE_FRACTION = 0.7 // rest of each pulse slot is a pause
const WOBBLE_MIN_DEG = 10
const WOBBLE_MAX_DEG = 18
const CRACK_SHAKE_DEG = 2
const CRACK_JITTER_CM = 0.3
const IDLE_BREATH = 0.03
const IDLE_BOB_CM = 0.3

@component
export class DovePetHatchController extends BaseScriptComponent {
  @input
  @hint("Baby dove root (disabled until hatch). Mesh origin at its feet, baked front faces -Z.")
  babyDove: SceneObject

  @input
  @allowUndefined
  @hint("Optional dove material. If empty, the first RenderMeshVisual material under babyDove is used.")
  doveMaterial: Material

  @input
  @widget(new ColorWidget())
  grassTint: vec4 = new vec4(0.62, 0.9, 0.55, 1)

  @input
  @widget(new ColorWidget())
  fireTint: vec4 = new vec4(1.0, 0.62, 0.42, 1)

  @input
  @widget(new ColorWidget())
  waterTint: vec4 = new vec4(0.55, 0.82, 1.0, 1)

  @input
  @hint("Number of wobble pulses before the crack")
  wobbleCount: number = 3

  @input
  @hint("Total wobble duration (seconds) before the egg cracks")
  hatchDelaySec: number = 2.5

  @input
  @hint("Height (cm) above the placed spot the egg drops from")
  dropHeightCm: number = 15

  @input
  @hint("gentle idle bob/breath on the hatched dove; imported GLB animation, if any, autoplays independently")
  proceduralIdle: boolean = true

  private onEggLandedEvent = new Event<void>()
  readonly onEggLanded: PublicApi<void> = this.onEggLandedEvent.publicApi()

  private onCrackEvent = new Event<void>()
  readonly onCrack: PublicApi<void> = this.onCrackEvent.publicApi()

  private onHatchedEvent = new Event<EggElement>()
  readonly onHatched: PublicApi<EggElement> = this.onHatchedEvent.publicApi()

  private wired = false
  private stage: Stage = Stage.Idle
  private stageStart = 0

  private doveTransform: Transform = null
  private doveBaseScale: vec3 = vec3.one()
  private doveVisuals: RenderMeshVisual[] = []
  private doveMat: Material = null
  private materialPrepared = false
  private tintWarned = false

  // Current sequence state
  private egg: SceneObject = null
  private eggTransform: Transform = null
  private eggBaseScale: vec3 = vec3.one()
  private element: EggElement = "grass"
  private targetPos: vec3 = vec3.zero()
  private eggYaw: quat = quat.quatIdentity()
  private doveYaw: quat = quat.quatIdentity()
  private landTime = -1

  onAwake(): void {
    if (isNull(this.babyDove)) {
      print("[DovePetHatchController] babyDove input not wired - hatch sequence disabled.")
      return
    }
    this.wired = true
    this.doveTransform = this.babyDove.getTransform()
    this.doveBaseScale = this.doveTransform.getLocalScale()
    this.collectVisuals(this.babyDove)
    this.babyDove.enabled = false
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  /** Runs drop -> wobble -> crack -> pop (-> idle). Cancels any running sequence first. */
  playHatch(egg: SceneObject, element: EggElement, position: vec3, viewerPosition: vec3): void {
    if (!this.wired) {
      print("[DovePetHatchController] playHatch ignored - babyDove not wired.")
      return
    }
    if (isNull(egg)) {
      print("[DovePetHatchController] playHatch ignored - egg is null.")
      return
    }
    this.cancelSequence()

    this.egg = egg
    this.eggTransform = egg.getTransform()
    this.eggBaseScale = this.eggTransform.getLocalScale()
    this.element = element
    this.targetPos = new vec3(position.x, position.y, position.z)

    const dx = viewerPosition.x - position.x
    const dz = viewerPosition.z - position.z
    const hasDir = dx * dx + dz * dz > 1e-6
    // Egg: treat its front as +Z. Rotating +Z by θ about +Y gives (sinθ, 0, cosθ) => θ = atan2(dx, dz).
    this.eggYaw = quat.angleAxis(hasDir ? Math.atan2(dx, dz) : 0, vec3.up())
    // Dove: baked front is -Z. Rotating -Z by θ about +Y gives (-sinθ, 0, -cosθ).
    // Setting that equal to normalized d: -sinθ = dx, -cosθ = dz  =>  θ = atan2(-dx, -dz).
    this.doveYaw = quat.angleAxis(hasDir ? Math.atan2(-dx, -dz) : 0, vec3.up())

    // Make sure the dove is hidden and reset before the egg starts.
    this.babyDove.enabled = false
    this.doveTransform.setLocalScale(this.doveBaseScale)

    egg.enabled = true
    this.eggTransform.setWorldRotation(this.eggYaw)
    this.eggTransform.setWorldPosition(this.dropStartPos())
    this.landTime = -1
    this.enterStage(Stage.Drop)
  }

  /** Cancel the sequence, hide the dove, restore its base scale, stop idle. Does not touch the egg. */
  resetAll(): void {
    this.cancelSequence()
    if (!this.wired) {
      return
    }
    this.babyDove.enabled = false
    this.doveTransform.setLocalScale(this.doveBaseScale)
  }

  isPlaying(): boolean {
    return this.stage === Stage.Drop || this.stage === Stage.Wobble || this.stage === Stage.Crack || this.stage === Stage.Pop
  }

  // ---------------------------------------------------------------------------

  private cancelSequence(): void {
    this.stage = Stage.Idle
    this.egg = null
    this.eggTransform = null
    this.landTime = -1
  }

  private enterStage(s: Stage): void {
    this.stage = s
    this.stageStart = getTime()
  }

  private dropStartPos(): vec3 {
    return new vec3(this.targetPos.x, this.targetPos.y + this.dropHeightCm, this.targetPos.z)
  }

  private onUpdate(): void {
    if (this.stage === Stage.Idle) {
      return
    }
    // A sibling may have destroyed the egg mid-sequence.
    if ((this.stage === Stage.Drop || this.stage === Stage.Wobble || this.stage === Stage.Crack) &&
        (isNull(this.egg) || isNull(this.eggTransform))) {
      this.cancelSequence()
      return
    }
    const now = getTime()
    const t = now - this.stageStart

    switch (this.stage) {
      case Stage.Drop:
        this.updateDrop(t)
        break
      case Stage.Wobble:
        this.updateWobble(t, now)
        break
      case Stage.Crack:
        this.updateCrack(t)
        break
      case Stage.Pop:
        this.updatePop(t)
        break
      case Stage.DoveIdle:
        this.updateIdle(t)
        break
    }
  }

  private updateDrop(t: number): void {
    const u = Math.min(1, t / DROP_SEC)
    const e = u * u // ease-in
    const y = this.targetPos.y + this.dropHeightCm * (1 - e)
    this.eggTransform.setWorldPosition(new vec3(this.targetPos.x, y, this.targetPos.z))
    this.eggTransform.setWorldRotation(this.eggYaw)
    if (u >= 1) {
      this.eggTransform.setWorldPosition(this.targetPos)
      this.landTime = getTime()
      this.enterStage(Stage.Wobble)
      this.onEggLandedEvent.invoke()
    }
  }

  private applyLandingSquash(now: number): void {
    if (this.landTime < 0) {
      return
    }
    const st = now - this.landTime
    if (st >= SQUASH_SEC) {
      this.eggTransform.setLocalScale(this.eggBaseScale)
      this.landTime = -1
      return
    }
    // 0 -> 1 -> 0 over the squash window
    const k = Math.sin((st / SQUASH_SEC) * Math.PI)
    const b = this.eggBaseScale
    const sx = 1 + 0.08 * k
    const sy = 1 - 0.15 * k
    this.eggTransform.setLocalScale(new vec3(b.x * sx, b.y * sy, b.z * sx))
  }

  private updateWobble(t: number, now: number): void {
    this.applyLandingSquash(now)

    const total = Math.max(0.01, this.hatchDelaySec)
    const pulses = Math.max(1, Math.round(this.wobbleCount))
    const slot = total / pulses
    let angleDeg = 0
    if (t < total) {
      const idx = Math.min(pulses - 1, Math.floor(t / slot))
      const local = t - idx * slot
      const active = slot * WOBBLE_ACTIVE_FRACTION
      if (local < active) {
        const u = local / active
        const grow = pulses > 1 ? idx / (pulses - 1) : 1
        const amp = WOBBLE_MIN_DEG + (WOBBLE_MAX_DEG - WOBBLE_MIN_DEG) * grow
        // Damped rocking: two full swings decaying to rest.
        angleDeg = amp * Math.sin(u * Math.PI * 4) * (1 - u)
      }
    }
    // Egg origin sits at its base, so rolling about local Z rocks around the base.
    this.eggTransform.setWorldRotation(
      this.eggYaw.multiply(quat.angleAxis(angleDeg * MathUtils.DegToRad, vec3.forward()))
    )

    if (t >= total) {
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.eggTransform.setLocalScale(this.eggBaseScale)
      this.landTime = -1
      this.enterStage(Stage.Crack)
      this.onCrackEvent.invoke()
    }
  }

  private updateCrack(t: number): void {
    const b = this.eggBaseScale
    if (t >= CRACK_SEC) {
      this.eggTransform.setWorldPosition(this.targetPos)
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.egg.enabled = false
      this.eggTransform.setLocalScale(b)
      this.startPop()
      return
    }
    const roll = CRACK_SHAKE_DEG * Math.sin(t * 70) * MathUtils.DegToRad
    this.eggTransform.setWorldRotation(this.eggYaw.multiply(quat.angleAxis(roll, vec3.forward())))
    const jitter = CRACK_JITTER_CM * Math.sin(t * 53)
    const right = this.eggYaw.multiplyVec3(vec3.right())
    this.eggTransform.setWorldPosition(this.targetPos.add(right.uniformScale(jitter)))

    const growEnd = CRACK_SEC - CRACK_SHRINK_SEC
    let s: number
    if (t < growEnd) {
      s = 1 + 0.1 * (t / growEnd)
    } else {
      s = 1.1 * Math.max(0, 1 - (t - growEnd) / CRACK_SHRINK_SEC)
    }
    s = Math.max(0.001, s)
    this.eggTransform.setLocalScale(b.uniformScale(s))
  }

  private startPop(): void {
    this.egg = null
    this.eggTransform = null
    this.applyTint(this.element)
    this.doveTransform.setLocalScale(this.doveBaseScale.uniformScale(0.001))
    this.doveTransform.setWorldPosition(this.targetPos)
    this.doveTransform.setWorldRotation(this.doveYaw)
    this.babyDove.enabled = true
    this.enterStage(Stage.Pop)
  }

  private updatePop(t: number): void {
    const u = Math.min(1, t / POP_SEC)
    const s = Math.max(0.001, easeOutBack(u))
    this.doveTransform.setLocalScale(this.doveBaseScale.uniformScale(s))
    if (u >= 1) {
      this.doveTransform.setLocalScale(this.doveBaseScale)
      if (this.proceduralIdle) {
        this.enterStage(Stage.DoveIdle)
      } else {
        this.stage = Stage.Idle
      }
      this.onHatchedEvent.invoke(this.element)
    }
  }

  private updateIdle(t: number): void {
    const b = this.doveBaseScale
    const breath = 1 + IDLE_BREATH * Math.sin(t * 3)
    this.doveTransform.setLocalScale(new vec3(b.x, b.y * breath, b.z))
    const bob = IDLE_BOB_CM * 0.5 * (1 - Math.cos(t * 2))
    this.doveTransform.setWorldPosition(new vec3(this.targetPos.x, this.targetPos.y + bob, this.targetPos.z))
  }

  // --- Tint ------------------------------------------------------------------

  private collectVisuals(obj: SceneObject): void {
    const comps = obj.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (let i = 0; i < comps.length; i++) {
      this.doveVisuals.push(comps[i])
    }
    const n = obj.getChildrenCount()
    for (let i = 0; i < n; i++) {
      this.collectVisuals(obj.getChild(i))
    }
  }

  private prepareMaterial(): void {
    if (this.materialPrepared) {
      return
    }
    this.materialPrepared = true
    try {
      let source: Material = this.doveMaterial
      if (isNull(source)) {
        for (let i = 0; i < this.doveVisuals.length; i++) {
          const v = this.doveVisuals[i]
          if (!isNull(v) && !isNull(v.mainMaterial)) {
            source = v.mainMaterial
            break
          }
        }
      }
      if (isNull(source)) {
        print("[DovePetHatchController] No dove material found - tint disabled.")
        return
      }
      this.doveMat = source.clone()
      for (let i = 0; i < this.doveVisuals.length; i++) {
        const v = this.doveVisuals[i]
        if (!isNull(v)) {
          v.mainMaterial = this.doveMat
        }
      }
    } catch (e) {
      print("[DovePetHatchController] Could not prepare dove material: " + e)
      this.doveMat = null
    }
  }

  private tintFor(element: EggElement): vec4 {
    switch (element) {
      case "fire":
        return this.fireTint
      case "water":
        return this.waterTint
      default:
        return this.grassTint
    }
  }

  private applyTint(element: EggElement): void {
    this.prepareMaterial()
    if (isNull(this.doveMat)) {
      return
    }
    try {
      this.doveMat.mainPass.baseColor = this.tintFor(element)
    } catch (e) {
      if (!this.tintWarned) {
        this.tintWarned = true
        print("[DovePetHatchController] Dove material has no baseColor - tint skipped: " + e)
      }
    }
  }
}

function easeOutBack(x: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  const p = x - 1
  return 1 + c3 * p * p * p + c1 * p * p
}
