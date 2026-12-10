// The first few seconds of the walking area.
//
//  1. FootstepTrail's floor finder (Snap's AutoFloorFinder package) looks for
//     the floor by itself and then locks it, which takes a few seconds.
//     Meanwhile "Look at the floor" appears: the finder works best with open
//     floor in view. No footprints yet.
//  2. When the floor is locked, the HatchAnchor ring appears on it a few
//     steps straight ahead and the prompt becomes "Walk to the circle".
//     Footprints start here, so the walk is the first test of the trail.
//  3. Inside the ring: onArrived listeners fire.
//
// FloorCrack, when it is in the scene, draws the hatch spot as a crack in the
// floor instead of the ring, and breaks it open as the wearer comes near.
//
// The ring marks where the dove hatches. When the dove area (A Dove) is
// running too, its table search is switched off and its eggs are stood on the
// floor inside the ring, so "Walk to the circle" leads to the eggs.
//
// In the Lens Studio Preview only: if no floor is found within editorWait
// seconds, the flow moves on with the trail's eyeHeight guess.
//
// Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { SpaceAnchors } from "./SpaceAnchors"
import { DovePetMain } from "../DovePet/Scripts/DovePetMain"

const UP = new vec3(0, 1, 0)
const HATCH = "HatchAnchor"
const DOVE_SEARCH_EVERY = 1 // seconds between looks for the dove area
const LOCK_WAIT = 8 // seconds to wait for the floor to lock after it is first seen
const PROMPT_DELAY = 1.5 // seconds without a floor before the wearer is asked to look at it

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
  arriveRadius: number = 80

  @input
  @hint("Arrival distance in cm when the eggs stand in the ring, so the wearer stops short of them")
  arriveRadiusAtEggs: number = 90

  @input
  @hint("What the wearer is told once the hatch spot is on the floor")
  walkPrompt: string = "Walk to the circle"

  @input
  @hint("Distance in cm from the eyes to the prompt text")
  textDistance: number = 90

  @input
  @hint("Size of the prompt text")
  textSize: number = 160

  @input
  @hint("In the Lens Studio Preview only: seconds to wait for the floor before moving on without it")
  editorWait: number = 4

  @input
  debug: boolean = true

  private cameraTransform: Transform | null = null
  private stage: Stage = Stage.LookDown
  private stageStart = 0

  private textObject: SceneObject | null = null
  private text: Text | null = null
  private textPlaced = false
  private hideTextAt = -1
  private floorSeenAt = -1

  private dove: DovePetMain | null = null
  private eggsPlaced = false
  private nextDoveSearch = 0

  private hatchPosition: vec3 | null = null
  private hatchRotation: quat = quat.quatIdentity()
  private ringHidden = false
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

  /** Where the hatch spot is on the floor, or null until the floor is found and it is placed. */
  getHatchPosition(): vec3 | null {
    return this.hatchPosition
  }

  /** How far the wearer's head is from the hatch spot, along the floor, in cm. Null until the spot is placed. */
  getDistanceToHatch(): number | null {
    if (this.hatchPosition === null || !this.cameraTransform) return null
    const head = this.cameraTransform.getWorldPosition()
    const dx = head.x - this.hatchPosition.x
    const dz = head.z - this.hatchPosition.z
    return Math.sqrt(dx * dx + dz * dz)
  }

  /** Where the wearer's head is, or null before the camera is found. */
  getHeadPosition(): vec3 | null {
    return this.cameraTransform ? this.cameraTransform.getWorldPosition() : null
  }

  /** The dove area's main script while that area is running, else null. */
  getDove(): DovePetMain | null {
    return this.dove !== null && !isNull(this.dove) ? this.dove : null
  }

  /** Hides or shows the placeholder ring at the hatch spot, for a script that draws something better there. */
  setRingVisible(visible: boolean) {
    this.ringHidden = !visible
    if (this.hatchPosition !== null) this.anchors.setMarkerVisible(HATCH, visible)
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

    this.createText()
    this.textObject.enabled = false // only shown if the floor takes a while

    this.stageStart = getTime()
    this.log("ready, waiting for the floor")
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

    this.findDove(now)

    if (this.stage === Stage.LookDown) this.updateLookDown(head, now)
    else if (this.stage === Stage.Walk) this.updateWalk(head, now)
  }

  // ---- the dove area's eggs ----

  // The dove area is a separate prefab, so it is found in the scene while it
  // is running. It is told not to look for a table; the eggs go in the ring.
  private findDove(now: number) {
    if (this.dove !== null) {
      if (!isNull(this.dove)) return
      this.dove = null // the dove area was closed
      this.eggsPlaced = false
    }
    if (now < this.nextDoveSearch) return
    this.nextDoveSearch = now + DOVE_SEARCH_EVERY

    const typeName = DovePetMain.getTypeName()
    const search = (object: SceneObject): DovePetMain | null => {
      if (!object.enabled) return null
      const found = object.getComponent(typeName) as DovePetMain
      if (found) return found
      for (let i = 0; i < object.getChildrenCount(); i++) {
        const inChild = search(object.getChild(i))
        if (inChild) return inChild
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount() && !this.dove; i++) {
      this.dove = search(global.scene.getRootObject(i))
    }
    if (!this.dove) return

    this.dove.useExternalSpot()
    this.log("dove area found, its eggs will stand in the ring")
    if (this.hatchPosition !== null) this.placeEggs()
  }

  private placeEggs() {
    if (this.dove === null || isNull(this.dove) || this.hatchPosition === null) return
    this.dove.placeEggsAt(this.hatchPosition, this.hatchRotation)
    this.eggsPlaced = true
    this.log("eggs placed in the ring at " + this.hatchPosition.toString())
  }

  // ---- stage 1: find the floor ----

  private updateLookDown(head: vec3, now: number) {
    // The anchors are created a few frames after start; wait for them.
    if (!this.anchors.getAnchor(HATCH)) return

    // Wait for the floor, and then for the finder to lock it, so the ring and
    // the first prints land on a height that will not move under them.
    const waited = now - this.stageStart
    const previewSkip = global.deviceInfoSystem.isEditor() && waited > this.editorWait
    if (!previewSkip) {
      let ready = false
      if (this.trail.isFloorDetected()) {
        if (this.floorSeenAt < 0) this.floorSeenAt = now
        ready = this.trail.isFloorLocked() || now - this.floorSeenAt > LOCK_WAIT
      }
      if (!ready) {
        if (waited > PROMPT_DELAY) this.setText("Look at the floor")
        return
      }
    } else if (!this.trail.isFloorLocked()) {
      this.log("in the Preview, continuing without a locked floor")
    }
    const floorY = this.trail.getFloorY()
    if (floorY === null) return

    this.placeHatch(head, floorY)
    this.placeEggs()
    this.trail.printsEnabled = true
    this.setText(this.walkPrompt || "Walk to the circle")
    this.hideTextAt = now + 6
    this.stage = Stage.Walk
    this.stageStart = now
    this.log("floor " + (head.y - floorY).toFixed(0) + " cm below the head, hatch ring at " + this.hatchPosition.toString())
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
    this.anchors.setMarkerVisible(HATCH, !this.ringHidden)
  }

  // ---- stage 2: walk to the ring ----

  private updateWalk(head: vec3, now: number) {
    // Keep the ring on the floor as the floor finder refines its height.
    const floorY = this.trail.getFloorY()
    if (floorY !== null && Math.abs(floorY - this.hatchPosition.y) >= 0.5) {
      this.hatchPosition = new vec3(this.hatchPosition.x, floorY, this.hatchPosition.z)
      this.anchors.setAnchorPose(HATCH, this.hatchPosition, this.hatchRotation)
      this.placeEggs() // only moves them while the wearer is still picking
    }

    const dx = head.x - this.hatchPosition.x
    const dz = head.z - this.hatchPosition.z
    const radius = this.eggsPlaced ? Math.max(this.arriveRadius, this.arriveRadiusAtEggs) : this.arriveRadius
    if (Math.sqrt(dx * dx + dz * dz) > radius) return

    this.stage = Stage.Arrived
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
