// The floor breaks open.
//
//  1. Cracking. Lines of light spread across a disc of floor, from the middle
//     outward, and a few run on past its edge.
//  2. Open. The disc breaks into thick chunks. They are thrown up, tumble,
//     and land leaning around the hole. Through the hole there is sky, well
//     below the floor, and light stands up out of the broken edge.
//  3. A few seconds later the chunks sink back into the floor and are gone.
//     The hole and its light stay.
//
// Nothing here needs to know what the real floor looks like. SPECS adds
// light to the world and cannot darken it, so the chunks are light-coloured
// with bright edges rather than copies of the floor, and the hole is bright
// sky rather than a dark pit.
//
// How the hole looks deep: the sky is the inside of a bowl that really is
// below the floor. A flat sheet around the hole is drawn into the depth
// buffer only, with no colour, so it hides the bowl everywhere except
// through the hole. Each eye sees the bowl from its own angle, so the sky
// sits far below the floor rather than painted on it.
//
// The chunks are moved by this script, one object each. (The talk this
// follows plays a baked simulation from a texture in a shader. For twenty
// rigid chunks the result is the same and nothing has to be baked.)
//
// With `flow` set, the crack follows the walk: it appears where FirstSteps
// puts the hatch spot and opens as the wearer comes near. Other scripts
// can drive it directly with showAt(), open() and hide().
//
// When the dove area is running with its own crack and sky hole
// (DovePetSkyHole), the two must not both draw a hole in the same place.
// With `replaceDoveHole` on, this script draws the crack, the hole and the
// sky, and switches off the dove area's own crack and hole drawings while
// it runs. The dove area keeps its timing, its spotlight, the adult dove
// and the egg, and this crack opens at the moment that one does. With
// `replaceDoveHole` off, the dove area draws everything and this script
// only adds the chunks. Either way no file in the dove area is changed.
//
// The chunks leave a gap on the wearer's side of the hole, so nothing lands
// at their feet or where the egg comes to rest.
//
// Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { FirstSteps } from "./FirstSteps"
import { addBranch, buildLineTexture, Line, LineMesh, LineNode, seededRandom } from "./GroundLines"
import { DovePetPhase } from "../DovePet/Scripts/DovePetState"
import { DovePetSkyHole } from "../DovePet/Scripts/DovePetSkyHole"

const UP = new vec3(0, 1, 0)
const TWO_PI = Math.PI * 2
const GRAVITY = 981 // cm/s²

const LIFT = 0.3 // cm the crack lines sit above the floor
const EDGE = 7 // cm of a spreading crack that is still opening
const MASK_RADIUS = 400 // cm of floor around the hole that hides what is below it
const MASK_Y = -0.6
const LAND_TIME = 0.22 // seconds a chunk takes to settle after it lands
const SINK = 32 // cm the chunks sink into the floor as they go
const GAP = 0.65 // radians either side of the wearer that the chunks keep clear of

enum Stage {
  Hidden,
  Cracking,
  Open
}

type Point = { x: number; z: number; a: number }

type Chunk = {
  object: SceneObject
  transform: Transform
  // In the floor, before it breaks out
  x0: number
  z0: number
  size: number
  // The throw, fixed when the crack is built
  angle: number
  reach: number
  lean: number
  roll: number
  twist: number
  delay: number
  flight: number
  apex: number
  axis: vec3
  turns: number
  // Where it comes to rest, worked out when the floor opens
  x1: number
  y1: number
  z1: number
  rest: quat
  leanAxis: vec3
  landed: boolean
}

function smooth(t: number): number {
  const x = Math.min(Math.max(t, 0), 1)
  return x * x * (3 - 2 * x)
}

@component
export class FloorCrack extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Optional. Keeps the crack on the same floor height as the footprints.")
  trail: FootstepTrail

  @input
  @allowUndefined
  @hint("Optional. With it, the crack appears at the hatch spot and opens when the wearer arrives.")
  flow: FirstSteps

  @input
  @hint("Additive unlit material with a base texture slot (Behaviour/Materials/FootprintGlow). Cloned for the crack lines and light.")
  glowMaterial: Material

  @input
  @hint("Solid unlit material with a base texture slot (Behaviour/Materials/CrackSolid). Cloned for the chunks, the hole and the sky.")
  solidMaterial: Material

  @input
  @hint("Radius of the disc of floor that breaks, in cm")
  radius: number = 35

  @input
  @hint("Thickness of the chunks, in cm")
  thickness: number = 10

  @input
  @hint("Seconds the crack lines take to spread across the disc")
  crackSeconds: number = 1.6

  @input
  @hint("Seconds the chunks lie around the hole before they go. 0 keeps them.")
  restSeconds: number = 5

  @input
  @hint("Seconds the chunks take to sink away")
  fadeSeconds: number = 1.6

  @input
  @hint("How far below the floor the sky is, in cm")
  skyDepth: number = 130

  @input
  @hint("How high in cm the light stands up out of the broken edge")
  lightHeight: number = 22

  @input
  @widget(new ColorWidget())
  chunkColor: vec4 = new vec4(0.95, 0.92, 0.86, 1.0)

  @input
  @widget(new ColorWidget())
  lineColor: vec4 = new vec4(0.7, 0.92, 1.0, 1.0)

  @input
  @hint("With flow set: open when the wearer's head comes within this many cm of the crack, so it breaks in front of them and not under their feet. 0 never opens it this way.")
  openDistance: number = 130

  @input
  @hint("With flow set and the dove area running: open when the chosen egg starts to hatch, not on arrival")
  openWithEggHatch: boolean = false

  @input
  @hint("With flow set: hide the placeholder ring once the crack is showing")
  replaceRing: boolean = true

  @input
  @hint("When the dove area runs its own crack and sky hole: on = this crack, hole and sky are drawn in place of the dove area's. Off = the dove area draws them and this only adds the chunks.")
  replaceDoveHole: boolean = true

  @input
  @hint("For testing: open by itself this many seconds after the lines appear. 0 waits for the wearer.")
  testOpenAfter: number = 0

  @input
  @hint("The same number always gives the same crack")
  seed: number = 7

  @input
  debug: boolean = true

  private stage: Stage = Stage.Hidden
  private stageStart = 0
  private built = false
  private failed = false
  private shownForFlow = false
  private withPartner = false
  private partnerBurst = false
  private chunksOnly = false
  private yaw = 0

  private root: SceneObject | null = null
  private rootTransform: Transform | null = null

  private insideObject: SceneObject | null = null
  private insideLines: LineMesh | null = null
  private insideMaterial: Material | null = null
  private rimObject: SceneObject | null = null
  private rimLines: LineMesh | null = null
  private rimMaterial: Material | null = null
  private rimOpened = false

  private holeObject: SceneObject | null = null
  private skyMaterial: Material | null = null

  private chunksObject: SceneObject | null = null
  private chunkMaterial: Material | null = null
  private chunks: Chunk[] = []
  private allLandedAt = -1
  private chunksGone = false

  private openedListeners: ((position: vec3) => void)[] = []

  onAwake() {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    // After every script's update, so the dove area has had its turn first.
    this.createEvent("LateUpdateEvent").bind(() => this.hideDoveDrawing())
  }

  // ---- for other scripts ----

  /** Starts the crack lines spreading at a point on the floor. `yaw` turns the whole crack, in radians. */
  showAt(position: vec3, yaw: number = 0) {
    if (!this.build()) return
    this.rootTransform.setWorldPosition(position)
    this.rootTransform.setWorldRotation(quat.angleAxis(yaw, UP))
    this.yaw = yaw
    this.chunksOnly = false
    this.root.enabled = true
    this.insideObject.enabled = true
    this.rimObject.enabled = true
    this.holeObject.enabled = false
    this.chunksObject.enabled = false
    this.insideLines.setReveal(0, EDGE)
    this.rimLines.setReveal(0, EDGE, 0)
    this.rimOpened = false
    this.stage = Stage.Cracking
    this.stageStart = getTime()
    this.log("cracks spreading at " + position.toString())
  }

  /**
   * Breaks the floor open. Does nothing unless the crack lines are showing.
   * `viewer` is where the wearer's head is; the chunks keep clear of that side.
   * With a flow it is found by itself.
   */
  open(viewer: vec3 | null = null) {
    if (this.stage !== Stage.Cracking) return
    this.insideLines.setReveal(this.insideLines.reach + EDGE, EDGE)
    this.holeObject.enabled = true
    this.throwChunks(viewer)
    this.log("open")
    const position = this.rootTransform.getWorldPosition()
    for (let i = 0; i < this.openedListeners.length; i++) this.openedListeners[i](position)
  }

  /**
   * Only the chunks, thrown out of the floor at a point, with no crack lines,
   * hole or sky from this script. For when something else draws the hole.
   */
  burstAt(position: vec3, viewer: vec3 | null = null) {
    if (!this.build()) return
    this.rootTransform.setWorldPosition(position)
    this.rootTransform.setWorldRotation(quat.quatIdentity())
    this.yaw = 0
    this.root.enabled = true
    this.insideObject.enabled = false
    this.rimObject.enabled = false
    this.holeObject.enabled = false
    this.throwChunks(viewer)
    this.chunksOnly = true
    this.log("chunks thrown at " + position.toString())
  }

  private throwChunks(viewer: vec3 | null) {
    const now = getTime()
    if (viewer === null && this.flow) viewer = this.flow.getHeadPosition()
    let clear: number | null = null
    if (viewer !== null) {
      const centre = this.rootTransform.getWorldPosition()
      const dx = viewer.x - centre.x
      const dz = viewer.z - centre.z
      if (dx * dx + dz * dz > 100) clear = Math.atan2(dx, dz) - this.yaw
    }
    this.chunksObject.enabled = true
    this.chunksObject.getTransform().setLocalPosition(new vec3(0, 0, 0))
    this.chunksObject.getTransform().setLocalScale(new vec3(1, 1, 1))
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i]
      this.aim(chunk, clear)
      chunk.landed = false
      chunk.transform.setLocalPosition(new vec3(chunk.x0, -this.thickness / 2, chunk.z0))
      chunk.transform.setLocalRotation(quat.quatIdentity())
    }
    this.setColor(this.chunkMaterial, this.chunkColor, 1)
    this.allLandedAt = -1
    this.chunksGone = false
    this.stage = Stage.Open
    this.stageStart = now
  }

  // Where a chunk comes down and how it lies there. It lies leaning: tipped
  // about the line across its path, so the side nearer the hole is up,
  // rolled a little and turned a little.
  private aim(chunk: Chunk, clear: number | null) {
    let angle = chunk.angle
    if (clear !== null) {
      const off = this.turn(angle - clear + Math.PI) - Math.PI
      if (Math.abs(off) < GAP) angle = clear + (off >= 0 ? 1 : -1) * (GAP + Math.abs(off) * 0.5)
    }
    const outward = new vec3(Math.sin(angle), 0, Math.cos(angle))
    chunk.leanAxis = UP.cross(outward)
    chunk.rest = quat
      .angleAxis(chunk.lean, chunk.leanAxis)
      .multiply(quat.angleAxis(chunk.roll, outward))
      .multiply(quat.angleAxis(chunk.twist, UP))
    chunk.x1 = outward.x * chunk.reach
    chunk.z1 = outward.z * chunk.reach
    chunk.y1 = chunk.size * 0.85 * Math.sin(chunk.lean) + (this.thickness / 2) * Math.cos(chunk.lean)
  }

  /** Takes the crack, the hole and the chunks away. */
  hide() {
    if (this.root) this.root.enabled = false
    this.stage = Stage.Hidden
  }

  /** Called with the crack's floor position when it breaks open. */
  onOpened(listener: (position: vec3) => void) {
    this.openedListeners.push(listener)
  }

  /** True once the floor has broken open. */
  isOpen(): boolean {
    return this.stage === Stage.Open && !this.chunksOnly
  }

  /** True while the crack or the hole is showing. */
  isShowing(): boolean {
    return this.stage !== Stage.Hidden
  }

  /** The middle of the crack on the floor, or null if it has never been shown. */
  getPosition(): vec3 | null {
    return this.rootTransform && this.stage !== Stage.Hidden ? this.rootTransform.getWorldPosition() : null
  }

  // ---- every frame ----

  private onUpdate() {
    if (this.failed) return
    const now = getTime()
    this.followFlow(now)
    if (this.stage === Stage.Hidden) return

    // Stay on the floor as the floor finder refines its height.
    if (this.trail) {
      const floorY = this.trail.getFloorY()
      if (floorY !== null) {
        const p = this.rootTransform.getWorldPosition()
        if (Math.abs(p.y - floorY) > 0.01) this.rootTransform.setWorldPosition(new vec3(p.x, floorY, p.z))
      }
    }

    if (this.stage === Stage.Cracking) this.updateCracking(now)
    else this.updateOpen(now)
  }

  // With a flow: appear at its hatch spot, stay on it, open when it is time.
  private followFlow(now: number) {
    if (!this.flow) return
    const spot = this.flow.getHatchPosition()
    if (!spot) return

    // The dove area has its own crack and sky hole. Unless this script is
    // drawing in its place, leave those to it and only add the chunks.
    const partner = this.partnerHole()
    if (partner && !this.replaceDoveHole) {
      if (!this.withPartner) {
        this.withPartner = true
        this.partnerBurst = false
        if (this.stage !== Stage.Hidden) this.hide()
        this.log("the dove area draws the crack and the hole here, adding the chunks to it")
      }
      if (!this.partnerBurst && partner.isBusy()) {
        this.partnerBurst = true
        this.burstAt(spot)
      } else if (this.partnerBurst && !partner.isBusy()) {
        this.partnerBurst = false // it was reset: be ready for the next time it opens
        this.hide()
      }
      return
    }
    if (this.withPartner && !partner) {
      // The dove area was closed: back to drawing the whole thing here.
      this.withPartner = false
      this.shownForFlow = false
      this.hide()
    }

    if (!this.shownForFlow) {
      this.shownForFlow = true
      this.showAt(spot)
      if (this.stage === Stage.Cracking && this.replaceRing) this.flow.setRingVisible(false)
      return
    }
    if (this.stage === Stage.Open && partner && !partner.isBusy()) {
      // The dove area closed its hole to start again: close this one with it.
      this.hide()
      this.shownForFlow = false
      return
    }
    if (this.stage !== Stage.Cracking) return
    // The spot can still be moved until the floor opens.
    const here = this.rootTransform.getWorldPosition()
    if (Math.abs(here.x - spot.x) > 0.5 || Math.abs(here.z - spot.z) > 0.5) {
      this.rootTransform.setWorldPosition(new vec3(spot.x, here.y, spot.z))
    }
    if (now - this.stageStart < this.crackSeconds) return // let the lines finish spreading

    let time = false
    if (partner) {
      time = partner.isBusy() // open with the dove area's hole, which the dove and the egg are timed to
    } else if (this.openWithEggHatch && this.eggPhase() !== null) {
      const phase = this.eggPhase()
      time = phase === DovePetPhase.Hatching || phase === DovePetPhase.Hatched
    } else if (this.openDistance > 0) {
      const distance = this.flow.getDistanceToHatch()
      time = distance !== null && distance <= this.openDistance
    }
    if (time) this.open()
  }

  // The dove area's own crack and sky hole, when that area is running with
  // one wired in.
  private partnerHole(): DovePetSkyHole | null {
    const dove = this.flow ? this.flow.getDove() : null
    if (!dove) return null
    const hole = dove.skyHole
    return hole && !isNull(hole) ? hole : null
  }

  // While this script draws the hole, the dove area's own crack and hole
  // drawings are kept switched off. Its spotlight, dove and egg are left
  // alone. They come back if this is switched off or this object goes.
  private hideDoveDrawing() {
    if (!this.replaceDoveHole || this.failed || this.stage === Stage.Hidden || this.chunksOnly) return
    const partner = this.partnerHole()
    if (!partner) return
    const parts = [(partner as any).crack, (partner as any).hole]
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] as SceneObject
      if (part && !isNull(part) && part.enabled) part.enabled = false
    }
  }

  // The dove area's phase, read without changing its files. Null when the
  // dove area is not running.
  private eggPhase(): DovePetPhase | null {
    const dove = this.flow ? this.flow.getDove() : null
    if (!dove) return null
    const state = (dove as any).state
    return state && state.phase !== undefined ? (state.phase as DovePetPhase) : null
  }

  private updateCracking(now: number) {
    const t = now - this.stageStart
    const spread = Math.max(this.crackSeconds, 0.05)
    if (t <= spread + 0.1) {
      const k = Math.min(t / spread, 1)
      const eased = 1 - (1 - k) * (1 - k)
      const far = Math.max(this.insideLines.reach, this.rimLines.reach) + EDGE
      this.insideLines.setReveal(eased * far, EDGE)
      this.rimLines.setReveal(eased * far, EDGE, 0)
    }
    // The light in the cracks swells and sinks, like breathing.
    const breath = 0.72 + 0.28 * Math.sin(now * 3.1)
    this.setColor(this.insideMaterial, this.lineColor, breath)
    this.setColor(this.rimMaterial, this.lineColor, breath)

    if (this.testOpenAfter > 0 && t > Math.max(this.testOpenAfter, spread)) this.open()
  }

  private updateOpen(now: number) {
    const t = now - this.stageStart
    if (this.chunksOnly) {
      this.updateChunks(now, t)
      if (this.chunksGone) this.hide()
      return
    }

    // The cracks across the disc flare and go out: that floor has gone.
    if (this.insideObject.enabled) {
      if (t < 0.3) this.setColor(this.insideMaterial, this.lineColor, 1 - smooth(t / 0.3))
      else this.insideObject.enabled = false
    }

    // Light climbs out of the broken edge.
    if (!this.rimOpened) {
      const k = Math.min(t / 0.7, 1)
      this.rimLines.setReveal(this.rimLines.reach + EDGE, EDGE, smooth(k))
      this.rimOpened = k >= 1
    }
    const flare = 1 - smooth(t / 0.8)
    this.setColor(this.rimMaterial, this.lineColor, 0.86 + 0.08 * Math.sin(now * 2.3) + 0.06 * flare)
    this.setColor(this.skyMaterial, new vec4(1, 1, 1, 1), 0.82 + 0.18 * flare)

    this.updateChunks(now, t)
  }

  // ---- chunks ----

  private updateChunks(now: number, t: number) {
    if (this.chunksGone) return

    if (this.allLandedAt < 0) {
      let landed = true
      for (let i = 0; i < this.chunks.length; i++) {
        if (!this.chunks[i].landed) this.moveChunk(this.chunks[i], t)
        landed = landed && this.chunks[i].landed
      }
      if (landed) this.allLandedAt = now
      return
    }

    if (this.restSeconds <= 0) return
    const since = now - this.allLandedAt - this.restSeconds
    if (since < 0) return
    // They sink into the floor and dim. The sheet that hides the sky hides
    // the part of each chunk that is already below the floor.
    const k = since / Math.max(this.fadeSeconds, 0.05)
    const gone = smooth(k)
    if (this.chunksOnly) {
      // No sheet of our own to sink behind: they shrink into the floor.
      const s = 1 - 0.7 * gone
      this.chunksObject.getTransform().setLocalScale(new vec3(s, s, s))
    } else {
      this.chunksObject.getTransform().setLocalPosition(new vec3(0, -SINK * gone, 0))
    }
    this.setColor(this.chunkMaterial, this.chunkColor, 1 - gone)
    if (k >= 1) {
      this.chunksObject.enabled = false
      this.chunksGone = true
    }
  }

  private moveChunk(chunk: Chunk, sinceOpen: number) {
    const half = this.thickness / 2
    const t = sinceOpen - chunk.delay
    if (t < 0) {
      // Still in the floor, heaving a little before it goes.
      const heave = 1.5 * smooth(1 + t / Math.max(chunk.delay, 0.001))
      chunk.transform.setLocalPosition(new vec3(chunk.x0, -half + heave, chunk.z0))
      return
    }
    const s = t / chunk.flight
    if (s < 1) {
      // Thrown: a plain arc, tumbling, turning toward the way it will lie.
      const x = chunk.x0 + (chunk.x1 - chunk.x0) * s
      const z = chunk.z0 + (chunk.z1 - chunk.z0) * s
      const y = -half + 1.5 + (chunk.y1 + half - 1.5) * s + 4 * chunk.apex * s * (1 - s)
      const toRest = quat.slerp(quat.quatIdentity(), chunk.rest, smooth(s))
      const tumble = quat.angleAxis(TWO_PI * chunk.turns * s, chunk.axis) // whole turns, so it ends where it started
      chunk.transform.setLocalPosition(new vec3(x, y, z))
      chunk.transform.setLocalRotation(toRest.multiply(tumble))
      return
    }
    // Landed: one small bounce and a rock back onto its edge.
    const settle = (t - chunk.flight) / LAND_TIME
    if (settle < 1) {
      const bounce = Math.sin(Math.PI * settle) * (1 - settle)
      chunk.transform.setLocalPosition(new vec3(chunk.x1, chunk.y1 + 2.5 * bounce, chunk.z1))
      chunk.transform.setLocalRotation(quat.angleAxis(-0.12 * bounce, chunk.leanAxis).multiply(chunk.rest))
      return
    }
    chunk.transform.setLocalPosition(new vec3(chunk.x1, chunk.y1, chunk.z1))
    chunk.transform.setLocalRotation(chunk.rest)
    chunk.landed = true
  }

  // ---- building it, once ----

  private build(): boolean {
    if (this.built) return true
    if (this.failed) return false
    if (!this.glowMaterial || !this.solidMaterial) {
      print("FloorCrack: ERROR glowMaterial and solidMaterial must both be set")
      this.failed = true
      return false
    }
    const lineTexture = buildLineTexture()
    const rampTexture = this.buildRampTexture()
    const skyTexture = this.buildSkyTexture()
    if (!lineTexture || !rampTexture || !skyTexture) {
      print("FloorCrack: ERROR could not draw its textures")
      this.failed = true
      return false
    }

    const random = seededRandom(Math.round(this.seed) + 1)
    const R = Math.max(this.radius, 10)

    this.root = this.child(this.getSceneObject(), "FloorCrack")
    this.rootTransform = this.root.getTransform()

    // --- where the disc breaks: two rings of chunks ---
    const innerCuts = this.cuts(4, random)
    const outerCuts = this.cuts(7, random)
    // A cut in the outer ring that nearly meets one in the inner ring meets it.
    for (let i = 0; i < outerCuts.length; i++) {
      for (let j = 0; j < innerCuts.length; j++) {
        if (Math.abs(this.turn(outerCuts[i] - innerCuts[j] + Math.PI) - Math.PI) < 0.2) outerCuts[i] = innerCuts[j]
      }
    }
    // The line between the two rings, and the outer edge: corners at every
    // cut, and on the outer edge one more between each pair, so it is jagged.
    const middle: Point[] = []
    const seen: { [key: string]: boolean } = {}
    const corners = innerCuts.concat(outerCuts)
    for (let i = 0; i < corners.length; i++) {
      const key = corners[i].toFixed(4)
      if (seen[key]) continue
      seen[key] = true
      middle.push(this.polar(corners[i], R * 0.45 * (0.82 + 0.36 * random())))
    }
    middle.sort((p, q) => p.a - q.a)
    const edge: Point[] = []
    for (let i = 0; i < outerCuts.length; i++) {
      const a0 = outerCuts[i]
      const span = this.turn(outerCuts[(i + 1) % outerCuts.length] - a0)
      edge.push(this.polar(a0, R * (0.9 + 0.18 * random())))
      edge.push(this.polar(this.turn(a0 + span * (0.35 + 0.3 * random())), R * (0.96 + 0.2 * random())))
    }
    edge.sort((p, q) => p.a - q.a)
    const centre: Point = { x: (random() - 0.5) * R * 0.12, z: (random() - 0.5) * R * 0.12, a: 0 }

    // --- crack lines across the disc ---
    const inside: Line[] = []
    const width = 2.6
    for (let i = 0; i < innerCuts.length; i++) {
      const to = this.at(middle, innerCuts[i])
      inside.push({ nodes: this.jag(centre.x, centre.z, to.x, to.z, width, random), closed: false })
    }
    for (let i = 0; i < outerCuts.length; i++) {
      const from = this.at(middle, outerCuts[i])
      const to = this.at(edge, outerCuts[i])
      inside.push({ nodes: this.jag(from.x, from.z, to.x, to.z, width, random), closed: false })
    }
    inside.push({ nodes: middle.map((p) => this.node(p, width, 0)), closed: true })
    this.insideLines = new LineMesh(inside)
    this.insideObject = this.child(this.root, "CracksInside")
    this.insideObject.getTransform().setLocalPosition(new vec3(0, LIFT, 0))
    this.insideMaterial = this.material(this.glowMaterial, lineTexture)
    this.visual(this.insideObject, this.insideLines.getMesh(), this.insideMaterial, 0)

    // --- the broken edge, and cracks running on past it ---
    const rim: Line[] = []
    rim.push({ nodes: edge.map((p) => this.node(p, 3.4, this.lightHeight * (0.55 + 0.9 * random()))), closed: true })
    for (let i = 0; i < edge.length; i++) {
      if (random() < 0.45) continue
      const p = edge[i]
      const start = Math.sqrt(p.x * p.x + p.z * p.z)
      addBranch(rim, random, p.x, p.z, Math.atan2(p.x, p.z) + (random() - 0.5) * 0.9, R * (0.5 + 1.1 * random()), 2.6, this.lightHeight * 0.35, start)
    }
    this.rimLines = new LineMesh(rim)
    this.rimObject = this.child(this.root, "CracksRim")
    this.rimObject.getTransform().setLocalPosition(new vec3(0, LIFT, 0))
    this.rimMaterial = this.material(this.glowMaterial, lineTexture)
    this.visual(this.rimObject, this.rimLines.getMesh(), this.rimMaterial, 0)

    // --- the hole: hidden floor, walls, sky ---
    this.holeObject = this.child(this.root, "Hole")
    const mask = this.material(this.solidMaterial, rampTexture)
    try {
      mask.mainPass.colorMask = new vec4b(false, false, false, false) // depth only
    } catch (e) {
      this.log("could not switch colour off for the hidden floor (" + e + "), drawing it black")
    }
    mask.mainPass.baseColor = new vec4(0, 0, 0, 1)
    this.visual(this.child(this.holeObject, "HiddenFloor"), this.buildMask(edge), mask, -3)
    const wall = this.material(this.solidMaterial, rampTexture)
    this.setColor(wall, this.chunkColor, 0.9)
    this.visual(this.child(this.holeObject, "Walls"), this.buildWalls(edge), wall, -2)
    this.skyMaterial = this.material(this.solidMaterial, skyTexture)
    this.visual(this.child(this.holeObject, "Sky"), this.buildSky(), this.skyMaterial, -2)

    // --- the chunks ---
    this.chunksObject = this.child(this.root, "Chunks")
    this.chunkMaterial = this.material(this.solidMaterial, rampTexture)
    for (let i = 0; i < innerCuts.length; i++) {
      const outline = [centre].concat(this.between(middle, innerCuts[i], innerCuts[(i + 1) % innerCuts.length]))
      this.addChunk(outline, true, random)
    }
    for (let i = 0; i < outerCuts.length; i++) {
      const a0 = outerCuts[i]
      const a1 = outerCuts[(i + 1) % outerCuts.length]
      const outline = this.between(middle, a0, a1).concat(this.between(edge, a0, a1).reverse())
      this.addChunk(outline, false, random)
    }

    this.root.enabled = false
    this.built = true
    this.log("built, " + this.chunks.length + " chunks")
    return true
  }

  // n angles round the circle, unevenly spaced, in order.
  private cuts(n: number, random: () => number): number[] {
    const first = random() * TWO_PI
    const result: number[] = []
    for (let i = 0; i < n; i++) result.push(this.turn(first + (i + (random() - 0.5) * 0.5) * (TWO_PI / n)))
    return result.sort((a, b) => a - b)
  }

  // An angle brought into 0 to 2π.
  private turn(angle: number): number {
    return ((angle % TWO_PI) + TWO_PI) % TWO_PI
  }

  private polar(angle: number, radius: number): Point {
    return { x: Math.sin(angle) * radius, z: Math.cos(angle) * radius, a: angle }
  }

  // The corner of a ring at exactly this angle.
  private at(ring: Point[], angle: number): Point {
    let best = ring[0]
    for (let i = 1; i < ring.length; i++) {
      if (Math.abs(ring[i].a - angle) < Math.abs(best.a - angle)) best = ring[i]
    }
    return best
  }

  // The corners of a ring from one angle round to another, in order.
  private between(ring: Point[], from: number, to: number): Point[] {
    const span = this.turn(to - from)
    return ring
      .filter((p) => this.turn(p.a - from) <= span + 0.0001)
      .sort((p, q) => this.turn(p.a - from) - this.turn(q.a - from))
  }

  private node(p: Point, width: number, light: number): LineNode {
    return { x: p.x, z: p.z, d: Math.sqrt(p.x * p.x + p.z * p.z), w: width, h: light }
  }

  // A crack from one corner to another, a little off the straight line.
  private jag(x0: number, z0: number, x1: number, z1: number, width: number, random: () => number): LineNode[] {
    const dx = x1 - x0
    const dz = z1 - z0
    const length = Math.sqrt(dx * dx + dz * dz)
    const count = Math.max(1, Math.round(length / 5))
    const nodes: LineNode[] = []
    for (let i = 0; i <= count; i++) {
      const along = i / count
      const off = i === 0 || i === count ? 0 : (random() - 0.5) * 1.6 // small: the chunks have straight sides
      const x = x0 + dx * along + (dz / Math.max(length, 0.01)) * off
      const z = z0 + dz * along - (dx / Math.max(length, 0.01)) * off
      nodes.push({ x: x, z: z, d: Math.sqrt(x * x + z * z), w: width, h: 0 })
    }
    return nodes
  }

  // One thick chunk from its outline on the floor, and the throw it will get.
  private addChunk(outline: Point[], inner: boolean, random: () => number) {
    if (outline.length < 3) return
    const R = Math.max(this.radius, 10)
    const half = this.thickness / 2
    let cx = 0
    let cz = 0
    for (let i = 0; i < outline.length; i++) {
      cx += outline[i].x / outline.length
      cz += outline[i].z / outline.length
    }
    let size = 0
    for (let i = 0; i < outline.length; i++) {
      size += Math.sqrt((outline[i].x - cx) * (outline[i].x - cx) + (outline[i].z - cz) * (outline[i].z - cz)) / outline.length
    }

    const object = this.child(this.chunksObject, "Chunk")
    this.visual(object, this.buildChunk(outline, cx, cz, random), this.chunkMaterial, -1)

    // Thrown outward from the middle of the hole, to land around its edge.
    const from = Math.sqrt(cx * cx + cz * cz)
    const flight = inner ? 0.5 + 0.18 * random() : 0.36 + 0.14 * random()
    const spin = random() * TWO_PI
    this.chunks.push({
      object: object,
      transform: object.getTransform(),
      x0: cx,
      z0: cz,
      size: size,
      angle: (from > 1 ? Math.atan2(cx, cz) : random() * TWO_PI) + (random() - 0.5) * 0.5,
      reach: inner ? R * (1.1 + 0.35 * random()) + size * 0.5 : Math.max(from, R * 0.92) + R * 0.2 * random(),
      lean: (inner ? 20 + 30 * random() : 28 + 30 * random()) * (Math.PI / 180),
      roll: (random() - 0.5) * 0.4,
      twist: (random() - 0.5) * 0.7,
      delay: inner ? 0.05 * random() : 0.07 + 0.12 * random(),
      flight: flight,
      apex: ((GRAVITY * flight * flight) / 8) * (0.8 + 0.3 * random()),
      axis: new vec3(Math.cos(spin), (random() - 0.5) * 0.6, Math.sin(spin)).normalize(),
      turns: inner && random() < 0.35 ? 2 : 1,
      x1: 0,
      y1: 0,
      z1: 0,
      rest: quat.quatIdentity(),
      leanAxis: new vec3(1, 0, 0),
      landed: false
    })
  }

  // ---- meshes ----

  // A slab: the outline on top, a slightly smaller one underneath, and walls
  // between. It has no lighting, so each face carries its own shade: the top
  // is lightest, each wall has its own tone, brightest along its top edge.
  private buildChunk(outline: Point[], cx: number, cz: number, random: () => number): RenderMesh {
    const builder = this.newBuilder()
    const half = this.thickness / 2
    const count = outline.length
    const under = 0.8
    let next = 0

    const top = 0.8 + 0.08 * random()
    builder.appendVerticesInterleaved([0, half, 0, 0, 1, 0, top + 0.06, 0.5])
    for (let i = 0; i < count; i++) {
      builder.appendVerticesInterleaved([outline[i].x - cx, half, outline[i].z - cz, 0, 1, 0, top - 0.08 * random(), 0.5])
    }
    for (let i = 0; i < count; i++) builder.appendIndices([0, 1 + i, 1 + ((i + 1) % count)])
    next += count + 1

    builder.appendVerticesInterleaved([0, -half, 0, 0, -1, 0, 0.3, 0.5])
    for (let i = 0; i < count; i++) {
      builder.appendVerticesInterleaved([(outline[i].x - cx) * under, -half, (outline[i].z - cz) * under, 0, -1, 0, 0.3, 0.5])
    }
    for (let i = 0; i < count; i++) builder.appendIndices([next, next + 1 + ((i + 1) % count), next + 1 + i])
    next += count + 1

    for (let i = 0; i < count; i++) {
      const a = outline[i]
      const b = outline[(i + 1) % count]
      let nx = b.z - a.z
      let nz = -(b.x - a.x)
      const length = Math.sqrt(nx * nx + nz * nz)
      if (length < 0.001) continue
      nx /= length
      nz /= length
      if (nx * ((a.x + b.x) / 2 - cx) + nz * ((a.z + b.z) / 2 - cz) < 0) {
        nx = -nx
        nz = -nz
      }
      const tone = 0.4 + 0.3 * (0.5 + 0.5 * (nx * 0.6 + nz * 0.8))
      const high = Math.min(1, tone + 0.24)
      const low = tone - 0.14
      builder.appendVerticesInterleaved([
        a.x - cx, half, a.z - cz, nx, 0, nz, high, 0.5,
        b.x - cx, half, b.z - cz, nx, 0, nz, high, 0.5,
        (b.x - cx) * under, -half, (b.z - cz) * under, nx, 0, nz, low, 0.5,
        (a.x - cx) * under, -half, (a.z - cz) * under, nx, 0, nz, low, 0.5
      ])
      builder.appendIndices([next, next + 1, next + 2, next, next + 2, next + 3])
      next += 4
    }
    builder.updateMesh()
    return builder.getMesh()
  }

  // The inside of the hole's edge: the thickness of the floor, light at the
  // top and falling away below.
  private buildWalls(edge: Point[]): RenderMesh {
    const builder = this.newBuilder()
    const depth = this.thickness * 1.3
    const count = edge.length
    for (let i = 0; i < count; i++) {
      const p = edge[i]
      builder.appendVerticesInterleaved([p.x, 0, p.z, 0, 1, 0, 0.92, 0.5, p.x * 0.96, -depth, p.z * 0.96, 0, 1, 0, 0.12, 0.5])
    }
    for (let i = 0; i < count; i++) {
      const a = i * 2
      const b = ((i + 1) % count) * 2
      builder.appendIndices([a, b, b + 1, a, b + 1, a + 1])
    }
    builder.updateMesh()
    return builder.getMesh()
  }

  // A wide flat sheet with the hole cut out of it, just under the floor. It
  // is drawn into the depth buffer only, so it shows nothing itself and
  // hides everything below the floor except through the hole.
  private buildMask(edge: Point[]): RenderMesh {
    const builder = this.newBuilder()
    const count = edge.length
    for (let i = 0; i < count; i++) {
      const p = edge[i]
      const far = this.polar(p.a, MASK_RADIUS)
      builder.appendVerticesInterleaved([p.x, MASK_Y, p.z, 0, 1, 0, 0, 0.5, far.x, MASK_Y, far.z, 0, 1, 0, 0, 0.5])
    }
    for (let i = 0; i < count; i++) {
      const a = i * 2
      const b = ((i + 1) % count) * 2
      builder.appendIndices([a, b, b + 1, a, b + 1, a + 1])
    }
    builder.updateMesh()
    return builder.getMesh()
  }

  // The sky: the inside of a bowl hanging below the floor. The texture is
  // laid on from above, its middle at the bottom of the bowl.
  private buildSky(): RenderMesh {
    const builder = this.newBuilder()
    const radius = Math.min(Math.max(this.skyDepth, 30), MASK_RADIUS * 0.8)
    const rings = 8
    const segments = 28
    for (let r = 0; r <= rings; r++) {
      const down = (r / rings) * (Math.PI / 2) // 0 at the rim, straight down at the bottom
      const y = -1.5 - Math.sin(down) * radius
      const out = Math.cos(down) * radius
      for (let s = 0; s <= segments; s++) {
        const a = (s / segments) * TWO_PI
        const x = Math.sin(a) * out
        const z = Math.cos(a) * out
        builder.appendVerticesInterleaved([x, y, z, 0, 1, 0, 0.5 + (0.49 * x) / radius, 0.5 + (0.49 * z) / radius])
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segments; s++) {
        const a = r * (segments + 1) + s
        const b = a + segments + 1
        builder.appendIndices([a, b, b + 1, a, b + 1, a + 1])
      }
    }
    builder.updateMesh()
    return builder.getMesh()
  }

  private newBuilder(): MeshBuilder {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16
    return builder
  }

  // ---- textures ----

  // Black at the left to white at the right. A face picks its shade by where
  // on this it points.
  private buildRampTexture(): Texture | null {
    try {
      const width = 64
      const height = 4
      const texture = ProceduralTextureProvider.createWithFormat(width, height, TextureFormat.RGBA8Unorm)
      const data = new Uint8Array(width * height * 4)
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const i = (row * width + column) * 4
          data[i] = data[i + 1] = data[i + 2] = Math.round((255 * column) / (width - 1))
          data[i + 3] = 255
        }
      }
      ;(texture.control as ProceduralTextureProvider).setPixels(0, 0, width, height, data)
      return texture
    } catch (e) {
      return null
    }
  }

  // Sky seen from above: deeper blue straight down, paler toward the sides,
  // with soft white cloud. Bright all over, because SPECS shows dark as
  // nothing.
  private buildSkyTexture(): Texture | null {
    try {
      const size = 128
      const random = seededRandom(Math.round(this.seed) + 101)
      const grid = 16
      const lattice: number[] = []
      for (let i = 0; i < grid * grid; i++) lattice.push(random())
      const noise = (x: number, y: number): number => {
        const xi = Math.floor(x)
        const yi = Math.floor(y)
        const fx = smooth(x - xi)
        const fy = smooth(y - yi)
        const at = (ix: number, iy: number) => lattice[(((iy % grid) + grid) % grid) * grid + (((ix % grid) + grid) % grid)]
        const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * fx
        const bottom = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * fx
        return top + (bottom - top) * fy
      }
      const texture = ProceduralTextureProvider.createWithFormat(size, size, TextureFormat.RGBA8Unorm)
      const data = new Uint8Array(size * size * 4)
      for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
          const u = (column + 0.5) / size
          const v = (row + 0.5) / size
          const out = Math.min(1, Math.sqrt((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5)) * 2)
          const pale = smooth(out * 1.1)
          let r = 0.3 + (0.84 - 0.3) * pale
          let g = 0.6 + (0.94 - 0.6) * pale
          let b = 1.0
          // Small enough that several clouds show through the hole at once.
          const billow = 0.55 * noise(u * 11, v * 11) + 0.3 * noise(u * 23 + 3, v * 23 + 7) + 0.15 * noise(u * 47 + 5, v * 47 + 1)
          const cloud = 0.92 * smooth((billow - 0.52) / 0.16)
          r += (1 - r) * cloud
          g += (1 - g) * cloud
          b += (1 - b) * cloud
          const i = (row * size + column) * 4
          data[i] = Math.round(255 * r)
          data[i + 1] = Math.round(255 * g)
          data[i + 2] = Math.round(255 * b)
          data[i + 3] = 255
        }
      }
      ;(texture.control as ProceduralTextureProvider).setPixels(0, 0, size, size, data)
      return texture
    } catch (e) {
      return null
    }
  }

  // ---- helpers ----

  private child(parent: SceneObject, name: string): SceneObject {
    const object = global.scene.createSceneObject(name)
    object.setParent(parent) // removed with this object, e.g. on a test-menu restart
    object.layer = this.getSceneObject().layer
    return object
  }

  private visual(object: SceneObject, mesh: RenderMesh, material: Material, order: number): RenderMeshVisual {
    const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = mesh
    visual.mainMaterial = material
    visual.setRenderOrder(order) // the hidden floor first, then what it hides, then the light
    return visual
  }

  private material(source: Material, texture: Texture): Material {
    const material = source.clone()
    material.mainPass.baseTex = texture
    return material
  }

  // SPECS shows black as nothing, so dimmer simply means darker.
  private setColor(material: Material, color: vec4, brightness: number) {
    const b = Math.max(0, brightness)
    material.mainPass.baseColor = new vec4(Math.min(1, color.x * b), Math.min(1, color.y * b), Math.min(1, color.z * b), 1)
  }

  private log(message: string) {
    if (this.debug) print("FloorCrack: " + message)
  }
}
