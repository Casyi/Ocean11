// The first few seconds of the walking area.
//
//  1. "Look at the floor". A ring follows the wearer's gaze across the real
//     floor while FootstepTrail measures the floor height. No footprints yet.
//  2. When the height has settled, the HatchAnchor ring appears on the floor
//     a few steps ahead and the prompt becomes "Walk to the circle".
//     Footprints start here, so the walk is the first test of the trail.
//  3. Inside the ring: onArrived listeners fire. The egg will spawn here
//     (not part of this script).
//
// The Lens Studio Preview has no depth, so World Query never answers there.
// In the editor the flow moves on by itself after a short wait, using the
// trail's eyeHeight guess for the floor.
//
// Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { SpaceAnchors } from "./SpaceAnchors"

const UP = new vec3(0, 1, 0)
const HATCH = "HatchAnchor"
const ART = "ArtArea"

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
  @hint("In the Lens Studio Preview only: seconds to wait before moving on without a real floor")
  editorWait: number = 2.5

  @input
  @hint("Show a small line of floor diagnostics low in the view, for testing on the glasses without the Logger")
  showDebugReadout: boolean = true

  @input
  debug: boolean = true

  private cameraTransform: Transform | null = null
  private stage: Stage = Stage.LookDown
  private stageStart = 0

  private textObject: SceneObject | null = null
  private text: Text | null = null
  private textPlaced = false
  private hideTextAt = -1

  private readoutObject: SceneObject | null = null
  private readout: Text | null = null
  private readoutPlaced = false
  private readoutUpdatedAt = -1

  private reticle: SceneObject | null = null
  private reticleRing: SceneObject | null = null

  private hatchPosition: vec3 | null = null
  private hatchRotation: quat = quat.quatIdentity()
  private arrivedListeners: ((position: vec3) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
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
    this.trail.beginCalibration()
    this.anchors.setMarkerVisible(HATCH, false)
    this.anchors.setMarkerVisible(ART, false)

    this.createText()
    if (this.showDebugReadout) this.createReadout()
    this.setText("Look at the floor")

    this.reticle = global.scene.createSceneObject("FloorReticle")
    this.reticle.setParent(this.getSceneObject()) // removed with this object on a test-menu restart
    this.reticle.layer = this.getSceneObject().layer
    this.reticleRing = this.anchors.createRing(this.reticle, 1, 0.18, new vec4(1, 0.95, 0.8, 1))
    this.reticle.enabled = false

    this.stageStart = getTime()
    this.log("ready, waiting for the wearer to look at the floor")
  }

  private onUpdate() {
    if (!this.cameraTransform) return
    const now = getTime()
    const head = this.cameraTransform.getWorldPosition()

    this.followText(head)
    this.updateReadout(head, now)
    if (this.hideTextAt > 0 && now > this.hideTextAt && this.textObject) {
      this.textObject.enabled = false
      this.hideTextAt = -1
    }

    if (this.stage === Stage.LookDown) this.updateLookDown(head, now)
    else if (this.stage === Stage.Walk) this.updateWalk(head, now)
  }

  // ---- stage 1: find the floor ----

  private updateLookDown(head: vec3, now: number) {
    const confidence = this.trail.getFloorConfidence()

    // The ring sits where the gaze meets the floor and grows as the reading settles.
    const gaze = this.trail.getGazeFloorPoint(0.6)
    if (gaze && this.reticle) {
      this.reticle.enabled = true
      this.reticle.getTransform().setWorldPosition(gaze)
      const radius = 8 + 14 * confidence
      if (this.reticleRing) this.reticleRing.getTransform().setLocalScale(new vec3(radius, 1, radius))
    } else if (this.reticle) {
      this.reticle.enabled = false
    }

    const waited = now - this.stageStart
    if (confidence < 1) {
      if (global.deviceInfoSystem.isEditor() && waited > this.editorWait) {
        this.log("in the Preview, continuing without a settled floor")
      } else {
        if (waited > 8) this.setText("Look down at the floor\na few steps ahead")
        return
      }
    }

    // The anchors are created a few frames after start; wait for them.
    if (!this.anchors.getAnchor(HATCH)) return
    const floorY = this.trail.getFloorY()
    if (floorY === null) return

    this.placeHatch(head, floorY)
    if (this.reticle) this.reticle.enabled = false
    this.trail.lockFloor()
    this.trail.printsEnabled = true
    this.setText("Walk to the circle")
    this.hideTextAt = now + 6
    this.stage = Stage.Walk
    this.stageStart = now
    this.log("floor locked at " + (head.y - floorY).toFixed(0) + " cm below the head, hatch ring at " + this.hatchPosition.toString())
  }

  private placeHatch(head: vec3, floorY: number) {
    // Straight ahead along the floor. When the wearer looks steeply down the
    // look direction has almost no horizontal part, and the top of the head
    // points the way they face instead.
    const look = this.cameraTransform.forward.uniformScale(-1)
    let ahead = new vec3(look.x, 0, look.z)
    if (ahead.length < 0.3) {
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

  // Floor diagnostics for testing on the glasses, where the Logger is out of
  // reach. Small, dim and low in the view, so it stays clear of the prompt
  // and of the floor ring the wearer is looking at.
  private createReadout() {
    this.readoutObject = global.scene.createSceneObject("DebugReadout")
    this.readoutObject.setParent(this.getSceneObject()) // removed with this object on a test-menu restart
    this.readoutObject.layer = this.getSceneObject().layer
    this.readout = this.readoutObject.createComponent("Component.Text") as Text
    this.readout.size = this.textSize / 3
    this.readout.horizontalAlignment = HorizontalAlignment.Center
    this.readout.verticalAlignment = VerticalAlignment.Center
    this.readout.textFill.color = new vec4(0.45, 0.6, 0.55, 1)
  }

  private updateReadout(head: vec3, now: number) {
    if (!this.readoutObject || !this.readout) return
    if (now - this.readoutUpdatedAt > 0.25) {
      this.readoutUpdatedAt = now
      const line = this.trail.getDebugLine()
      if (this.readout.text !== line) this.readout.text = line
    }

    const look = this.cameraTransform.forward.uniformScale(-1)
    const up = this.cameraTransform.up
    const target = head.add(look.uniformScale(this.textDistance)).add(up.uniformScale(-this.textDistance * 0.25))
    const transform = this.readoutObject.getTransform()
    let position = target
    if (this.readoutPlaced) {
      const t = 1 - Math.exp(-6 * getDeltaTime())
      position = vec3.lerp(transform.getWorldPosition(), target, t)
    }
    this.readoutPlaced = true
    transform.setWorldPosition(position)
    transform.setWorldRotation(quat.lookAt(head.sub(position).normalize(), up))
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
    const target = head.add(look.uniformScale(this.textDistance)).add(up.uniformScale(this.textDistance * 0.1))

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
