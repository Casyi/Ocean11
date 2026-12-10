// Leaves a trail of glowing footprints on the real floor as the wearer walks.
//
// How it works:
//  - Steps. The head dips a little every time a foot lands. That dip is read
//    from the head height, so a print appears when a foot really lands and
//    the trail keeps the wearer's own rhythm and stride. If no dip is seen
//    (shuffling, or the Lens Studio Preview) a print is dropped every
//    strideLength of travel instead. When the wearer stops, the other foot is
//    placed beside the last one, as people do.
//  - Which foot. The body sways toward the foot that is taking the weight.
//    That sway is read too, so the print appears on the side of the foot
//    that really landed. Without a clear sway, feet simply alternate.
//  - Where. The glasses sit in front of the body, so prints are placed from a
//    point a little behind them, then forward to where the landing foot is,
//    and left or right of the walking line.
//  - Direction. Toes follow a smoothed walking direction. Walking backward
//    they keep pointing the way the wearer faces; stepping sideways they
//    point where the wearer looks. Each foot turns out slightly.
//  - Floor. The height comes from Snap's AutoFloorFinder package. Prints
//    never jump: a later correction to the floor height is eased in.
//  - Look. Each print is one small quad with a shoe-sole texture that is
//    drawn once at start, on an additive material. Prints that are equally
//    bright share a material, so a full trail stays cheap to draw.
//  - Cracks. Under each step the floor cracks: thin lines of light run out
//    from the foot and back to the step before, with a low glow standing up
//    out of them, as if there were light under the floor. Together they
//    make one broken line along the walk. Each belongs to its print: it
//    fades with it and goes when the print is eaten.
//  - Fading. Prints dim with distance and with age, then are reused.
//
// For other scripts (the pigeon): every print has an id and a record. See
// getFootprints, getNearestFootprint, consumeFootprint, onFootprint and
// onFootprintGone below.
//
// Units are centimetres, as everywhere in Lens Studio.

import { AutoFloorFinder, FloorCalibrationState } from "AutoFloorFinder.lspkg/Scripts/AutoFloorFinder"
import { addBranch, addLink, buildLineTexture, Line, LineMesh } from "./GroundLines"

const UP = new vec3(0, 1, 0)
const DEG = Math.PI / 180

const SETTLE_TOLERANCE = 4 // cm: before the floor locks, changes smaller than this are ignored once prints exist
const MIN_FLOOR_BELOW_EYES = 125 // cm
const FLOOR_EASE = 0.5 // seconds a floor correction takes to reach the prints
const LIFT = 0.3 // cm the prints sit above the floor

const FADE_INTERVAL = 0.25 // seconds between fade updates for settled prints
const LEVELS = 24 // brightness steps; prints on the same step share a material
const REST = 0.8 // brightness of a settled print; a new one lands at 1 and eases to this
const LAND_TIME = 0.45 // seconds a new print takes to settle
const EAT_TIME = 0.4 // seconds a consumed print takes to go out
const SETTLE_TIME = 1.3 // seconds a new print and its crack are redrawn every frame

const CRACK_GROW = 0.5 // seconds a step's crack takes to run out to its full length
const CRACK_EDGE = 6 // cm of a growing crack that is still opening
const CRACK_REST = 0.4 // brightness of a settled crack: fine and faint beside the print
const CRACK_FLASH = 0.8 // and as the foot lands
const CRACK_WIDTH = 0.8 // cm, half the width of a step crack's strip: a hairline, as on the sole
const CRACK_LIGHT = 0.5 // of crackLight: the light standing up out of a step crack
const CRACK_LINK = 140 // cm: a step farther than this from the last one is not joined to it

// Step detection from the head's rise and fall.
const BOB_SLOW = 0.8 // seconds: average head height
const BOB_FAST = 0.06 // seconds: smoothing of the height itself
const BOB_DEPTH = 0.5 // cm below the average that counts as a dip
const BOB_RISE = 0.2 // cm of rise after the lowest point that confirms it
const BOB_MIN_SPEED = 25 // cm/s: slower than this, a dip is not a step
const BOB_MEMORY = 1.5 // seconds a seen dip keeps the distance rule relaxed
const STOP_SPEED = 12 // cm/s
const STOP_TIME = 0.45 // seconds below STOP_SPEED before the feet come together
const SWAY_MIN = 4 // cm/s of sideways body movement that is trusted to say which foot landed

// Footprint artwork: the quad and its texture, for the left foot. The right
// foot is the same quad mirrored.
const QUAD_WIDTH = 22
const QUAD_LENGTH = 40
const TEX_WIDTH = 176
const TEX_HEIGHT = 320

/** What other scripts get to know about one print. A snapshot: read it, do not keep it. */
export type Footprint = {
  id: number
  /** On the floor, world space. */
  position: vec3
  /** Unit vector along the floor: the way the toes point. */
  heading: vec3
  left: boolean
  /** getTime() when it was put down. */
  bornAt: number
  /** 0 to 1 as drawn now, before the landing flash. */
  brightness: number
}

export type FootprintGone = "faded" | "eaten" | "recycled"

// 0 below 0, 1 above 1, and a soft S-curve between: slow start, slow end.
function smooth(t: number): number {
  const x = Math.min(Math.max(t, 0), 1)
  return x * x * (3 - 2 * x)
}

// ---- the sole, and the hairline cracks across it ----

// Distance in cm from the outline of the left shoe print: negative inside,
// positive outside. +Z is toward the toes. +X is the wearer's left, so the
// inner side of the left foot, with the big toe, is at -X.
function soleDistance(x: number, z: number): number {
  const ellipse = (cx: number, cz: number, rx: number, rz: number) => {
    const dx = (x - cx) / rx
    const dz = (z - cz) / rz
    return (Math.sqrt(dx * dx + dz * dz) - 1) * Math.min(rx, rz)
  }
  const join = (a: number, b: number, k: number) => {
    const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k))
    return b + (a - b) * h - k * h * (1 - h)
  }
  // The forefoot is wide at the ball and narrows to a toe that leans inward.
  const ball = ellipse(0.7, 3.4, 5.2, 5.2)
  const toe = ellipse(-0.5, 9.1, 3.9, 4.2)
  const heel = ellipse(-0.1, -9.0, 3.7, 4.2)
  return Math.min(join(ball, toe, 2.6), heel)
}

// Where a hairline reaches the edge of the sole, and which way it is going.
// A crack in the floor carries on from here.
type Exit = { x: number; z: number; heading: number }

type SoleCracks = {
  segments: number[][] // each x0, z0, x1, z1
  exits: Exit[]
}

let madeSoleCracks: SoleCracks | null = null

// A few hairline cracks cross the sole. They are drawn into the print's
// texture, and the cracks in the floor start where they end, so print and
// cracks are one break.
function soleCracks(): SoleCracks {
  if (madeSoleCracks) return madeSoleCracks
  const segments: number[][] = []
  const exits: Exit[] = []
  // A hairline from one point to another with one small kink in it.
  const kinked = (from: number[], to: number[], bend: number): number[] => {
    const dx = to[0] - from[0]
    const dz = to[1] - from[1]
    const length = Math.sqrt(dx * dx + dz * dz)
    const knee = [from[0] + dx * 0.55 + (dz / length) * bend, from[1] + dz * 0.55 - (dx / length) * bend]
    segments.push([from[0], from[1], knee[0], knee[1]], [knee[0], knee[1], to[0], to[1]])
    return knee
  }
  // A hairline from a point inside the sole out to its edge.
  const toEdge = (from: number[], dx: number, dz: number, bend: number) => {
    const length = Math.sqrt(dx * dx + dz * dz)
    dx /= length
    dz /= length
    let near = 0
    let far = 0.25
    while (far < 30 && soleDistance(from[0] + dx * far, from[1] + dz * far) < 0) {
      near = far
      far += 0.25
    }
    for (let i = 0; i < 12; i++) {
      const mid = (near + far) / 2
      if (soleDistance(from[0] + dx * mid, from[1] + dz * mid) < 0) near = mid
      else far = mid
    }
    const end = [from[0] + dx * near, from[1] + dz * near]
    const knee = kinked(from, end, bend)
    exits.push({ x: end[0], z: end[1], heading: Math.atan2(end[0] - knee[0], end[1] - knee[1]) })
  }
  const under = [0.4, 7.2] // under the toes
  const ball = [0.9, 1.6]
  const heel = [-0.2, -8.6]
  const tip = [-0.5, 10.2]
  toEdge(under, -1, 0.1, 0.3)
  toEdge(under, 1, -0.3, -0.35)
  toEdge(ball, -1, -0.25, -0.3)
  toEdge(ball, 1, 0.2, 0.4)
  toEdge(heel, -1, 0.25, 0.25)
  toEdge(heel, 1, -0.15, -0.3)
  kinked(under, ball, 0.7)
  kinked(under, tip, -0.3)
  toEdge(tip, -0.15, 1, 0.2)
  toEdge(heel, 0.15, -1, -0.25)
  madeSoleCracks = { segments: segments, exits: exits }
  return madeSoleCracks
}

// The crack under one print. It is a child of the print's object, so it moves,
// hides and is reused with it.
type StepCrack = {
  object: SceneObject
  visual: RenderMeshVisual
  lines: LineMesh | null
  grown: boolean
  level: number
  phase: number // so that cracks do not all shimmer together
}

type Print = {
  id: number
  object: SceneObject
  transform: Transform
  visual: RenderMeshVisual
  x: number
  z: number
  heading: vec3
  left: boolean
  bornAt: number
  eatenAt: number // -1 until consumed
  base: number // brightness from age and distance, 0 to 1
  level: number // material step in use, -1 for none
  live: boolean
  crack: StepCrack | null
}

@component
export class FootstepTrail extends BaseScriptComponent {
  @input
  @hint("Additive unlit material with a base texture slot (Behaviour/Materials/FootprintGlow). It is cloned; the footprint texture and printColor are set on the clones.")
  printMaterial: Material

  @input
  @hint("Distance in cm between prints when no real step is detected. Real steps may be shorter or a little longer.")
  strideLength: number = 65

  @input
  @hint("Sideways distance in cm from the walking line to each foot")
  footSpacing: number = 9

  @input
  @hint("Oldest prints are reused once this many exist")
  maxPrints: number = 80

  @input
  @hint("Assumed head height in cm above the floor, used until the floor is detected")
  eyeHeight: number = 160

  @input
  @hint("Prints nearer than this many cm (along the floor) are at full brightness")
  fadeStart: number = 250

  @input
  @hint("Prints fade out between fadeStart and this distance in cm, and are hidden beyond it")
  fadeEnd: number = 400

  @input
  @hint("Seconds a print stays at full brightness")
  holdSeconds: number = 30

  @input
  @hint("Seconds a print then takes to fade to nothing")
  fadeSeconds: number = 20

  @input
  @widget(new ColorWidget())
  printColor: vec4 = new vec4(1.0, 0.96, 0.9, 1.0)

  @input
  @hint("On: ignore the head's rise and fall and drop a print every strideLength, as the first version did")
  distanceOnly: boolean = false

  @input
  @hint("How far in cm the glasses sit in front of the middle of the body")
  bodyOffset: number = 10

  @input
  @hint("How far in cm ahead of the body the landing foot is when its print appears")
  footLead: number = 18

  @input
  @hint("Degrees each foot turns outward")
  toeOut: number = 6

  @input
  @hint("On: the floor cracks under each step, with light in the cracks")
  stepCracks: boolean = true

  @input
  @widget(new ColorWidget())
  @hint("Colour of the light in the cracks")
  crackColor: vec4 = new vec4(1.0, 0.96, 0.9, 1.0)

  @input
  @hint("How far in cm the cracks run out from each step")
  crackReach: number = 30

  @input
  @hint("How high in cm the light stands up out of the cracks. 0 for flat cracks only.")
  crackLight: number = 9

  @input
  debug: boolean = true

  /** Total prints dropped since the Lens started. Read this from other scripts. */
  stepCount: number = 0

  /** Set false to stop new prints, for example until the floor is found. */
  printsEnabled: boolean = true

  /** Set false to stop the floor cracking under new steps. The stepCracks setting must be on too. */
  cracksEnabled: boolean = true

  private cameraTransform: Transform | null = null
  private material: Material | null = null
  private levelMaterials: (Material | null)[] = []
  private texture: Texture | null = null
  private footMesh: RenderMesh | null = null
  private textured = false
  private crackTexture: Texture | null = null
  private crackMaterials: (Material | null)[] = []
  private lastPrintAt = -1000
  private lastEnds: number[] = [] // x, z of each hairline end of the last print, on the floor

  private prints: Print[] = []
  private nextId = 1
  private lastFadeTime = 0
  private leftFootNext = true

  // Motion
  private bodyPrev: vec3 | null = null
  private velocity = new vec3(0, 0, 0)
  private pathVelocity = new vec3(0, 0, 0) // slower: the line being walked, without the sway
  private quickVelocity = new vec3(0, 0, 0) // faster: shows the sway from foot to foot
  private swayDisagreed = 0
  private anchor: vec3 | null = null // body position (flattened) at the last print
  private lastTravel: vec3 | null = null
  private slowY = 0
  private fastY = 0
  private bobMin = 0
  private dipFired = false
  private lastBobStepAt = -1000
  private stillFor = 0
  private stepsSinceStop = 0

  // Floor
  private floorY = 0 // where the prints are drawn
  private floorTarget = 0 // where the floor finder says the floor is
  private floorDetected = false
  private floorFallbackSet = false
  private floorFinder: AutoFloorFinder | null = null

  private stepListeners: ((position: vec3, stepCount: number) => void)[] = []
  private printListeners: ((print: Footprint) => void)[] = []
  private goneListeners: ((id: number, reason: FootprintGone) => void)[] = []

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  // ---- for other scripts ----

  /** Called with the floor position of each new print and the running count. */
  onStep(listener: (position: vec3, stepCount: number) => void) {
    this.stepListeners.push(listener)
  }

  /** Called with the record of each new print. */
  onFootprint(listener: (print: Footprint) => void) {
    this.printListeners.push(listener)
  }

  /** Called when a print is no longer there: faded with age, eaten, or reused for a new step. */
  onFootprintGone(listener: (id: number, reason: FootprintGone) => void) {
    this.goneListeners.push(listener)
  }

  /** The prints that exist now and have not been eaten, oldest first. */
  getFootprints(): Footprint[] {
    const result: Footprint[] = []
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      if (p.live && p.eatenAt < 0) result.push(this.record(p))
    }
    return result.sort((a, b) => a.bornAt - b.bornAt)
  }

  /** One print by id, or null if it has gone. */
  getFootprint(id: number): Footprint | null {
    const p = this.find(id)
    return p && p.eatenAt < 0 ? this.record(p) : null
  }

  /** The uneaten print nearest to a point, measured along the floor. Null if there is none within maxDistance cm. */
  getNearestFootprint(point: vec3, maxDistance: number = Infinity): Footprint | null {
    let best: Print | null = null
    let bestDistance = maxDistance
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      if (!p.live || p.eatenAt >= 0) continue
      const dx = p.x - point.x
      const dz = p.z - point.z
      const distance = Math.sqrt(dx * dx + dz * dz)
      if (distance <= bestDistance) {
        best = p
        bestDistance = distance
      }
    }
    return best ? this.record(best) : null
  }

  /** Eats a print: it goes out quickly and onFootprintGone fires with "eaten". False if it had already gone. */
  consumeFootprint(id: number): boolean {
    const p = this.find(id)
    if (!p || p.eatenAt >= 0) return false
    p.eatenAt = getTime()
    return true
  }

  /** Floor positions of the prints that currently exist, oldest first. */
  getPrintPositions(): vec3[] {
    return this.getFootprints().map((p) => p.position)
  }

  /** The wearer's head: the camera's transform. Null until this has started. */
  getCameraTransform(): Transform | null {
    return this.cameraTransform
  }

  /** Floor height in world space: found by AutoFloorFinder if possible, otherwise the eyeHeight guess. Null before the first frame. */
  getFloorY(): number | null {
    return this.floorFallbackSet ? this.floorY : null
  }

  /** True once the real floor has been found. */
  isFloorDetected(): boolean {
    return this.floorDetected
  }

  /** True once the floor estimate has settled (AutoFloorFinder reports Locked). */
  isFloorLocked(): boolean {
    return this.floorFinder !== null && this.floorFinder.isLocked()
  }

  // ---- start ----

  private onStart() {
    const cameraObject = this.findCameraObject()
    if (!cameraObject) {
      print("FootstepTrail: ERROR no enabled Camera found in the scene")
      return
    }
    this.cameraTransform = cameraObject.getTransform()

    if (!this.printMaterial) {
      print("FootstepTrail: ERROR printMaterial is not set, prints would be invisible")
      return
    }
    this.material = this.printMaterial.clone()
    this.texture = this.buildTexture()
    this.textured = this.applyTexture(this.material)
    if (!this.textured) {
      print("FootstepTrail: printMaterial has no base texture slot, using plain oval prints")
    }
    this.footMesh = this.textured ? this.buildQuadMesh() : this.buildOvalMesh()
    for (let i = 0; i <= LEVELS; i++) this.levelMaterials.push(null)
    for (let i = 0; i <= LEVELS; i++) this.crackMaterials.push(null)
    if (this.stepCracks && this.textured) this.crackTexture = buildLineTexture()

    this.floorFinder = this.createFloorFinder(cameraObject)
    this.log(
      "ready, floor detection " + (this.floorFinder ? "on" : "off (using eyeHeight)") +
      ", steps from " + (this.distanceOnly ? "distance" : "head movement")
    )
  }

  // ---- every frame ----

  private onUpdate() {
    if (!this.cameraTransform || !this.material || !this.footMesh) return

    const head = this.cameraTransform.getWorldPosition()
    const now = getTime()
    const dt = getDeltaTime()

    if (!this.floorFallbackSet) {
      this.floorY = this.floorTarget = head.y - this.eyeHeight
      this.floorFallbackSet = true
    }

    this.easeFloor(dt)
    this.landPrints(head, now)
    if (now - this.lastFadeTime > FADE_INTERVAL) {
      this.lastFadeTime = now
      this.fadePrints(head, now)
    }
    if (dt > 0) this.trackSteps(head, now, dt)
  }

  // ---- steps ----

  private trackSteps(head: vec3, now: number, dt: number) {
    const facing = this.flatFacing()

    // The middle of the body, along the floor: a little behind the glasses,
    // and a little more when the head is tipped forward to look down.
    let body = new vec3(head.x, 0, head.z)
    if (facing) {
      const tipped = Math.max(0, this.cameraTransform.forward.y) // forward points out of the back of the head
      body = body.sub(facing.uniformScale(this.bodyOffset + 4 * tipped))
    }

    if (!this.bodyPrev || body.distance(this.bodyPrev) > 300) {
      // First frame, or tracking jumped (relocalised): start again from here.
      this.bodyPrev = body
      this.velocity = new vec3(0, 0, 0)
      this.pathVelocity = new vec3(0, 0, 0)
      this.quickVelocity = new vec3(0, 0, 0)
      this.anchor = null
      this.slowY = this.fastY = head.y
      this.bobMin = 0
      this.dipFired = false
      this.stillFor = 0
      return
    }

    // Smoothed walking velocity.
    const raw = body.sub(this.bodyPrev).uniformScale(1 / dt)
    this.velocity = vec3.lerp(this.velocity, raw, 1 - Math.exp(-dt / 0.2))
    this.pathVelocity = vec3.lerp(this.pathVelocity, raw, 1 - Math.exp(-dt / 0.5))
    this.quickVelocity = vec3.lerp(this.quickVelocity, raw, 1 - Math.exp(-dt / 0.08))
    this.bodyPrev = body
    const speed = this.velocity.length

    // The head's rise and fall around its own average.
    this.slowY += (head.y - this.slowY) * (1 - Math.exp(-dt / BOB_SLOW))
    this.fastY += (head.y - this.fastY) * (1 - Math.exp(-dt / BOB_FAST))
    const bob = this.fastY - this.slowY
    let dip = false
    if (bob >= 0) {
      this.bobMin = 0
      this.dipFired = false
    } else if (bob < this.bobMin) {
      this.bobMin = bob
    } else if (!this.dipFired && this.bobMin < -BOB_DEPTH && bob > this.bobMin + BOB_RISE) {
      dip = true // just past the lowest point: a foot has landed
      this.dipFired = true
    }

    this.stillFor = speed < STOP_SPEED ? this.stillFor + dt : 0

    if (!this.printsEnabled) {
      this.anchor = null // start the stride from wherever the wearer is when prints come back
      this.stepsSinceStop = 0
      return
    }
    if (!this.anchor) {
      this.anchor = body
      return
    }

    const delta = body.sub(this.anchor)
    const distance = delta.length
    const stride = this.strideLength > 10 ? this.strideLength : 65
    const useBob = !this.distanceOnly

    let travel: vec3 | null = null
    const pathSpeed = this.pathVelocity.length
    if (pathSpeed > 15) travel = this.pathVelocity.uniformScale(1 / pathSpeed)
    else if (speed > 15) travel = this.velocity.uniformScale(1 / speed)
    else if (distance > 1) travel = delta.uniformScale(1 / distance)
    else travel = this.lastTravel || facing
    if (!travel) return

    // 1. A real step: the head dipped while walking, far enough from the last print.
    if (useBob && dip && speed >= BOB_MIN_SPEED && distance >= stride * 0.55) {
      this.lastBobStepAt = now
      this.step(body, travel, facing, this.footLead, now, "step")
      return
    }
    // 2. No dip seen: fall back to distance. While dips are being seen the
    //    distance is allowed to run longer, so a long stride is not cut short.
    const dipsSeen = useBob && now - this.lastBobStepAt < BOB_MEMORY
    if (distance >= (dipsSeen ? stride * 1.3 : stride)) {
      this.step(body, travel, facing, this.footLead, now, "distance")
      return
    }
    // 3. The wearer has stopped: bring the other foot beside the last one.
    if (this.stillFor > STOP_TIME && this.stepsSinceStop > 0 && distance >= 18) {
      this.step(body, this.lastTravel || travel, facing, 0, now, "stop")
      this.stepsSinceStop = 0
    }
  }

  private step(body: vec3, travel: vec3, facing: vec3 | null, lead: number, now: number, why: string) {
    const heading = this.footDirection(travel, facing)
    const right = heading.cross(UP)

    // Feet alternate. On a real step the sway can show that the count is on
    // the wrong foot: the body moves toward the foot that has just landed.
    // Two steps in a row have to say so before the trail changes feet.
    let left = this.leftFootNext
    if (why === "step") {
      const sideways = this.quickVelocity.dot(right) // + is toward the wearer's right
      if (Math.abs(sideways) >= SWAY_MIN) {
        if (sideways < 0 === left) {
          this.swayDisagreed = 0
        } else if (++this.swayDisagreed >= 2) {
          left = !left
          this.swayDisagreed = 0
          this.log("feet swapped to match the sway")
        }
      }
    }
    const side = (left ? -1 : 1) * (this.footSpacing + (Math.random() - 0.5) * 1.6)
    const x = body.x + travel.x * lead + right.x * side
    const z = body.z + travel.z * lead + right.z * side

    // Toes turn out a little, and no two steps are quite alike.
    const turn = ((left ? 1 : -1) * this.toeOut + (Math.random() - 0.5) * 5) * DEG
    const yaw = Math.atan2(heading.x, heading.z) + turn // the artwork's toes point along +Z
    const toes = new vec3(Math.sin(yaw), 0, Math.cos(yaw))

    this.dropPrint(x, z, yaw, toes, left, now)
    this.log("step " + this.stepCount + " (" + why + ") " + (left ? "left" : "right"))

    this.leftFootNext = !left
    this.anchor = body
    this.lastTravel = travel
    if (why !== "stop") this.stepsSinceStop++
  }

  // Which way the body faces along the floor, from the head. Looking steeply
  // down or up the look direction has almost no horizontal part, and the top
  // of the head shows the way instead.
  private flatFacing(): vec3 | null {
    const look = this.cameraTransform.forward.uniformScale(-1)
    let flat = new vec3(look.x, 0, look.z)
    if (flat.length < 0.3) {
      const up = this.cameraTransform.up
      flat = look.y < 0 ? new vec3(up.x, 0, up.z) : new vec3(-up.x, 0, -up.z)
    }
    return flat.length > 0.01 ? flat.normalize() : null
  }

  // Which way the toes point. Feet follow the body: walking forward that is
  // the walking direction, walking backward it is against it, and stepping
  // sideways it is where the wearer faces. The three blend into each other,
  // so the toes never snap round.
  private footDirection(travel: vec3, facing: vec3 | null): vec3 {
    if (!facing) return travel
    const along = travel.dot(facing)
    const walking = along >= 0 ? travel : travel.uniformScale(-1)
    const weight = smooth((Math.abs(along) - 0.3) / 0.4)
    const blended = facing.uniformScale(1 - weight).add(walking.uniformScale(weight))
    return blended.length > 0.01 ? blended.normalize() : facing
  }

  // ---- prints ----

  private dropPrint(x: number, z: number, yaw: number, toes: vec3, left: boolean, now: number) {
    // Reuse a print that has gone, else make a new one, else take the oldest.
    let entry: Print | null = null
    for (let i = 0; i < this.prints.length && !entry; i++) {
      if (!this.prints[i].live) entry = this.prints[i]
    }
    if (!entry && this.prints.length < Math.max(this.maxPrints, 2)) {
      const object = global.scene.createSceneObject("Footprint")
      object.setParent(this.getSceneObject()) // removed with this object, e.g. on a test-menu restart
      object.layer = this.getSceneObject().layer
      const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      visual.mesh = this.footMesh
      entry = {
        id: 0, object: object, transform: object.getTransform(), visual: visual,
        x: 0, z: 0, heading: toes, left: left, bornAt: now, eatenAt: -1, base: 1, level: -1, live: false, crack: null
      }
      this.prints.push(entry)
    } else if (!entry) {
      entry = this.prints[0]
      for (let i = 1; i < this.prints.length; i++) {
        if (this.prints[i].bornAt < entry.bornAt) entry = this.prints[i]
      }
      this.announceGone(entry.id, "recycled")
    }

    entry.id = this.nextId++
    entry.x = x
    entry.z = z
    entry.heading = toes
    entry.left = left
    entry.bornAt = now
    entry.eatenAt = -1
    entry.base = 1
    entry.live = true

    entry.transform.setWorldPosition(new vec3(x, this.floorY + LIFT, z))
    entry.transform.setWorldRotation(quat.angleAxis(yaw, UP))
    this.setScale(entry, 1)
    this.setLevel(entry, 0) // dark for the first instant, then it lands
    this.crackUnder(entry, yaw, now)
    this.lastPrintAt = now

    this.stepCount++
    const position = new vec3(x, this.floorY, z)
    for (let i = 0; i < this.stepListeners.length; i++) this.stepListeners[i](position, this.stepCount)
    if (this.printListeners.length > 0) {
      const info = this.record(entry)
      for (let i = 0; i < this.printListeners.length; i++) this.printListeners[i](info)
    }
  }

  // A new print lands: it lights up at once, a touch large and bright, and
  // settles in under half a second. Runs every frame, for new prints only.
  private landPrints(head: vec3, now: number) {
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      if (!p.live) continue
      const age = now - p.bornAt
      const eating = p.eatenAt >= 0
      if (age > SETTLE_TIME && !eating) continue
      if (age <= LAND_TIME + 0.1) this.setScale(p, 1 + 0.1 * (1 - smooth(age / 0.2)))
      const crack = p.crack
      if (crack && crack.lines && !crack.grown) {
        // The crack runs out fast and slows as it reaches its full length.
        const t = Math.min(age / CRACK_GROW, 1)
        crack.lines.setReveal((1 - (1 - t) * (1 - t)) * (crack.lines.reach + CRACK_EDGE), CRACK_EDGE)
        crack.grown = t >= 1
      }
      this.draw(p, head, now)
    }
  }

  // Prints fade with distance (a print is too small to read from far away)
  // and with age. Runs a few times a second.
  private fadePrints(head: vec3, now: number) {
    for (let i = 0; i < this.prints.length; i++) {
      if (this.prints[i].live) this.draw(this.prints[i], head, now)
    }
  }

  // Works out how bright one print is now and shows it that way.
  private draw(p: Print, head: vec3, now: number) {
    const age = now - p.bornAt
    if (age >= this.holdSeconds + this.fadeSeconds) return this.retire(p, "faded")
    if (p.eatenAt >= 0 && now - p.eatenAt >= EAT_TIME) return this.retire(p, "eaten")

    const byAge = 1 - smooth((age - this.holdSeconds) / Math.max(this.fadeSeconds, 0.01))
    const dx = p.x - head.x
    const dz = p.z - head.z
    const distance = Math.sqrt(dx * dx + dz * dz)
    const byDistance = 1 - smooth((distance - this.fadeStart) / Math.max(this.fadeEnd - this.fadeStart, 0.01))
    p.base = Math.min(byAge, byDistance)

    let brightness = p.base * (REST + (1 - REST) * (1 - smooth(age / LAND_TIME))) * smooth(age / 0.06)
    const eaten = p.eatenAt >= 0 ? 1 - smooth((now - p.eatenAt) / EAT_TIME) : 1
    brightness *= eaten
    this.setLevel(p, Math.round(brightness * LEVELS))

    const crack = p.crack
    if (crack && crack.lines) {
      // A flash as the floor gives, then a steady light that shimmers a little.
      const flash = CRACK_REST + (CRACK_FLASH - CRACK_REST) * (1 - smooth(age / 1.2))
      const shimmer = 0.87 + 0.13 * Math.sin(now * 1.9 + crack.phase)
      this.setCrackLevel(crack, Math.round(p.base * flash * shimmer * eaten * LEVELS))
    }
  }

  private retire(p: Print, reason: FootprintGone) {
    p.live = false
    p.object.enabled = false
    p.level = -1
    if (p.crack) p.crack.level = -1
    this.announceGone(p.id, reason)
  }

  private announceGone(id: number, reason: FootprintGone) {
    for (let i = 0; i < this.goneListeners.length; i++) this.goneListeners[i](id, reason)
  }

  // Prints at the same brightness step share one material.
  private setLevel(p: Print, level: number) {
    const clamped = Math.max(0, Math.min(LEVELS, level))
    if (clamped === p.level) return
    p.level = clamped
    const visible = clamped > 0
    if (p.object.enabled !== visible) p.object.enabled = visible
    if (!visible) return

    let material = this.levelMaterials[clamped]
    if (!material) {
      material = this.material.clone()
      this.applyTexture(material)
      const b = clamped / LEVELS
      const c = this.printColor
      // SPECS shows black as nothing, and the material adds its colour to
      // what is behind it, so dimmer simply means darker.
      material.mainPass.baseColor = new vec4(c.x * b, c.y * b, c.z * b, 1)
      this.levelMaterials[clamped] = material
    }
    p.visual.mainMaterial = material
  }

  // ---- cracks ----

  // Breaks the floor under a new print: a few fine cracks running on out of
  // the sole's own hairlines, and one running back to the step before, so the
  // steps join up into one broken line. The crack is drawn in the print's own
  // space, where the toes point along +Z and a right foot is mirrored.
  private crackUnder(p: Print, yaw: number, now: number) {
    if (!this.stepCracks || !this.cracksEnabled || !this.crackTexture) {
      if (p.crack) {
        p.crack.object.enabled = false
        p.crack.lines = null
      }
      return
    }
    if (!p.crack) {
      const object = global.scene.createSceneObject("StepCrack")
      object.setParent(p.object)
      object.layer = p.object.layer
      const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      p.crack = { object: object, visual: visual, lines: null, grown: false, level: -1, phase: 0 }
    }
    const crack = p.crack
    const reach = Math.max(this.crackReach, 8)
    const light = Math.max(this.crackLight, 0) * CRACK_LIGHT
    const lines: Line[] = []
    // Every crack starts where one of the sole's hairlines reaches its edge
    // and carries on the way that hairline was going.
    const exits = soleCracks().exits
    const used: boolean[] = []
    // Where those ends are on the floor, to join the next step to.
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const ends: number[] = []
    for (let i = 0; i < exits.length; i++) {
      const lx = p.left ? exits[i].x : -exits[i].x
      ends.push(p.x + lx * cos + exits[i].z * sin, p.z - lx * sin + exits[i].z * cos)
    }

    // One crack back to the last step, if it was just now and near: from the
    // hairline end of this print to the hairline end of that one that lie
    // closest together.
    let branches = 3
    const last = this.lastEnds
    if (now - this.lastPrintAt < 4 && last.length > 0) {
      let from = -1
      let to = -1
      let gap = CRACK_LINK
      for (let i = 0; i < exits.length; i++) {
        for (let k = 0; k < last.length; k += 2) {
          const ex = last[k] - ends[i * 2]
          const ez = last[k + 1] - ends[i * 2 + 1]
          const between = Math.sqrt(ex * ex + ez * ez)
          if (between < gap) {
            gap = between
            from = i
            to = k
          }
        }
      }
      if (from >= 0 && gap > 8) {
        const dx = last[to] - p.x
        const dz = last[to + 1] - p.z
        let localX = dx * cos - dz * sin
        const localZ = dx * sin + dz * cos
        if (!p.left) localX = -localX
        used[from] = true
        addLink(lines, Math.random, exits[from].x, exits[from].z, localX, localZ, CRACK_WIDTH, light)
        branches = 2
      }
    }
    this.lastEnds = ends
    for (let i = 0; i < branches; i++) {
      let pick = Math.floor(Math.random() * exits.length) % exits.length
      while (used[pick]) pick = (pick + 1) % exits.length
      used[pick] = true
      const exit = exits[pick]
      addBranch(lines, Math.random, exit.x, exit.z, exit.heading + (Math.random() - 0.5) * 0.3, reach * (0.3 + 0.4 * Math.random()), CRACK_WIDTH, light)
    }

    crack.lines = new LineMesh(lines)
    crack.visual.mesh = crack.lines.getMesh()
    crack.grown = false
    crack.level = -1
    crack.phase = Math.random() * Math.PI * 2
    crack.object.enabled = false // lit by the first draw
  }

  // Cracks at the same brightness step share one material, as prints do.
  private setCrackLevel(crack: StepCrack, level: number) {
    const clamped = Math.max(0, Math.min(LEVELS, level))
    if (clamped === crack.level) return
    crack.level = clamped
    const visible = clamped > 0
    if (crack.object.enabled !== visible) crack.object.enabled = visible
    if (!visible) return

    let material = this.crackMaterials[clamped]
    if (!material) {
      material = this.material.clone()
      material.mainPass.baseTex = this.crackTexture
      const b = clamped / LEVELS
      const c = this.crackColor
      material.mainPass.baseColor = new vec4(c.x * b, c.y * b, c.z * b, 1)
      this.crackMaterials[clamped] = material
    }
    crack.visual.mainMaterial = material
  }

  // The right foot is the left foot's artwork mirrored.
  private setScale(p: Print, scale: number) {
    p.transform.setLocalScale(new vec3(p.left ? scale : -scale, scale, scale))
  }

  private record(p: Print): Footprint {
    return {
      id: p.id,
      position: new vec3(p.x, this.floorY, p.z),
      heading: p.heading,
      left: p.left,
      bornAt: p.bornAt,
      brightness: p.base
    }
  }

  private find(id: number): Print | null {
    for (let i = 0; i < this.prints.length; i++) {
      if (this.prints[i].live && this.prints[i].id === id) return this.prints[i]
    }
    return null
  }

  // ---- floor height ----

  // Snap's AutoFloorFinder package owns the floor height. It needs its camera
  // set before it wakes, and a prefab cannot hold a reference to the scene's
  // camera, so it is created here on a disabled object, given the camera, and
  // then enabled. It stops its own World Query session when destroyed.
  private createFloorFinder(cameraObject: SceneObject): AutoFloorFinder | null {
    try {
      const holder = global.scene.createSceneObject("FloorFinder")
      holder.setParent(this.getSceneObject()) // removed with this object on a test-menu restart
      holder.enabled = false
      const finder = holder.createComponent(AutoFloorFinder.getTypeName()) as AutoFloorFinder
      finder.worldCamera = cameraObject.getComponent("Component.Camera")
      // The package accepts surfaces from 90 cm below the eyes, which lets a
      // table or desk pass as the floor. The wearer walks here, so anything
      // nearer than this is furniture.
      finder.minUserToFloorDistanceCm = MIN_FLOOR_BELOW_EYES
      holder.enabled = true
      finder.addOnFloorUpdated(this.onFloorUpdated)
      finder.addOnCalibrationStateChanged(this.onCalibrationChanged)
      return finder
    } catch (e) {
      print("FootstepTrail: floor finder not available here (" + e + ")")
      return null
    }
  }

  private onFloorUpdated = (floorWorldY: number): void => {
    if (!this.floorDetected) {
      this.floorDetected = true
      if (this.cameraTransform) {
        this.log("floor found " + (this.cameraTransform.getWorldPosition().y - floorWorldY).toFixed(0) + " cm below the head")
      }
    } else if (Math.abs(floorWorldY - this.floorTarget) >= 2) {
      this.log("floor corrected by " + (floorWorldY - this.floorTarget).toFixed(1) + " cm")
    }
    this.floorFallbackSet = true

    // Until the finder locks it commits a fresh estimate every few seconds.
    // Small changes wait for the lock, so prints on the ground stay put.
    const locked = this.floorFinder !== null && this.floorFinder.isLocked()
    if (this.hasLivePrints() && !locked && Math.abs(floorWorldY - this.floorTarget) < SETTLE_TOLERANCE) return
    this.setFloorTarget(floorWorldY)
  }

  private onCalibrationChanged = (state: FloorCalibrationState): void => {
    if (state !== FloorCalibrationState.Locked || !this.floorFinder) return
    this.log("floor locked")
    this.setFloorTarget(this.floorFinder.getFloorWorldY())
  }

  private setFloorTarget(y: number) {
    this.floorTarget = y
    if (!this.hasLivePrints()) this.floorY = y // nothing on the ground to disturb
  }

  // Prints on the ground glide to a corrected floor height instead of jumping.
  private easeFloor(dt: number) {
    const gap = this.floorTarget - this.floorY
    if (gap === 0) return
    this.floorY = Math.abs(gap) < 0.02 ? this.floorTarget : this.floorY + gap * (1 - Math.exp(-dt / FLOOR_EASE))
    for (let i = 0; i < this.prints.length; i++) {
      const p = this.prints[i]
      if (p.live) p.transform.setWorldPosition(new vec3(p.x, this.floorY + LIFT, p.z))
    }
  }

  private hasLivePrints(): boolean {
    for (let i = 0; i < this.prints.length; i++) {
      if (this.prints[i].live) return true
    }
    return false
  }

  // ---- artwork ----

  // Puts the footprint texture in the material's base texture slot. False if
  // the material has no such slot.
  private applyTexture(material: Material): boolean {
    if (!this.texture) return false
    try {
      const pass = material.mainPass
      if (pass.baseTex === undefined) return false
      pass.baseTex = this.texture
      return true
    } catch (e) {
      return false
    }
  }

  // Draws the left shoe print once: a sole with a bright rim, broken into a
  // few pieces by hairline cracks, and a soft glow around it. White on black;
  // the material tints it. Black adds nothing on an additive material, so the
  // quad's edges never show.
  private buildTexture(): Texture | null {
    try {
      const texture = ProceduralTextureProvider.createWithFormat(TEX_WIDTH, TEX_HEIGHT, TextureFormat.RGBA8Unorm)
      const data = new Uint8Array(TEX_WIDTH * TEX_HEIGHT * 4)
      for (let row = 0; row < TEX_HEIGHT; row++) {
        const z = ((row + 0.5) / TEX_HEIGHT - 0.5) * QUAD_LENGTH // rows run upward: heel first
        for (let column = 0; column < TEX_WIDTH; column++) {
          const x = ((column + 0.5) / TEX_WIDTH - 0.5) * QUAD_WIDTH
          const value = Math.round(255 * this.glowAt(x, z))
          const i = (row * TEX_WIDTH + column) * 4
          data[i] = data[i + 1] = data[i + 2] = value
          data[i + 3] = 255
        }
      }
      ;(texture.control as ProceduralTextureProvider).setPixels(0, 0, TEX_WIDTH, TEX_HEIGHT, data)
      return texture
    } catch (e) {
      print("FootstepTrail: could not draw the footprint texture (" + e + ")")
      return null
    }
  }

  // Brightness 0 to 1 of the left shoe print at a point, in cm from the
  // middle of the print.
  private glowAt(x: number, z: number): number {
    const d = soleDistance(x, z)
    let value: number
    if (d < 0) {
      // Inside: a soft light, faint fine lines where the sole has cracked,
      // and a bright rim.
      const cracks = soleCracks()
      let nearest = 100
      for (let i = 0; i < cracks.segments.length; i++) {
        const segment = cracks.segments[i]
        const sx = segment[2] - segment[0]
        const sz = segment[3] - segment[1]
        const along = Math.max(0, Math.min(1, ((x - segment[0]) * sx + (z - segment[1]) * sz) / (sx * sx + sz * sz)))
        const ox = x - segment[0] - sx * along
        const oz = z - segment[1] - sz * along
        nearest = Math.min(nearest, Math.sqrt(ox * ox + oz * oz))
      }
      const hairline = 0.2 * Math.exp(-(nearest / 0.16) * (nearest / 0.16)) + 0.05 * Math.exp(-nearest / 0.7)
      const fill = 0.3 + hairline
      const rim = Math.exp(d / 0.8)
      value = fill + (1 - fill) * rim
    } else {
      // Outside: glow that falls away quickly and is gone well inside the
      // quad, so the quad's own shape never shows.
      value = (0.6 * Math.exp(-d / 1.3) + 0.12 * Math.exp(-d / 2.6)) * smooth((5.5 - d) / 3.5)
    }
    // Reach true black before the edge of the quad.
    const edge = Math.min(QUAD_WIDTH / 2 - Math.abs(x), QUAD_LENGTH / 2 - Math.abs(z))
    return Math.max(0, Math.min(1, value * smooth(edge / 2)))
  }

  // A flat quad in the XZ plane, toes toward +Z, for the footprint texture.
  private buildQuadMesh(): RenderMesh {
    const builder = this.newMeshBuilder()
    const w = QUAD_WIDTH / 2
    const l = QUAD_LENGTH / 2
    builder.appendVerticesInterleaved([
      -w, 0, -l, 0, 1, 0, 0, 0,
      w, 0, -l, 0, 1, 0, 1, 0,
      w, 0, l, 0, 1, 0, 1, 1,
      -w, 0, l, 0, 1, 0, 0, 1
    ])
    // Both windings: one faces up for the left foot, the other for the
    // mirrored right foot, so each print is drawn exactly once.
    builder.appendIndices([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2])
    builder.updateMesh()
    return builder.getMesh()
  }

  // Used only when the material cannot take a texture: an oval sole and a
  // round heel, about 25 cm long.
  private buildOvalMesh(): RenderMesh {
    const builder = this.newMeshBuilder()
    let vertexCount = 0
    const addOval = (centreZ: number, radiusX: number, radiusZ: number) => {
      const segments = 20
      const centreIndex = vertexCount
      builder.appendVerticesInterleaved([0, 0, centreZ, 0, 1, 0, 0.5, 0.5])
      vertexCount++
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2
        const c = Math.cos(a)
        const s = Math.sin(a)
        builder.appendVerticesInterleaved([c * radiusX, 0, centreZ + s * radiusZ, 0, 1, 0, 0.5 + c * 0.5, 0.5 + s * 0.5])
        vertexCount++
      }
      for (let i = 0; i < segments; i++) {
        const a = centreIndex + 1 + i
        const b = centreIndex + 1 + ((i + 1) % segments)
        builder.appendIndices([centreIndex, a, b, centreIndex, b, a])
      }
    }
    addOval(4.5, 4.6, 8.2) // sole
    addOval(-8.6, 3.4, 3.6) // heel
    builder.updateMesh()
    return builder.getMesh()
  }

  private newMeshBuilder(): MeshBuilder {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16
    return builder
  }

  // ---- helpers ----

  private findCameraObject(): SceneObject | null {
    const count = global.scene.getRootObjectsCount()
    for (let i = 0; i < count; i++) {
      const found = this.findCameraIn(global.scene.getRootObject(i))
      if (found) return found
    }
    return null
  }

  private findCameraIn(object: SceneObject): SceneObject | null {
    if (!object.enabled) return null
    const camera = object.getComponent("Component.Camera")
    // The perspective camera is the world camera. Orthographic ones draw UI.
    if (camera && camera.enabled && camera.type === Camera.Type.Perspective) return object
    const count = object.getChildrenCount()
    for (let i = 0; i < count; i++) {
      const found = this.findCameraIn(object.getChild(i))
      if (found) return found
    }
    return null
  }

  private log(message: string) {
    if (this.debug) print("FootstepTrail: " + message)
  }
}
