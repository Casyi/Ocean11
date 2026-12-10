// DovePetEggPicker.ts
// Owns: the row of three floating eggs (grass / fire / water) under EggPickerRoot -
//   InteractionKit pick detection (onTriggerEnd, pinch or poke), hover scale + idle bob
//   while picking is enabled, show/hide of individual eggs, restoring the eggs' authored
//   local transforms, and re-posing the whole row in front of the viewer.
// @inputs: grassEgg, fireEgg, waterEgg (SceneObject slots with mesh + collider + Interactable),
//   eggSpacingCm, distanceCm, eggHeightOffsetCm, hoverScale, bobAmplitudeCm, bobSpeed.
// Produces: onEggPicked (PublicApi<EggElement>), setPickingEnabled, showOnly, showAll,
//   getEggObject, resetEggs, repositionInFrontOf.
// Must NOT: import UIKit or any *UI.ts module, create Text, touch audio, or move an egg to
//   the placement spot (DovePetHatchController owns that).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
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
      this.unsubscribes.push(interactable.onTriggerEnd.add(() => this.pick(element)))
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

  private pick(element: EggElement): void {
    if (!this.valid || !this.pickingEnabled) {
      return
    }
    this.eggPickedEvent.invoke(element)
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
      const base = this.basePos[i]
      const bob = Math.sin(time * this.bobSpeed + i * 1.3) * this.bobAmplitudeCm
      t.setLocalPosition(new vec3(base.x, base.y + bob, base.z))

      const baseScale = this.origLocalScale[i]
      const target = this.hovered[i] ? baseScale.uniformScale(this.hoverScale) : baseScale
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
    if (!this.valid) {
      return
    }
    if (!enabled) {
      for (let i = 0; i < this.eggTransforms.length; i++) {
        this.hovered[i] = false
        const t = this.eggTransforms[i]
        t.setLocalPosition(this.basePos[i])
        t.setLocalScale(this.origLocalScale[i])
      }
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
