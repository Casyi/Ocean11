// The floor breaks open over the sky hole of FloorWindowController.
//
//  1. Hint. Once the hole has found the floor, one thin crack of light runs
//     across the spot, along lines the floor will break on, and breathes.
//  2. Break. When the wearer comes close, every fracture line lights up in a
//     fraction of a second, the floor jolts, and its pieces drop away into
//     the sky below: the middle first, then the ring round it, then the
//     pieces at the edge, which tip over the rim before they tear off. The
//     hole is left, with its sky and clouds. If the window has glass, it
//     appears over the hole once every piece is below it.
//
// The pieces are a vertex animation texture, the technique from Max van
// Leeuwen's talk "Make Stuff Move": one mesh of loose triangles, and a
// texture with a column for every vertex and two rows for every frame,
// holding where that vertex is on that frame. The shader
// (Behaviour/Materials/FloorBreak) puts each vertex in place for the frame
// it is given. The motion is worked out once, when the pieces are built;
// nothing is simulated while it plays.
//
// The tops of the pieces carry the camera's picture of the real floor,
// frozen as it breaks, so each piece takes its own patch of the floor the
// wearer is standing on down with it.
//
// With Crack Glow Material set (Skyhole/Cracks Texture.mat, from the
// teammate's SkyHole effect), the hint is his glowing cracked-concrete
// texture instead of the thin line: it spreads over the spot in about a
// second (his reveal curve is inside the material), flares as the floor
// gives way, and goes out while the pieces fall. A mask of the hole's own
// outline, drawn here, keeps it off the open sky.
//
// Units are centimetres, in the hole's own space: y up, the floor at y = 0,
// angles measured from +x toward +z, as in FloorWindowController.

import { FloorWindowController } from "./FloorWindowController"
import { StoryVoice } from "../World/StoryVoice"
import { buildLineTexture, Line, LineMesh, LineNode, seededRandom } from "../Behaviour/GroundLines"

const TWO_PI = Math.PI * 2

const FPS = 30 // baked frames a second
const BAKE_SECONDS = 2.5 // from the jolt to the end of the fall
const FRAMES = Math.round(BAKE_SECONDS * FPS) + 1
const MAX_COLUMNS = 2000 // vertices, so the position texture stays under 2048 wide
const GRAVITY = 980 // cm/s²

const HINT_SECONDS = 1.2 // the first crack spreads
const CRACK_SECONDS = 0.3 // every fracture line spreads, then the jolt
const JOLT_UP = 0.08 // s to the top of the jolt
const JOLT_SETTLE = 0.12 // s to settle back, a little sunk and askew
const SAG = 0.3 // cm the highest corner of a piece settles below the floor
const FADE_SECONDS = 0.4 // the pieces fade out over the end of the bake
const GLASS_CLEAR = -2 // cm: the glass comes once every piece is below this
const WAIT_FOR_VIEW = 1.0 // s the break may wait for a good look at the floor
const MAX_TURN = 40 // degrees a second the head may turn while the picture is taken
const VIEW_MARGIN = 0.15 // the hole's middle must be this far inside the picture

const LIFT = 0.3 // cm the crack lines sit above the floor
const EDGE = 6 // cm of a spreading crack that is still opening
const UNDER = 0.92 // a piece's underside is this much of its top
const LIGHT = new vec4(0.9, 0.95, 1.0, 1) // daylight from the sky below
const SANDY = new vec4(0.86, 0.68, 0.48, 1) // warm tan, like the broken edge of the hole

const GLOW_FADE_IN = 0.6 // s the crack glow takes to spread over the spot
const GLOW_MIN_SHOW = 1.8 // s the crack glow is always seen before the floor breaks, even when asked to break sooner
const GLOW_REST = 0.69 // the crack glow's own brightness (his material's)
const GLOW_FLARE = 1.8 // its brightness as the floor gives way
const GLOW_OUT = 1.1 // s from the break until it has gone out
const GLOW_BURST = 1.6 // how much taller its light grows at the flare
const MASK_SIZE = 64 // pixels across the hole mask

const CORE = 0
const MIDDLE = 1
const OUTER = 2

enum Stage {
  Waiting,
  Hint,
  Arming,
  Cracking,
  Falling,
  Done,
  Failed
}

type Pt = { x: number; z: number }

// Where a piece is: its pivot and its turn (x, y, z, w) from rest.
type Pose = { q: number[]; x: number; y: number; z: number }

type Piece = {
  ring: number
  first: number // its first vertex column
  end: number // one past its last
  px: number // pivot: the middle of the slab at rest
  py: number
  pz: number
  ux: number // out from the middle of the hole through the piece
  uz: number
  lift: number // cm up at the top of the jolt
  tilt: number // radians at the top of the jolt
  tiltAxis: number[]
  sag: number // cm up (negative: down) once settled
  release: number // bake time it lets go (outer pieces: starts to tip)
  hinge: number // s on the rim (outer pieces)
  hingeAngle: number
  hingeAxis: number[]
  hx: number // a point on the hinge
  hy: number
  hz: number
  spinAxis: number[]
  spin: number // rad/s
  spinRamp: number // s to reach it
  driftX: number // cm/s
  driftZ: number
}

function smooth(t: number): number {
  const x = Math.min(Math.max(t, 0), 1)
  return x * x * (3 - 2 * x)
}

// The angle from b to a, in -π to π.
function turnBetween(a: number, b: number): number {
  let d = (a - b) % TWO_PI
  if (d > Math.PI) d -= TWO_PI
  if (d < -Math.PI) d += TWO_PI
  return d
}

function qAxis(axis: number[], angle: number): number[] {
  const s = Math.sin(angle * 0.5)
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle * 0.5)]
}

// a after b.
function qMul(a: number[], b: number[]): number[] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ]
}

function qRot(q: number[], x: number, y: number, z: number): number[] {
  const tx = 2 * (q[1] * z - q[2] * y)
  const ty = 2 * (q[2] * x - q[0] * z)
  const tz = 2 * (q[0] * y - q[1] * x)
  return [x + q[3] * tx + (q[1] * tz - q[2] * ty), y + q[3] * ty + (q[2] * tx - q[0] * tz), z + q[3] * tz + (q[0] * ty - q[1] * tx)]
}

// The angle turned after t seconds by a spin that builds up over `ramp` seconds.
function ramped(rate: number, ramp: number, t: number): number {
  if (t <= 0) return 0
  return t < ramp ? (rate * t * t) / (2 * ramp) : rate * (t - ramp / 2)
}

// Folds a picture coordinate back into 0..1, as a mirror would.
function mirror(v: number): number {
  let t = v % 2
  if (t < 0) t += 2
  return t > 1 ? 2 - t : t
}

function segmentDistance(x: number, z: number, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const along = Math.min(Math.max(((x - a.x) * dx + (z - a.z) * dz) / Math.max(dx * dx + dz * dz, 0.0001), 0), 1)
  const ox = a.x + dx * along - x
  const oz = a.z + dz * along - z
  return Math.sqrt(ox * ox + oz * oz)
}

@component
export class FloorBreakReveal extends BaseScriptComponent {
  @input
  @hint("The floor window this breaks open. Turn on its Start Closed.")
  controller: FloorWindowController

  @input
  @hint("Behaviour/Materials/FloorBreak.mat: plays the falling pieces from their position texture")
  breakMaterial: Material

  @input
  @hint("Behaviour/Materials/FootprintGlow.mat: additive, for the glowing crack lines")
  glowMaterial: Material

  @input
  @allowUndefined
  @hint("Optional. Skyhole/Cracks Texture.mat: the glowing crack texture, spread over the spot before the break and flared as it breaks. Empty: the thin hint crack line instead.")
  crackGlowMaterial: Material

  @input
  @hint("Width of the crack glow, as a multiple of the hole's widest diameter")
  crackGlowSize: number = 1.1

  @input
  @hint("Keep the thin hint crack line under the crack glow")
  keepHintLine: boolean = true

  @input
  @allowUndefined
  @hint("Optional. Played as the floor cracks")
  crackSound: AudioTrackAsset

  @input
  @allowUndefined
  @hint("Optional. Played as the pieces break away")
  breakSound: AudioTrackAsset

  @input
  @hint("Break when the wearer's head comes within this many cm of the middle of the hole, measured along the floor. 0 never breaks this way.")
  openDistance: number = 150

  @input
  @hint("For testing in the Preview: break this many seconds after the first crack appears. 0 waits for the wearer.")
  testOpenAfter: number = 0

  @input
  @hint("For screenshots in the Preview: stop the fall this many seconds after the floor breaks. 0 plays it through.")
  testHoldAt: number = 0

  @input
  @hint("Brightness of the camera's picture of the floor on the pieces. Above 1 so they read on the see-through display.")
  pictureGain: number = 1.3

  @input
  @hint("How many pieces the floor breaks into, 8 to 24")
  pieceCount: number = 17

  @input
  @hint("The same number always gives the same break")
  seed: number = 5

  @input
  debug: boolean = true

  private stage: Stage = Stage.Waiting
  private stageStart = 0
  private breakAsked = false
  private glassShown = false
  private plainLogged = false

  private root: SceneObject | null = null

  // The fracture: where the floor breaks, in the hole's space.
  private outline: number[] = []
  private smoothed: number[] = []
  private slab = 10
  private p0: Pt = { x: 0, z: 0 } // where the middle pieces meet
  private waveCore: number[] = []
  private waveMiddle: number[] = []
  private cuts: number[][][] = [[], [], []] // per ring, per cut: its angle at the inner edge, halfway and the outer edge
  private outerSamples: number[] = [] // the rim sample each outer cut ends at
  private crackEnds: number[] = [0, Math.PI] // angles where the first crack meets the rim

  // The pieces. Each has its own mesh and material, all reading the one
  // position texture, so each can have its own brightness.
  private piecesObject: SceneObject | null = null
  private pieces: Piece[] = []
  private builders: MeshBuilder[] = []
  private materials: Material[] = []
  private builder: MeshBuilder | null = null // the piece being built
  private built = 0 // vertices in it so far
  private rest: number[] = [] // x, y, z of every vertex at rest
  private shades: number[] = []
  private tops: { piece: number; index: number; column: number; x: number; y: number; z: number }[] = []
  private indices: number[] = []
  private brightness: Float32Array = new Float32Array(0) // per piece, per frame
  private glow = 0 // the brightness of them all
  private glassAt = BAKE_SECONDS // bake seconds

  // The crack lines.
  private hintLines: LineMesh | null = null
  private hintMaterial: Material | null = null
  private hintObject: SceneObject | null = null
  private crackLines: LineMesh | null = null
  private crackMaterial: Material | null = null
  private crackObject: SceneObject | null = null
  private rimLines: LineMesh | null = null
  private rimMaterial: Material | null = null
  private rimObject: SceneObject | null = null
  private showHintLine = true

  // The crack glow (Crack Glow Material), and the mask that keeps it off the open hole.
  private crackGlowObject: SceneObject | null = null
  private crackGlowPass: any = null
  private crackGlowWidth = 0 // cm
  private crackGlowStart = 0
  private restartHintClock = false
  private crackGlowOpacity = 0
  private crackGlowTint = true // false once its brightness port turns out not to be settable
  private holeMask: Texture | null = null
  private holeMaskBase: Float32Array = new Float32Array(0) // 1 inside the hole, 0 on the floor
  private holeMaskData: Uint8Array = new Uint8Array(0)
  private holeMaskLevel = -1

  // The camera's picture, and how fast the head turns.
  private cameraTexture: Texture | null = null
  private deviceCamera: DeviceCamera | null = null
  private lastTurn: quat | null = null
  private turnRate = 0 // degrees a second

  private crackVoice: AudioComponent | null = null
  private breakVoice: AudioComponent | null = null
  private openedListeners: (() => void)[] = []

  onAwake() {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  // ---- for other scripts ----

  /** Breaks the floor as soon as it can: at once, or as soon as the hole has found the floor. */
  breakNow() {
    this.breakAsked = true
  }

  /** True once the floor has broken open. */
  isOpen(): boolean {
    return this.stage === Stage.Falling || this.stage === Stage.Done
  }

  /** Called when the floor breaks open and the hole is revealed. */
  onOpened(listener: () => void) {
    this.openedListeners.push(listener)
  }

  // ---- every frame ----

  private onUpdate() {
    if (this.stage === Stage.Failed || this.stage === Stage.Done) return
    const now = getTime()
    this.trackTurn()
    if (this.stage === Stage.Waiting) {
      if (this.controller && this.controller.isReady()) this.begin(now)
    } else if (this.stage === Stage.Hint) {
      this.updateHint(now)
    } else if (this.stage === Stage.Arming) {
      this.updateArming(now)
    } else if (this.stage === Stage.Cracking) {
      this.updateCracking(now)
    } else if (this.stage === Stage.Falling) {
      this.updateFalling(now)
    }
  }

  private begin(frameStart: number) {
    if (!this.build()) {
      this.stage = Stage.Failed
      return
    }
    const now = frameStart
    // Building takes a moment (about a second in the Preview), all in this frame: the hint and
    // the glow are timed from the next frame, or the glow would be seen for less than its minimum.
    this.restartHintClock = true
    if (!this.controller.startClosed) this.log("the floor window is not set to Start Closed, so its hole shows before the floor breaks")
    this.hintObject.enabled = this.showHintLine
    if (this.crackGlowObject) {
      this.crackGlowObject.enabled = true
      this.crackGlowStart = now
      this.setCrackGlow(0, GLOW_REST)
    }
    this.stage = Stage.Hint
    this.stageStart = now
    this.play(this.crackVoice, this.crackSound, 0.45)
    this.log("the first crack appears")
    // The old pigeon speaks as the crack appears and grows (VOICE.md 01a, then 01b).
    StoryVoice.say(1)
    StoryVoice.say(101)
  }

  private updateHint(now: number) {
    if (this.restartHintClock) {
      this.restartHintClock = false
      this.stageStart = now
      this.crackGlowStart = now
    }
    const t = now - this.stageStart
    if (t <= HINT_SECONDS + 0.1 || this.breakAsked) {
      const k = this.breakAsked ? 1 : Math.min(t / HINT_SECONDS, 1)
      const eased = 1 - (1 - k) * (1 - k)
      this.hintLines.setReveal(eased * (this.hintLines.reach + EDGE), EDGE, eased)
    }
    this.setColor(this.hintMaterial, 0.84 + 0.16 * Math.sin(now * 2.2)) // breathing
    this.spreadCrackGlow(now)
    let time = this.breakAsked
    if (this.testOpenAfter > 0 && t >= Math.max(this.testOpenAfter, HINT_SECONDS)) time = true
    if (this.openDistance > 0 && t >= HINT_SECONDS && this.headDistance() <= this.openDistance) time = true
    // The crack glow always gets its moment: the opening is built when the spot is chosen, which
    // can take longer than the delay before the break is asked for.
    if (this.crackGlowObject && t < GLOW_MIN_SHOW) time = false
    if (time) {
      this.stage = Stage.Arming
      this.stageStart = now
      this.log("time to break, waiting for a steady look at the floor")
    }
  }

  // Waits a moment, if need be, for the wearer to be looking at the floor
  // with a steady head, so the picture on the pieces is a good one.
  private updateArming(now: number) {
    this.setColor(this.hintMaterial, 0.84 + 0.16 * Math.sin(now * 2.2))
    this.spreadCrackGlow(now)
    const waited = now - this.stageStart
    const good = this.viewIsGood()
    if (good || waited >= WAIT_FOR_VIEW) {
      this.log(good ? "breaking, the floor is in view" : "breaking without a steady view of the floor")
      this.stage = Stage.Cracking
      this.stageStart = now
      this.crackObject.enabled = true
      this.rimObject.enabled = true
      this.play(this.crackVoice, this.crackSound, 1)
    }
  }

  private updateCracking(now: number) {
    const t = now - this.stageStart
    const k = Math.min(t / CRACK_SECONDS, 1)
    const eased = k * k * (3 - 2 * k)
    this.crackLines.setReveal(eased * (this.crackLines.reach + EDGE), EDGE, eased)
    this.rimLines.setReveal(eased * (this.rimLines.reach + EDGE), EDGE, eased)
    this.setColor(this.hintMaterial, 1)
    this.setColor(this.crackMaterial, 1)
    this.setColor(this.rimMaterial, 1)
    // The crack glow finishes spreading, if it had not, and brightens with the fracture lines.
    if (this.crackGlowObject) {
      this.crackGlowOpacity = Math.max(this.crackGlowOpacity, eased)
      this.setCrackGlow(this.crackGlowOpacity, GLOW_REST + (1 - GLOW_REST) * eased)
    }
    if (t >= CRACK_SECONDS) this.jolt(now)
  }

  // The floor gives way: its picture goes onto the pieces, the hole is
  // revealed under them, and they start to move.
  private jolt(now: number) {
    if (!this.paintTops() && !this.plainLogged) {
      this.plainLogged = true
      this.log("no camera picture of the floor, the pieces have plain tops")
    }
    this.controller.reveal(false)
    this.glow = 0
    this.showFrame(0)
    this.piecesObject.enabled = true
    this.play(this.breakVoice, this.breakSound, 1)
    this.stage = Stage.Falling
    this.stageStart = now
    this.log("the floor breaks")
    for (let i = 0; i < this.openedListeners.length; i++) {
      try {
        this.openedListeners[i]()
      } catch (e) {
        print("FloorBreakReveal: ERROR in an onOpened listener: " + e)
      }
    }
  }

  private updateFalling(now: number) {
    let t = now - this.stageStart
    if (this.testHoldAt > 0) t = Math.min(t, this.testHoldAt)
    this.glow = 1 - smooth((t - (BAKE_SECONDS - FADE_SECONDS)) / FADE_SECONDS)
    this.showFrame(Math.min(t * FPS, FRAMES - 1))

    // The lines between the pieces flare and go out: that floor has gone.
    const flare = t < 0.06 ? 1 + 0.3 * (t / 0.06) : 1.3 * (1 - smooth((t - 0.06) / 0.35))
    this.setColor(this.crackMaterial, flare)
    this.setColor(this.hintMaterial, flare)
    this.setColor(this.rimMaterial, 1.1 * (1 - smooth(t / 0.9)))
    if (t > 0.45) {
      this.crackObject.enabled = false
      this.hintObject.enabled = false
    }
    if (t > 0.95) this.rimObject.enabled = false
    this.flareCrackGlow(t)

    if (!this.glassShown && t >= this.glassAt && this.controller.hasGlass()) {
      this.glassShown = true
      this.controller.showGlass()
      this.log("every piece is below the glass, it appears")
    }
    if (t >= BAKE_SECONDS) {
      this.piecesObject.enabled = false
      if (!this.glassShown && this.controller.hasGlass()) {
        this.glassShown = true
        this.controller.showGlass()
      }
      this.stage = Stage.Done
      this.log("done")
    }
  }

  // ---- the wearer ----

  private trackTurn() {
    const camera = this.controller ? this.controller.getCameraObject() : null
    if (!camera) return
    const turn = camera.getTransform().getWorldRotation()
    const dt = getDeltaTime()
    if (this.lastTurn && dt > 0.0001) {
      const rate = (quat.angleBetween(this.lastTurn, turn) * 180) / Math.PI / dt
      this.turnRate = this.turnRate * 0.5 + rate * 0.5
    }
    this.lastTurn = turn
  }

  // How far the head is from the middle of the hole, along the floor.
  private headDistance(): number {
    const camera = this.controller.getCameraObject()
    if (!camera) return Infinity
    const head = camera.getTransform().getWorldPosition()
    const middle = this.controller.getSceneObject().getTransform().getWorldPosition()
    const dx = head.x - middle.x
    const dz = head.z - middle.z
    return Math.sqrt(dx * dx + dz * dz)
  }

  // True when the camera sees the middle of the hole well inside its
  // picture and the head is steady. Always true without a picture.
  private viewIsGood(): boolean {
    if (!this.cameraTexture || !this.deviceCamera) return true
    if (this.turnRate > MAX_TURN) return false
    const camera = this.controller.getCameraObject()
    if (!camera) return true
    try {
      const middle = camera.getTransform().getInvertedWorldTransform().multiplyPoint(this.root.getTransform().getWorldPosition())
      if (middle.z > -10) return false
      const uv = this.deviceCamera.project(middle)
      return uv.x > VIEW_MARGIN && uv.x < 1 - VIEW_MARGIN && uv.y > VIEW_MARGIN && uv.y < 1 - VIEW_MARGIN
    } catch (e) {
      return true
    }
  }

  // ---- the real floor on the pieces ----

  // Asks for the camera's picture. Without it the pieces keep plain tops.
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
      this.deviceCamera = null
      this.log("no camera picture (" + e + ")")
    }
  }

  // Freezes the camera's picture as it is now and lays it on the top of
  // every piece, each corner taking the part of the picture where that bit
  // of floor is. Corners outside the picture take its mirror image, so
  // nothing is smeared. False if it could not be done.
  private paintTops(): boolean {
    if (!this.cameraTexture || !this.deviceCamera) return false
    const camera = this.controller.getCameraObject()
    if (!camera) return false
    try {
      const toHead = camera.getTransform().getInvertedWorldTransform()
      const toWorld = this.piecesObject.getTransform().getWorldTransform()
      const middle = toHead.multiplyPoint(toWorld.multiplyPoint(new vec3(0, 0, 0)))
      if (middle.z > -10) return false // beside or behind the wearer
      const middleUv = this.deviceCamera.project(middle)
      const frozen = ProceduralTextureProvider.createFromTexture(this.cameraTexture)
      for (let i = 0; i < this.tops.length; i++) {
        const c = this.tops[i]
        const seen = toHead.multiplyPoint(toWorld.multiplyPoint(new vec3(c.x, c.y, c.z)))
        const uv = seen.z < -1 ? this.deviceCamera.project(seen) : middleUv
        // From the top left of the picture; the texture's own v runs upward.
        this.builders[c.piece].setVertexInterleaved(c.index, [c.x, c.y, c.z, 0, 1, 0, mirror(uv.x), 1 - mirror(uv.y), c.column, 2])
      }
      for (let i = 0; i < this.builders.length; i++) {
        this.builders[i].updateMesh()
        const pass = this.materials[i].mainPass as any
        pass.baseTex = frozen
        pass.picture = 1
      }
      this.log("the floor's picture is on the pieces (middle of the hole at " + middleUv.x.toFixed(2) + ", " + middleUv.y.toFixed(2) + ")")
      return true
    } catch (e) {
      this.log("could not take the floor's picture (" + e + ")")
      return false
    }
  }

  // ---- building it, once ----

  private build(): boolean {
    if (!this.controller || !this.breakMaterial || !this.glowMaterial) {
      print("FloorBreakReveal: ERROR controller, breakMaterial and glowMaterial must all be set")
      return false
    }
    this.outline = this.controller.getOutline()
    this.slab = this.controller.getSlabDepth()
    if (this.outline.length < 24) {
      print("FloorBreakReveal: ERROR the floor window has no outline yet")
      return false
    }
    const random = seededRandom(Math.round(this.seed) * 7919 + 17)
    this.root = this.child(this.getSceneObject(), "FloorBreak")
    try {
      this.planFracture(random)
      if (!this.buildLines(random)) return false
      this.buildCrackGlow()
      if (!this.buildPieces(random)) return false
    } catch (e) {
      print("FloorBreakReveal: ERROR building the break: " + e)
      return false
    }
    this.startCamera()
    this.crackVoice = this.voice("CrackSound")
    this.breakVoice = this.voice("BreakSound")
    return true
  }

  // Where the floor will break: a core of pieces round the middle, a ring
  // round that, and a ring of pieces at the edge of the hole. Ring
  // boundaries are wavy; the cuts across the rings are slanted and kinked,
  // and do not line up from one ring to the next.
  private planFracture(random: () => number) {
    const n = this.outline.length
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (let k = -5; k <= 5; k++) sum += this.outline[(i + k + n) % n]
      this.smoothed.push(sum / 11)
    }
    this.waveCore = [random() * TWO_PI, random() * TWO_PI, random() * TWO_PI]
    this.waveMiddle = [random() * TWO_PI, random() * TWO_PI, random() * TWO_PI]
    const mean = this.smoothed.reduce((a, b) => a + b, 0) / n
    const offset = random() * TWO_PI
    const off = mean * 0.06 * random()
    this.p0 = { x: Math.cos(offset) * off, z: Math.sin(offset) * off }

    const count = Math.min(Math.max(Math.round(this.pieceCount), 8), 24)
    const core = Math.max(2, Math.round((count * 3) / 17))
    const middle = Math.max(3, Math.round((count * 6) / 17))
    const outer = Math.max(4, count - core - middle)
    for (let attempt = 0; attempt < 20; attempt++) {
      if (this.tryCuts(random, core, middle, outer)) return
    }
    throw new Error("could not plan the cracks")
  }

  private tryCuts(random: () => number, core: number, middle: number, outer: number): boolean {
    const n = this.outline.length
    const coreCuts: number[][] = []
    let base = random() * TWO_PI
    let step = TWO_PI / core
    for (let k = 0; k < core; k++) {
      const phi = base + k * step + (random() - 0.5) * 0.3 * step
      const end = phi + (random() - 0.5) * 0.16
      coreCuts.push([phi, (phi + end) / 2 + (random() - 0.5) * 0.22, end])
    }
    const coreEnds = coreCuts.map((c) => c[2])
    const middleCuts: number[][] = []
    base = random() * TWO_PI
    step = TWO_PI / middle
    for (let k = 0; k < middle; k++) {
      const phi = this.keepClear(base + k * step + (random() - 0.5) * 0.3 * step, coreEnds, 0.2)
      const end = phi + (random() - 0.5) * 0.16
      middleCuts.push([phi, (phi + end) / 2 + (random() - 0.5) * 0.1, end])
    }
    const middleEnds = middleCuts.map((c) => c[2])
    const outerCuts: number[][] = []
    const samples: number[] = []
    base = random() * TWO_PI
    step = TWO_PI / outer
    for (let k = 0; k < outer; k++) {
      const i = Math.round(((base + k * step + (random() - 0.5) * 0.3 * step) / TWO_PI) * n)
      const end = (i / n) * TWO_PI // exactly on a sample of the rim
      const start = this.keepClear(end + (random() - 0.5) * 0.14, middleEnds, 0.15)
      outerCuts.push([start, (start + end) / 2 + (random() - 0.5) * 0.08, end])
      samples.push(i)
    }
    for (let k = 0; k < outer; k++) {
      const next = k + 1 < outer ? samples[k + 1] : samples[0] + n
      if (next - samples[k] < 3) return false
    }
    if (!this.ordered(coreCuts) || !this.ordered(middleCuts) || !this.ordered(outerCuts)) return false
    this.cuts = [coreCuts, middleCuts, outerCuts]
    this.outerSamples = samples
    return true
  }

  // Moves an angle at least `gap` away from each of some others.
  private keepClear(angle: number, others: number[], gap: number): number {
    for (let i = 0; i < others.length; i++) {
      const d = turnBetween(angle, others[i])
      if (Math.abs(d) < gap) angle = others[i] + (d >= 0 ? gap : -gap) + (angle - others[i] - d)
    }
    return angle
  }

  // True if the cuts of a ring follow one another round the circle, well apart.
  private ordered(cuts: number[][]): boolean {
    for (let row = 0; row < 3; row++) {
      for (let k = 0; k < cuts.length; k++) {
        const next = k + 1 < cuts.length ? cuts[k + 1][row] : cuts[0][row] + TWO_PI
        if (next - cuts[k][row] < 0.12) return false
      }
    }
    return true
  }

  private table(table: number[], angle: number): number {
    const n = table.length
    let f = (angle / TWO_PI) * n
    f = ((f % n) + n) % n
    const i = Math.floor(f)
    const k = f - i
    return table[i] * (1 - k) + table[(i + 1) % n] * k
  }

  private wave(phases: number[], angle: number): number {
    return 0.5 * Math.sin(2 * angle + phases[0]) + 0.3 * Math.sin(3 * angle + phases[1]) + 0.2 * Math.sin(5 * angle + phases[2])
  }

  // The edge between the middle ring and the edge ring.
  private middleRadius(angle: number): number {
    return Math.min(this.table(this.smoothed, angle) * (0.69 + 0.035 * this.wave(this.waveMiddle, angle)), this.table(this.outline, angle) - 9)
  }

  // The edge between the core and the middle ring.
  private coreRadius(angle: number): number {
    return Math.min(this.table(this.smoothed, angle) * (0.34 + 0.035 * this.wave(this.waveCore, angle)), this.middleRadius(angle) - 12)
  }

  // A point of a ring: `s` 0 on its inner edge, 1 on its outer edge.
  // `sample` set: the edge ring's outer edge at that rim sample, exactly.
  private point(ring: number, angle: number, s: number, sample: number = -1): Pt {
    const c = Math.cos(angle)
    const z = Math.sin(angle)
    let ix = this.p0.x
    let iz = this.p0.z
    if (ring !== CORE) {
      const r = ring === MIDDLE ? this.coreRadius(angle) : this.middleRadius(angle)
      ix = c * r
      iz = z * r
    }
    let ro: number
    if (ring === CORE) ro = this.coreRadius(angle)
    else if (ring === MIDDLE) ro = this.middleRadius(angle)
    else ro = sample >= 0 ? this.outline[sample % this.outline.length] : this.table(this.outline, angle)
    return { x: ix + (c * ro - ix) * s, z: iz + (z * ro - iz) * s }
  }

  // ---- the crack lines ----

  private buildLines(random: () => number): boolean {
    const texture = buildLineTexture()
    if (!texture) return false

    // The first crack: from where the core pieces meet, out both ways along
    // cuts and ring edges to the rim, across the wearer's way in (they come
    // from +z).
    const coreCuts = this.cuts[CORE]
    const a = this.nearestCut(coreCuts, 2, 0, -1)
    const b = this.nearestCut(coreCuts, 2, Math.PI, a)
    const halfA = this.halfCrack(a)
    const halfB = this.halfCrack(b)
    this.crackEnds = [halfA.rim, halfB.rim]
    const hint: Line[] = []
    const paths: Pt[][] = [halfA.points, halfB.points]
    hint.push({ nodes: this.trace(halfA.points, 0, 0.9, 1.8, random, true), closed: false })
    hint.push({ nodes: this.trace(halfB.points, 0, 0.9, 1.8, random, true), closed: false })
    // Two or three short branches, also along lines the floor breaks on.
    const branchA = this.arc((r) => this.coreRadius(r), halfA.coreEnd, halfA.coreEnd - halfA.coreTurn * (0.3 + 0.15 * random()))
    hint.push({ nodes: this.trace(branchA, this.length(halfA.points, halfA.coreAt), 0.7, 1.2, random, true), closed: false })
    paths.push(branchA)
    const branchB = this.arc((r) => this.middleRadius(r), halfB.middleEnd, halfB.middleEnd - halfB.middleTurn * (0.2 + 0.15 * random()))
    hint.push({ nodes: this.trace(branchB, this.length(halfB.points, halfB.middleAt), 0.7, 1.2, random, true), closed: false })
    paths.push(branchB)
    for (let k = 0; k < coreCuts.length; k++) {
      if (k === a || k === b) continue
      const cut = this.cutPoints(CORE, k)
      const part = [cut[0], cut[1], { x: cut[1].x + (cut[2].x - cut[1].x) * 0.3, z: cut[1].z + (cut[2].z - cut[1].z) * 0.3 }]
      hint.push({ nodes: this.trace(part, 0, 0.7, 1.2, random, true), closed: false })
      paths.push(part)
      break
    }
    this.hintLines = new LineMesh(hint)

    // Every line the floor breaks on. Each opens in order of how far it is
    // from the first crack, so the break spreads out from it.
    const near = (nodes: LineNode[]): LineNode[] => {
      for (let i = 0; i < nodes.length; i++) nodes[i].d = this.distanceTo(paths, nodes[i].x, nodes[i].z)
      return nodes
    }
    const inside: Line[] = []
    for (let ring = CORE; ring <= OUTER; ring++) {
      for (let k = 0; k < this.cuts[ring].length; k++) {
        inside.push({ nodes: near(this.trace(this.cutPoints(ring, k), 0, 0.9, 2.6, random, false)), closed: false })
      }
    }
    const coreEdge: Pt[] = []
    const middleEdge: Pt[] = []
    for (let i = 0; i < 120; i++) {
      const angle = (i / 120) * TWO_PI
      const rc = this.coreRadius(angle)
      const rm = this.middleRadius(angle)
      coreEdge.push({ x: Math.cos(angle) * rc, z: Math.sin(angle) * rc })
      middleEdge.push({ x: Math.cos(angle) * rm, z: Math.sin(angle) * rm })
    }
    inside.push({ nodes: near(this.trace(coreEdge, 0, 0.9, 2.6, random, false, true)), closed: true })
    inside.push({ nodes: near(this.trace(middleEdge, 0, 0.9, 2.6, random, false, true)), closed: true })
    this.crackLines = new LineMesh(inside)

    const rimEdge: Pt[] = []
    for (let i = 0; i < this.outline.length; i++) {
      const angle = (i / this.outline.length) * TWO_PI
      rimEdge.push({ x: Math.cos(angle) * this.outline[i], z: Math.sin(angle) * this.outline[i] })
    }
    // Straight from rim sample to rim sample, so it sits on the edge of the hole.
    const rimNodes: LineNode[] = rimEdge.map((p) => ({ x: p.x, z: p.z, d: this.distanceTo(paths, p.x, p.z), w: 1.2, h: 3.5 * (0.6 + 0.8 * random()) }))
    this.rimLines = new LineMesh([{ nodes: rimNodes, closed: true }])

    this.hintMaterial = this.lineMaterial(texture)
    this.crackMaterial = this.lineMaterial(texture)
    this.rimMaterial = this.lineMaterial(texture)
    this.hintObject = this.lineObject("FirstCrack", this.hintLines, this.hintMaterial)
    this.crackObject = this.lineObject("Cracks", this.crackLines, this.crackMaterial)
    this.rimObject = this.lineObject("RimCrack", this.rimLines, this.rimMaterial)
    return true
  }

  // The cut of a ring whose angle on `row` is nearest to `angle`, other than `skip`.
  private nearestCut(cuts: number[][], row: number, angle: number, skip: number): number {
    let best = -1
    let bestGap = Infinity
    for (let k = 0; k < cuts.length; k++) {
      if (k === skip) continue
      const gap = Math.abs(turnBetween(cuts[k][row], angle))
      if (gap < bestGap) {
        bestGap = gap
        best = k
      }
    }
    return best
  }

  // Half of the first crack: out from the middle along core cut `k`, round
  // the ring edges to the nearest cuts of the next rings, to the rim.
  private halfCrack(k: number) {
    const core = this.cuts[CORE][k]
    const points: Pt[] = this.cutPoints(CORE, k)
    const coreAt = points.length - 1
    const m = this.nearestCut(this.cuts[MIDDLE], 0, core[2], -1)
    const middle = this.cuts[MIDDLE][m]
    const coreTurn = turnBetween(middle[0], core[2]) >= 0 ? 1 : -1
    const toMiddle = this.arc((r) => this.coreRadius(r), core[2], middle[0])
    for (let i = 1; i < toMiddle.length; i++) points.push(toMiddle[i])
    const middleCut = this.cutPoints(MIDDLE, m)
    points.push(middleCut[1], middleCut[2])
    const middleAt = points.length - 1
    const o = this.nearestCut(this.cuts[OUTER], 0, middle[2], -1)
    const outer = this.cuts[OUTER][o]
    const middleTurn = turnBetween(outer[0], middle[2]) >= 0 ? 1 : -1
    const toOuter = this.arc((r) => this.middleRadius(r), middle[2], outer[0])
    for (let i = 1; i < toOuter.length; i++) points.push(toOuter[i])
    const outerCut = this.cutPoints(OUTER, o)
    points.push(outerCut[1], outerCut[2])
    return { points: points, coreAt: coreAt, coreEnd: core[2], coreTurn: coreTurn, middleAt: middleAt, middleEnd: middle[2], middleTurn: middleTurn, rim: outer[2] }
  }

  // The three points of a cut across a ring: inner edge, kink, outer edge.
  private cutPoints(ring: number, k: number): Pt[] {
    const c = this.cuts[ring][k]
    return [this.point(ring, c[0], 0), this.point(ring, c[1], 0.5), this.point(ring, c[2], 1, ring === OUTER ? this.outerSamples[k] : -1)]
  }

  // Points along a ring edge from one angle to another, the short way round.
  private arc(radius: (angle: number) => number, from: number, to: number): Pt[] {
    const turn = turnBetween(to, from)
    const steps = Math.max(1, Math.ceil(Math.abs(turn) / 0.05))
    const points: Pt[] = []
    for (let i = 0; i <= steps; i++) {
      const angle = from + (turn * i) / steps
      const r = radius(angle)
      points.push({ x: Math.cos(angle) * r, z: Math.sin(angle) * r })
    }
    return points
  }

  private length(points: Pt[], upTo: number): number {
    let total = 0
    for (let i = 1; i <= upTo && i < points.length; i++) {
      total += Math.sqrt((points[i].x - points[i - 1].x) ** 2 + (points[i].z - points[i - 1].z) ** 2)
    }
    return total
  }

  private distanceTo(paths: Pt[][], x: number, z: number): number {
    let best = Infinity
    for (let p = 0; p < paths.length; p++) {
      const path = paths[p]
      for (let i = 1; i < path.length; i++) best = Math.min(best, segmentDistance(x, z, path[i - 1], path[i]))
    }
    return best
  }

  // A crack line through some points, a little jagged between them.
  // `taper` thins it to nothing at its end.
  private trace(points: Pt[], startDistance: number, width: number, light: number, random: () => number, taper: boolean, closed: boolean = false): LineNode[] {
    const nodes: LineNode[] = []
    let d = startDistance
    const all = closed ? points.concat([points[0]]) : points
    nodes.push({ x: all[0].x, z: all[0].z, d: d, w: width, h: light * (0.6 + 0.8 * random()) })
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1]
      const b = all[i]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const length = Math.sqrt(dx * dx + dz * dz)
      if (length < 0.01) continue
      const steps = Math.max(1, Math.round(length / 4))
      for (let k = 1; k <= steps; k++) {
        if (closed && i === all.length - 1 && k === steps) break // the loop closes on its first node
        const f = k / steps
        const off = k === steps ? 0 : (random() - 0.5) * 0.9
        nodes.push({ x: a.x + dx * f - (dz / length) * off, z: a.z + dz * f + (dx / length) * off, d: d + length * f, w: width, h: light * (0.6 + 0.8 * random()) })
      }
      d += length
    }
    if (taper && nodes.length > 1) {
      const total = nodes[nodes.length - 1].d - startDistance
      for (let i = 0; i < nodes.length; i++) {
        const along = total > 0 ? (nodes[i].d - startDistance) / total : 1
        const k = Math.pow(Math.max(1 - along, 0), 0.6)
        nodes[i].w *= 0.3 + 0.7 * k
        nodes[i].h *= k
      }
      nodes[nodes.length - 1].w = 0
    }
    return nodes
  }

  private lineMaterial(texture: Texture): Material {
    const material = this.glowMaterial.clone()
    material.mainPass.baseTex = texture
    material.mainPass.baseColor = new vec4(0, 0, 0, 1)
    return material
  }

  private lineObject(name: string, lines: LineMesh, material: Material): SceneObject {
    const object = this.child(this.root, name)
    object.getTransform().setLocalPosition(new vec3(0, LIFT, 0))
    this.visual(object, lines.getMesh(), material, 20)
    object.enabled = false
    return object
  }

  // ---- the crack glow (Crack Glow Material) ----

  // A flat square over the hole, centred on it, carrying the crack glow
  // material. Its shader draws it 25 times, each a little higher (a tenth of
  // its width at the top), so the light seems to rise out of the cracks; a
  // unit square scaled up keeps that height in proportion. Without the
  // material, or if it fails, the thin hint line is used instead.
  private buildCrackGlow() {
    this.showHintLine = true
    if (!this.crackGlowMaterial) return
    try {
      let widest = 0
      for (let i = 0; i < this.outline.length; i++) widest = Math.max(widest, this.outline[i])
      const width = Math.max(2 * widest * Math.max(this.crackGlowSize, 1.05), 20)
      const material = this.crackGlowMaterial.clone()
      const pass = material.mainPass as any
      pass.twoSided = true
      pass.Opacity = 0

      // The hole mask: its shader hides the glow where the mask is white.
      // Black until the floor breaks, so the glow covers the whole spot.
      const n = this.outline.length
      this.holeMaskBase = new Float32Array(MASK_SIZE * MASK_SIZE)
      this.holeMaskData = new Uint8Array(MASK_SIZE * MASK_SIZE * 4)
      for (let row = 0; row < MASK_SIZE; row++) {
        for (let column = 0; column < MASK_SIZE; column++) {
          // Same layout as the square's texture coordinates: u along +x, v along +z.
          const x = ((column + 0.5) / MASK_SIZE - 0.5) * width
          const z = ((row + 0.5) / MASK_SIZE - 0.5) * width
          let angle = Math.atan2(z, x)
          if (angle < 0) angle += TWO_PI
          const f = (angle / TWO_PI) * n
          const i0 = Math.floor(f) % n
          const i1 = (i0 + 1) % n
          const rim = this.outline[i0] + (this.outline[i1] - this.outline[i0]) * (f - Math.floor(f))
          // 1 well inside the hole, 0 from just past its rim.
          this.holeMaskBase[row * MASK_SIZE + column] = smooth((rim + 0.5 - Math.sqrt(x * x + z * z)) / 3)
        }
      }
      this.holeMask = ProceduralTextureProvider.createWithFormat(MASK_SIZE, MASK_SIZE, TextureFormat.RGBA8Unorm)
      this.setHoleMask(0)
      pass.holemask = this.holeMask

      const builder = new MeshBuilder([
        { name: "position", components: 3 },
        { name: "normal", components: 3 },
        { name: "texture0", components: 2 }
      ])
      builder.topology = MeshTopology.Triangles
      builder.indexType = MeshIndexType.UInt16
      builder.appendVerticesInterleaved([-0.5, 0, -0.5, 0, 1, 0, 0, 0, 0.5, 0, -0.5, 0, 1, 0, 1, 0, 0.5, 0, 0.5, 0, 1, 0, 1, 1, -0.5, 0, 0.5, 0, 1, 0, 0, 1])
      builder.appendIndices([0, 2, 1, 0, 3, 2])
      builder.updateMesh()

      const object = this.child(this.root, "CrackGlow")
      object.getTransform().setLocalPosition(new vec3(0, LIFT, 0))
      object.getTransform().setLocalScale(new vec3(width, width, width))
      this.visual(object, builder.getMesh(), material, 21)
      object.enabled = false
      this.crackGlowObject = object
      this.crackGlowPass = pass
      this.crackGlowWidth = width
      this.showHintLine = this.keepHintLine
      this.log("crack glow ready, " + width.toFixed(0) + " cm across")
    } catch (e) {
      print("FloorBreakReveal: could not build the crack glow, using the hint line instead (" + e + ")")
      this.crackGlowObject = null
      this.crackGlowPass = null
      this.showHintLine = true
    }
  }

  // Before the break: the glow spreads over the spot, then breathes.
  private spreadCrackGlow(now: number) {
    if (!this.crackGlowObject) return
    const t = now - this.crackGlowStart
    this.crackGlowOpacity = Math.min(t / GLOW_FADE_IN, 1)
    const breathing = t > GLOW_FADE_IN ? 0.9 + 0.1 * Math.cos((t - GLOW_FADE_IN) * 2.2) : 1
    this.setCrackGlow(this.crackGlowOpacity, GLOW_REST * breathing)
  }

  // From the break: the glow flares and its light shoots up, the hole's
  // middle is masked out just before the first pieces drop, and it goes out.
  private flareCrackGlow(t: number) {
    if (!this.crackGlowObject || !this.crackGlowObject.enabled) return
    const up = smooth(t / 0.08)
    const out = smooth((t - 0.08) / (GLOW_OUT - 0.08))
    this.setCrackGlow(1 - out, (1 + (GLOW_FLARE - 1) * up) * (1 - out))
    const burst = 1 + GLOW_BURST * up * (1 - smooth((t - 0.08) / 0.6))
    const w = this.crackGlowWidth
    this.crackGlowObject.getTransform().setLocalScale(new vec3(w, w * burst, w))
    this.setHoleMask(smooth((t - 0.25) / 0.2))
    if (t >= GLOW_OUT) this.crackGlowObject.enabled = false
  }

  // Opacity drives his reveal (through his curve); brightness scales his colours.
  private setCrackGlow(opacity: number, brightness: number) {
    const pass = this.crackGlowPass
    if (!pass) return
    pass.Opacity = Math.min(Math.max(opacity, 0), 1)
    if (!this.crackGlowTint) return
    try {
      const b = Math.max(brightness, 0)
      pass.Port_Input2_N034 = new vec4(b, b, b, 1)
    } catch (e) {
      this.crackGlowTint = false
      this.log("the crack glow's brightness cannot be set, it fades by its reveal only (" + e + ")")
    }
  }

  // How much of the hole is masked out of the glow: 0 none, 1 all of it.
  private setHoleMask(level: number) {
    if (!this.holeMask) return
    const step = Math.round(Math.min(Math.max(level, 0), 1) * 16)
    if (step === this.holeMaskLevel) return
    this.holeMaskLevel = step
    const k = step / 16
    const data = this.holeMaskData
    for (let i = 0; i < this.holeMaskBase.length; i++) {
      const v = Math.round(255 * this.holeMaskBase[i] * k)
      data[i * 4] = v
      data[i * 4 + 1] = v
      data[i * 4 + 2] = v
      data[i * 4 + 3] = 255
    }
    ;(this.holeMask.control as ProceduralTextureProvider).setPixels(0, 0, MASK_SIZE, MASK_SIZE, data)
  }

  // ---- the pieces ----

  private newBuilder(): MeshBuilder {
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 },
      { name: "texture1", components: 2 }
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16
    return builder
  }

  private buildPieces(random: () => number): boolean {
    const n = this.outline.length
    for (let ring = CORE; ring <= OUTER; ring++) {
      const cuts = this.cuts[ring]
      for (let k = 0; k < cuts.length; k++) {
        const a = cuts[k]
        const b = k + 1 < cuts.length ? cuts[k + 1] : cuts[0].map((v) => v + TWO_PI)
        let sampleA = -1
        let sampleB = -1
        if (ring === OUTER) {
          sampleA = this.outerSamples[k]
          sampleB = k + 1 < cuts.length ? this.outerSamples[k + 1] : this.outerSamples[0] + n
        }
        this.addPiece(ring, a, b, sampleA, sampleB)
        if (this.rest.length / 3 > MAX_COLUMNS - 2) {
          print("FloorBreakReveal: ERROR too many vertices for the position texture, use fewer pieces")
          return false
        }
      }
    }
    this.plan(random)
    if (!this.bake()) return false
    const columns = this.rest.length / 3 + 2
    this.log(this.pieces.length + " pieces, " + (columns - 2) + " vertices, " + FRAMES + " frames" + (this.controller.hasGlass() ? ", glass at " + (CRACK_SECONDS + this.glassAt).toFixed(2) + " s" : ", open hole, no glass"))
    return true
  }

  // One piece: its top as strips from its inner edge to its outer edge
  // (three rows, so its cut sides can kink), a smaller underside, and sides.
  private addPiece(ring: number, a: number[], b: number[], sampleA: number, sampleB: number) {
    const S = [0, 0.5, 1]
    let columns: number
    if (ring === OUTER) {
      columns = sampleB - sampleA // one strip per rim sample: the edge follows the rim exactly
    } else {
      const span = (b[0] - a[0] + b[1] - a[1] + b[2] - a[2]) / 3
      columns = Math.max(ring === CORE ? 4 : 3, Math.round(span / (ring === CORE ? 0.21 : 0.13)))
    }
    const grid: Pt[][] = []
    for (let row = 0; row < 3; row++) {
      const line: Pt[] = []
      for (let j = 0; j <= columns; j++) {
        const angle = a[row] + (j / columns) * (b[row] - a[row])
        line.push(this.point(ring, angle, S[row], ring === OUTER && row === 2 ? sampleA + j : -1))
      }
      grid.push(line)
    }
    let sx = 0
    let sz = 0
    let count = 0
    for (let row = 0; row < 3; row++) {
      for (let j = 0; j <= columns; j++) {
        if (ring === CORE && row === 0 && j > 0) continue
        sx += grid[row][j].x
        sz += grid[row][j].z
        count++
      }
    }
    const cx = sx / count
    const cz = sz / count
    const piece = { ring: ring, first: this.rest.length / 3, px: cx, py: -this.slab / 2, pz: cz } as Piece
    this.builder = this.newBuilder()
    this.built = 0
    this.indices = []
    const inset = (p: Pt): Pt => ({ x: cx + (p.x - cx) * UNDER, z: cz + (p.z - cz) * UNDER })

    // Top: shows the floor's picture.
    const top: number[][] = []
    for (let row = 0; row < 3; row++) {
      const line: number[] = []
      for (let j = 0; j <= columns; j++) {
        if (ring === CORE && row === 0 && j > 0) line.push(line[0])
        else line.push(this.vertex(grid[row][j].x, 0, grid[row][j].z, 2, true))
      }
      top.push(line)
    }
    this.quads(top)

    // Underside: coarser, and smaller, so the sides lean in.
    const picks: number[] = []
    for (let j = 0; j < columns; j += 3) picks.push(j)
    picks.push(columns)
    const lowPts: Pt[][] = []
    const under: number[][] = []
    for (let row = 0; row < 3; row++) {
      const points: Pt[] = []
      const line: number[] = []
      for (let q = 0; q < picks.length; q++) {
        const p = inset(grid[row][picks[q]])
        points.push(p)
        if (ring === CORE && row === 0 && q > 0) line.push(line[0])
        else line.push(this.vertex(p.x, -this.slab, p.z, 0.3, false))
      }
      lowPts.push(points)
      under.push(line)
    }
    this.quads(under)

    // Sides: lighter along their top edge.
    const along = (k: number) => k / columns
    const topT: number[] = []
    for (let j = 0; j <= columns; j++) topT.push(along(j))
    const lowT = picks.map(along)
    if (ring !== CORE) this.side(grid[0], topT, lowPts[0], lowT, cx, cz)
    this.side(grid[2], topT, lowPts[2], lowT, cx, cz)
    const last = picks.length - 1
    this.side([grid[0][0], grid[1][0], grid[2][0]], S, [lowPts[0][0], lowPts[1][0], lowPts[2][0]], S, cx, cz)
    this.side([grid[0][columns], grid[1][columns], grid[2][columns]], S, [lowPts[0][last], lowPts[1][last], lowPts[2][last]], S, cx, cz)

    piece.end = this.rest.length / 3
    this.builder.appendIndices(this.indices)
    this.builders.push(this.builder)
    this.pieces.push(piece)
  }

  // A side of a piece, between a line of its top edge and the matching line
  // of its underside, which may have fewer points.
  private side(upper: Pt[], upperT: number[], lower: Pt[], lowerT: number[], cx: number, cz: number) {
    const shade = (points: Pt[], i: number): number => {
      const a = points[Math.max(i - 1, 0)]
      const b = points[Math.min(i + 1, points.length - 1)]
      let nx = b.z - a.z
      let nz = -(b.x - a.x)
      const length = Math.sqrt(nx * nx + nz * nz)
      if (length < 0.0001) return 0.5
      nx /= length
      nz /= length
      if (nx * (points[i].x - cx) + nz * (points[i].z - cz) < 0) {
        nx = -nx
        nz = -nz
      }
      return 0.5 + 0.18 * (nx * 0.6 + nz * 0.8) // each face its own tone
    }
    const up: number[] = []
    for (let i = 0; i < upper.length; i++) up.push(this.vertex(upper[i].x, 0, upper[i].z, shade(upper, i) + 0.16, false))
    const down: number[] = []
    for (let i = 0; i < lower.length; i++) down.push(this.vertex(lower[i].x, -this.slab, lower[i].z, shade(lower, i) - 0.1, false))
    // Zip the two lines together, always stepping along the one that is behind.
    let i = 0
    let j = 0
    while (i < up.length - 1 || j < down.length - 1) {
      if (j >= down.length - 1 || (i < up.length - 1 && upperT[i + 1] <= lowerT[j + 1])) {
        this.triangle(up[i], up[i + 1], down[j])
        i++
      } else {
        this.triangle(up[i], down[j + 1], down[j])
        j++
      }
    }
  }

  private quads(grid: number[][]) {
    for (let row = 0; row + 1 < grid.length; row++) {
      for (let j = 0; j + 1 < grid[row].length; j++) {
        const a = grid[row][j]
        const b = grid[row][j + 1]
        const c = grid[row + 1][j + 1]
        const d = grid[row + 1][j]
        this.triangle(a, b, c)
        this.triangle(a, c, d)
      }
    }
  }

  private triangle(a: number, b: number, c: number) {
    if (a === b || b === c || a === c) return
    this.indices.push(a, b, c)
  }

  // One vertex of the piece being built. Every vertex of every piece has its
  // own column in the position texture. Its shade is 2 on a top, which shows
  // the floor's picture. Returns its index in the piece's mesh.
  private vertex(x: number, y: number, z: number, shade: number, top: boolean): number {
    const column = this.rest.length / 3
    const index = this.built++
    this.rest.push(x, y, z)
    this.shades.push(shade)
    this.builder.appendVerticesInterleaved([x, y, z, 0, 1, 0, 0.5, 0.5, column, shade])
    if (top) this.tops.push({ piece: this.pieces.length, index: index, column: column, x: x, y: y, z: z })
    return index
  }

  // How each piece moves: when it lets go, how it jolts, tips and tumbles.
  // The middle goes first and the pieces nearest the first crack go first
  // in each ring.
  private plan(random: () => number) {
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i]
      const out = Math.sqrt(p.px * p.px + p.pz * p.pz)
      if (out > 1) {
        p.ux = p.px / out
        p.uz = p.pz / out
      } else {
        const a = random() * TWO_PI
        p.ux = Math.cos(a)
        p.uz = Math.sin(a)
      }
      const tx = -p.uz // along the rim, so a turn about it tips the inner side down
      const tz = p.ux
      const angle = Math.atan2(p.pz, p.px)
      const fromCrack = Math.min(Math.abs(turnBetween(angle, this.crackEnds[0])), Math.abs(turnBetween(angle, this.crackEnds[1])))
      const order = Math.min(fromCrack / (Math.PI / 2), 1) * 0.65 + random() * 0.35

      p.lift = 1 + 1.5 * random()
      p.tilt = ((2 + 2 * random()) * Math.PI) / 180
      const tiltTurn = random() * TWO_PI
      p.tiltAxis = [Math.cos(tiltTurn), 0, Math.sin(tiltTurn)]
      p.sag = 0
      p.sag = -SAG - this.highest(p, { q: qAxis(p.tiltAxis, p.tilt * 0.5), x: p.px, y: p.py, z: p.pz })
      p.hinge = 0
      p.hingeAngle = 0
      p.hingeAxis = [tx, 0, tz]
      p.hx = 0
      p.hy = 0
      p.hz = 0

      if (p.ring === CORE) {
        p.release = 0.1 + 0.1 * order
        const spinTurn = random() * TWO_PI
        p.spinAxis = [Math.cos(spinTurn), 0, Math.sin(spinTurn)]
        p.spin = 2 + 2.5 * random()
        p.spinRamp = 0.25
        const driftTurn = random() * TWO_PI
        const drift = 2 + 4 * random()
        p.driftX = Math.cos(driftTurn) * drift
        p.driftZ = Math.sin(driftTurn) * drift
      } else if (p.ring === MIDDLE) {
        p.release = 0.2 + 0.2 * order
        const lean = (random() - 0.5) * 0.9
        p.spinAxis = [tx * Math.cos(lean) + p.ux * Math.sin(lean), 0, tz * Math.cos(lean) + p.uz * Math.sin(lean)]
        p.spin = 2.5 + 2.5 * random()
        p.spinRamp = 0.2
        const inward = 2 + 5 * random()
        const sideways = (random() - 0.5) * 8
        p.driftX = -p.ux * inward + tx * sideways
        p.driftZ = -p.uz * inward + tz * sideways
      } else {
        // Tips over the rim, on a hinge along the outer edge of its underside.
        p.release = 0.35 + 0.3 * order
        p.hinge = 0.26 + 0.08 * random()
        p.hingeAngle = ((25 + 25 * random()) * Math.PI) / 180
        let reach = -Infinity
        for (let c = p.first; c < p.end; c++) {
          if (this.rest[c * 3 + 1] > -this.slab + 0.01) continue
          reach = Math.max(reach, this.rest[c * 3] * p.ux + this.rest[c * 3 + 2] * p.uz)
        }
        p.hx = p.ux * reach
        p.hy = -this.slab
        p.hz = p.uz * reach
        p.spinAxis = [p.ux, 0, p.uz]
        p.spin = (random() < 0.5 ? -1 : 1) * (0.5 + random())
        p.spinRamp = 0.3
        const inward = 1 + 4 * random()
        const sideways = (random() - 0.5) * 6
        p.driftX = -p.ux * inward + tx * sideways
        p.driftZ = -p.uz * inward + tz * sideways
      }
    }
  }

  // Where a piece is at bake time t.
  private pose(p: Piece, t: number): Pose {
    if (t <= p.release) return this.joltPose(p, t)
    const start = this.joltPose(p, p.release)
    if (p.ring !== OUTER) {
      const tau = t - p.release
      return {
        q: qMul(qAxis(p.spinAxis, ramped(p.spin, p.spinRamp, tau)), start.q),
        x: start.x + p.driftX * tau,
        y: start.y - 0.5 * GRAVITY * tau * tau,
        z: start.z + p.driftZ * tau
      }
    }
    const onHinge = t - p.release
    if (onHinge <= p.hinge) {
      const k = onHinge / p.hinge
      return this.hinged(p, start, p.hingeAngle * k * k) // faster and faster
    }
    // Torn off: it keeps turning as fast as it was, and falls.
    const end = this.hinged(p, start, p.hingeAngle)
    const w = (2 * p.hingeAngle) / p.hinge
    const ax = p.hingeAxis
    const rx = end.x - p.hx
    const ry = end.y - p.hy
    const rz = end.z - p.hz
    const vx = w * (ax[1] * rz - ax[2] * ry)
    const vy = w * (ax[2] * rx - ax[0] * rz)
    const vz = w * (ax[0] * ry - ax[1] * rx)
    const tau = onHinge - p.hinge
    return {
      q: qMul(qAxis(p.spinAxis, ramped(p.spin, p.spinRamp, tau)), qMul(qAxis(ax, w * tau), end.q)),
      x: end.x + (vx + p.driftX) * tau,
      y: end.y + vy * tau - 0.5 * GRAVITY * tau * tau,
      z: end.z + (vz + p.driftZ) * tau
    }
  }

  // The jolt: up and askew, then settled back a little sunk.
  private joltPose(p: Piece, t: number): Pose {
    let angle: number
    let lift: number
    if (t < JOLT_UP) {
      const k = Math.sin(((Math.PI / 2) * Math.max(t, 0)) / JOLT_UP)
      angle = p.tilt * k
      lift = p.lift * k
    } else {
      const k = smooth((t - JOLT_UP) / JOLT_SETTLE)
      angle = p.tilt * (1 - 0.5 * k)
      lift = p.lift + (p.sag - p.lift) * k
    }
    return { q: qAxis(p.tiltAxis, angle), x: p.px, y: p.py + lift, z: p.pz }
  }

  private hinged(p: Piece, start: Pose, angle: number): Pose {
    const q = qAxis(p.hingeAxis, angle)
    const r = qRot(q, start.x - p.hx, start.y - p.hy, start.z - p.hz)
    return { q: qMul(q, start.q), x: p.hx + r[0], y: p.hy + r[1], z: p.hz + r[2] }
  }

  // The height of a piece's highest vertex in a pose.
  private highest(p: Piece, pose: Pose): number {
    let top = -Infinity
    for (let c = p.first; c < p.end; c++) {
      const v = qRot(pose.q, this.rest[c * 3] - p.px, this.rest[c * 3 + 1] - p.py, this.rest[c * 3 + 2] - p.pz)
      top = Math.max(top, pose.y + v[1])
    }
    return top
  }

  // Works out where every vertex is on every frame, packs that into the
  // position texture, and makes the meshes and their materials.
  private bake(): boolean {
    const moving = this.rest.length / 3
    const columns = moving + 2
    const where = new Float32Array(moving * FRAMES * 3)
    const low = [Infinity, Infinity, Infinity]
    const high = [-Infinity, -Infinity, -Infinity]
    const highestAt = new Float32Array(FRAMES).fill(-Infinity)
    this.brightness = new Float32Array(this.pieces.length * FRAMES)
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i]
      // Once it lets go it never rises above where it was then.
      const ceiling = this.highest(p, this.pose(p, p.release))
      for (let f = 0; f < FRAMES; f++) {
        const t = f / FPS
        const pose = this.pose(p, t)
        let top = -Infinity
        for (let c = p.first; c < p.end; c++) {
          const v = qRot(pose.q, this.rest[c * 3] - p.px, this.rest[c * 3 + 1] - p.py, this.rest[c * 3 + 2] - p.pz)
          const o = (c * FRAMES + f) * 3
          where[o] = pose.x + v[0]
          where[o + 1] = pose.y + v[1]
          where[o + 2] = pose.z + v[2]
          top = Math.max(top, where[o + 1])
        }
        const sink = t > p.release && top > ceiling ? top - ceiling : 0
        let moved = 0
        let tops = 0
        for (let c = p.first; c < p.end; c++) {
          const o = (c * FRAMES + f) * 3
          where[o + 1] -= sink
          for (let axis = 0; axis < 3; axis++) {
            if (where[o + axis] < low[axis]) low[axis] = where[o + axis]
            if (where[o + axis] > high[axis]) high[axis] = where[o + axis]
          }
          if (this.shades[c] > 1.5) {
            const dx = where[o] - this.rest[c * 3]
            const dy = where[o + 1] - this.rest[c * 3 + 1]
            const dz = where[o + 2] - this.rest[c * 3 + 2]
            moved += Math.sqrt(dx * dx + dy * dy + dz * dz)
            tops++
          }
        }
        highestAt[f] = Math.max(highestAt[f], top - sink)
        // SPECS adds its picture to the real floor. A piece still in its place
        // stays dark, so the floor there looks as it is; it shows its picture
        // of the floor as it moves away.
        this.brightness[i * FRAMES + f] = smooth((moved / Math.max(tops, 1) - 0.4) / 6)
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      low[axis] -= 1
      high[axis] += 1
    }
    // The glass comes once every piece is below it for good.
    let lastAbove = -1
    for (let f = 0; f < FRAMES; f++) if (highestAt[f] > GLASS_CLEAR) lastAbove = f
    this.glassAt = Math.min((lastAbove + 1) / FPS + 0.05, BAKE_SECONDS)

    // Sixteen bits for each of x, y and z, as two bytes: frame f's row holds
    // x's two and y's high one, row FRAMES + f holds y's low one and z's two.
    const rows = FRAMES * 2
    const data = new Uint8Array(columns * rows * 4)
    const put = (column: number, f: number, x: number, y: number, z: number) => {
      const a = (f * columns + column) * 4
      const b = ((FRAMES + f) * columns + column) * 4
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
    for (let f = 0; f < FRAMES; f++) {
      for (let c = 0; c < moving; c++) {
        const o = (c * FRAMES + f) * 3
        put(c, f, packed(where[o], 0), packed(where[o + 1], 1), packed(where[o + 2], 2))
      }
      put(moving, f, 0, 0, 0)
      put(moving + 1, f, 65535, 65535, 65535)
    }
    const positions = ProceduralTextureProvider.createWithFormat(columns, rows, TextureFormat.RGBA8Unorm)
    ;(positions.control as ProceduralTextureProvider).setPixels(0, 0, columns, rows, data)

    this.piecesObject = this.child(this.root, "Pieces")
    for (let i = 0; i < this.builders.length; i++) {
      // One sliver of a triangle from corner to corner of the box the pieces
      // move in, too thin to see. It keeps the piece from being culled once
      // it is far from where it started.
      const builder = this.builders[i]
      const first = builder.getVerticesCount()
      builder.appendVerticesInterleaved([low[0], low[1], low[2], 0, 1, 0, 0.5, 0.5, moving, 0])
      builder.appendVerticesInterleaved([high[0], high[1], high[2], 0, 1, 0, 0.5, 0.5, moving + 1, 0])
      builder.appendIndices([first, first + 1, first + 1])
      builder.updateMesh()

      let material: Material
      try {
        material = this.breakMaterial.clone()
      } catch (e) {
        print("FloorBreakReveal: ERROR could not use breakMaterial (" + e + ")")
        return false
      }
      const pass = material.mainPass as any
      pass.positionMap = positions
      pass.frame = 0
      pass.frameCount = FRAMES
      pass.columnCount = columns
      pass.boundsMin = new vec3(low[0], low[1], low[2])
      pass.boundsSize = new vec3(high[0] - low[0], high[1] - low[1], high[2] - low[2])
      pass.baseTex = positions // replaced by the floor's picture when it breaks
      pass.picture = 0
      pass.twoSided = true
      this.materials.push(material)
      this.visual(this.child(this.piecesObject, "Piece" + i), builder.getMesh(), material, 0)
    }
    this.glow = 0
    this.showFrame(0)
    this.piecesObject.enabled = false
    return true
  }

  // Puts every piece where it is on a frame (fractions blend two frames),
  // at its own brightness. The picture on their tops is lifted by pictureGain.
  private showFrame(frame: number) {
    const f0 = Math.min(Math.floor(frame), FRAMES - 1)
    const f1 = Math.min(f0 + 1, FRAMES - 1)
    const k = frame - f0
    for (let i = 0; i < this.materials.length; i++) {
      const own = this.brightness[i * FRAMES + f0] * (1 - k) + this.brightness[i * FRAMES + f1] * k
      const b = Math.min(Math.max(own * this.glow, 0), 1)
      const pass = this.materials[i].mainPass as any
      pass.frame = frame
      pass.baseColor = new vec4(SANDY.x * b, SANDY.y * b, SANDY.z * b, Math.max(this.pictureGain, 0) * b)
    }
  }

  // ---- helpers ----

  private child(parent: SceneObject, name: string): SceneObject {
    const object = global.scene.createSceneObject(name)
    object.setParent(parent)
    object.layer = this.getSceneObject().layer
    return object
  }

  private visual(object: SceneObject, mesh: RenderMesh, material: Material, order: number): RenderMeshVisual {
    const visual = object.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = mesh
    visual.mainMaterial = material
    visual.setRenderOrder(order)
    return visual
  }

  private voice(name: string): AudioComponent | null {
    try {
      const object = this.child(this.root, name)
      return object.createComponent("Component.AudioComponent") as AudioComponent
    } catch (e) {
      return null
    }
  }

  private play(voice: AudioComponent | null, track: AudioTrackAsset, volume: number) {
    if (!voice || !track) return
    try {
      voice.audioTrack = track
      voice.volume = volume
      voice.play(1)
    } catch (e) {
      this.log("could not play a sound (" + e + ")")
    }
  }

  // SPECS shows black as nothing, so dimmer simply means darker.
  private setColor(material: Material, brightness: number) {
    const b = Math.max(0, brightness)
    material.mainPass.baseColor = new vec4(Math.min(1, LIGHT.x * b), Math.min(1, LIGHT.y * b), Math.min(1, LIGHT.z * b), 1)
  }

  private log(message: string) {
    if (this.debug) print("FloorBreakReveal: " + message)
  }
}
