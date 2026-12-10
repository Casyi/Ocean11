// FloorOpeningOption.ts
// Optional: Scobel's floor opening (Assets/FloorOpening, built in PigeonFloor) in place of the
// cracked floor's own look. Its depth-only floor occluder hides everything under the real floor
// except what is seen through the hole, so the birds flying under the floor no longer show
// through it or sit "in" its surface.
//
// "Use Floor Opening" off (default): nothing changes, the opening object stays off.
// On: when the cracked floor breaks open (GameBus.floorOpened), the opening is put there, turned
// to the wearer, and switched on; until then the crack plays as before. Its glass, bread stand and pigeons are
// switched off (our egg and dove come up through the hole); set its controller's Auto Place off
// and Pigeon Count 0 in the scene.
// "Hide Crack Look" also hides the meshes of the old FloorCrack, so the two don't overlap.
// With a FloorBreakReveal on the opening (Hint off), the opening is switched on, hidden, at start, and
// when the floor opens the real floor breaks there into pieces that fall into the sky.

import { GameBus } from "./GameBus"
import { Head } from "./Head"
import { FloorBreakReveal } from "../../FloorOpening/FloorBreakReveal"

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

  private placed = false
  private waited = 0
  private reveal: FloorBreakReveal | null = null

  onAwake() {
    if (this.opening) this.opening.enabled = false
    if (!this.useFloorOpening || !this.opening) return
    this.createEvent("OnStartEvent").bind(() => {
      // With a FloorBreakReveal (Hint off, its window Start Closed) the opening is switched on now and
      // builds while nothing of it shows, so the floor can break the moment it opens.
      const reveal = this.opening.getComponent(FloorBreakReveal.getTypeName()) as FloorBreakReveal
      if (reveal && !reveal.hint) {
        this.reveal = reveal
        this.opening.enabled = true
      }
      GameBus.floorOpened.add((a) => {
        if (!this.placed && a && a.position) this.place(a.position)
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
    this.waited = 0.3 // hide the old crack's meshes in this frame's late update, not 0.3 s later
    if (this.reveal) this.reveal.breakNow() // the floor breaks there and falls into the sky
    print("FloorOpeningOption: floor opening placed at the hatch spot " + p.toString())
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
