// DovePetEggPicker.ts
// Owns: the row of three floating eggs (grass / fire / water) under EggPickerRoot -
//   InteractionKit pick detection, hover scale + idle bob while picking is enabled, show/hide
//   of individual eggs, restoring the eggs' authored local transforms, and re-posing the row.
// Picking: on SPECS an egg is grabbed with the hands, never pinched from afar: a hand that
//   pinches or closes right at the egg holds it, and both hands can hold it together. The held
//   egg follows the hands (carryWhilePinched) and stops at the floor; letting go, or touching the
//   floor with it, chooses it (onEggPicked). returnEgg() floats it back to its place (let go in
//   the air). In the Lens Studio Preview, which has no hands, the mouse ray carries it
//   (rayPinchInPreview).
// @inputs: grassEgg, fireEgg, waterEgg (SceneObject slots with mesh + collider + Interactable),
//   eggSpacingCm, distanceCm, eggHeightOffsetCm, hoverScale, bobAmplitudeCm, bobSpeed,
//   directPinchOnly, rayPinchInPreview, carryWhilePinched.
// Produces: onEggGrabbed, onEggPicked (PublicApi<EggElement>), setPickingEnabled, showOnly,
//   showAll, getEggObject, resetEggs, repositionInFrontOf, isCarrying, returnEgg.
// Must NOT: import UIKit or any *UI.ts module, create Text, touch audio, or move an egg to
//   the placement spot (DovePetHatchController owns that).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Interactor, TargetingMode } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import TrackedHand, { PalmState } from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { Floor } from "../../Core/Scripts/Floor"
import { EggElement, EGG_ELEMENTS } from "./DovePetSceneContracts"

// Grabbing with the hands (on SPECS): a hand that pinches or closes right at an egg holds it; both
// hands can hold it together. No aiming from afar.
const GRAB_REACH_CM = 8 // the hand closes within this distance of the egg's surface
const LET_GO_SEC = 0.15 // the hand must stay open (or untracked) this long to let go
const TOUCH_FLOOR_CM = 1 // the held egg reaches the floor: it is set down there
const RETURN_SEC = 0.7 // let go in the air: the egg floats back onto its cloud
const HANDS = ["left", "right"]

type Holder = { id: string; point: () => vec3 | null }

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

  private readonly eggGrabbedEvent: Event<EggElement> = new Event<EggElement>()
  /** An egg is taken in the hand (before it is let go and chosen with onEggPicked). */
  readonly onEggGrabbed: PublicApi<EggElement> = this.eggGrabbedEvent.publicApi()

  // Carry state: the egg being held, the hands holding it and the egg's offset from their middle.
  private carriedIndex: number = -1
  private holders: Holder[] = []
  private carryOffset: vec3 = vec3.zero()
  private handClosed: { [id: string]: boolean } = {}
  private handOpenFor: { [id: string]: number } = {}
  private returning: { index: number; from: vec3; start: number } | null = null
  private eggVisuals: (RenderMeshVisual | null)[] = []
  private interactables: (Interactable | null)[] = [null, null, null]
  private origTargeting: number[] = [3, 3, 3]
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
      // The egg's own mesh, found now, before a cloud is put under it.
      this.eggVisuals.push(this.findVisual(this.eggs[i]))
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
      // On SPECS the eggs are grabbed with the hands (updateHands), never pinched from afar: while
      // picking, the Interactable only takes a pinch right on the egg (Direct), as a second way to
      // grab it. In the Lens Studio Preview, which has no hands, the mouse ray carries it.
      this.interactables[i] = interactable
      this.origTargeting[i] = interactable.targetingMode
      const id = this.mouseInPreview() ? "mouse" : "pinch"
      this.unsubscribes.push(interactable.onTriggerStart.add((e) => this.startCarry(index, id, e.interactor)))
      this.unsubscribes.push(interactable.onTriggerEnd.add(() => this.endHold(id)))
      this.unsubscribes.push(interactable.onTriggerEndOutside.add(() => this.endHold(id)))
      this.unsubscribes.push(interactable.onTriggerCanceled.add(() => this.cancelHold()))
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
    this.applyTargeting()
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

  private startCarry(index: number, id: string, interactor: Interactor): void {
    if (this.handPoint(interactor) === null) return
    this.beginHold(index, id, () => this.handPoint(interactor))
  }

  private mouseInPreview(): boolean {
    return this.rayPinchInPreview && global.deviceInfoSystem.isEditor()
  }

  /** While picking on SPECS the eggs take only a pinch right on them; afterwards (the taps) as authored. */
  private applyTargeting(): void {
    for (let i = 0; i < this.interactables.length; i++) {
      const it = this.interactables[i]
      if (!it || isNull(it)) continue
      const direct = (this.pickingEnabled && !this.mouseInPreview()) || (this.directPinchOnly && !this.mouseInPreview())
      it.targetingMode = direct ? TargetingMode.Direct : this.origTargeting[i]
    }
  }

  /** True while a hand holds an egg. */
  isCarrying(): boolean {
    return this.carriedIndex >= 0
  }

  /** Starts holding egg `index`, or joins in with a second hand. `point` moves with the hand. */
  beginHold(index: number, id: string, point: () => vec3 | null): void {
    if (!this.valid || !this.pickingEnabled || !this.carryWhilePinched) return
    if (this.carriedIndex !== -1 && this.carriedIndex !== index) return
    for (const h of this.holders) if (h.id === id) return
    const first = this.carriedIndex === -1
    this.carriedIndex = index
    if (this.returning !== null && this.returning.index === index) this.returning = null
    this.holders.push({ id, point })
    this.rebaseOffset()
    if (first) this.eggGrabbedEvent.invoke(EGG_ELEMENTS[index])
  }

  /** A hand lets go. When no hand holds the egg any more, it is let go (onEggPicked). */
  endHold(id: string): void {
    let at = -1
    for (let i = 0; i < this.holders.length; i++) if (this.holders[i].id === id) at = i
    if (at < 0) return
    this.holders.splice(at, 1)
    if (this.holders.length > 0) {
      this.rebaseOffset() // the egg stays where it is in the other hand
      return
    }
    this.letGo()
  }

  /** The egg leaves the hands where it is and is chosen. */
  private letGo(): void {
    const index = this.carriedIndex
    this.holders = []
    this.carriedIndex = -1
    if (index >= 0) this.pick(EGG_ELEMENTS[index], index)
  }

  /** Stops holding without choosing: the egg goes back to its place. */
  cancelHold(): void {
    const index = this.carriedIndex
    this.holders = []
    this.carriedIndex = -1
    if (index >= 0) this.returnEggAt(index)
  }

  /** Let go in the air: the egg floats back to its place (on its cloud) and can be grabbed again. */
  returnEgg(element: EggElement): void {
    const index = EGG_ELEMENTS.indexOf(element)
    if (index >= 0) this.returnEggAt(index)
  }

  private returnEggAt(index: number): void {
    this.justPickedIndex = -1
    this.returning = { index, from: this.eggTransforms[index].getLocalPosition(), start: getTime() }
  }

  private rebaseOffset(): void {
    const c = this.holdCenter()
    if (c !== null && this.carriedIndex >= 0) {
      this.carryOffset = this.eggTransforms[this.carriedIndex].getWorldPosition().sub(c)
    }
  }

  /** The middle of the hands holding the egg. */
  private holdCenter(): vec3 | null {
    let sum = vec3.zero()
    let n = 0
    for (const h of this.holders) {
      const p = h.point()
      if (p !== null) {
        sum = sum.add(p)
        n++
      }
    }
    return n > 0 ? sum.uniformScale(1 / n) : null
  }

  /** Each hand: closing (pinch or fist) right at an egg takes it; opening lets go. */
  private updateHands(): void {
    let hands: HandInputData
    try {
      hands = HandInputData.getInstance()
    } catch (e) {
      return
    }
    if (!hands) return
    const dt = getDeltaTime()
    for (const id of HANDS) {
      let hand: TrackedHand | null = null
      try {
        hand = hands.getHand(id as any) as TrackedHand
      } catch (e) {
        hand = null
      }
      const tracked = hand !== null && hand.isTracked()
      const closed = tracked && (hand.isPinching() || hand.palmState === PalmState.Closed)
      const was = this.handClosed[id] === true
      this.handClosed[id] = closed
      let holding = false
      for (const h of this.holders) if (h.id === id) holding = true
      if (holding) {
        this.handOpenFor[id] = closed ? 0 : (this.handOpenFor[id] || 0) + dt
        if (this.handOpenFor[id] >= LET_GO_SEC) this.endHold(id)
        continue
      }
      if (!closed || was || !this.pickingEnabled) continue
      const g = this.gripPoint(hand)
      const index = this.eggWithin(g, GRAB_REACH_CM)
      if (index < 0) continue
      const h = hand
      this.handOpenFor[id] = 0
      this.beginHold(index, id, () => (h.isTracked() ? this.gripPoint(h) : null))
    }
  }

  /** Inside the hand: between the thumb tip, the index tip and the middle knuckle. */
  private gripPoint(hand: TrackedHand): vec3 {
    return hand.thumbTip.position.add(hand.indexTip.position).add(hand.middleKnuckle.position).uniformScale(1 / 3)
  }

  /** The shown egg whose surface is within `reach` cm of p, or -1. */
  private eggWithin(p: vec3, reach: number): number {
    let best = -1
    let bestD = Number.MAX_VALUE
    for (let i = 0; i < this.eggs.length; i++) {
      if (!this.eggs[i].enabled) continue
      const s = this.eggShape(i)
      const d = p.distance(s.c) - s.r
      if (d <= reach && d < bestD) {
        best = i
        bestD = d
      }
    }
    return best
  }

  /** The middle and the radius of an egg in the world, from its mesh. */
  private eggShape(i: number): { c: vec3; r: number } {
    const v = this.eggVisuals[i]
    if (v && !isNull(v) && v.mesh && !isNull(v.mesh)) {
      const t = v.getSceneObject().getTransform()
      const mn = v.mesh.aabbMin
      const mx = v.mesh.aabbMax
      const s = t.getWorldScale()
      const c = t.getWorldTransform().multiplyPoint(mn.add(mx).uniformScale(0.5))
      const r = 0.5 * Math.max((mx.x - mn.x) * s.x, (mx.y - mn.y) * s.y, (mx.z - mn.z) * s.z)
      return { c, r }
    }
    return { c: this.eggTransforms[i].getWorldPosition().add(new vec3(0, 5, 0)), r: 5 }
  }

  private findVisual(obj: SceneObject): RenderMeshVisual | null {
    const own = obj.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (own) return own
    for (let c = 0; c < obj.getChildrenCount(); c++) {
      const f = this.findVisual(obj.getChild(c))
      if (f) return f
    }
    return null
  }

  private onUpdate(): void {
    if (!this.valid || !this.pickingEnabled) {
      return
    }
    this.updateHands()
    if (!this.pickingEnabled) return // a hand just let go and the egg was chosen
    const time = getTime()
    const k = Math.min(1, getDeltaTime() * 12)
    for (let i = 0; i < this.eggTransforms.length; i++) {
      if (!this.eggs[i].enabled) {
        continue
      }
      const t = this.eggTransforms[i]
      const carried = i === this.carriedIndex
      if (carried) {
        // Held: the egg follows the middle of the hands holding it, and stops at the floor.
        const c = this.holdCenter()
        if (c !== null) {
          const p = c.add(this.carryOffset)
          const floorY = Floor.below(p).y
          if (p.y <= floorY + TOUCH_FLOOR_CM) {
            // It touches the floor: set down right there, even if the hand has not opened yet.
            t.setWorldPosition(new vec3(p.x, floorY, p.z))
            this.letGo()
            return
          }
          t.setWorldPosition(p)
        }
      } else {
        const base = this.basePos[i]
        const bob = Math.sin(time * this.bobSpeed + i * 1.3) * this.bobAmplitudeCm
        let local = new vec3(base.x, base.y + bob, base.z)
        const r = this.returning
        if (r !== null && r.index === i) {
          const u = Math.min(1, (time - r.start) / RETURN_SEC)
          local = vec3.lerp(r.from, local, u * u * (3 - 2 * u))
          if (u >= 1) this.returning = null
        }
        t.setLocalPosition(local)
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
    this.holders = []
    this.returning = null
    if (!this.valid) {
      return
    }
    this.applyTargeting()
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
    this.holders = []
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
