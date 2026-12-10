// The floor breaks open.
//
//  1. Cracking. Lines of light spread across a disc of floor, along the
//     lines it is about to break on, and a few run on past its edge.
//  2. Open. The disc breaks into thick slabs, heaved up by something pushing
//     through from below. They tip, knock into one another and come to rest
//     leaning round the hole. Through the hole there is sky, well below the
//     floor.
//  3. The slabs stay where they came to rest.
//
// The break is a vertex animation texture, the technique from the talk this
// follows. A rigid-body simulation of the slabs was run once, in Blender,
// and is kept in FloorBreakBake.ts. Here it becomes one mesh of loose
// triangles and one texture: a column for every vertex, a row for every
// frame, the colour being where that vertex is. The shader
// (Materials/FloorBreak) puts every vertex in its place for the frame it is
// given. Nothing is simulated or moved by script while it plays.
//
// The tops of the slabs show the camera's picture of the floor they were
// cut from, frozen at the moment it breaks, so each slab carries its own
// piece of the real floor. Their sides have a plain light shade, because
// SPECS adds light to the world and shows dark as nothing.
//
// The light in the cracks is the light in the cracks under the footsteps:
// one colour, taken from FootstepTrail when there is one. It is daylight,
// because it comes up from the sky below the floor.
//
// How the hole looks deep: the sky is the inside of a bowl that really is
// below the floor. A flat sheet around the hole is drawn into the depth
// buffer only, with no colour, so it hides the bowl everywhere except
// through the hole. Each eye sees the bowl from its own angle, so the sky
// sits far below the floor rather than painted on it.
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
// only adds the slabs. Either way no file in the dove area is changed.
//
// The break is turned to face the wearer when it appears, so its more open
// side is the side they are standing on.
//
// Units are centimetres.

import { FootstepTrail } from "./FootstepTrail"
import { FirstSteps } from "./FirstSteps"
import { addBranch, buildLineTexture, Line, LineMesh, LineNode, seededRandom } from "./GroundLines"
import { DovePetPhase } from "../DovePet/Scripts/DovePetState"
import { DovePetSkyHole } from "../DovePet/Scripts/DovePetSkyHole"
import { BREAK_EDGE, BREAK_FPS, BREAK_FRAMES, BREAK_MOTION, BREAK_SLABS, BREAK_THICKNESS } from "./FloorBreakBake"

const UP = new vec3(0, 1, 0)
const TWO_PI = Math.PI * 2

const LIFT = 0.3 // cm the crack lines sit above the floor
const EDGE = 7 // cm of a spreading crack that is still opening
const MASK_RADIUS = 400 // cm of floor around the hole that hides what is below it
const MASK_Y = -0.6
const SINK = 32 // cm the slabs sink into the floor if they are set to go
const BAKED_RADIUS = 35 // cm: the radius of the disc in the bake
const PLAY_SPEED = 1.5 // the bake is played a little faster than it was simulated
const UNDER = 0.86 // a slab's underside is this much smaller than its top
const SKY_SIZE = 512 // px each way
const SKY_ROWS = 8 // rows of cloud painted per frame, so building the sky never stalls a frame
const SKY_GRID = 64 // the cloud noise repeats every this many cells; a power of two
const SKY_CELLS = 15 // cells of cloud noise across the sky: several clouds show through the hole at once
const SKY_DRIFT = 0.6 // degrees a second the clouds turn
const SUN_TURN = 0.6 // radians round from straight ahead of the wearer
const SUN_LOW = 0.7 // 0 straight down, 1 at the horizon

enum Stage {
  Hidden,
  Cracking,
  Open
}

type Point = { x: number; z: number; a: number }

// One corner of the top of a slab: which vertex it is, and where it is in
// the unbroken floor.
type TopCorner = { index: number; column: number; x: number; y: number; z: number }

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
  @hint("Thickness of the floor at the edge of the hole, in cm. The slabs get theirs from the bake.")
  thickness: number = 10

  @input
  @hint("Seconds the crack lines take to spread across the disc")
  crackSeconds: number = 1.6

  @input
  @hint("0 keeps the slabs beside the hole for good. Above 0: seconds they lie there before they sink away.")
  restSeconds: number = 0

  @input
  @hint("Seconds the slabs take to sink away, when restSeconds is above 0")
  fadeSeconds: number = 1.6

  @input
  @hint("How far below the floor the sky is, in cm")
  skyDepth: number = 130

  @input
  @hint("How high in cm the light stands up out of the broken edge")
  lightHeight: number = 9

  @input
  @widget(new ColorWidget())
  chunkColor: vec4 = new vec4(0.95, 0.92, 0.86, 1.0)

  @input
  @widget(new ColorWidget())
  lineColor: vec4 = new vec4(1.0, 0.96, 0.9, 1.0)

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
  private skyTransform: Transform | null = null
  private skyTexture: Texture | null = null
  private skyLattice: Float32Array | null = null
  private skyRow = SKY_SIZE // the next row of cloud to paint; SKY_SIZE when done

  private chunksObject: SceneObject | null = null
  private breakMaterial: Material | null = null
  private breakBuilder: MeshBuilder | null = null
  private breakTops: TopCorner[] = []
  private allLandedAt = -1
  private chunksGone = false

  // The real floor's picture on the tops of the slabs, and the light in the
  // cracks, which is the light in the cracks under the steps.
  private cameraTexture: Texture | null = null
  private deviceCamera: DeviceCamera | null = null
  private topTries = 0
  private light: vec4 = new vec4(1, 1, 1, 1)

  private openedListeners: ((position: vec3) => void)[] = []

  onAwake() {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    // After every script's update, so the dove area has had its turn first.
    this.createEvent("LateUpdateEvent").bind(() => this.hideDoveDrawing())
  }

  // ---- for other scripts ----

  /**
   * Starts the crack lines spreading at a point on the floor. `yaw` turns the
   * whole crack, in radians. Left out, it is turned to face the wearer.
   */
  showAt(position: vec3, yaw: number | null = null) {
    if (!this.build()) return
    const turn = yaw !== null ? yaw : this.facing(position, null)
    this.rootTransform.setWorldPosition(position)
    this.rootTransform.setWorldRotation(quat.angleAxis(turn, UP))
    this.yaw = turn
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
   * `viewer` is no longer needed: the break was turned to face the wearer
   * when it was shown.
   */
  open(viewer: vec3 | null = null) {
    if (this.stage !== Stage.Cracking) return
    this.insideLines.setReveal(this.insideLines.reach + EDGE, EDGE)
    this.holeObject.enabled = true
    this.startBreak()
    this.log("open")
    const position = this.rootTransform.getWorldPosition()
    for (let i = 0; i < this.openedListeners.length; i++) this.openedListeners[i](position)
  }

  /**
   * Only the slabs, breaking out of the floor at a point, with no crack
   * lines, hole or sky from this script. For when something else draws the
   * hole. `viewer` is where the wearer's head is, if the caller knows.
   */
  burstAt(position: vec3, viewer: vec3 | null = null) {
    if (!this.build()) return
    this.rootTransform.setWorldPosition(position)
    this.yaw = this.facing(position, viewer)
    this.rootTransform.setWorldRotation(quat.angleAxis(this.yaw, UP))
    this.root.enabled = true
    this.insideObject.enabled = false
    this.rimObject.enabled = false
    this.holeObject.enabled = false
    this.startBreak()
    this.chunksOnly = true
    this.log("slabs breaking out at " + position.toString())
  }

  // Sets the baked break playing from its first frame.
  private startBreak() {
    this.chunksObject.enabled = true
    this.chunksObject.getTransform().setLocalPosition(new vec3(0, 0, 0))
    this.chunksObject.getTransform().setLocalScale(new vec3(1, 1, 1))
    const pass = this.breakMaterial.mainPass as any
    pass.frame = 0
    pass.picture = 0
    this.tint(0)
    this.allLandedAt = -1
    this.chunksGone = false
    this.topTries = 1 // keep trying until the wearer looks at the slabs and the floor's picture is on them
    this.stage = Stage.Open
    this.stageStart = getTime()
  }

  // The turn that faces the break's open side to the wearer. 0 when nobody
  // knows where they are.
  private facing(position: vec3, viewer: vec3 | null): number {
    if (viewer === null && this.flow) viewer = this.flow.getHeadPosition()
    if (viewer === null && this.trail) {
      const head = this.trail.getCameraTransform()
      if (head) viewer = head.getWorldPosition()
    }
    if (viewer === null) return 0
    const dx = viewer.x - position.x
    const dz = viewer.z - position.z
    if (dx * dx + dz * dz < 100) return 0
    return Math.atan2(dx, dz) + Math.PI // the bake's open side is toward -z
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
    this.paintSky()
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
    const breath = 0.9 + 0.1 * Math.sin(now * 2.2)
    this.setColor(this.insideMaterial, this.light, breath)
    this.setColor(this.rimMaterial, this.light, breath)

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
      if (t < 0.3) this.setColor(this.insideMaterial, this.light, 1 - smooth(t / 0.3))
      else this.insideObject.enabled = false
    }

    // Light climbs out of the broken edge.
    if (!this.rimOpened) {
      const k = Math.min(t / 0.7, 1)
      this.rimLines.setReveal(this.rimLines.reach + EDGE, EDGE, smooth(k))
      this.rimOpened = k >= 1
    }
    const flare = 1 - smooth(t / 0.8)
    this.setColor(this.rimMaterial, this.light, 0.86 + 0.08 * Math.sin(now * 2.3) + 0.06 * flare)
    this.setColor(this.skyMaterial, new vec4(1, 1, 1, 1), 0.82 + 0.18 * flare)
    if (this.skyTransform) this.skyTransform.setLocalRotation(quat.angleAxis(now * SKY_DRIFT * (Math.PI / 180), UP))

    this.updateChunks(now, t)
  }

  // ---- the slabs ----

  private updateChunks(now: number, t: number) {
    if (this.chunksGone) return

    if (this.topTries > 0 && this.paintTops()) this.topTries = 0

    if (this.allLandedAt < 0) {
      const last = BREAK_FRAMES - 1
      const frame = Math.min(t * BREAK_FPS * PLAY_SPEED, last)
      ;(this.breakMaterial.mainPass as any).frame = frame
      this.tint(smooth(t / 0.12)) // they come up out of the floor, not out of nowhere
      if (frame >= last) this.allLandedAt = now
      return
    }

    if (this.restSeconds <= 0) return // they stay
    const since = now - this.allLandedAt - this.restSeconds
    if (since < 0) return
    // They sink into the floor and dim. The sheet that hides the sky hides
    // the part of each slab that is already below the floor.
    const k = since / Math.max(this.fadeSeconds, 0.05)
    const gone = smooth(k)
    if (this.chunksOnly) {
      // No sheet of our own to sink behind: they shrink into the floor.
      const s = 1 - 0.7 * gone
      this.chunksObject.getTransform().setLocalScale(new vec3(s, s, s))
    } else {
      this.chunksObject.getTransform().setLocalPosition(new vec3(0, -SINK * gone, 0))
    }
    this.tint(1 - gone)
    if (k >= 1) {
      this.chunksObject.enabled = false
      this.chunksGone = true
    }
  }

  // How bright the slabs are. SPECS shows black as nothing.
  private tint(brightness: number) {
    const b = Math.min(Math.max(brightness, 0), 1)
    const c = this.chunkColor
    this.breakMaterial.mainPass.baseColor = new vec4(c.x * b, c.y * b, c.z * b, b)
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
    // One light everywhere: the cracks here glow as the cracks under the steps do.
    this.light = this.trail ? this.trail.crackColor : this.lineColor
    const lightHeight = this.trail ? Math.max(this.trail.crackLight, 0) : this.lightHeight
    this.startCamera()

    this.root = this.child(this.getSceneObject(), "FloorCrack")
    this.rootTransform = this.root.getTransform()

    // --- where the disc breaks: the lines the bake broke it on ---
    const S = R / BAKED_RADIUS
    const edge: Point[] = []
    for (let i = 0; i + 1 < BREAK_EDGE.length; i += 2) {
      const x = BREAK_EDGE[i] * S
      const z = BREAK_EDGE[i + 1] * S
      edge.push({ x: x, z: z, a: this.turn(Math.atan2(x, z)) })
    }
    edge.sort((p, q) => p.a - q.a)

    // --- crack lines across the disc: every line between two slabs, once ---
    const inside: Line[] = []
    const width = 1.5 // thin: a crack, not a beam of light
    const drawn: number[] = []
    for (let i = 0; i < BREAK_SLABS.length; i++) {
      const slab = BREAK_SLABS[i]
      const count = slab.top.length / 2
      for (let k = 0; k < count; k++) {
        const n = (k + 1) % count
        const x0 = (slab.middle[0] + slab.top[k * 2]) * S
        const z0 = (slab.middle[1] + slab.top[k * 2 + 1]) * S
        const x1 = (slab.middle[0] + slab.top[n * 2]) * S
        const z1 = (slab.middle[1] + slab.top[n * 2 + 1]) * S
        const mx = (x0 + x1) / 2
        const mz = (z0 + z1) / 2
        if (this.onEdge(edge, mx, mz, 1.5 * S)) continue // the rim draws that one
        let twice = false
        for (let j = 0; j < drawn.length; j += 2) {
          if (Math.abs(drawn[j] - mx) < S && Math.abs(drawn[j + 1] - mz) < S) twice = true
        }
        if (twice) continue
        drawn.push(mx, mz)
        inside.push({ nodes: this.jag(x0, z0, x1, z1, width, random), closed: false })
      }
    }
    this.insideLines = new LineMesh(inside)
    this.insideObject = this.child(this.root, "CracksInside")
    this.insideObject.getTransform().setLocalPosition(new vec3(0, LIFT, 0))
    this.insideMaterial = this.material(this.glowMaterial, lineTexture)
    this.visual(this.insideObject, this.insideLines.getMesh(), this.insideMaterial, 0)

    // --- the broken edge, and cracks running on past it ---
    const rim: Line[] = []
    rim.push({ nodes: edge.map((p) => this.node(p, 2, lightHeight * (0.55 + 0.9 * random()))), closed: true })
    for (let i = 0; i < edge.length; i++) {
      if (random() < 0.55) continue
      const p = edge[i]
      const start = Math.sqrt(p.x * p.x + p.z * p.z)
      addBranch(rim, random, p.x, p.z, Math.atan2(p.x, p.z) + (random() - 0.5) * 0.9, R * (0.3 + 0.6 * random()), 1.5, lightHeight, start)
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
    const skyObject = this.child(this.holeObject, "Sky")
    this.skyTransform = skyObject.getTransform()
    this.visual(skyObject, this.buildSky(), this.skyMaterial, -2)

    // --- the slabs: one mesh, played from the bake by its shader ---
    this.chunksObject = this.child(this.root, "Slabs")
    if (!this.buildBreak(S, rampTexture)) {
      print("FloorCrack: ERROR could not build the baked break")
      this.failed = true
      this.root.enabled = false
      return false
    }

    this.root.enabled = false
    this.built = true
    this.log("built, " + BREAK_SLABS.length + " slabs, " + BREAK_FRAMES + " baked frames")
    return true
  }

  // True if a point is within `near` of the outline.
  private onEdge(edge: Point[], x: number, z: number, near: number): boolean {
    for (let i = 0; i < edge.length; i++) {
      const a = edge[i]
      const b = edge[(i + 1) % edge.length]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const along = Math.min(Math.max(((x - a.x) * dx + (z - a.z) * dz) / Math.max(dx * dx + dz * dz, 0.0001), 0), 1)
      const ox = a.x + dx * along - x
      const oz = a.z + dz * along - z
      if (ox * ox + oz * oz < near * near) return true
    }
    return false
  }

  // An angle brought into 0 to 2π.
  private turn(angle: number): number {
    return ((angle % TWO_PI) + TWO_PI) % TWO_PI
  }

  private polar(angle: number, radius: number): Point {
    return { x: Math.sin(angle) * radius, z: Math.cos(angle) * radius, a: angle }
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

  // ---- the real floor on the slabs ----

  // Asks for the camera's picture. Without it the slabs keep plain tops.
  private startCamera() {
    try {
      const cameraModule = require("LensStudio:CameraModule") as CameraModule
      const id = global.deviceInfoSystem.isEditor() ? CameraModule.CameraId.Default_Color : CameraModule.CameraId.Right_Color
      const request = CameraModule.createCameraRequest()
      request.cameraId = id
      this.cameraTexture = cameraModule.requestCamera(request)
      this.deviceCamera = global.deviceInfoSystem.getTrackingCameraForId(id)
    } catch (e) {
      this.cameraTexture = null
      this.log("no camera picture for the slabs (" + e + "), their tops stay plain")
    }
  }

  // Freezes the camera's picture as it is now and lays it on the top of
  // every slab, each corner taking the part of the picture where that bit of
  // floor is. So each slab carries the piece of real floor it was. False if
  // it could not be done this frame: no picture yet, or the wearer is not
  // looking at the crack.
  private paintTops(): boolean {
    if (!this.cameraTexture || !this.deviceCamera || !this.trail || !this.breakBuilder) return false
    const head = this.trail.getCameraTransform()
    if (!head) return false
    try {
      const toHead = head.getInvertedWorldTransform()
      const toWorld = this.rootTransform.getWorldTransform()
      const middle = toHead.multiplyPoint(toWorld.multiplyPoint(new vec3(0, 0, 0)))
      if (middle.z > -10) return false // beside or behind the wearer
      const centre = this.deviceCamera.project(middle)
      if (centre.x < 0 || centre.x > 1 || centre.y < 0 || centre.y > 1) return false
      const uvs: vec2[] = []
      for (let i = 0; i < this.breakTops.length; i++) {
        const c = this.breakTops[i]
        const seen = toHead.multiplyPoint(toWorld.multiplyPoint(new vec3(c.x, 0, c.z)))
        if (seen.z > -10) return false
        uvs.push(this.deviceCamera.project(seen))
      }
      const frozen = ProceduralTextureProvider.createFromTexture(this.cameraTexture)
      for (let i = 0; i < this.breakTops.length; i++) {
        const c = this.breakTops[i]
        const uv = uvs[i] // from the top left of the picture; the texture's own v runs upward
        this.breakBuilder.setVertexInterleaved(c.index, [c.x, c.y, c.z, 0, 1, 0, uv.x, 1 - uv.y, c.column, 2])
      }
      this.breakBuilder.updateMesh()
      const pass = this.breakMaterial.mainPass as any
      pass.baseTex = frozen
      pass.picture = 1
      this.log("the floor's picture is on the slabs")
      return true
    } catch (e) {
      return false
    }
  }

  // ---- meshes ----

  // The slabs, as the talk's vertex animation texture: one mesh of loose
  // triangles, and a texture with a column for every vertex and two rows for
  // every baked frame, holding where that vertex is on that frame. The
  // shader reads its column (the second texture coordinate's x) at the frame
  // it is given and puts the vertex there.
  //
  // Each face has its own vertices, so each can carry its own shade in the
  // second texture coordinate's y: 2 marks a top, which shows the floor's
  // picture; anything lower is the shade of a side or an underside.
  private buildBreak(S: number, plain: Texture): boolean {
    let source: Material
    try {
      source = requireAsset("./Materials/FloorBreak.mat") as Material
    } catch (e) {
      print("FloorCrack: ERROR Materials/FloorBreak.mat is missing (" + e + ")")
      return false
    }
    try {
      const builder = new MeshBuilder([
        { name: "position", components: 3 },
        { name: "normal", components: 3 },
        { name: "texture0", components: 2 },
        { name: "texture1", components: 2 }
      ])
      builder.topology = MeshTopology.Triangles
      builder.indexType = MeshIndexType.UInt16

      // Every vertex: which slab it is part of and where it is in that slab.
      const slabOf: number[] = []
      const local: number[] = []
      const half = BREAK_THICKNESS / 2
      const add = (slab: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, shade: number): number => {
        const column = slabOf.length
        slabOf.push(slab)
        local.push(x, y, z)
        const m = BREAK_MOTION[slab] // its first frame: in the unbroken floor
        const p = this.turned(m[3], m[4], m[5], m[6], x, y, z)
        const px = (m[0] + p[0]) * S
        const py = (m[1] + p[1]) * S
        const pz = (m[2] + p[2]) * S
        builder.appendVerticesInterleaved([px, py, pz, nx, ny, nz, 0.5, 0.5, column, shade])
        if (shade > 1.5) this.breakTops.push({ index: column, column: column, x: px, y: py, z: pz })
        return column
      }
      for (let i = 0; i < BREAK_SLABS.length; i++) {
        const top = BREAK_SLABS[i].top
        const count = top.length / 2
        // Top
        const t0 = slabOf.length
        for (let k = 0; k < count; k++) add(i, top[k * 2], half, top[k * 2 + 1], 0, 1, 0, 2)
        for (let k = 1; k + 1 < count; k++) builder.appendIndices([t0, t0 + k, t0 + k + 1])
        // Underside
        const b0 = slabOf.length
        for (let k = 0; k < count; k++) add(i, top[k * 2] * UNDER, -half, top[k * 2 + 1] * UNDER, 0, -1, 0, 0.2)
        for (let k = 1; k + 1 < count; k++) builder.appendIndices([b0, b0 + k + 1, b0 + k])
        // Sides: each its own tone, lighter along its top edge, so the slab
        // reads as thick and solid.
        for (let k = 0; k < count; k++) {
          const n = (k + 1) % count
          const ax = top[k * 2]
          const az = top[k * 2 + 1]
          const bx = top[n * 2]
          const bz = top[n * 2 + 1]
          let nx = bz - az
          let nz = -(bx - ax)
          const length = Math.sqrt(nx * nx + nz * nz)
          if (length < 0.001) continue
          nx /= length
          nz /= length
          if (nx * (ax + bx) + nz * (az + bz) < 0) {
            nx = -nx
            nz = -nz
          }
          const tone = 0.34 + 0.26 * (0.5 + 0.5 * (nx * 0.6 + nz * 0.8))
          const s0 = add(i, ax, half, az, nx, 0, nz, tone + 0.14)
          add(i, bx, half, bz, nx, 0, nz, tone + 0.14)
          add(i, bx * UNDER, -half, bz * UNDER, nx, 0, nz, tone - 0.12)
          add(i, ax * UNDER, -half, az * UNDER, nx, 0, nz, tone - 0.12)
          builder.appendIndices([s0, s0 + 1, s0 + 2, s0, s0 + 2, s0 + 3])
        }
      }

      // Where every vertex is on every frame, and the box that holds it all.
      const moving = slabOf.length
      const columns = moving + 2
      const where = new Float32Array(moving * BREAK_FRAMES * 3)
      const low = [Infinity, Infinity, Infinity]
      const high = [-Infinity, -Infinity, -Infinity]
      for (let c = 0; c < moving; c++) {
        const m = BREAK_MOTION[slabOf[c]]
        for (let f = 0; f < BREAK_FRAMES; f++) {
          const o = f * 7
          const p = this.turned(m[o + 3], m[o + 4], m[o + 5], m[o + 6], local[c * 3], local[c * 3 + 1], local[c * 3 + 2])
          for (let axis = 0; axis < 3; axis++) {
            const value = (m[o + axis] + p[axis]) * S
            where[(c * BREAK_FRAMES + f) * 3 + axis] = value
            if (value < low[axis]) low[axis] = value
            if (value > high[axis]) high[axis] = value
          }
        }
      }
      for (let axis = 0; axis < 3; axis++) {
        low[axis] -= 1
        high[axis] += 1
      }
      // One sliver of a triangle from corner to corner of that box. It is
      // too thin to be seen. It makes the mesh as big as the whole break, so
      // the slabs are not dropped from view when only the floor they started
      // in is out of sight.
      builder.appendVerticesInterleaved([low[0], low[1], low[2], 0, 1, 0, 0.5, 0.5, moving, 0])
      builder.appendVerticesInterleaved([high[0], high[1], high[2], 0, 1, 0, 0.5, 0.5, moving + 1, 0])
      builder.appendIndices([moving, moving + 1, moving + 1])
      builder.updateMesh()

      // The position texture. Sixteen bits for each of x, y and z, as two
      // bytes: frame f's row holds x's two and y's high one, row
      // BREAK_FRAMES + f holds y's low one and z's two.
      const rows = BREAK_FRAMES * 2
      const data = new Uint8Array(columns * rows * 4)
      const put = (column: number, f: number, x: number, y: number, z: number) => {
        const a = (f * columns + column) * 4
        const b = ((BREAK_FRAMES + f) * columns + column) * 4
        data[a] = x >> 8
        data[a + 1] = x & 255
        data[a + 2] = y >> 8
        data[a + 3] = 255
        data[b] = y & 255
        data[b + 1] = z >> 8
        data[b + 2] = z & 255
        data[b + 3] = 255
      }
      const packed = (value: number, axis: number): number => {
        return Math.round(Math.min(Math.max((value - low[axis]) / (high[axis] - low[axis]), 0), 1) * 65535)
      }
      for (let f = 0; f < BREAK_FRAMES; f++) {
        for (let c = 0; c < moving; c++) {
          const o = (c * BREAK_FRAMES + f) * 3
          put(c, f, packed(where[o], 0), packed(where[o + 1], 1), packed(where[o + 2], 2))
        }
        put(moving, f, 0, 0, 0)
        put(moving + 1, f, 65535, 65535, 65535)
      }
      const positions = ProceduralTextureProvider.createWithFormat(columns, rows, TextureFormat.RGBA8Unorm)
      ;(positions.control as ProceduralTextureProvider).setPixels(0, 0, columns, rows, data)

      this.breakMaterial = source.clone()
      const pass = this.breakMaterial.mainPass as any
      pass.positionMap = positions
      pass.frame = 0
      pass.frameCount = BREAK_FRAMES
      pass.columnCount = columns
      pass.boundsMin = new vec3(low[0], low[1], low[2])
      pass.boundsSize = new vec3(high[0] - low[0], high[1] - low[1], high[2] - low[2])
      pass.baseTex = plain
      pass.picture = 0
      pass.twoSided = true
      this.tint(0)
      this.breakBuilder = builder
      this.visual(this.chunksObject, builder.getMesh(), this.breakMaterial, -1)
      this.log("vertex animation texture: " + moving + " vertices, " + BREAK_FRAMES + " frames, " + columns + "x" + rows + " px")
      return true
    } catch (e) {
      print("FloorCrack: ERROR building the baked break: " + e)
      return false
    }
  }

  // A point turned by a rotation given as x, y, z, w.
  private turned(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): number[] {
    const tx = 2 * (qy * z - qz * y)
    const ty = 2 * (qz * x - qx * z)
    const tz = 2 * (qx * y - qy * x)
    return [x + qw * tx + (qy * tz - qz * ty), y + qw * ty + (qz * tx - qx * tz), z + qw * tz + (qx * ty - qy * tx)]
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
  // wrapped so that its middle is straight down and its edge is the horizon,
  // with equal steps down the bowl taking equal steps across the texture, so
  // clouds keep their shape all the way up the sides.
  private buildSky(): RenderMesh {
    const builder = this.newBuilder()
    const radius = Math.min(Math.max(this.skyDepth, 30), MASK_RADIUS * 0.8)
    const rings = 12
    const segments = 36
    for (let r = 0; r <= rings; r++) {
      const down = (r / rings) * (Math.PI / 2) // 0 at the rim, straight down at the bottom
      const y = -1.5 - Math.sin(down) * radius
      const out = Math.cos(down) * radius
      const across = 0.49 * (1 - r / rings)
      for (let s = 0; s <= segments; s++) {
        const a = (s / segments) * TWO_PI
        builder.appendVerticesInterleaved([Math.sin(a) * out, y, Math.cos(a) * out, 0, 1, 0, 0.5 + across * Math.sin(a), 0.5 + across * Math.cos(a)])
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

  // The sky under the floor: deep blue straight down, paling to a bright
  // haze at the horizon, a low sun off to one side, and heaped white clouds
  // lit from the sun's side. Bright all over, because SPECS shows dark as
  // nothing. This lays down the blue and the sun; paintSky adds the clouds a
  // few rows a frame.
  private buildSkyTexture(): Texture | null {
    try {
      const random = seededRandom(Math.round(this.seed) + 101)
      const lattice = new Float32Array(SKY_GRID * SKY_GRID)
      for (let i = 0; i < lattice.length; i++) lattice[i] = random()
      this.skyLattice = lattice
      const texture = ProceduralTextureProvider.createWithFormat(SKY_SIZE, SKY_SIZE, TextureFormat.RGBA8Unorm)
      const data = new Uint8Array(SKY_SIZE * SKY_SIZE * 4)
      for (let row = 0; row < SKY_SIZE; row++) {
        for (let column = 0; column < SKY_SIZE; column++) this.skyPixel(column, row, false, data, (row * SKY_SIZE + column) * 4)
      }
      ;(texture.control as ProceduralTextureProvider).setPixels(0, 0, SKY_SIZE, SKY_SIZE, data)
      this.skyTexture = texture
      this.skyRow = 0
      return texture
    } catch (e) {
      return null
    }
  }

  // Paints the next few rows of cloud into the sky. Every frame until done.
  private paintSky() {
    if (!this.skyTexture || this.skyRow >= SKY_SIZE) return
    const rows = Math.min(SKY_ROWS, SKY_SIZE - this.skyRow)
    const data = new Uint8Array(SKY_SIZE * rows * 4)
    for (let r = 0; r < rows; r++) {
      for (let column = 0; column < SKY_SIZE; column++) this.skyPixel(column, this.skyRow + r, true, data, (r * SKY_SIZE + column) * 4)
    }
    try {
      ;(this.skyTexture.control as ProceduralTextureProvider).setPixels(0, this.skyRow, SKY_SIZE, rows, data)
      this.skyRow += rows
    } catch (e) {
      this.skyRow = SKY_SIZE // leave the sky clear
      this.log("could not paint the clouds (" + e + ")")
    }
  }

  // One pixel of the sky, written to data at i.
  private skyPixel(column: number, row: number, clouds: boolean, data: Uint8Array, i: number) {
    const u = (column + 0.5) / SKY_SIZE
    const v = (row + 0.5) / SKY_SIZE
    const dx = u - 0.5
    const dy = v - 0.5
    const out = Math.min(1, Math.sqrt(dx * dx + dy * dy) / 0.49) // 0 straight down, 1 at the horizon
    const pale = out * Math.sqrt(out)
    let r = 0.13 + 0.65 * pale
    let g = 0.42 + 0.48 * pale
    let b = 1

    // The sun: a small disc in a wide warm halo.
    const sx = u - (0.5 + 0.49 * SUN_LOW * Math.sin(SUN_TURN))
    const sy = v - (0.5 + 0.49 * SUN_LOW * Math.cos(SUN_TURN))
    const fromSun = Math.sqrt(sx * sx + sy * sy)
    const sun = Math.exp(-(fromSun / 0.014) * (fromSun / 0.014)) + 0.42 * Math.exp(-fromSun / 0.07)
    r += (1 - r) * Math.min(1, sun)
    g += (1 - g) * Math.min(1, sun * 0.96)
    b += (1 - b) * Math.min(1, sun * 0.8)

    if (clouds) {
      const x = u * SKY_CELLS
      const y = v * SKY_CELLS
      // Pushed about by a slower noise, so the clouds are heaped and torn and
      // not round blobs.
      const qx = x + 1.5 * (this.skyNoise(x * 0.5 + 31.4, y * 0.5 + 7.7) - 0.5)
      const qy = y + 1.5 * (this.skyNoise(x * 0.5 + 77.1, y * 0.5 + 53.2) - 0.5)
      const thick = this.skyBillow(qx, qy, 5)
      const cloud = smooth((thick - 0.5) / 0.095)
      if (cloud > 0.002) {
        // Lit from the sun's side: bright where the cloud thins toward the
        // sun, blue-grey where more cloud stands in the way.
        const toward = 0.24 / Math.max(fromSun, 0.0001)
        const sunward = this.skyBillow(qx - sx * toward, qy - sy * toward, 3)
        const lit = Math.min(1, Math.max(0, 0.6 + (thick - sunward) * 4.5 + 0.35 * Math.exp(-fromSun / 0.12)))
        const veil = cloud * 0.96 * (1 - 0.45 * smooth((out - 0.72) / 0.28)) // thinner in the haze
        r += (0.58 + 0.42 * lit - r) * veil
        g += (0.7 + 0.3 * lit - g) * veil
        b += (0.91 + 0.09 * lit - b) * veil
      }
    }
    data[i] = Math.round(255 * Math.min(1, r))
    data[i + 1] = Math.round(255 * Math.min(1, g))
    data[i + 2] = Math.round(255 * Math.min(1, b))
    data[i + 3] = 255
  }

  // Smooth noise, 0 to 1, that repeats every SKY_GRID cells.
  private skyNoise(x: number, y: number): number {
    const lattice = this.skyLattice
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    let fx = x - xi
    let fy = y - yi
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    const mask = SKY_GRID - 1
    const x0 = xi & mask
    const x1 = (xi + 1) & mask
    const y0 = (yi & mask) * SKY_GRID
    const y1 = ((yi + 1) & mask) * SKY_GRID
    const top = lattice[y0 + x0] + (lattice[y0 + x1] - lattice[y0 + x0]) * fx
    const bottom = lattice[y1 + x0] + (lattice[y1 + x1] - lattice[y1 + x0]) * fx
    return top + (bottom - top) * fy
  }

  // Noise on noise: each layer twice as fine and half as strong, turned so
  // the layers never line up.
  private skyBillow(x: number, y: number, layers: number): number {
    let sum = 0
    let total = 0
    let weight = 0.5
    for (let layer = 0; layer < layers; layer++) {
      sum += weight * this.skyNoise(x, y)
      total += weight
      const nx = 1.6 * x - 1.2 * y + 17.3
      y = 1.2 * x + 1.6 * y + 5.1
      x = nx
      weight *= 0.5
    }
    return sum / total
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
