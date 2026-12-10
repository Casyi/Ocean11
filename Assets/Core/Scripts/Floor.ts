// Floor.ts
// Shared: the real floor's height. One FloorService in the scene (on the Core object) owns
// Snap's AutoFloorFinder; everything else reads Floor.y() and never runs its own finder.
// Before the floor is found, Floor.y() is a guess: eye height minus `eyeHeight`.
// (Moved here from B's FootstepTrail, which had the most complete floor logic.)

import { AutoFloorFinder, FloorCalibrationState } from "AutoFloorFinder.lspkg/Scripts/AutoFloorFinder"
import { Head } from "./Head"

// AutoFloorFinder accepts surfaces from 90 cm below the eyes, so a table can pass as the
// floor. The wearer walks here, so anything nearer than this is furniture.
const MIN_FLOOR_BELOW_EYES = 125

let service: FloorService | null = null

export const Floor = {
  /** World Y of the floor (cm). The detected floor, or the eye-height guess until then. */
  y(): number {
    if (service && !isNull(service)) return service.currentY()
    return Head.position().y - 160
  },
  /** True once AutoFloorFinder has reported a floor. */
  isDetected(): boolean {
    return !!service && !isNull(service) && service.detected
  },
  /** True once the floor estimate has settled. */
  isLocked(): boolean {
    return !!service && !isNull(service) && service.locked()
  },
  /** Called with the new floor Y each time it changes. Returns a function that removes the listener. */
  onChanged(fn: (y: number) => void): () => void {
    listeners.push(fn)
    return () => {
      const i = listeners.indexOf(fn)
      if (i >= 0) listeners.splice(i, 1)
    }
  },
  /** A point on the floor below a world position. */
  below(p: vec3): vec3 {
    return new vec3(p.x, Floor.y(), p.z)
  },
}

const listeners: ((y: number) => void)[] = []

/** Seconds the eye-height guess follows the head before it holds (no floor found yet). */
const GUESS_SETTLE_SEC = 3

@component
export class FloorService extends BaseScriptComponent {
  @input
  @hint("Assumed eye height above the floor (cm), used until the floor is found")
  eyeHeight: number = 160

  @input
  @hint("Print floor detection progress")
  debug: boolean = false

  detected = false
  private y = 0
  private guessed = false
  private finder: AutoFloorFinder | null = null

  private startTime = 0

  onAwake() {
    service = this
    this.startTime = getTime()
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  onDestroy() {
    if (service === this) service = null
  }

  currentY(): number {
    if (!this.guessed) this.guess()
    return this.y
  }

  locked(): boolean {
    return this.finder !== null && this.finder.isLocked()
  }

  private guess() {
    this.y = Head.position().y - this.eyeHeight
    this.guessed = true
  }

  private onStart() {
    const cameraObject = Head.object()
    if (!cameraObject) {
      print("Floor: ERROR no camera in the scene")
      return
    }
    try {
      // The finder needs its camera before it wakes: create it disabled, set it, enable.
      const holder = global.scene.createSceneObject("FloorFinder")
      holder.setParent(this.getSceneObject())
      holder.enabled = false
      const finder = holder.createComponent(AutoFloorFinder.getTypeName()) as AutoFloorFinder
      finder.worldCamera = cameraObject.getComponent("Component.Camera")
      finder.minUserToFloorDistanceCm = MIN_FLOOR_BELOW_EYES
      holder.enabled = true
      finder.addOnFloorUpdated((fy: number) => this.set(fy, "found"))
      finder.addOnCalibrationStateChanged((s: FloorCalibrationState) => {
        if (s === FloorCalibrationState.Locked) this.set(finder.getFloorWorldY(), "locked")
      })
      this.finder = finder
      this.log("ready, floor detection on")
    } catch (e) {
      print("Floor: floor finder not available (" + e + "), using the eye-height guess")
    }
  }

  private onUpdate() {
    if (!this.guessed) {
      this.guess()
      this.notify()
      return
    }
    // Until a floor is found, the guess follows the head while tracking settles (the head's
    // first frames can be anywhere), then holds so crouching does not move the floor.
    if (!this.detected && getTime() - this.startTime < GUESS_SETTLE_SEC) {
      const y = Head.position().y - this.eyeHeight
      if (Math.abs(y - this.y) >= 0.5) {
        this.y = y
        this.notify()
      }
    }
  }

  private set(fy: number, what: string) {
    const first = !this.detected
    this.detected = true
    this.guessed = true
    if (!first && Math.abs(fy - this.y) < 0.5) return
    this.log("floor " + what + ": " + (Head.position().y - fy).toFixed(0) + " cm below the head")
    this.y = fy
    this.notify()
  }

  private notify() {
    const copy = listeners.slice()
    for (let i = 0; i < copy.length; i++) {
      try {
        copy[i](this.y)
      } catch (e) {
        print("Floor: listener error " + e)
      }
    }
  }

  private log(m: string) {
    if (this.debug) print("Floor: " + m)
  }
}
