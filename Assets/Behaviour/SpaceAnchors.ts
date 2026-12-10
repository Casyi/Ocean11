// Blockout of the two named places in the room.
//
//  - HatchAnchor: where the pet will hatch. A small ring. It starts 60 cm
//    ahead at table height; FirstSteps then moves it onto the floor a few
//    steps ahead once the floor has been measured.
//  - ArtArea: where the art experience will go. A large ring on the floor,
//    ahead and to the left.
//
// Both are laid out once, from the wearer's head pose and the floor height
// when the Lens starts, and then stay fixed in world space for the session.
// Another script can move one later, for example to the real table:
//
//   anchors.setAnchorPose("HatchAnchor", tablePosition, tableRotation)
//
// Markers are bright placeholders (black is transparent on the SPECS
// display). Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"

const UP = new vec3(0, 1, 0)

@component
export class SpaceAnchors extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Optional. Its floor estimate is used so there is one source for floor height.")
  trail: FootstepTrail

  @input
  @hint("Material with a baseColor. It is cloned and tinted for each marker.")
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
  @hint("HatchAnchor marker radius in cm")
  hatchRadius: number = 20

  @input
  showMarkers: boolean = true

  @input
  debug: boolean = true

  private cameraTransform: Transform | null = null
  private anchors: { [name: string]: SceneObject } = {}
  private moved: { [name: string]: boolean } = {}
  private markers: { [name: string]: SceneObject } = {}
  private markerHidden: { [name: string]: boolean } = {}
  private ringMesh: { [thickness: string]: RenderMesh } = {}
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
    return this.anchors[name] || null
  }

  /** Moves an anchor to a world pose. It then ignores later floor corrections. */
  setAnchorPose(name: string, position: vec3, rotation: quat) {
    const anchor = this.anchors[name]
    if (!anchor) {
      print("SpaceAnchors: no anchor named " + name + " (yet)")
      return
    }
    anchor.getTransform().setWorldPosition(position)
    anchor.getTransform().setWorldRotation(rotation)
    this.moved[name] = true
    this.log(name + " moved to " + position.toString())
  }

  /** Shows or hides one anchor's marker. Works before the anchors are laid out. */
  setMarkerVisible(name: string, visible: boolean) {
    this.markerHidden[name] = !visible
    if (this.markers[name]) this.markers[name].enabled = visible
  }

  /**
   * A flat ring under `parent`, for other scripts that need a floor marker in
   * the same style. Returns null when markers are off or there is no material.
   */
  createRing(parent: SceneObject, radius: number, thickness: number, color: vec4): SceneObject | null {
    if (!this.showMarkers || !this.material) return null
    const marker = global.scene.createSceneObject("Marker")
    marker.setParent(parent)
    marker.layer = parent.layer
    const visual = marker.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    const key = thickness.toFixed(3)
    if (!this.ringMesh[key]) this.ringMesh[key] = this.buildRing(thickness)
    visual.mesh = this.ringMesh[key]
    const material = this.material.clone()
    material.mainPass.baseColor = color
    visual.mainMaterial = material
    marker.getTransform().setLocalPosition(new vec3(0, 0.5, 0)) // just above the surface
    marker.getTransform().setLocalScale(new vec3(radius, 1, radius))
    return marker
  }

  private onStart() {
    const camera = this.findCamera()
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
      const shift = this.trail.getFloorY() - this.floorY
      this.floorY += shift
      for (const name in this.anchors) {
        if (this.moved[name]) continue
        const transform = this.anchors[name].getTransform()
        transform.setWorldPosition(transform.getWorldPosition().add(new vec3(0, shift, 0)))
      }
      this.log("floor found, anchors shifted " + shift.toFixed(0) + " cm")
    }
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

    this.createAnchor("HatchAnchor", hatch, rotation, this.hatchRadius, 0.25, new vec4(0.2, 0.95, 1, 1))
    this.createAnchor("ArtArea", art, rotation, this.artRadius, 0.06, new vec4(1, 0.25, 0.85, 1))

    this.laidOut = true
    this.log("ready, HatchAnchor at " + hatch.toString() + ", ArtArea at " + art.toString() + " radius " + this.artRadius)
  }

  private createAnchor(name: string, position: vec3, rotation: quat, radius: number, thickness: number, color: vec4) {
    const anchor = global.scene.createSceneObject(name)
    anchor.setParent(this.getSceneObject()) // removed with this object, e.g. on a test-menu restart
    anchor.layer = this.getSceneObject().layer
    anchor.getTransform().setWorldPosition(position)
    anchor.getTransform().setWorldRotation(rotation)
    this.anchors[name] = anchor

    if (this.showMarkers && !this.material) {
      print("SpaceAnchors: material is not set, " + name + " has no marker")
    }
    const marker = this.createRing(anchor, radius, thickness, color)
    if (!marker) return
    this.markers[name] = marker
    marker.enabled = !this.markerHidden[name]
  }

  // A flat ring in the XZ plane with outer radius 1, scaled to the radius in cm.
  private buildRing(thickness: number): RenderMesh {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16

    const segments = 48
    const inner = 1 - thickness
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2
      const c = Math.cos(a)
      const sn = Math.sin(a)
      builder.appendVerticesInterleaved([c * inner, 0, sn * inner, 0, 1, 0, s / segments, 0])
      builder.appendVerticesInterleaved([c, 0, sn, 0, 1, 0, s / segments, 1])
    }
    for (let s = 0; s < segments; s++) {
      const a = s * 2
      // Both windings, so the ring shows from above and below.
      builder.appendIndices([a, a + 1, a + 2, a + 2, a + 1, a + 3, a, a + 2, a + 1, a + 2, a + 3, a + 1])
    }
    builder.updateMesh()
    return builder.getMesh()
  }

  // The enabled perspective camera, which on SPECS is the wearer's head.
  private findCamera(): SceneObject | null {
    const search = (object: SceneObject): SceneObject | null => {
      if (!object.enabled) return null
      const camera = object.getComponent("Component.Camera")
      if (camera && camera.enabled && camera.type === Camera.Type.Perspective) return object
      for (let i = 0; i < object.getChildrenCount(); i++) {
        const found = search(object.getChild(i))
        if (found) return found
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const found = search(global.scene.getRootObject(i))
      if (found) return found
    }
    return null
  }

  private log(message: string) {
    if (this.debug) print("SpaceAnchors: " + message)
  }
}
