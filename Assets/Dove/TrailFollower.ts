// The basic tracking that lets a pet follow the wearer.
//
// The target starts at HatchAnchor. It walks to the oldest footprint that has
// not been eaten, facing the way it travels. On arrival it eats that print
// (the print disappears) and heads for the next one. With no prints left it
// waits where it is.
//
// The target is a placeholder sphere until real art is plugged in:
//
//   follower.setTarget(doveObject)   // origin at the feet, facing +Z
//   follower.onEat((position, count) => { /* grow the pet here */ })
//
// Growth is not implemented here. Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { SpaceAnchors } from "./SpaceAnchors"
import { addVisual, buildSphere, findWorldCamera, tinted } from "./DoveShared"

const UP = new vec3(0, 1, 0)

type EatListener = (position: vec3, eatenCount: number) => void

@component
export class TrailFollower extends BaseScriptComponent {
  @input
  @hint("The trail whose prints are followed and eaten")
  trail: FootstepTrail

  @input
  @allowUndefined
  @hint("Optional. The target starts at its HatchAnchor.")
  anchors: SpaceAnchors

  @input
  @allowUndefined
  @hint("Optional. The object that follows. Empty builds a small bright sphere.")
  target: SceneObject

  @input
  @allowUndefined
  @hint("Material with a baseColor, used for the placeholder sphere")
  material: Material

  @input
  @hint("Travel speed in cm per second")
  speed: number = 60

  @input
  debug: boolean = true

  /** Prints eaten since the Lens started. */
  eatenCount: number = 0

  private cameraTransform: Transform | null = null
  private follower: SceneObject | null = null
  private placeholder: SceneObject | null = null
  private placed = false
  private framesWaited = 0
  private moving = false
  private eatListeners: EatListener[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  /** Called each time a print is eaten, with its floor position and the running count. */
  onEat(listener: EatListener) {
    this.eatListeners.push(listener)
  }

  /** Swaps in the real pet. It takes over from where the current target is. */
  setTarget(object: SceneObject) {
    if (this.follower && this.placed) {
      const from = this.follower.getTransform()
      const to = object.getTransform()
      to.setWorldPosition(from.getWorldPosition())
      to.setWorldRotation(from.getWorldRotation())
    }
    if (this.placeholder) this.placeholder.enabled = false
    this.follower = object
  }

  /** The object that is following, or null before the Lens has started. */
  getTarget(): SceneObject | null {
    return this.follower
  }

  private onStart() {
    if (!this.trail) {
      print("TrailFollower: ERROR trail is not set")
      return
    }
    const camera = findWorldCamera()
    if (!camera) {
      print("TrailFollower: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = camera.getTransform()

    if (this.target) this.follower = this.target
    else if (!this.follower) this.follower = this.buildPlaceholder()
  }

  private onUpdate() {
    if (!this.cameraTransform || !this.follower) return
    if (!this.placed) {
      this.tryPlace()
      return
    }

    const next = this.trail.peekOldestPrint()
    if (!next) {
      if (this.moving) {
        this.moving = false
        this.log("no prints left, waiting")
      }
      return
    }
    this.moving = true

    const transform = this.follower.getTransform()
    const position = transform.getWorldPosition()
    const delta = next.sub(position)
    const distance = delta.length
    const step = this.speed * getDeltaTime()

    if (distance <= step || distance < 0.5) {
      transform.setWorldPosition(next)
      const eaten = this.trail.eatOldestPrint()
      if (!eaten) return
      this.eatenCount++
      this.log("ate print, eatenCount " + this.eatenCount + " at " + eaten.toString())
      for (let i = 0; i < this.eatListeners.length; i++) this.eatListeners[i](eaten, this.eatenCount)
      return
    }

    transform.setWorldPosition(position.add(delta.uniformScale(step / distance)))
    if (delta.x * delta.x + delta.z * delta.z > 0.0001) {
      transform.setWorldRotation(quat.angleAxis(Math.atan2(delta.x, delta.z), UP))
    }
  }

  // Start at HatchAnchor. Without anchors, start 60 cm in front of the head.
  private tryPlace() {
    this.framesWaited++
    let start: vec3 | null = null

    const anchor = this.anchors ? this.anchors.getAnchor("HatchAnchor") : null
    if (anchor) {
      start = anchor.getTransform().getWorldPosition()
    } else if (!this.anchors || this.framesWaited > 30) {
      const head = this.cameraTransform.getWorldPosition()
      const look = this.cameraTransform.forward.uniformScale(-1)
      let forward = new vec3(look.x, 0, look.z)
      forward = forward.length > 0.01 ? forward.normalize() : new vec3(0, 0, -1)
      start = head.add(forward.uniformScale(60)).add(new vec3(0, -40, 0))
    }
    if (!start) return // anchors are not laid out yet

    this.follower.getTransform().setWorldPosition(start)
    this.placed = true
    this.log("ready at " + start.toString() + (anchor ? " (HatchAnchor)" : " (in front of the head)"))
  }

  private buildPlaceholder(): SceneObject {
    const object = global.scene.createSceneObject("FollowerPlaceholder")
    object.layer = this.getSceneObject().layer
    if (this.material) {
      // A 6 cm sphere resting on the object's origin.
      addVisual(object, "Sphere", buildSphere(), tinted(this.material, new vec4(0.3, 1, 0.35, 1)), new vec3(0, 3, 0), new vec3(6, 6, 6))
    } else {
      print("TrailFollower: material is not set, the placeholder is invisible")
    }
    this.placeholder = object
    return object
  }

  private log(message: string) {
    if (this.debug) print("TrailFollower: " + message)
  }
}
