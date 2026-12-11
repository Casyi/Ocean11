// FloorOpeningOption.ts
// Optional: Scobel's floor opening (Assets/FloorOpening, built in PigeonFloor) in place of the
// cracked floor's own look. Its depth-only floor occluder hides everything under the real floor
// except what is seen through the hole, so the birds flying under the floor no longer show
// through it or sit "in" its surface.
//
// "Use Floor Opening" off (default): nothing changes, the opening object stays off.
// On: when the hatch spot is chosen (GameBus.hatchSpotChosen) the opening is put there, turned to
// the wearer and switched on. With its controller's Start Closed on, the floor stays whole with a
// thin hint crack (FloorBreakReveal). When the old FloorCrack logic opens (GameBus.floorOpened,
// the moment the egg starts rising), the opening is told to break: its pieces fall into the sky.
// Set the controller's Auto Place off in the scene. Glass, bread stand and pigeons are kept off.
// "Hide Crack Look" hides the meshes of the old FloorCrack, so only the new floor is seen.

import { FloorBreakReveal } from "../../FloorOpening/FloorBreakReveal"
import { FloorCrack } from "../../Behaviour/FloorCrack"
import { GameBus } from "./GameBus"
import { Head } from "./Head"

const OFF_PARTS = ["GlassPane", "GlassSheenA", "GlassSheenB", "GlassTouch", "FoodStand", "Crumbs", "Pigeons"]

@component
export class FloorOpeningOption extends BaseScriptComponent {
  @input
  @hint("Use Scobel's floor opening at the hatch spot (off: the old cracked floor only)")
  useFloorOpening: boolean = false

  @input
  @allowUndefined
  @hint("The FloorOpening object (kept switched off in the scene)")
  opening: SceneObject

  @input
  @allowUndefined
  @hint("The FloorCrack object, whose meshes are hidden when Hide Crack Look is on")
  floorCrack: SceneObject

  @input
  @hint("Hide the old crack's meshes while the opening is used")
  hideCrackLook: boolean = true

  @input
  @hint("Name of the hatch spot object (SpaceAnchors)")
  anchorName: string = "HatchAnchor"

  @input
  @hint("ON: the floor breaks a moment after the wearer pinches the spot (no walking up to a crack first)")
  breakOnChoose: boolean = true

  @input
  @hint("Seconds from the pinch to the break (the hint crack shows meanwhile)")
  breakDelay: number = 1.5

  private placed = false
  private waited = 0
  private breakHooked = false

  onAwake() {
    if (this.opening) this.opening.enabled = false
    if (!this.useFloorOpening || !this.opening) return
    this.createEvent("OnStartEvent").bind(() => {
      // The hook that opens the hatch when the new floor breaks (see hookBreak) can only be made
      // once the opening is switched on; it is tried now and again in place().
      this.hookBreak()
      const breakSoon = this.createEvent("DelayedCallbackEvent")
      breakSoon.bind(() => {
        const r = this.opening.getComponent(FloorBreakReveal.getTypeName()) as FloorBreakReveal
        if (r && !r.isOpen()) {
          print("FloorOpeningOption: the floor breaks right after the pinch")
          r.breakNow()
        }
      })
      GameBus.hatchSpotChosen.add((a) => {
        if (a && a.position) this.place(a.position)
        if (this.breakOnChoose) breakSoon.reset(Math.max(0.2, this.breakDelay))
      })
      GameBus.floorOpened.add((a) => {
        if (!this.placed && a && a.position) this.place(a.position)
        const reveal = this.opening.getComponent(FloorBreakReveal.getTypeName()) as FloorBreakReveal
        if (reveal) {
          reveal.breakNow()
          print("FloorOpeningOption: the floor breaks open")
        }
      })
    })
    this.createEvent("LateUpdateEvent").bind(() => this.update())
  }

  private update() {
    if (this.placed) {
      // Every 0.3 s is enough (walking the whole scene every frame is heavy on the glasses).
      this.waited += getDeltaTime()
      if (this.waited < 0.3) return
      this.waited = 0
      // Our egg and dove come up through the hole: no glass over it, no bread stand beside it.
      this.hideParts(this.opening)
      if (!this.hideCrackLook) return
      // FloorCrack builds its meshes under a runtime object of the same name, not under itself.
      const name = this.floorCrack ? this.floorCrack.name : "FloorCrack"
      for (let i = 0; i < global.scene.getRootObjectsCount(); i++) this.hideNamed(global.scene.getRootObject(i), name)
      return
    }
  }

  private place(p: vec3) {
    const t = this.opening.getTransform()
    t.setWorldPosition(p)
    const to = Head.position().sub(p)
    const flat = new vec3(to.x, 0, to.z)
    if (flat.length > 0.01) t.setWorldRotation(quat.lookAt(flat.normalize(), vec3.up()))
    this.opening.enabled = true
    this.placed = true
    this.waited = 1 // hide the old crack's look at once
    this.hookBreak() // its scripts only run once it is switched on
    print("FloorOpeningOption: floor opening placed at the hatch spot " + p.toString())
  }

  /**
   * When the new floor breaks (the wearer walked up), the old crack logic opens at once too, so the
   * egg rises out of the hole straight away instead of a step later. The opening's FloorBreakReveal
   * can only be reached once the opening is switched on, so this is tried at start and again then.
   */
  private hookBreak() {
    if (this.breakHooked || !this.opening.enabled) return
    const reveal = this.opening.getComponent(FloorBreakReveal.getTypeName()) as FloorBreakReveal
    if (!reveal || typeof reveal.onOpened !== "function") return
    this.breakHooked = true
    reveal.onOpened(() => {
      const crack = this.floorCrack ? (this.floorCrack.getComponent(FloorCrack.getTypeName()) as FloorCrack) : null
      if (!crack) {
        print("FloorOpeningOption: the new floor broke, but no FloorCrack was found to open the hatch")
        return
      }
      if (!crack.isOpen()) {
        print("FloorOpeningOption: the new floor broke, opening the hatch now")
        crack.open(Head.position())
      }
    })
  }

  private hideParts(o: SceneObject) {
    if (OFF_PARTS.indexOf(o.name) >= 0) {
      if (o.enabled) o.enabled = false
      return
    }
    for (let i = 0; i < o.getChildrenCount(); i++) this.hideParts(o.getChild(i))
  }

  private hideNamed(o: SceneObject, name: string) {
    if (o.name === name) {
      this.hideVisuals(o)
      return
    }
    for (let i = 0; i < o.getChildrenCount(); i++) this.hideNamed(o.getChild(i), name)
  }

  private hideVisuals(o: SceneObject) {
    const vis = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (const v of vis) if (v.enabled) v.enabled = false
    for (let i = 0; i < o.getChildrenCount(); i++) this.hideVisuals(o.getChild(i))
  }

  private findNamed(name: string): SceneObject | null {
    const walk = (o: SceneObject): SceneObject | null => {
      if (o.name === name) return o
      for (let i = 0; i < o.getChildrenCount(); i++) {
        const f = walk(o.getChild(i))
        if (f) return f
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const f = walk(global.scene.getRootObject(i))
      if (f) return f
    }
    return null
  }
}
