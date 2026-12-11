// The apple that is always in the way (after Magritte: everything we see
// hides something else we want to see).
//
// A big green apple hangs in the middle of the wearer's view, on an invisible
// elastic fixed to a point straight ahead of the eyes. Whatever the wearer
// does to it, it comes back:
//
//  - Push or hit it with a hand or a finger: it is knocked away with the
//    hand's speed. The hand grips its skin, so a brushing or off-centre hit
//    spins it like a ball.
//  - Pinch it to grab it, then pull it anywhere. Turn the wrist and the
//    apple turns with it. Let go and it flies back, keeping the speed and
//    the spin the hand gave it.
//  - Turn the head: it follows and blocks the view again.
//  - In the Lens Studio Preview the mouse stands in for a hand: press on the
//    apple and drag to pull it, let go to throw it. A click anywhere else
//    gives it a shove to the side.
//
// With "Start At Spot" on, the apple does not start in the way. It waits,
// turning slowly, above a glowing ring on the floor some steps away from where
// the Lens started. When the wearer walks up to the ring the apple flies to
// their face and stays in the way from then on.
//
// There is no physics engine here, only a damped spring and hand contacts
// worked out by hand, so it behaves the same on every frame rate.
//
// Put this script on the root of the prefab and give it the object that holds
// the apple mesh. That object is moved in world space every frame, so keep it
// a direct child of the root, with the root at the origin.
//
// Units are centimetres.

import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"

type HandSide = "left" | "right"
const SIDES: HandSide[] = ["left", "right"]
/** Longest step the spring is advanced in one go, in seconds. A slow frame is split up. */
const MAX_STEP = 1 / 60
/** Width of the apple model as it was made, in cm. */
const MODEL_SIZE = 30
/** Parts of the hand that can touch the apple, with their radius in cm. */
const PALM_RADIUS = 4.5
const FINGER_RADIUS = 1.2
/** Fastest the apple is ever sent off, in cm/s, so a tracking glitch cannot fire it across the room. */
const MAX_SPEED = 380
/** Seconds a hand cannot knock the apple after letting go of it. */
const RELEASE_GRACE = 0.2
/** A solid ball turns 2.5 times more easily than a point at its skin would suggest (1 / (2/5)). */
const INERTIA = 2.5
/** Fastest spin, in radians per second. */
const MAX_SPIN = 14
/** How hard a tipped apple is pulled back stem-up. */
const RIGHTING = 22
/** Fastest a hand is believed to move, in cm/s. Anything above is a tracking jump. */
const MAX_HAND_SPEED = 350
/** Fastest a wrist is believed to turn, in radians per second. */
const MAX_WRIST_SPIN = 12
/** Faces followed at once; the apple goes to the one nearest the middle of the view. */
const MAX_FACES = 3
/** Faces nearer or further than this, in cm, are ignored. */
const FACE_NEAR = 60
const FACE_FAR = 600
/** Seconds the apple waits on a lost face before it returns to the wearer. */
const FACE_HOLD = 0.8

type Contact = { pos: vec3; radius: number }
type HandState = {
  /** Contact points this frame and the frame before, in the same order. */
  points: Contact[]
  before: vec3[]
  pinching: boolean
  wasPinching: boolean
  pinchPoint: vec3 | null
  /** Smoothed speed of the pinch point, for a throw. */
  pinchVel: vec3
  lastPinchPoint: vec3 | null
  grace: number
  touching: boolean
  /** Smoothed speed of each contact point, in the order of `points`. */
  pointVel: vec3[]
  /** Wrist rotation this frame and last, and its smoothed turning speed (axis times radians per second). */
  wristRot: quat | null
  lastWristRot: quat | null
  wristStep: quat | null
  wristSpin: vec3
}

@component
export class AppleInTheWay extends BaseScriptComponent {
  @input
  @hint("The object that holds the apple mesh. It is moved every frame.")
  apple: SceneObject

  @input
  @allowUndefined
  @hint("Main camera. Found at runtime when empty.")
  camera: SceneObject

  @input
  @hint("Width of the apple, in cm")
  size: number = 24

  @input
  @hint("How far ahead of the eyes the apple hangs, in cm")
  distance: number = 85

  @input
  @hint("How hard the apple is pulled back to the middle of the view. Higher is faster.")
  stiffness: number = 38

  @input
  @hint("0 = swings for ever, 1 = comes back without overshoot. About 0.3 gives a few bounces.")
  bounce: number = 0.45

  @input
  @hint("How lively a hit is: 0 = the apple just moves with the hand, 1 = it leaves at twice the hand's speed")
  hitBounce: number = 0.25

  @input
  @hint("How much of the hand's speed the apple keeps when it is let go")
  throwGain: number = 1.0

  @input
  @hint("How much grip a hand has on the skin of the apple: 0 = it never spins, 1 = a brushing hand drags it right round")
  spin: number = 0.85

  @input
  @hint("A pinch this close to the skin of the apple still grabs it, in cm")
  grabMargin: number = 5

  @input
  @hint("The apple never comes closer to the eyes than this, in cm")
  minDistance: number = 35

  @input
  @hint("ON: the apple waits above a ring on the floor until the wearer walks to it. OFF: it is in the way from the start.")
  startAtSpot: boolean = true

  @input
  @hint("The spot: cm ahead of where the wearer stood when the Lens started. Negative puts it behind them, away from the other areas.")
  spotAhead: number = -350

  @input
  @hint("The spot: cm to the right of the wearer (negative = left)")
  spotSide: number = 0

  @input
  @hint("How high above the floor the apple waits, in cm")
  spotHeight: number = 110

  @input
  @hint("The wearer has reached the spot when this close to it, in cm along the floor")
  triggerRadius: number = 140

  @input
  @hint("Radius of the ring on the floor, in cm")
  ringRadius: number = 35

  @input
  @hint("Assumed height of the eyes above the floor, in cm")
  eyeHeight: number = 160

  @input
  @hint("Experimental: once triggered, the apple hangs in front of another person's face whenever the glasses see one")
  coverFaces: boolean = true

  @input
  @hint("How far in front of that person's face the apple hangs, in cm")
  faceGap: number = 22

  @input
  @hint("Print a line when a hand hits, grabs or lets go of the apple")
  debug: boolean = false

  private pos: vec3 = vec3.zero()
  private vel: vec3 = vec3.zero()
  private rot: quat = quat.quatIdentity()
  /** Spin as an axis times radians per second. */
  private angVel: vec3 = vec3.zero()
  private started = false
  private hands: HandInputData | null = null
  private state: { [side: string]: HandState } = {}
  private heldBy: HandSide | null = null
  private grabOffset: vec3 = vec3.zero()
  private baseScale: vec3 | null = null
  private waiting = false
  private mouseHeld = false
  private mouseDepth = 0
  private mouseTarget: vec3 = vec3.zero()
  private mouseVel: vec3 = vec3.zero()
  private lastGrip: vec3 | null = null
  private spot: vec3 = vec3.zero()
  private ring: SceneObject | null = null
  private clock = 0
  private faceFinders: { obj: SceneObject; tracked: boolean }[] = []
  /** Where the apple hangs while it covers somebody's face; null when nobody is in view. */
  private faceTarget: vec3 | null = null
  private faceLostFor = 0

  onAwake() {
    if (!this.camera) {
      this.camera = this.findCamera()
    }
    for (const side of SIDES) {
      this.state[side] = {
        points: [],
        before: [],
        pinching: false,
        wasPinching: false,
        pinchPoint: null,
        pinchVel: vec3.zero(),
        lastPinchPoint: null,
        grace: 0,
        touching: false,
        pointVel: [],
        wristRot: null,
        lastWristRot: null,
        wristStep: null,
        wristSpin: vec3.zero()
      }
    }
    // Interaction Kit is only ready from OnStart.
    this.createEvent("OnStartEvent").bind(() => {
      try {
        this.hands = HandInputData.getInstance()
      } catch (e) {
        print("AppleInTheWay: no hand tracking, " + e)
      }
      if (this.coverFaces) {
        this.buildFaceFinders()
      }
    })
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("TouchStartEvent").bind((e) => this.mouseDown(e.getTouchPosition()))
    this.createEvent("TouchMoveEvent").bind((e) => this.mouseMove(e.getTouchPosition()))
    this.createEvent("TouchEndEvent").bind(() => this.mouseUp())
  }

  private get radius(): number {
    return this.size * 0.5
  }

  /** Where the apple wants to be: straight ahead of the eyes. */
  private restPoint(): vec3 {
    const t = this.camera.getTransform()
    // A camera looks down its own -Z, which is `back`.
    if (this.faceTarget) {
      return this.faceTarget
    }
    // A little below the line of sight, so the sprig of leaves above the apple stays in view too.
    return t.getWorldPosition().add(t.back.uniformScale(this.distance)).sub(t.up.uniformScale(this.size * 0.2))
  }

  /** Hidden until a stop of the walk calls waitAt (the dove leads the wearer here). */
  @input
  @hint("ON: the apple is hidden until the dove's walk brings the wearer to it (waitAt). Overrides Start At Spot.")
  waitForStop: boolean = false

  private gone = false

  /** The walk's stop: the apple waits above a ring on this floor spot until the wearer walks up. */
  waitAt(floorSpot: vec3) {
    if (!this.apple) return
    this.gone = false
    this.apple.enabled = true
    this.spot = floorSpot
    this.pos = this.spot.add(vec3.up().uniformScale(this.spotHeight))
    this.vel = vec3.zero()
    this.waiting = true
    if (!this.ring) this.buildRing()
    if (this.ring) {
      this.ring.enabled = true
      this.ring.getTransform().setWorldPosition(this.spot.add(new vec3(0, 0.5, 0)))
    }
  }

  /** True once the wearer has reached the apple and it flew to them. */
  isTriggered(): boolean {
    return this.started && !this.waiting && !this.gone
  }

  /** The walk moves on: the apple goes away. */
  goAway() {
    this.gone = true
    if (this.apple) this.apple.enabled = false
    if (this.ring) this.ring.enabled = false
  }

  private onUpdate() {
    if (!this.apple || !this.camera || this.gone) {
      return
    }
    const at = this.apple.getTransform()
    if (!this.started) {
      this.pos = this.restPoint()
      this.rot = this.uprightRotation()
      this.baseScale = at.getLocalScale()
      this.started = true
      if (this.waitForStop) {
        if (!this.waiting) {
          // Not called yet: stay hidden until the walk's stop.
          this.gone = true
          this.apple.enabled = false
          return
        }
      } else if (this.startAtSpot) {
        this.placeSpot()
      }
    }
    at.setLocalScale(this.baseScale.uniformScale(this.size / MODEL_SIZE))
    const dt = Math.min(getDeltaTime(), 0.1)
    if (dt <= 0) {
      return
    }
    if (this.waiting) {
      this.waitAtSpot(dt)
      at.setWorldPosition(this.pos)
      at.setWorldRotation(this.rot)
      return
    }
    this.readHands(dt)
    this.updateGrab(dt)
    this.findFace(dt)
    if (this.mouseHeld) {
      this.followMouse(dt)
    } else if (this.heldBy) {
      this.followHand(dt)
    } else {
      this.collideWithHands()
      this.springBack(dt)
      this.keepOffTheFace()
    }
    this.updateSpin(dt)

    at.setWorldPosition(this.pos)
    at.setWorldRotation(this.rot)
  }

  // ---------------------------------------------------------------- other people's faces (experimental)

  /**
   * Face trackers live under the camera, one per face the glasses may follow.
   * Each is an empty object that the engine moves onto a face it sees.
   */
  private buildFaceFinders() {
    for (let i = 0; i < MAX_FACES; i++) {
      try {
        const obj = global.scene.createSceneObject("AppleFaceFinder" + i)
        obj.setParent(this.camera)
        const head = obj.createComponent("Component.Head") as Head
        head.faceIndex = i
        head.setAttachmentPointType(AttachmentPointType.HeadCenter)
        const finder = { obj: obj, tracked: false }
        head.trackingStatus.onStarted.add(() => {
          finder.tracked = true
          if (this.debug) {
            print("AppleInTheWay: face " + i + " found")
          }
        })
        head.trackingStatus.onStopped.add(() => {
          finder.tracked = false
          if (this.debug) {
            print("AppleInTheWay: face " + i + " lost")
          }
        })
        this.faceFinders.push(finder)
      } catch (e) {
        print("AppleInTheWay: face tracking is not available, " + e)
        return
      }
    }
  }

  /** Picks the face nearest the middle of the view and aims the apple just in front of it. */
  private findFace(dt: number) {
    if (this.faceFinders.length === 0) {
      return
    }
    const t = this.camera.getTransform()
    const eye = t.getWorldPosition()
    let best: vec3 | null = null
    let bestAim = 0.5 // a face further than 60 degrees off the line of sight is ignored
    for (const f of this.faceFinders) {
      if (!f.tracked) {
        continue
      }
      const face = f.obj.getTransform().getWorldPosition()
      const out = face.sub(eye)
      const d = out.length
      if (d < FACE_NEAR || d > FACE_FAR) {
        continue
      }
      const aim = out.uniformScale(1 / d).dot(t.back)
      if (aim > bestAim) {
        bestAim = aim
        // On the line from their face to the wearer's eyes, so it hides the face from here.
        best = face.sub(out.uniformScale(Math.min(this.faceGap, d * 0.5) / d))
      }
    }
    if (best) {
      this.faceLostFor = 0
      // Tracking jitters; the target eases instead of jumping.
      this.faceTarget = this.faceTarget ? vec3.lerp(this.faceTarget, best, Math.min(1, dt * 10)) : best
    } else if (this.faceTarget) {
      // A short blink in tracking does not send the apple home.
      this.faceLostFor += dt
      if (this.faceLostFor > FACE_HOLD) {
        this.faceTarget = null
      }
    }
  }

  // ---------------------------------------------------------------- the spot on the floor

  /** Picks the spot once, from where the wearer stands and looks when the Lens starts. */
  private placeSpot() {
    const t = this.camera.getTransform()
    const head = t.getWorldPosition()
    let ahead = new vec3(t.back.x, 0, t.back.z)
    ahead = ahead.length > 0.01 ? ahead.normalize() : new vec3(0, 0, -1)
    const right = ahead.cross(vec3.up())
    const floorY = head.y - this.eyeHeight
    this.spot = new vec3(
      head.x + ahead.x * this.spotAhead + right.x * this.spotSide,
      floorY,
      head.z + ahead.z * this.spotAhead + right.z * this.spotSide
    )
    this.pos = this.spot.add(vec3.up().uniformScale(this.spotHeight))
    this.waiting = true
    this.buildRing()
    if (this.debug) {
      print("AppleInTheWay: waiting at the spot " + this.spot)
    }
  }

  private waitAtSpot(dt: number) {
    this.clock += dt
    this.pos = this.spot.add(vec3.up().uniformScale(this.spotHeight + Math.sin(this.clock * 1.6) * 4))
    this.rot = quat.angleAxis(this.clock * 0.9, vec3.up())
    if (this.ring) {
      const pulse = 1 + Math.sin(this.clock * 2.4) * 0.08
      this.ring.getTransform().setWorldScale(new vec3(pulse, 1, pulse))
    }
    const head = this.camera.getTransform().getWorldPosition()
    const dx = head.x - this.spot.x
    const dz = head.z - this.spot.z
    if (Math.sqrt(dx * dx + dz * dz) > this.triggerRadius) {
      return
    }
    // From here the spring takes over and the apple flies to the face.
    this.waiting = false
    this.vel = vec3.zero()
    this.angVel = new vec3(0, 3, 0)
    if (this.ring) {
      this.ring.enabled = false
    }
    if (this.debug) {
      print("AppleInTheWay: the wearer reached the spot")
    }
  }

  /** A flat ring on the floor, drawn with the apple's own material so the prefab needs nothing extra. */
  private buildRing() {
    const material = this.findMaterial(this.apple)
    if (!material) {
      return
    }
    const builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16
    const steps = 48
    const inner = this.ringRadius * 0.82
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      // The UVs sit on the palest part of the apple's painted texture.
      builder.appendVerticesInterleaved([c * inner, 0, s * inner, 0, 1, 0, 0.5, 0.75])
      builder.appendVerticesInterleaved([c * this.ringRadius, 0, s * this.ringRadius, 0, 1, 0, 0.5, 0.75])
      if (i > 0) {
        const b = i * 2
        builder.appendIndices([b - 2, b - 1, b, b - 1, b + 1, b])
      }
    }
    builder.updateMesh()
    this.ring = global.scene.createSceneObject("AppleSpotRing")
    this.ring.setParent(this.getSceneObject())
    this.ring.layer = this.apple.layer
    this.ring.getTransform().setWorldPosition(this.spot.add(new vec3(0, 0.5, 0)))
    const visual = this.ring.createComponent("Component.RenderMeshVisual")
    visual.mesh = builder.getMesh()
    visual.mainMaterial = material
  }

  private findMaterial(o: SceneObject): Material | null {
    const v = o.getComponent("Component.RenderMeshVisual")
    if (v && v.mainMaterial) {
      return v.mainMaterial
    }
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const m = this.findMaterial(o.getChild(i))
      if (m) {
        return m
      }
    }
    return null
  }

  // ---------------------------------------------------------------- hands

  /** Collects this frame's contact points and pinch state for both hands. */
  private readHands(dt: number) {
    for (const side of SIDES) {
      const s = this.state[side]
      s.before = s.points.map((c) => c.pos)
      s.points = []
      s.wasPinching = s.pinching
      s.pinching = false
      s.pinchPoint = null
      s.wristStep = null
      s.grace = Math.max(0, s.grace - dt)
      let tracked = false
      if (this.hands) {
        try {
          const hand = this.hands.getHand(side)
          if (hand && hand.isTracked()) {
            this.readHand(hand, s, dt)
            tracked = true
          }
        } catch (e) {
          tracked = false
        }
      }
      if (!tracked) {
        s.points = []
        s.before = []
        s.pointVel = []
        s.pinching = false
        s.pinchPoint = null
        s.lastPinchPoint = null
        s.lastWristRot = null
        s.wristSpin = vec3.zero()
      }
    }
  }

  private readHand(hand: any, s: HandState, dt: number) {
    // Always the same points in the same order, so each keeps its own speed from frame to frame.
    const palm = hand.getPalmCenter() || hand.wrist.position
    s.points.push({ pos: palm, radius: PALM_RADIUS })
    for (const tip of [hand.indexTip, hand.middleTip, hand.ringTip, hand.pinkyTip, hand.thumbTip]) {
      s.points.push({ pos: tip.position, radius: FINGER_RADIUS })
    }
    s.points.push({ pos: hand.indexKnuckle.position, radius: FINGER_RADIUS * 1.5 })
    s.points.push({ pos: hand.pinkyKnuckle.position, radius: FINGER_RADIUS * 1.5 })

    // Hand tracking jitters, and one bad frame reads as a very fast hand. So
    // every speed is capped and smoothed over a few frames before it is used.
    const blend = Math.min(1, dt * 16)
    const fresh = s.before.length !== s.points.length || s.pointVel.length !== s.points.length
    const vels: vec3[] = []
    for (let i = 0; i < s.points.length; i++) {
      if (fresh) {
        vels.push(vec3.zero())
        continue
      }
      const raw = this.cap(s.points[i].pos.sub(s.before[i]).uniformScale(1 / dt), MAX_HAND_SPEED)
      vels.push(vec3.lerp(s.pointVel[i], raw, blend))
    }
    s.pointVel = vels

    s.pinching = hand.isPinching()
    s.pinchPoint = hand.indexTip.position.add(hand.thumbTip.position).uniformScale(0.5)
    if (s.lastPinchPoint) {
      const v = this.cap(s.pinchPoint.sub(s.lastPinchPoint).uniformScale(1 / dt), MAX_HAND_SPEED)
      s.pinchVel = vec3.lerp(s.pinchVel, v, Math.min(1, dt * 12))
    } else {
      s.pinchVel = vec3.zero()
    }
    s.lastPinchPoint = s.pinchPoint

    // How the wrist turned since the last frame, so a held apple can be twisted and spun.
    s.wristRot = hand.wrist.rotation
    if (s.lastWristRot && s.wristRot) {
      let step = s.wristRot.multiply(s.lastWristRot.invert())
      if (step.w < 0) {
        step = new quat(-step.w, -step.x, -step.y, -step.z)
      }
      const axis = new vec3(step.x, step.y, step.z)
      const sin = axis.length
      const angle = 2 * Math.atan2(sin, step.w)
      if (sin > 1e-6 && angle < 0.6) {
        s.wristStep = step
        const turn = this.cap(axis.uniformScale(angle / sin / dt), MAX_WRIST_SPIN)
        s.wristSpin = vec3.lerp(s.wristSpin, turn, Math.min(1, dt * 14))
      } else {
        // No turn, or a jump too big to be a real wrist: do not follow it.
        s.wristSpin = vec3.lerp(s.wristSpin, vec3.zero(), Math.min(1, dt * 14))
      }
    }
    s.lastWristRot = s.wristRot
  }

  /** A pinch on the apple grabs it; opening the fingers, or losing the hand, lets it go. */
  private updateGrab(dt: number) {
    if (this.heldBy) {
      const s = this.state[this.heldBy]
      if (!s.pinching || !s.pinchPoint) {
        this.vel = this.limit(s.pinchVel.uniformScale(this.throwGain))
        this.angVel = this.limitSpin(s.wristSpin)
        s.grace = RELEASE_GRACE
        if (this.debug) {
          print("AppleInTheWay: let go by the " + this.heldBy + " hand at " + this.vel.length.toFixed(0) + " cm/s")
        }
        this.heldBy = null
      }
      return
    }
    for (const side of SIDES) {
      const s = this.state[side]
      // A hand that is already pinched grabs the apple as soon as it reaches it.
      if (!s.pinching || !s.pinchPoint) {
        continue
      }
      if (s.pinchPoint.distance(this.pos) > this.radius + this.grabMargin) {
        continue
      }
      this.heldBy = side
      this.grabOffset = this.pos.sub(s.pinchPoint)
      this.vel = vec3.zero()
      if (this.debug) {
        print("AppleInTheWay: grabbed by the " + side + " hand")
      }
      return
    }
  }

  /** While held, the apple goes where the pinch goes and turns with the wrist. */
  private followHand(dt: number) {
    const s = this.state[this.heldBy]
    if (s.wristStep) {
      // Turning the wrist turns the apple about the fingers that hold it.
      this.rot = s.wristStep.multiply(this.rot)
      this.grabOffset = s.wristStep.multiplyVec3(this.grabOffset)
    }
    this.carry(s.pinchPoint, s.pinchVel, dt)
    // Let go mid-twist and it keeps turning.
    this.angVel = s.wristSpin
  }

  /** Carries the apple by the point it is held at. It stays as it is turned: no swinging, no flopping over. */
  private carry(grip: vec3, gripVel: vec3, dt: number) {
    // Catches up in a few frames: tight enough to feel held, soft enough to hide tracking jitter.
    this.pos = vec3.lerp(this.pos, grip.add(this.grabOffset), Math.min(1, dt * 22))
    this.vel = gripVel
  }

  /** Every part of a hand that overlaps the apple moves it out of the way and knocks it on. */
  private collideWithHands() {
    const dt = Math.min(Math.max(getDeltaTime(), 1e-3), 0.1)
    for (const side of SIDES) {
      const s = this.state[side]
      // A pinched hand is reaching in to grab, so it must not knock the apple away first.
      if (s.grace > 0 || s.pinching) {
        s.touching = false
        continue
      }
      // Only the part of the hand that is deepest in the apple acts on it. One
      // hand is one push, however many fingers are touching.
      let deepest = -1
      let depth = 0
      for (let i = 0; i < s.points.length; i++) {
        const c = s.points[i]
        const d = this.radius + c.radius - this.pos.distance(c.pos)
        if (d > depth) {
          depth = d
          deepest = i
        }
      }
      const touched = deepest >= 0
      if (touched) {
        const c = s.points[deepest]
        const reach = this.radius + c.radius
        const away = this.pos.sub(c.pos)
        const gap = away.length
        const n = gap > 0.01 ? away.uniformScale(1 / gap) : this.camera.getTransform().back
        // Out of the hand at once, so the hand never sits inside the apple.
        this.pos = c.pos.add(n.uniformScale(reach))
        const handVel = deepest < s.pointVel.length ? s.pointVel[deepest] : vec3.zero()
        // The hand is far heavier than the apple: the apple leaves with the hand's speed and a little more.
        const closing = this.vel.sub(handVel).dot(n)
        if (closing < 0) {
          this.vel = this.limit(this.vel.sub(n.uniformScale((1 + this.hitBounce) * closing)))
        }
        // Friction: the skin of the apple at the contact is dragged along with
        // the hand. That turns the apple and nudges it sideways, as on a real
        // ball (a solid sphere takes 2/7 of the slip as a sideways push). The
        // push is spread over a few frames so a resting hand does not jerk it.
        const r = n.uniformScale(-this.radius)
        const skinVel = this.vel.add(this.angVel.cross(r))
        const rel = handVel.sub(skinVel)
        const slip = rel.sub(n.uniformScale(rel.dot(n)))
        const grip = Math.max(0, Math.min(1, this.spin)) * Math.min(1, dt * 25)
        const push = slip.uniformScale((2 / 7) * grip)
        this.vel = this.limit(this.vel.add(push))
        this.angVel = this.limitSpin(this.angVel.add(r.cross(push).uniformScale(INERTIA / (this.radius * this.radius))))
      }
      if (this.debug && touched && !s.touching) {
        print("AppleInTheWay: hit by the " + side + " hand, now " + this.vel.length.toFixed(0) + " cm/s")
      }
      s.touching = touched
    }
  }

  // ---------------------------------------------------------------- motion

  /** Damped spring to the rest point, in small steps so a slow frame cannot blow it up. */
  private springBack(dt: number) {
    const damping = 2 * Math.max(0, Math.min(1, this.bounce)) * Math.sqrt(this.stiffness)
    let left = dt
    while (left > 1e-5) {
      const h = Math.min(left, MAX_STEP)
      left -= h
      const toRest = this.restPoint().sub(this.pos)
      const acc = toRest.uniformScale(this.stiffness).sub(this.vel.uniformScale(damping))
      this.vel = this.vel.add(acc.uniformScale(h))
      this.pos = this.pos.add(this.vel.uniformScale(h))
    }
  }

  /** The apple may swing towards the wearer, but stops short of the eyes. */
  private keepOffTheFace() {
    const eye = this.camera.getTransform().getWorldPosition()
    const out = this.pos.sub(eye)
    const d = out.length
    if (d >= this.minDistance || d < 0.01) {
      return
    }
    const dir = out.uniformScale(1 / d)
    this.pos = eye.add(dir.uniformScale(this.minDistance))
    const inward = this.vel.dot(dir)
    if (inward < 0) {
      // Bounce off the limit, losing half the speed.
      this.vel = this.vel.sub(dir.uniformScale(inward * 1.5))
    }
  }

  /**
   * Turns the apple by its spin. Free, it behaves like a ball with a weight
   * low inside it: a spin about the stem goes on for a long time, a tumble is
   * pulled back stem-up and dies out without flopping over.
   */
  private updateSpin(dt: number) {
    const held = this.heldBy !== null
    if (!held && !this.mouseHeld) {
      const stem = this.rot.multiplyVec3(vec3.up())
      // Righting pull: strongest lying on its side, nothing when upright.
      let tip = stem.cross(vec3.up())
      if (tip.length < 1e-3 && stem.y < 0) {
        tip = this.camera.getTransform().right
      }
      this.angVel = this.angVel.add(tip.uniformScale(RIGHTING * dt))
      // Air and the weight slow a tumble quickly, a spin about the upright stem hardly at all.
      const about = vec3.up().uniformScale(this.angVel.y)
      const tumble = this.angVel.sub(about)
      this.angVel = about.uniformScale(Math.exp(-dt * 0.45)).add(tumble.uniformScale(Math.exp(-dt * 5)))
      // Once it has nearly stopped spinning, it turns its leaves back to face the wearer.
      if (Math.abs(this.angVel.y) < 1.5) {
        const front = this.rot.multiplyVec3(new vec3(0, 0, 1))
        const back = this.camera.getTransform().back
        // Signed angle about the vertical from where the front points to where the wearer is.
        const off = Math.atan2(front.x * back.z - front.z * back.x, -(front.x * back.x + front.z * back.z))
        this.angVel = this.angVel.add(vec3.up().uniformScale((off * 6 - this.angVel.y * 4) * dt))
      }
      this.angVel = this.limitSpin(this.angVel)
    }
    // A hand-held apple is turned by the wrist itself, in followHand.
    if (!held) {
      const speed = this.angVel.length
      if (speed > 1e-4) {
        this.rot = quat.angleAxis(speed * dt, this.angVel.uniformScale(1 / speed)).multiply(this.rot)
      }
    }
    this.rot.normalize()
  }

  /** Stem up, leaves and painted highlight towards the wearer. */
  private uprightRotation(): quat {
    const back = this.camera.getTransform().back
    return quat.angleAxis(Math.atan2(back.x, back.z) + Math.PI, vec3.up())
  }

  private limitSpin(w: vec3): vec3 {
    const s = w.length
    return s > MAX_SPIN ? w.uniformScale(MAX_SPIN / s) : w
  }

  private cap(v: vec3, max: number): vec3 {
    const s = v.length
    return s > max ? v.uniformScale(max / s) : v
  }

  private limit(v: vec3): vec3 {
    const s = v.length
    return s > MAX_SPEED ? v.uniformScale(MAX_SPEED / s) : v
  }

  // ---------------------------------------------------------------- mouse, Preview only

  private mouseDown(touch: vec2) {
    if (!this.camera || this.waiting || this.heldBy || !global.deviceInfoSystem.isEditor()) {
      return
    }
    const cam = this.camera.getComponent("Component.Camera")
    if (!cam) {
      this.shove()
      return
    }
    const eye = this.camera.getTransform().getWorldPosition()
    this.mouseDepth = this.pos.distance(eye)
    const under = cam.screenSpaceToWorldSpace(touch, this.mouseDepth)
    if (under.distance(this.pos) > this.radius * 1.2) {
      this.shove()
      return
    }
    this.mouseHeld = true
    this.mouseTarget = under
    this.grabOffset = this.pos.sub(under)
    this.mouseVel = vec3.zero()
    this.lastGrip = null
    this.vel = vec3.zero()
    if (this.debug) {
      print("AppleInTheWay: grabbed with the mouse")
    }
  }

  private mouseMove(touch: vec2) {
    if (!this.mouseHeld) {
      return
    }
    const cam = this.camera.getComponent("Component.Camera")
    this.mouseTarget = cam.screenSpaceToWorldSpace(touch, this.mouseDepth)
  }

  private mouseUp() {
    if (!this.mouseHeld) {
      return
    }
    this.mouseHeld = false
    this.vel = this.limit(this.mouseVel.uniformScale(this.throwGain))
    if (this.debug) {
      print("AppleInTheWay: let go with the mouse at " + this.vel.length.toFixed(0) + " cm/s")
    }
  }

  private followMouse(dt: number) {
    const grip = this.mouseTarget
    if (this.lastGrip) {
      const v = this.cap(grip.sub(this.lastGrip).uniformScale(1 / dt), MAX_HAND_SPEED)
      this.mouseVel = vec3.lerp(this.mouseVel, v, Math.min(1, dt * 12))
    }
    this.lastGrip = grip
    this.carry(grip, this.mouseVel, dt)
    // Dragged by one point, it rolls a little the way it is pulled.
    const roll = vec3.up().cross(this.mouseVel).uniformScale(0.02)
    this.angVel = this.limitSpin(vec3.lerp(this.angVel, roll, Math.min(1, dt * 6)))
  }

  /** Preview only: a click knocks the apple to one side. */
  private shove() {
    if (!this.camera || this.heldBy || this.waiting) {
      return
    }
    const t = this.camera.getTransform()
    const side = Math.random() < 0.5 ? -1 : 1
    this.vel = this.vel.add(t.right.uniformScale(side * 200)).add(t.up.uniformScale(40))
    this.angVel = this.limitSpin(this.angVel.add(vec3.up().uniformScale(side * 8)).add(t.back.uniformScale(side * 2)))
  }

  /** First enabled object in the scene with a Camera (a prefab cannot point at the scene camera). */
  private findCamera(): SceneObject | null {
    const search = (o: SceneObject): SceneObject | null => {
      if (!o.enabled) {
        return null
      }
      if (o.getComponent("Component.Camera")) {
        return o
      }
      for (let i = 0; i < o.getChildrenCount(); i++) {
        const r = search(o.getChild(i))
        if (r) {
          return r
        }
      }
      return null
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const r = search(global.scene.getRootObject(i))
      if (r) {
        return r
      }
    }
    return null
  }
}
