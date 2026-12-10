// The named places in the room that other features attach to.
//
//  - HatchAnchor: where the egg / pet hatches. Starts 60 cm ahead of the
//    wearer at table height. It is only a starting guess.
//  - ArtArea: a circle on the floor, ahead and to the left, for the art
//    experience. Entering and leaving it fires callbacks.
//
// Both are laid out once, from the wearer's head pose and the floor height
// when the Lens starts, and then stay fixed in world space for the session.
//
// DovePet (or a real spatial anchor) can move the hatch spot once it knows
// the real table position, without this script knowing about DovePet:
//
//   const anchors = footstepsObject.getComponent(SpaceAnchors.getTypeName())
//   anchors.setAnchorPose("HatchAnchor", tableHitPosition, tableRotation)
//
// Markers are placeholders: bright rings, never black (black is transparent
// on the SPECS display). Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { addVisual, buildRing, findWorldCamera, tinted } from "./DoveShared"

const UP = new vec3(0, 1, 0)

type AreaListener = (name: string) => void

type Anchor = {
  object: SceneObject
  radius: number // 0 for a point anchor, otherwise the area radius
  inside: boolean
  moved: boolean // true once setAnchorPose has placed it
}

@component
export class SpaceAnchors extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Optional. Its floor estimate is used so there is one source for floor height.")
  trail: FootstepTrail

  @input
  @allowUndefined
  @hint("Material with a baseColor, cloned and tinted for the markers")
  material: Material

  @input
  @hint("HatchAnchor: cm ahead of the starting head position")
  hatchForward: number = 60

  @input
  @hint("HatchAnchor: cm above the floor (table height)")
  hatchHeight: number = 75

  @input
  @hint("ArtArea centre: cm ahead of the starting head position")
  artForward: number = 200

  @input
  @hint("ArtArea centre: cm to the left of the starting head position")
  artLeft: number = 150

  @input
  @hint("ArtArea radius in cm")
  artRadius: number = 100

  @input
  @hint("Assumed head height in cm above the floor, used when there is no trail")
  eyeHeight: number = 160

  @input
  showMarkers: boolean = true

  @input
  debug: boolean = true

  private cameraTransform: Transform | null = null
  private anchors: { [name: string]: Anchor } = {}
  private enterListeners: { [name: string]: AreaListener[] } = {}
  private exitListeners: { [name: string]: AreaListener[] } = {}
  private laidOut = false
  private framesWaited = 0
  private floorY = 0
  private floorSnapped = false

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  /** The anchor object, or null if the name is unknown or layout has not happened yet. */
  getAnchor(name: string): SceneObject | null {
    const anchor = this.anchors[name]
    return anchor ? anchor.object : null
  }

  /** Moves an anchor to a world pose. It then ignores later floor corrections. */
  setAnchorPose(name: string, position: vec3, rotation: quat) {
    const anchor = this.anchors[name]
    if (!anchor) {
      print("SpaceAnchors: no anchor named " + name + " (yet)")
      return
    }
    const transform = anchor.object.getTransform()
    transform.setWorldPosition(position)
    transform.setWorldRotation(rotation)
    anchor.moved = true
    this.log(name + " moved to " + position.toString())
  }

  /** Called when the wearer's head comes within the area's radius (measured on the floor plane). */
  onAreaEnter(name: string, listener: AreaListener) {
    if (!this.enterListeners[name]) this.enterListeners[name] = []
    this.enterListeners[name].push(listener)
  }

  /** Called when the wearer's head leaves the area's radius. */
  onAreaExit(name: string, listener: AreaListener) {
    if (!this.exitListeners[name]) this.exitListeners[name] = []
    this.exitListeners[name].push(listener)
  }

  /** True once the anchors exist. */
  isReady(): boolean {
    return this.laidOut
  }

  private onStart() {
    const camera = findWorldCamera()
    if (!camera) {
      print("SpaceAnchors: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = camera.getTransform()
  }

  private onUpdate() {
    if (!this.cameraTransform) return

    if (!this.laidOut) {
      // Give the trail a few frames to produce its floor estimate first.
      const trailFloor = this.trail ? this.trail.getFloorY() : null
      this.framesWaited++
      if (this.trail && trailFloor === null && this.framesWaited < 10) return
      this.layout(trailFloor)
      return
    }

    // When the real floor is found, shift the anchors that are still on the guess.
    if (!this.floorSnapped && this.trail && this.trail.isFloorDetected()) {
      this.floorSnapped = true
      const newFloor = this.trail.getFloorY()
      const shift = newFloor - this.floorY
      this.floorY = newFloor
      for (const name in this.anchors) {
        const anchor = this.anchors[name]
        if (anchor.moved) continue
        const transform = anchor.object.getTransform()
        transform.setWorldPosition(transform.getWorldPosition().add(new vec3(0, shift, 0)))
      }
      this.log("floor found, anchors shifted " + shift.toFixed(0) + " cm")
    }

    this.checkAreas()
  }

  private layout(trailFloor: number | null) {
    const head = this.cameraTransform.getWorldPosition()
    const look = this.cameraTransform.forward.uniformScale(-1)
    let forward = new vec3(look.x, 0, look.z)
    forward = forward.length > 0.01 ? forward.normalize() : new vec3(0, 0, -1)
    const right = forward.cross(UP)

    this.floorY = trailFloor !== null ? trailFloor : head.y - this.eyeHeight

    // Anchors face back toward where the wearer started.
    const rotation = quat.angleAxis(Math.atan2(-forward.x, -forward.z), UP)

    const hatch = new vec3(
      head.x + forward.x * this.hatchForward,
      this.floorY + this.hatchHeight,
      head.z + forward.z * this.hatchForward
    )
    const art = new vec3(
      head.x + forward.x * this.artForward - right.x * this.artLeft,
      this.floorY,
      head.z + forward.z * this.artForward - right.z * this.artLeft
    )

    this.createAnchor("HatchAnchor", hatch, rotation, 0, 8, 0.25, new vec4(0.2, 0.95, 1, 1))
    this.createAnchor("ArtArea", art, rotation, this.artRadius, this.artRadius, 0.06, new vec4(1, 0.25, 0.85, 1))

    this.laidOut = true
    this.log("ready, HatchAnchor at " + hatch.toString() + ", ArtArea at " + art.toString() + " radius " + this.artRadius)
  }

  private createAnchor(
    name: string,
    position: vec3,
    rotation: quat,
    radius: number,
    markerRadius: number,
    markerThickness: number,
    color: vec4
  ) {
    const object = global.scene.createSceneObject(name)
    object.layer = this.getSceneObject().layer
    const transform = object.getTransform()
    transform.setWorldPosition(position)
    transform.setWorldRotation(rotation)

    if (this.showMarkers) {
      if (this.material) {
        addVisual(
          object,
          "Marker",
          buildRing(markerThickness),
          tinted(this.material, color),
          new vec3(0, 0.5, 0), // just above the surface
          new vec3(markerRadius, 1, markerRadius)
        )
      } else {
        print("SpaceAnchors: material is not set, " + name + " has no marker")
      }
    }

    this.anchors[name] = { object: object, radius: radius, inside: false, moved: false }
  }

  private checkAreas() {
    const head = this.cameraTransform.getWorldPosition()
    for (const name in this.anchors) {
      const anchor = this.anchors[name]
      if (anchor.radius <= 0) continue
      const centre = anchor.object.getTransform().getWorldPosition()
      const dx = head.x - centre.x
      const dz = head.z - centre.z
      const inside = dx * dx + dz * dz < anchor.radius * anchor.radius
      if (inside === anchor.inside) continue
      anchor.inside = inside
      this.log((inside ? "entered " : "left ") + name)
      const listeners = (inside ? this.enterListeners : this.exitListeners)[name]
      if (!listeners) continue
      for (let i = 0; i < listeners.length; i++) listeners[i](name)
    }
  }

  private log(message: string) {
    if (this.debug) print("SpaceAnchors: " + message)
  }
}
