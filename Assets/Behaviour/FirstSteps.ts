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
// The ring marks where the dove hatches: the spot goes out on GameBus.hatchSpotChosen
// and the hatch (A) stands its egg there, so walking up to the crack leads to the egg.
//
// In the Lens Studio Preview only: if no floor is found within editorWait
// seconds, the flow moves on with the shared Floor's eye-height guess.
//
// Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { SpaceAnchors } from "./SpaceAnchors"
import { GameBus } from "../Core/Scripts/GameBus"
import { Prompts } from "../Core/Scripts/Prompts"
import { Head } from "../Core/Scripts/Head"

const UP = new vec3(0, 1, 0)
const HATCH = "HatchAnchor"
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
  @hint("What the wearer is told once the hatch spot is on the floor (shared Prompts)")
  walkPrompt: string = "Something is cracking"

  @input
  @hint("The line under it")
  walkHint: string = "Walk up to the crack."

  @input
  @hint("In the Lens Studio Preview only: seconds to wait for the floor before moving on without it")
  editorWait: number = 4

  @input
  debug: boolean = true

  private cameraTransform: Transform | null = null
  private stage: Stage = Stage.LookDown
  private stageStart = 0

  private floorSeenAt = -1

  private eggsPlaced = false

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
    const camera = Head.object()
    if (!camera) {
      print("FirstSteps: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = camera.getTransform()

    this.trail.printsEnabled = false
    this.anchors.setMarkerVisible(HATCH, false)

    this.stageStart = getTime()
    this.log("ready, waiting for the floor")
  }

  private onUpdate() {
    if (!this.cameraTransform) return
    const now = getTime()
    const head = this.cameraTransform.getWorldPosition()



    if (this.stage === Stage.LookDown) this.updateLookDown(head, now)
    else if (this.stage === Stage.Walk) this.updateWalk(head, now)
  }

  // ---- the egg ----

  /** Tells the hatch (A) where the egg stands: on the bus, no lookup of the other area. */
  private placeEggs() {
    if (this.hatchPosition === null) return
    GameBus.hatchSpotChosen.invoke({ position: this.hatchPosition, rotation: this.hatchRotation })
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
        if (waited > PROMPT_DELAY && !Prompts.current()) Prompts.show("Look at the floor")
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
    Prompts.show(this.walkPrompt, this.walkHint)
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
    Prompts.flash("You made it", "", 3)
    this.log("arrived at the hatch ring after " + this.trail.stepCount + " prints")
    for (let i = 0; i < this.arrivedListeners.length; i++) {
      this.arrivedListeners[i](this.hatchPosition)
    }
  }

  // ---- helpers ----

  private log(message: string) {
    if (this.debug) print("FirstSteps: " + message)
  }
}
