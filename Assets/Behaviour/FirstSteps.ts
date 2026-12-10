// The first few seconds of the walking area.
//
//  1. "Look at the floor". The Surface Placement package (Ground mode) shows
//     its ring where the wearer looks and places when the view is held steady
//     for about a second and a half. No hand gesture. No footprints yet.
//  2. The placed point gives the floor height. The HatchAnchor ring appears on
//     the floor a few steps ahead, in the direction the wearer was looking,
//     and the prompt becomes "Walk to the circle".
//     Footprints start here, so the walk is the first test of the trail.
//  3. Inside the ring: onArrived listeners fire. The egg will spawn here
//     (not part of this script).
//
// After that FootstepTrail's own World Query hits only refine the height by
// a few cm.
//
// In the Lens Studio Preview only: if nothing is placed within editorWait
// seconds (the Preview camera is not looking at a floor), the flow moves on
// with the trail's eyeHeight guess.
//
// Units are centimetres.

import { PlacementMode, PlacementSettings } from "SurfacePlacement.lspkg/Scripts/PlacementSettings"
import { SurfacePlacementController } from "SurfacePlacement.lspkg/Scripts/SurfacePlacementController"
import { FootstepTrail } from "./FootstepTrail"
import { SpaceAnchors } from "./SpaceAnchors"

const UP = new vec3(0, 1, 0)
const HATCH = "HatchAnchor"
const ART = "ArtArea"
// A floor is this far below a standing wearer's eyes, in cm (same range as FootstepTrail).
const MIN_FLOOR_BELOW = 110
const MAX_FLOOR_BELOW = 230

enum Stage {
  LookDown,
  Walk,
  Arrived
}

@component
export class FirstSteps extends BaseScriptComponent {
  @input
  trail: FootstepTrail

  @input
  anchors: SpaceAnchors

  @input
  @hint("How far ahead of the wearer the hatch ring appears, in cm")
  hatchDistance: number = 200

  @input
  @hint("The wearer has arrived when their head is within this many cm of the ring's centre")
  arriveRadius: number = 45

  @input
  @hint("Distance in cm from the eyes to the prompt text")
  textDistance: number = 90

  @input
  @hint("Size of the prompt text")
  textSize: number = 160

  @input
  @hint("In the Lens Studio Preview only: seconds to wait for a placement before moving on without a real floor")
  editorWait: number = 8

  @input
  debug: boolean = true

  private cameraTransform: Transform | null = null
  private stage: Stage = Stage.LookDown
  private stageStart = 0

  private textObject: SceneObject | null = null
  private text: Text | null = null
  private textPlaced = false
  private hideTextAt = -1

  // True from starting Surface Placement until its result, so this script
  // only ever stops its own placement.
  private placing = false
  private placedPoint: vec3 | null = null

  private hatchPosition: vec3 | null = null
  private hatchRotation: quat = quat.quatIdentity()
  private arrivedListeners: ((position: vec3) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    // The placement ring is not under this object: stop it explicitly.
    this.createEvent("OnDisableEvent").bind(() => this.stopPlacement())
    this.createEvent("OnDestroyEvent").bind(() => this.stopPlacement())
  }

  /** Called once with the ring's floor position when the wearer reaches it. */
  onArrived(listener: (position: vec3) => void) {
    this.arrivedListeners.push(listener)
  }

  /** True once the wearer has reached the hatch ring. */
  hasArrived(): boolean {
    return this.stage === Stage.Arrived
  }

  private onStart() {
    if (!this.trail || !this.anchors) {
      print("FirstSteps: ERROR trail and anchors must both be set")
      return
    }
    const camera = this.findCamera()
    if (!camera) {
      print("FirstSteps: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = camera.getTransform()

    this.trail.printsEnabled = false
    this.anchors.setMarkerVisible(HATCH, false)
    this.anchors.setMarkerVisible(ART, false)

    this.createText()
    this.setText("Look at the floor")

    this.startPlacement()

    this.stageStart = getTime()
    this.log("ready, waiting for the wearer to look at the floor")
  }

  private onUpdate() {
    if (!this.cameraTransform) return
    const now = getTime()
    const head = this.cameraTransform.getWorldPosition()

    this.followText(head)
    if (this.hideTextAt > 0 && now > this.hideTextAt && this.textObject) {
      this.textObject.enabled = false
      this.hideTextAt = -1
    }

    if (this.stage === Stage.LookDown) this.updateLookDown(head, now)
    else if (this.stage === Stage.Walk) this.updateWalk(head, now)
  }

  // ---- stage 1: find the floor ----

  private updateLookDown(head: vec3, now: number) {
    // The anchors are created a few frames after start; wait for them.
    if (!this.anchors.getAnchor(HATCH)) return

    // Ground mode accepts any level surface. A point that is not a standing
    // person's floor (a sofa, a table) is turned down and placement starts again.
    if (this.placedPoint) {
      const below = head.y - this.placedPoint.y
      if (below < MIN_FLOOR_BELOW || below > MAX_FLOOR_BELOW) {
        this.log("placed " + below.toFixed(0) + " cm below the head, not the floor, asking again")
        this.placedPoint = null
        this.setText("Look at the floor,\nnot at furniture")
        this.startPlacement()
        return
      }
    }

    let floorY: number
    if (this.placedPoint) {
      floorY = this.placedPoint.y
      this.trail.setFloorHeight(floorY)
    } else {
      const waited = now - this.stageStart
      if (!(global.deviceInfoSystem.isEditor() && waited > this.editorWait)) {
        if (waited > 10) this.setText("Look down at the floor\na few steps ahead\nand hold still")
        return
      }
      const guess = this.trail.getFloorY()
      if (guess === null) return
      this.log("in the Preview, nothing placed, continuing with the eye-height guess")
      this.stopPlacement()
      floorY = guess
      this.trail.lockFloor()
    }

    this.placeHatch(head, floorY)
    this.trail.printsEnabled = true
    this.setText("Walk to the circle")
    this.hideTextAt = now + 6
    this.stage = Stage.Walk
    this.stageStart = now
    this.log("floor locked at " + (head.y - floorY).toFixed(0) + " cm below the head, hatch ring at " + this.hatchPosition.toString())
  }

  private startPlacement() {
    this.placing = true
    SurfacePlacementController.getInstance().startSurfacePlacement(
      new PlacementSettings(PlacementMode.GROUND),
      (position: vec3, rotation: quat) => {
        this.placing = false
        this.placedPoint = position
      }
    )
  }

  private stopPlacement() {
    if (!this.placing) return
    this.placing = false
    SurfacePlacementController.getInstance().stopSurfacePlacement()
  }

  private placeHatch(head: vec3, floorY: number) {
    // Toward the spot the wearer placed, along the floor. Without one (or when
    // it is at their feet): straight ahead, and when they look steeply down
    // the top of the head points the way they face instead.
    const look = this.cameraTransform.forward.uniformScale(-1)
    let ahead = new vec3(look.x, 0, look.z)
    const toPlaced = this.placedPoint ? new vec3(this.placedPoint.x - head.x, 0, this.placedPoint.z - head.z) : null
    if (toPlaced && toPlaced.length > 30) {
      ahead = toPlaced
    } else if (ahead.length < 0.3) {
      const up = this.cameraTransform.up
      ahead = new vec3(up.x, 0, up.z)
    }
    ahead = ahead.length > 0.01 ? ahead.normalize() : new vec3(0, 0, -1)

    this.hatchPosition = new vec3(head.x + ahead.x * this.hatchDistance, floorY, head.z + ahead.z * this.hatchDistance)
    this.hatchRotation = quat.angleAxis(Math.atan2(-ahead.x, -ahead.z), UP) // faces back to the wearer
    this.anchors.setAnchorPose(HATCH, this.hatchPosition, this.hatchRotation)
    this.anchors.setMarkerVisible(HATCH, true)
  }

  // ---- stage 2: walk to the ring ----

  private updateWalk(head: vec3, now: number) {
    // Keep the ring on the floor as the trail refines its height.
    const floorY = this.trail.getFloorY()
    if (floorY !== null && Math.abs(floorY - this.hatchPosition.y) >= 0.5) {
      this.hatchPosition = new vec3(this.hatchPosition.x, floorY, this.hatchPosition.z)
      this.anchors.setAnchorPose(HATCH, this.hatchPosition, this.hatchRotation)
    }

    const dx = head.x - this.hatchPosition.x
    const dz = head.z - this.hatchPosition.z
    if (Math.sqrt(dx * dx + dz * dz) > this.arriveRadius) return

    this.stage = Stage.Arrived
    this.anchors.setMarkerVisible(ART, true)
    this.setText("You made it")
    this.hideTextAt = now + 3
    this.log("arrived at the hatch ring after " + this.trail.stepCount + " prints")
    for (let i = 0; i < this.arrivedListeners.length; i++) {
      this.arrivedListeners[i](this.hatchPosition)
    }
  }

  // ---- prompt text ----

  private createText() {
    this.textObject = global.scene.createSceneObject("Prompt")
    this.textObject.setParent(this.getSceneObject())
    this.textObject.layer = this.getSceneObject().layer
    this.text = this.textObject.createComponent("Component.Text") as Text
    this.text.size = this.textSize
    this.text.horizontalAlignment = HorizontalAlignment.Center
    this.text.verticalAlignment = VerticalAlignment.Center
    this.text.textFill.color = new vec4(1, 0.95, 0.8, 1)
  }

  private setText(message: string) {
    if (!this.text || !this.textObject) return
    if (this.text.text !== message) this.text.text = message
    this.textObject.enabled = true
  }

  // The prompt floats in the centre of the view, a little above the gaze, and
  // trails the head softly so it is readable while looking down at the floor.
  private followText(head: vec3) {
    if (!this.textObject || !this.textObject.enabled) return
    const look = this.cameraTransform.forward.uniformScale(-1)
    const up = this.cameraTransform.up
    // While placing, sit higher: Surface Placement shows its own small hint
    // ("Look below to place.") in the centre of the view.
    const lift = this.stage === Stage.LookDown ? 0.2 : 0.1
    const target = head.add(look.uniformScale(this.textDistance)).add(up.uniformScale(this.textDistance * lift))

    const transform = this.textObject.getTransform()
    let position = target
    if (this.textPlaced) {
      const t = 1 - Math.exp(-6 * getDeltaTime())
      position = vec3.lerp(transform.getWorldPosition(), target, t)
    }
    this.textPlaced = true
    transform.setWorldPosition(position)
    transform.setWorldRotation(quat.lookAt(head.sub(position).normalize(), up))
  }

  // ---- helpers ----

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
    if (this.debug) print("FirstSteps: " + message)
  }
}
