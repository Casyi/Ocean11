// DovePetEggPicker.ts
// Owns: the row of three floating eggs (grass / fire / water) under EggPickerRoot -
//   InteractionKit pick detection, hover scale + idle bob while picking is enabled, show/hide
//   of individual eggs, restoring the eggs' authored local transforms, and re-posing the row.
// Picking: aim at an egg from afar and pinch, or walk up and pinch right on it - both work.
//   The pinched egg is picked up and follows the hand while held (carryWhilePinched); letting
//   go chooses it (onEggPicked). directPinchOnly (off by default) switches far aiming off; in
//   the Lens Studio Preview the mouse ray still works then when rayPinchInPreview is on.
// @inputs: grassEgg, fireEgg, waterEgg (SceneObject slots with mesh + collider + Interactable),
//   eggSpacingCm, distanceCm, eggHeightOffsetCm, hoverScale, bobAmplitudeCm, bobSpeed,
//   directPinchOnly, rayPinchInPreview, carryWhilePinched.
// Produces: onEggPicked (PublicApi<EggElement>), setPickingEnabled, showOnly, showAll,
//   getEggObject, resetEggs, repositionInFrontOf.
// Must NOT: import UIKit or any *UI.ts module, create Text, touch audio, or move an egg to
//   the placement spot (DovePetHatchController owns that).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Interactor, TargetingMode } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { EggElement, EGG_ELEMENTS } from "./DovePetSceneContracts"

@component
export class DovePetEggPicker extends BaseScriptComponent {
  @input
  @hint("Grass egg slot (mesh + collider + Interactable)")
  grassEgg: SceneObject

  @input
  @hint("Fire egg slot (mesh + collider + Interactable)")
  fireEgg: SceneObject

  @input
  @hint("Water egg slot (mesh + collider + Interactable)")
  waterEgg: SceneObject

  @input
  @hint("X spacing between eggs when re-posed")
  eggSpacingCm: number = 12

  @input
  @hint("distance in front of the camera on re-pose")
  distanceCm: number = 55

  @input
  @hint("egg row height relative to eye level on re-pose")
  eggHeightOffsetCm: number = -14

  @input
  @hint("Scale multiplier while an egg is hovered")
  hoverScale: number = 1.15

  @input
  @hint("Idle bob amplitude (cm)")
  bobAmplitudeCm: number = 0.6

  @input
  @hint("Idle bob speed (radians per second)")
  bobSpeed: number = 2.0

  @input
  @hint("OFF (default): pick an egg by aiming at it from afar OR by pinching right on it. ON: only by pinching right on it.")
  directPinchOnly: boolean = false

  @input
  @hint("Lens Studio Preview only: still allow the mouse ray, which has no hand to pinch with")
  rayPinchInPreview: boolean = true

  @input
  @hint("The pinched egg follows the hand while held; letting go chooses it")
  carryWhilePinched: boolean = true

  private readonly eggPickedEvent: Event<EggElement> = new Event<EggElement>()
  readonly onEggPicked: PublicApi<EggElement> = this.eggPickedEvent.publicApi()

  private valid: boolean = false
  private pickingEnabled: boolean = false

  // Cached per-egg arrays, indexed in EGG_ELEMENTS order (grass, fire, water).
  private eggs: SceneObject[] = []
  private eggTransforms: Transform[] = []
  private origLocalPos: vec3[] = []
  private origLocalRot: quat[] = []
  private origLocalScale: vec3[] = []
  private basePos: vec3[] = []
  private hovered: boolean[] = [false, false, false]
  private unsubscribes: (() => void)[] = []

  // Carry state: the egg being held, the hand holding it and the egg's offset from the hand.
  private carriedIndex: number = -1
  private carrier: Interactor | null = null
  private carryOffset: vec3 = vec3.zero()
  // The egg just chosen: setPickingEnabled(false) leaves it where the hand let it go,
  // so the hatch hop starts from there.
  private justPickedIndex: number = -1

  onAwake(): void {
    if (isNull(this.grassEgg)) {
      print("DovePetEggPicker: grassEgg not wired")
      return
    }
    if (isNull(this.fireEgg)) {
      print("DovePetEggPicker: fireEgg not wired")
      return
    }
    if (isNull(this.waterEgg)) {
      print("DovePetEggPicker: waterEgg not wired")
      return
    }

    this.eggs = [this.grassEgg, this.fireEgg, this.waterEgg]
    for (let i = 0; i < this.eggs.length; i++) {
      const t = this.eggs[i].getTransform()
      this.eggTransforms.push(t)
      const p = t.getLocalPosition()
      this.origLocalPos.push(p)
      this.origLocalRot.push(t.getLocalRotation())
      this.origLocalScale.push(t.getLocalScale())
      this.basePos.push(new vec3(p.x, p.y, p.z))
    }
    this.valid = true

    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.onDestroy())
  }

  private onStart(): void {
    if (!this.valid) {
      return
    }
    for (let i = 0; i < this.eggs.length; i++) {
      const element = EGG_ELEMENTS[i]
      const index = i
      const interactable = this.findInteractable(this.eggs[i])
      if (!interactable) {
        print("DovePetEggPicker: no Interactable found on " + element + " egg (" + this.eggs[i].name + ")")
        continue
      }
      const directOnly = this.directPinchOnly && !(this.rayPinchInPreview && global.deviceInfoSystem.isEditor())
      if (directOnly) {
        interactable.targetingMode = TargetingMode.Direct
      }
      this.unsubscribes.push(interactable.onTriggerStart.add((e) => this.startCarry(index, e.interactor)))
      this.unsubscribes.push(
        interactable.onTriggerEnd.add(() => {
          this.endCarry(index, false)
          this.pick(element, index)
        })
      )
      this.unsubscribes.push(interactable.onTriggerCanceled.add(() => this.endCarry(index, true)))
      this.unsubscribes.push(
        interactable.onHoverEnter.add(() => {
          this.hovered[index] = true
        })
      )
      this.unsubscribes.push(
        interactable.onHoverExit.add(() => {
          this.hovered[index] = false
        })
      )
    }
  }

  private findInteractable(egg: SceneObject): Interactable | null {
    const own = egg.getComponent(Interactable.getTypeName()) as Interactable
    if (own) {
      return own
    }
    const count = egg.getChildrenCount()
    for (let c = 0; c < count; c++) {
      const child = egg.getChild(c)
      const found = child.getComponent(Interactable.getTypeName()) as Interactable
      if (found) {
        return found
      }
    }
    return null
  }

  private pick(element: EggElement, index: number): void {
    if (!this.valid || !this.pickingEnabled) {
      return
    }
    this.justPickedIndex = index
    this.eggPickedEvent.invoke(element)
  }

  /** World point that moves with the hand (or mouse ray) holding an egg. */
  private handPoint(interactor: Interactor | null): vec3 | null {
    if (!interactor) return null
    return interactor.startPoint ?? interactor.targetHitPosition ?? null
  }

  private startCarry(index: number, interactor: Interactor): void {
    if (!this.valid || !this.pickingEnabled || !this.carryWhilePinched) {
      return
    }
    const hand = this.handPoint(interactor)
    if (hand === null) {
      return
    }
    this.carriedIndex = index
    this.carrier = interactor
    this.carryOffset = this.eggTransforms[index].getWorldPosition().sub(hand)
  }

  /** Stops carrying. With putBack, the egg returns to its place in the row. */
  private endCarry(index: number, putBack: boolean): void {
    if (this.carriedIndex !== index) {
      return
    }
    this.carriedIndex = -1
    this.carrier = null
    if (putBack) {
      this.eggTransforms[index].setLocalPosition(this.basePos[index])
    }
  }

  private onUpdate(): void {
    if (!this.valid || !this.pickingEnabled) {
      return
    }
    const time = getTime()
    const k = Math.min(1, getDeltaTime() * 12)
    for (let i = 0; i < this.eggTransforms.length; i++) {
      if (!this.eggs[i].enabled) {
        continue
      }
      const t = this.eggTransforms[i]
      const carried = i === this.carriedIndex
      if (carried) {
        // Picked up: the egg follows the hand that pinched it.
        const hand = this.handPoint(this.carrier)
        if (hand !== null) {
          t.setWorldPosition(hand.add(this.carryOffset))
        }
      } else {
        const base = this.basePos[i]
        const bob = Math.sin(time * this.bobSpeed + i * 1.3) * this.bobAmplitudeCm
        t.setLocalPosition(new vec3(base.x, base.y + bob, base.z))
      }

      const baseScale = this.origLocalScale[i]
      const target = this.hovered[i] || carried ? baseScale.uniformScale(this.hoverScale) : baseScale
      t.setLocalScale(vec3.lerp(t.getLocalScale(), target, k))
    }
  }

  private onDestroy(): void {
    for (let i = 0; i < this.unsubscribes.length; i++) {
      this.unsubscribes[i]()
    }
    this.unsubscribes = []
  }

  /** Enable/disable picking. When disabled: triggers ignored, bob stops, hover scale restored. */
  setPickingEnabled(enabled: boolean): void {
    this.pickingEnabled = enabled
    this.carriedIndex = -1
    this.carrier = null
    if (!this.valid) {
      return
    }
    if (enabled) {
      this.justPickedIndex = -1
      return
    }
    for (let i = 0; i < this.eggTransforms.length; i++) {
      this.hovered[i] = false
      const t = this.eggTransforms[i]
      // The chosen egg stays where the hand let it go; the hatch hops it from there.
      if (i !== this.justPickedIndex) {
        t.setLocalPosition(this.basePos[i])
      }
      t.setLocalScale(this.origLocalScale[i])
    }
  }

  /** Disable all three eggs (used until a surface is chosen). */
  hideAll(): void {
    if (!this.valid) {
      return
    }
    for (let i = 0; i < this.eggs.length; i++) {
      this.eggs[i].enabled = false
    }
  }

  /** Disable the other two eggs; keep the chosen one enabled. */
  showOnly(element: EggElement): void {
    if (!this.valid) {
      return
    }
    for (let i = 0; i < this.eggs.length; i++) {
      this.eggs[i].enabled = EGG_ELEMENTS[i] === element
    }
  }

  /** Enable all three eggs. */
  showAll(): void {
    if (!this.valid) {
      return
    }
    for (let i = 0; i < this.eggs.length; i++) {
      this.eggs[i].enabled = true
    }
  }

  getEggObject(element: EggElement): SceneObject {
    switch (element) {
      case "grass":
        return this.grassEgg
      case "fire":
        return this.fireEgg
      default:
        return this.waterEgg
    }
  }

  /** Restore every egg's original local transform (captured in onAwake) and enable all three. */
  resetEggs(): void {
    if (!this.valid) {
      return
    }
    this.carriedIndex = -1
    this.carrier = null
    this.justPickedIndex = -1
    for (let i = 0; i < this.eggTransforms.length; i++) {
      const t = this.eggTransforms[i]
      const p = this.origLocalPos[i]
      this.basePos[i] = new vec3(p.x, p.y, p.z)
      t.setLocalPosition(p)
      t.setLocalRotation(this.origLocalRot[i])
      t.setLocalScale(this.origLocalScale[i])
      this.hovered[i] = false
    }
    this.showAll()
  }

  /**
   * Stand the egg row on the table: centred behindCm past the chosen spot (as seen from the
   * viewer), at the spot's height, facing the viewer. Each egg's origin is at its base.
   */
  placeOnSurface(spot: vec3, viewerPosition: vec3, behindCm: number): void {
    if (!this.valid) {
      return
    }
    let away = new vec3(spot.x - viewerPosition.x, 0, spot.z - viewerPosition.z)
    away = away.length < 0.0001 ? new vec3(0, 0, -1) : away.normalize()

    const rootTransform = this.getSceneObject().getTransform()
    rootTransform.setWorldPosition(spot.add(away.uniformScale(behindCm)))
    rootTransform.setWorldRotation(quat.angleAxis(Math.atan2(-away.x, -away.z), vec3.up()))

    for (let i = 0; i < this.eggTransforms.length; i++) {
      const orig = this.origLocalPos[i]
      this.basePos[i] = new vec3((i - 1) * this.eggSpacingCm, orig.y, orig.z)
      if (!this.pickingEnabled) {
        this.eggTransforms[i].setLocalPosition(this.basePos[i])
      }
    }
  }

  /**
   * One egg alone, standing right on the spot (no row), facing the viewer. Returns where that
   * egg rests, in world space, so another script can bring it there before picking starts.
   */
  placeSingleOnSurface(element: EggElement, spot: vec3, viewerPosition: vec3): vec3 {
    if (!this.valid) {
      return spot
    }
    this.placeOnSurface(spot, viewerPosition, 0)
    const i = EGG_ELEMENTS.indexOf(element)
    const orig = this.origLocalPos[i]
    this.basePos[i] = new vec3(0, orig.y, 0)
    if (!this.pickingEnabled) {
      this.eggTransforms[i].setLocalPosition(this.basePos[i])
    }
    return this.getSceneObject().getTransform().getWorldTransform().multiplyPoint(this.basePos[i])
  }

  /** Place EggPickerRoot in front of the viewer at eye level + offset, facing the viewer. */
  repositionInFrontOf(viewer: Transform): void {
    if (!this.valid || isNull(viewer)) {
      return
    }
    const back = viewer.back
    let flatForward = new vec3(back.x, 0, back.z)
    if (flatForward.length < 0.0001) {
      flatForward = new vec3(0, 0, -1)
    } else {
      flatForward = flatForward.normalize()
    }

    const rootTransform = this.getSceneObject().getTransform()
    const pos = viewer
      .getWorldPosition()
      .add(flatForward.uniformScale(this.distanceCm))
      .add(new vec3(0, this.eggHeightOffsetCm, 0))
    rootTransform.setWorldPosition(pos)
    rootTransform.setWorldRotation(quat.angleAxis(Math.atan2(-flatForward.x, -flatForward.z), vec3.up()))

    // Re-lay the row's base local X by eggSpacingCm, keeping captured local y/z.
    for (let i = 0; i < this.eggTransforms.length; i++) {
      const orig = this.origLocalPos[i]
      this.basePos[i] = new vec3((i - 1) * this.eggSpacingCm, orig.y, orig.z)
      if (!this.pickingEnabled) {
        this.eggTransforms[i].setLocalPosition(this.basePos[i])
      }
    }
  }
}
