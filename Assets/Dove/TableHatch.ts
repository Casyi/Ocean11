// Step 1: find the table, put an egg on it, and hatch the pet.
//
//  1. Searching: a ring follows where the wearer looks on a table top. Holding
//     the gaze still for dwellSeconds, or pinching, places the egg there.
//  2. Egg: the egg pops in and rocks harder and harder.
//  3. Hatched: the egg vanishes and a small placeholder dove pops out.
//
// The egg stays where it was put because SPECS tracks the world: the position
// is fixed in world space for this session. Nothing is saved between sessions.
//
// The dove here is a placeholder built from spheres. Assign petPrefab to use
// real art instead. Units are centimetres.

import { addVisual, buildEgg, buildRing, buildSphere, findWorldCamera, tinted } from "./Shapes"

const UP = new vec3(0, 1, 0)

enum Phase {
  Searching,
  Egg,
  Hatching,
  Hatched
}

@component
export class TableHatch extends BaseScriptComponent {
  @input
  @hint("Any simple material with a baseColor. It is cloned and tinted per part.")
  material: Material

  @input
  @allowUndefined
  @hint("Optional real pet art. Its origin should be at the feet and it should be about 1 cm tall.")
  petPrefab: ObjectPrefab

  @input
  @hint("Seconds the gaze must rest on one spot before the egg is placed there")
  dwellSeconds: number = 2.5

  @input
  @hint("Seconds the egg rocks before it hatches")
  rockSeconds: number = 3

  @input
  @hint("Egg height in cm")
  eggHeight: number = 9

  @input
  @hint("Pet height in cm when it hatches")
  petStartHeight: number = 5

  @input
  debug: boolean = true

  private phase = Phase.Searching
  private phaseStart = 0
  private cameraTransform: Transform | null = null

  private reticle: SceneObject | null = null
  private reticlePosition: vec3 | null = null
  private dwell = 0
  private lastHitTime = -1

  private anchor: SceneObject | null = null // fixed spot on the table; parent of egg and pet
  private egg: SceneObject | null = null
  private pet: SceneObject | null = null
  private leftWing: SceneObject | null = null
  private rightWing: SceneObject | null = null

  private hitTestSession: HitTestSession | null = null
  private lastProbe = 0
  private startTime = 0
  private hatchListeners: ((pet: SceneObject, anchor: SceneObject) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  /** Called once when the pet has hatched. If it already has, called at once. */
  onHatched(listener: (pet: SceneObject, anchor: SceneObject) => void) {
    if (this.phase === Phase.Hatched) listener(this.pet, this.anchor)
    else this.hatchListeners.push(listener)
  }

  /** The pet, or null before it hatches. Its local scale 1 is 1 cm tall. */
  getPet(): SceneObject | null {
    return this.phase === Phase.Hatched ? this.pet : null
  }

  /** The fixed spot on the table, or null before the egg is placed. */
  getAnchor(): SceneObject | null {
    return this.anchor
  }

  private onStart() {
    const camera = findWorldCamera()
    if (!camera) {
      print("TableHatch: ERROR no enabled Camera found in the scene")
      return
    }
    if (!this.material) {
      print("TableHatch: ERROR material is not set, nothing would be visible")
      return
    }
    this.cameraTransform = camera.getTransform()
    this.startTime = getTime()

    this.reticle = global.scene.createSceneObject("TableReticle")
    this.reticle.layer = this.getSceneObject().layer
    addVisual(this.reticle, "Ring", buildRing(), tinted(this.material, new vec4(0.3, 0.9, 1, 1)), vec3.zero(), vec3.one())
    this.reticle.enabled = false

    this.hitTestSession = this.createHitTestSession()
    this.listenForPinch()
    this.createEvent("TapEvent").bind(() => this.confirm()) // a click in the Preview

    this.log("looking for a table" + (this.hitTestSession ? "" : " (no World Query here, will place in front)"))
  }

  private onUpdate() {
    if (!this.cameraTransform) return
    const now = getTime()
    const dt = getDeltaTime()

    if (this.phase === Phase.Searching) this.updateSearching(now, dt)
    else if (this.phase === Phase.Egg) this.updateEgg(now)
    else if (this.phase === Phase.Hatching) this.updateHatching(now)
    else this.updateIdle(now)
  }

  // ---- 1. searching ----

  private updateSearching(now: number, dt: number) {
    const head = this.cameraTransform.getWorldPosition()
    const look = this.cameraTransform.forward.uniformScale(-1)

    if (!this.hitTestSession) {
      // No surface detection (Lens Studio Preview): pretend there is a table
      // in front of and below the head, and place there after a moment.
      const flat = new vec3(look.x, 0, look.z)
      if (flat.length > 0.01 && now - this.startTime > 1.5) {
        this.reticlePosition = head.add(flat.normalize().uniformScale(60)).add(new vec3(0, -40, 0))
        this.confirm()
      }
      return
    }

    if (now - this.lastProbe > 0.2) {
      this.lastProbe = now
      const end = head.add(look.uniformScale(300))
      this.hitTestSession.hitTest(head, end, (hit) => this.onGazeHit(hit, head))
    }

    const seeing = now - this.lastHitTime < 0.6 && this.reticlePosition !== null
    this.reticle.enabled = seeing
    if (!seeing) {
      this.dwell = 0
      return
    }

    // The ring closes in as the dwell fills up.
    this.dwell += dt
    const progress = Math.min(this.dwell / this.dwellSeconds, 1)
    const size = 22 - 12 * progress
    const transform = this.reticle.getTransform()
    transform.setWorldPosition(this.reticlePosition.add(new vec3(0, 0.3, 0)))
    transform.setWorldScale(new vec3(size, 1, size))
    if (progress >= 1) this.confirm()
  }

  private onGazeHit(hit: WorldQueryHitTestResult, head: vec3) {
    if (this.phase !== Phase.Searching || !hit) return
    if (hit.normal.dot(UP) < 0.9) return // not a flat top

    // A table top is between knee and chest height. The floor is further down.
    const below = head.y - hit.position.y
    if (below < 25 || below > 115) return

    this.lastHitTime = getTime()
    if (!this.reticlePosition) {
      this.reticlePosition = hit.position
      return
    }
    if (hit.position.distance(this.reticlePosition) > 8) this.dwell = 0 // the gaze moved on
    this.reticlePosition = vec3.lerp(this.reticlePosition, hit.position, 0.5)
  }

  private listenForPinch() {
    try {
      const gestures = require("LensStudio:GestureModule") as GestureModule
      gestures.getPinchDownEvent(GestureModule.HandType.Right).add(() => this.confirm())
      gestures.getPinchDownEvent(GestureModule.HandType.Left).add(() => this.confirm())
    } catch (e) {
      this.log("pinch not available here (" + e + ")")
    }
  }

  private confirm() {
    if (this.phase !== Phase.Searching || !this.reticlePosition) return
    this.placeEgg(this.reticlePosition)
  }

  // ---- 2. egg ----

  private placeEgg(position: vec3) {
    this.reticle.enabled = false

    // The anchor faces the wearer, so the pet hatches looking at them.
    const head = this.cameraTransform.getWorldPosition()
    const toHead = new vec3(head.x - position.x, 0, head.z - position.z)
    const yaw = toHead.length > 0.01 ? Math.atan2(toHead.x, toHead.z) : 0

    this.anchor = global.scene.createSceneObject("TableAnchor")
    this.anchor.layer = this.getSceneObject().layer
    const transform = this.anchor.getTransform()
    transform.setWorldPosition(position)
    transform.setWorldRotation(quat.angleAxis(yaw, UP))

    this.egg = global.scene.createSceneObject("Egg")
    this.egg.setParent(this.anchor)
    this.egg.layer = this.anchor.layer
    addVisual(this.egg, "Shell", buildEgg(), tinted(this.material, new vec4(1, 0.9, 0.62, 1)), vec3.zero(), vec3.one())
    this.egg.getTransform().setLocalScale(vec3.zero())

    this.setPhase(Phase.Egg)
    this.log("egg placed at " + position.toString())
  }

  private updateEgg(now: number) {
    const age = now - this.phaseStart
    const transform = this.egg.getTransform()

    const grow = this.popCurve(Math.min(age / 0.4, 1)) * this.eggHeight
    transform.setLocalScale(new vec3(grow, grow, grow))

    // Rock about the base, harder as the hatch gets closer.
    const t = Math.min(age / this.rockSeconds, 1)
    const angle = Math.sin(age * (6 + 10 * t)) * 0.3 * t * t
    transform.setLocalRotation(quat.angleAxis(angle, vec3.forward()))

    if (t >= 1) {
      this.buildPet()
      this.setPhase(Phase.Hatching)
    }
  }

  // ---- 3. hatching ----

  private updateHatching(now: number) {
    const age = now - this.phaseStart

    const shrink = Math.max(1 - age / 0.2, 0) * this.eggHeight
    this.egg.getTransform().setLocalScale(new vec3(shrink, shrink, shrink))

    const size = this.popCurve(Math.min(age / 0.5, 1)) * this.petStartHeight
    this.pet.getTransform().setLocalScale(new vec3(size, size, size))
    this.flap(now, 1)

    if (age >= 0.6) {
      this.egg.destroy()
      this.egg = null
      this.setPhase(Phase.Hatched)
      this.log("hatched")
      for (let i = 0; i < this.hatchListeners.length; i++) this.hatchListeners[i](this.pet, this.anchor)
      this.hatchListeners = []
    }
  }

  private updateIdle(now: number) {
    // A short flutter every few seconds so the pet reads as alive.
    const cycle = (now - this.phaseStart) % 4
    this.flap(now, cycle < 0.6 ? 1 : 0)
  }

  private flap(now: number, strength: number) {
    if (!this.leftWing || !this.rightWing) return
    const angle = Math.sin(now * 28) * 0.7 * strength
    this.leftWing.getTransform().setLocalRotation(quat.angleAxis(angle, vec3.forward()))
    this.rightWing.getTransform().setLocalRotation(quat.angleAxis(-angle, vec3.forward()))
  }

  // The pet is authored 1 unit tall with its feet on the origin, facing +Z.
  private buildPet() {
    this.pet = global.scene.createSceneObject("Pet")
    this.pet.setParent(this.anchor)
    this.pet.layer = this.anchor.layer
    this.pet.getTransform().setLocalScale(vec3.zero())

    if (this.petPrefab) {
      this.petPrefab.instantiate(this.pet)
      return
    }

    const sphere = buildSphere()
    const sky = tinted(this.material, new vec4(0.35, 0.75, 1, 1))
    const beak = tinted(this.material, new vec4(1, 0.72, 0.1, 1))

    addVisual(this.pet, "Body", sphere, sky, new vec3(0, 0.36, 0), new vec3(0.5, 0.46, 0.78))
    addVisual(this.pet, "Head", sphere, sky, new vec3(0, 0.74, 0.28), new vec3(0.32, 0.32, 0.32))
    addVisual(this.pet, "Beak", sphere, beak, new vec3(0, 0.72, 0.47), new vec3(0.09, 0.07, 0.18))
    addVisual(this.pet, "Tail", sphere, sky, new vec3(0, 0.4, -0.46), new vec3(0.3, 0.07, 0.34))

    // Each wing hangs from a pivot at the shoulder so it can flap.
    this.leftWing = this.addWing(sphere, sky, -1)
    this.rightWing = this.addWing(sphere, sky, 1)
  }

  private addWing(mesh: RenderMesh, material: Material, side: number): SceneObject {
    const pivot = global.scene.createSceneObject(side < 0 ? "LeftWing" : "RightWing")
    pivot.setParent(this.pet)
    pivot.layer = this.pet.layer
    pivot.getTransform().setLocalPosition(new vec3(side * 0.22, 0.5, 0))
    addVisual(pivot, "Feathers", mesh, material, new vec3(side * 0.06, -0.12, -0.05), new vec3(0.08, 0.3, 0.56))
    return pivot
  }

  // ---- helpers ----

  private setPhase(phase: Phase) {
    this.phase = phase
    this.phaseStart = getTime()
  }

  // 0 to 1 with a small overshoot near the end.
  private popCurve(t: number): number {
    return Math.max(1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2), 0)
  }

  private createHitTestSession(): HitTestSession | null {
    try {
      const worldQuery = require("LensStudio:WorldQueryModule")
      const options = HitTestSessionOptions.create()
      options.filter = true
      return worldQuery.createHitTestSessionWithOptions(options)
    } catch (e) {
      return null
    }
  }

  private log(message: string) {
    if (this.debug) print("TableHatch: " + message)
  }
}
