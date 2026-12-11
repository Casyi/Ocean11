// The first few seconds of the walking area.
//
//  1. While the floor finder scans: "Look at the floor / Scanning for the floor...".
//  2. Floor found: a ring follows the gaze on the floor, "Pinch to choose this spot"
//     (in the Preview, chosen on its own after editorWait). After the pinch the ring
//     pulses, "Hold still / Measuring the floor...", until the finder locks the height.
//     Then the crack appears there and the prompt becomes walkPrompt. Footprints start.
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
import { Sounds } from "../Core/Scripts/Sounds"
import { Head } from "../Core/Scripts/Head"
import { IK } from "InteractionKit.lspkg/IK"

const UP = new vec3(0, 1, 0)
const HATCH = "HatchAnchor"
const LOCK_WAIT = 8 // seconds to wait for the floor to lock after it is first seen
const MIN_SPOT = 150 // cm: the chosen spot is at least this far ahead, so there is a walk to it
const MAX_SPOT = 400 // cm: and at most this far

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
  private pinched = false // the wearer pinched to choose the spot under the ring
  private choosing = false // the ring is following the gaze over a found floor
  private chosenAt = -1 // time of the pinch; measuring the floor runs from here
  private spot: vec3 | null = null // where the ring is now (floor, world cm)
  private pinchHooked = false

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

  // Feedback at every moment: "Look at the floor" while scanning; once a floor is found a
  // ring follows the gaze on it ("Pinch to choose this spot"); after the pinch the ring pulses
  // ("Hold still, measuring the floor") until the finder locks the height; then the crack.
  private updateLookDown(head: vec3, now: number) {
    // The anchors are created a few frames after start; wait for them.
    if (!this.anchors.getAnchor(HATCH)) return
    this.hookPinch()

    const waited = now - this.stageStart
    const editor = global.deviceInfoSystem.isEditor()
    // Raw hand pinches do not fire in the Lens Studio Preview: choose on its own there.
    if (editor && waited > this.editorWait) this.pinched = true

    const detected = this.trail.isFloorDetected() || (editor && waited > this.editorWait)
    const floorY = this.trail.getFloorY()
    Prompts.focusOn(() => this.spot)
    if (!detected || floorY === null) {
      // Searching: the ring shows from the first moment, at a guessed floor 150 cm down where
      // the wearer looks, breathing, so it's clear the Lens is looking for the floor.
      this.spot = this.gazeSpot(head, head.y - 150)
      this.anchors.setAnchorPose(HATCH, this.spot, this.facingBack(head, this.spot))
      this.anchors.setMarkerVisible(HATCH, true)
      const breathe = 0.75 + 0.15 * Math.sin(now * 5)
      this.anchors.getAnchor(HATCH).getTransform().setLocalScale(new vec3(breathe, 1, breathe))
      if (Prompts.current() === null || Prompts.current().title !== "Looking for the floor...") {
        Prompts.show("Looking for the floor...", "Look down at the floor around you.")
      }
      return
    }
    if (this.floorSeenAt < 0) this.floorSeenAt = now

    // Not chosen yet: the ring follows where the wearer looks.
    if (this.chosenAt < 0) {
      this.spot = this.gazeSpot(head, floorY)
      this.anchors.setAnchorPose(HATCH, this.spot, this.facingBack(head, this.spot))
      this.anchors.setMarkerVisible(HATCH, true)
      this.anchors.getAnchor(HATCH).getTransform().setLocalScale(vec3.one())
      if (!this.choosing) {
        this.choosing = true
        this.pinched = this.pinched && editor // a pinch made before the floor showed does not count
        Sounds.play("egg_select", this.spot)
        Prompts.show("Floor found!", "Move the circle with your eyes. Pinch to start here.")
        this.log("floor found, waiting for a pinch")
      }
      if (!this.pinched) return
      this.chosenAt = now
      Sounds.play("egg_select", this.spot)
      this.log("spot chosen at " + this.spot.toString())
    }

    // Chosen: measure the floor (the finder locks its height), with the ring pulsing.
    const locked = this.trail.isFloorLocked() || editor || now - this.chosenAt > LOCK_WAIT
    if (!locked) {
      if (Prompts.current() === null || Prompts.current().title !== "Hold still") {
        Prompts.show("Hold still", "Measuring the floor...")
      }
      const pulse = 1 + 0.15 * Math.sin((now - this.chosenAt) * 8)
      this.anchors.getAnchor(HATCH).getTransform().setLocalScale(new vec3(pulse, 1, pulse))
      return
    }
    if (!this.trail.isFloorLocked()) this.log("continuing without a locked floor")
    this.anchors.getAnchor(HATCH).getTransform().setLocalScale(vec3.one())

    const lockedY = this.trail.getFloorY()
    this.placeHatchAt(head, new vec3(this.spot.x, lockedY !== null ? lockedY : floorY, this.spot.z))
    this.placeEggs()
    this.trail.printsEnabled = true
    Prompts.show(this.walkPrompt, this.walkHint)
    Prompts.focusOn(() => this.hatchPosition)
    this.stage = Stage.Walk
    this.stageStart = now
    this.log("floor " + (head.y - this.hatchPosition.y).toFixed(0) + " cm below the head, hatch ring at " + this.hatchPosition.toString())
  }

  /** Any pinch of either hand chooses the spot (only counted while choosing). */
  private hookPinch() {
    if (this.pinchHooked) return
    try {
      const data = IK.HandInputData
      if (!data) return
      const hands = [data.getHand("left" as any), data.getHand("right" as any)]
      if (!hands[0] || !hands[1]) return
      for (let i = 0; i < hands.length; i++) {
        hands[i].onPinchDown.add(() => {
          if (this.choosing && this.chosenAt < 0) this.pinched = true
        })
      }
      this.pinchHooked = true
    } catch (e) {
      // InteractionKit not ready yet; try again next frame
    }
  }

  /** Where the gaze meets the floor, kept between MIN_SPOT and MAX_SPOT ahead. */
  private gazeSpot(head: vec3, floorY: number): vec3 {
    const look = this.cameraTransform.forward.uniformScale(-1)
    let flat = new vec3(look.x, 0, look.z)
    if (flat.length < 0.3) {
      const up = this.cameraTransform.up
      flat = new vec3(up.x, 0, up.z)
    }
    flat = flat.length > 0.01 ? flat.normalize() : new vec3(0, 0, -1)
    let dist = this.hatchDistance
    if (look.y < -0.05) dist = (head.y - floorY) / -look.y * Math.sqrt(look.x * look.x + look.z * look.z)
    dist = Math.max(MIN_SPOT, Math.min(MAX_SPOT, dist))
    return new vec3(head.x + flat.x * dist, floorY, head.z + flat.z * dist)
  }

  private facingBack(head: vec3, spot: vec3): quat {
    const dx = head.x - spot.x
    const dz = head.z - spot.z
    return quat.angleAxis(Math.atan2(-dx, -dz) + Math.PI, UP)
  }

  /** The hatch spot is the chosen one; the ring turns to face the wearer. */
  private placeHatchAt(head: vec3, spot: vec3) {
    this.hatchPosition = spot
    const ahead = new vec3(spot.x - head.x, 0, spot.z - head.z)
    const a = ahead.length > 0.01 ? ahead.normalize() : new vec3(0, 0, -1)
    this.hatchRotation = quat.angleAxis(Math.atan2(-a.x, -a.z), UP) // faces back to the wearer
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
