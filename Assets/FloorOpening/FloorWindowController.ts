import {IK} from "InteractionKit.lspkg/IK"
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractorEvent} from "InteractionKit.lspkg/Core/Interactor/InteractorEvent"
import {InteractorInputType} from "InteractionKit.lspkg/Core/Interactor/Interactor"

/**
 * A hole broken through the floor (after Magritte): a jagged opening in the concrete, covered by a
 * pane of glass, with the sky underneath. The hole, its broken rim, the cracks and the pane are
 * generated here from a seeded outline, so every bound below follows that same outline.
 *
 * Sequence: the hole starts empty. When the viewer has walked up to it and looks down into it,
 * the first pigeon rises out of the sky below and lands under the glass. A plain stand beside the
 * hole holds bread: pinch at the dish to take a piece, then drop it or toss it (it keeps the hand's
 * motion). Every piece that lands on the pane brings more pigeons up to eat; pieces that miss fade.
 * In the editor: click the stand to take a piece, then click the glass to toss it there.
 * Pigeons stand upside down on the underside of the glass, keep a body's width apart, and gather
 * round each piece of food in a ring.
 *
 * All motion is computed in the local space of this SceneObject (the window root):
 * +Y is up (towards the viewer), the glass is the plane y = 0, the opening is an irregular outline on XZ.
 */

const CLIP_IDLE = "Pigeon_Rig_v2|Pigeon_Idle"
const CLIP_WALK = "Pigeon_Rig_v2|Pigeon_Walk"
const CLIP_HOP = "Pigeon_Rig_v2|Pigeon_Hop"
const CLIP_FLAP = "Pigeon_Rig_v2|Pigeon_Flap"
const ALL_CLIPS = [CLIP_IDLE, CLIP_WALK, CLIP_HOP, CLIP_FLAP]
/** Pecks needed to finish one crumb. */
const CRUMB_BITES = 24
/** Places round one piece of food. */
const SLOTS = 3
/** Stand: height of the top surface and half sizes of the top, cm. */
const STAND_TOP = 92
const STAND_HX = 18
const STAND_HZ = 15
/** Body radius and beak reach of a pigeon, in model units (multiplied by the bird's scale). */
const BODY_RADIUS = 78
const BEAK_REACH = 72
const GRAVITY = 900
/** Samples around the hole outline. */
const RIM_N = 120
/** Thickness of the broken slab edge, cm. */
const SLAB_DEPTH = 10
/** Centimetres of broken face covered by the face texture from top to bottom. */
const FACE_SPAN = 18
/** Region of the floor photo used for the concrete (kept clear of the joint in the middle of the photo). */
const UV_U0 = 0.56
const UV_DU = 0.38
const UV_V0 = 0.3
const UV_DV = 0.285
const UV_SPAN = 120

type Crumb = {
  obj: SceneObject
  pos: vec3
  vel: vec3
  state: "held" | "cursor" | "falling" | "onGlass" | "offGlass"
  hand: "left" | "right" | null
  baseScale: vec3
  bitesLeft: number
  eaters: number
  slots: (Pigeon | null)[]
  slotBase: number
  halo: SceneObject | null
  phase: number
  trail: number
  age: number
  shrink: number
}

type PigeonState = "arrive" | "idle" | "wander" | "seek" | "peck"

class Pigeon {
  holder: SceneObject
  pitchNode: SceneObject
  player: AnimationPlayer | null
  x = 0
  y = -0.6
  z = 0
  heading = 0
  // flight in from the sky below
  flyT = 0
  flyDur = 5
  startX = 0
  startY = 0
  startZ = 0
  landX = 0
  landZ = 0
  state: PigeonState = "idle"
  timer = 0
  targetX = 0
  targetZ = 0
  crumb: Crumb | null = null
  contact: SceneObject | null = null
  clip = CLIP_IDLE
  reaction = 0
  peckPhase = 0
  pitch = 0
  bitten = false
  speedScale = 1
  /** Final scale of the bird (prefab scale x age), its body radius and beak reach in cm. */
  size = 0.14
  radius = 11
  reach = 10
  slot = -1
  flapPlayed = false
  turnTo: number | null = null
  walkRate = 1
  idleRate = 1
}

@component
export class FloorWindowController extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Main camera (used to place the window on the floor in front of the viewer). Found at runtime when empty.")
  camera: SceneObject

  @input
  @hint("Pigeon prefab from the Bird Export package")
  pigeonPrefab: ObjectPrefab

  @input crumbMesh: RenderMesh
  @input crumbMaterial: Material

  @input
  @hint("Parent for the pigeons (child of this object, no transform offset)")
  pigeonsRoot: SceneObject

  @input
  @hint("Parent for the crumbs (child of this object, no transform offset)")
  crumbsRoot: SceneObject

  @ui.separator
  @input
  @hint("Depth-only material that hides everything below the floor outside the hole")
  occluderMaterial: Material

  @input glassMaterial: Material

  @input
  @hint("Floor concrete (chipped lip around the hole)")
  concreteMaterial: Material

  @input
  @hint("Freshly broken concrete (upper part of the slab edge, crack edges)")
  breakMaterial: Material

  @input
  @hint("Broken concrete in shade (lower part of the slab edge)")
  breakDarkMaterial: Material

  @input
  @hint("Inner wall of a crack, upper part: the broken-concrete material with depth function Greater")
  crackWallMaterial: Material

  @input
  @hint("Inner wall of a crack, lower part: the shaded broken-concrete material with depth function Greater")
  crackWallDarkMaterial: Material

  @input
  @hint("Dark core of the cracks")
  crackMaterial: Material

  @ui.separator
  @input
  @hint("Approximate width of the hole, in cm")
  openingSize: number = 130

  @input
  @hint("Changes the outline of the hole and the cracks")
  shapeSeed: number = 11

  @input
  @hint("Most pigeons that will ever gather at the hole")
  pigeonCount: number = 7

  @input
  @hint("How close (cm, beyond the edge of the hole) the viewer must come before the first bird arrives")
  approachDistance: number = 100

  @input
  @hint("Extra scale applied to each pigeon prefab instance (a full-grown bird)")
  pigeonScale: number = 0.14

  @input
  @hint("Share of the later arrivals that are young birds (the first bird is always an adult)")
  juvenileShare: number = 0.45

  @input
  @hint("Youngest age a young bird can have (growth slider of the pigeon: 0 = baby, 1 = adult)")
  youngestGrowth: number = 0

  @input
  @hint("Oldest age a young bird can have")
  oldestJuvenileGrowth: number = 0.55

  @ui.separator
  @input
  @hint("Where the food stand sits: degrees round the hole from straight in front of the viewer toward their right")
  standAngle: number = 28

  @input
  @hint("Clear floor between the edge of the hole and the food stand, cm")
  standGap: number = 50

  @input
  @allowUndefined
  @hint("Modelled food stand with child objects named Dish and SignCard; a plain box stand is built when empty")
  standPrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("Concrete fragments (children named Rubble_01...) scattered round the hole")
  rubblePrefab: ObjectPrefab

  @input
  @hint("Script font of the card on the food stand")
  signFont: Font

  @input signLine1: string = "Ne pas nourrir les oiseaux."
  @input signLine2: string = "Ce ne sont pas des oiseaux."

  @ui.separator
  @input
  @hint("Overall loudness of all sounds, 0 to 1")
  masterVolume: number = 0.8

  @input ambienceTrack: AudioTrackAsset
  @input cooTrack1: AudioTrackAsset
  @input cooTrack2: AudioTrackAsset
  @input cooTrack3: AudioTrackAsset
  @input flapTrack1: AudioTrackAsset
  @input flapTrack2: AudioTrackAsset
  @input landTrack: AudioTrackAsset
  @input peckTrack1: AudioTrackAsset
  @input peckTrack2: AudioTrackAsset
  @input peckTrack3: AudioTrackAsset
  @input crumbLandTrack: AudioTrackAsset
  @input pickupTrack: AudioTrackAsset

  @input
  @hint("How far in front of the viewer the window opens, in cm")
  placeDistance: number = 250

  @input
  @hint("Assumed eye height above the floor (cm) when the real floor cannot be found")
  eyeHeight: number = 150

  @input
  @hint("Place the window relative to the viewer at start. Turn off to keep the authored position.")
  autoPlace: boolean = true

  @input
  @hint("Recording aid: below 1 the Lens only advances while the preview is being captured frame by frame. Leave at 1.")
  debugTimeScale: number = 1

  @input
  @hint("Start with the floor whole: no hole, sky, glass, stand, sound or birds until reveal() is called (FloorBreakReveal does this)")
  startClosed: boolean = false

  @input
  @hint("Cover the hole with glass, its sheen and the ceiling lights mirrored in it. Off: an open hole, with no outline round it, thin cracks of sky light and a deeper sky, tuned for SPECS.")
  glass: boolean = true

  @input
  @hint("Build the bread stand beside the hole. Off: no stand and no bread.")
  foodStand: boolean = true

  private pigeons: Pigeon[] = []
  private crumbs: Crumb[] = []
  /** Outline radii per angle step: floor edge, bottom of the slab edge, outer edge of the chipped lip. */
  private rimTop: number[] = []
  private rimMid: number[] = []
  private rimBot: number[] = []
  private lipOut: number[] = []
  private minRadius = 20
  /** Recording aid (see debugTimeScale): the Lens only advances on the slow frames a preview capture causes. */
  private recording = false
  private animSpeed = 1
  private simClock = 0
  private lastWall = 0
  /** Outline samples where a crack leaves the hole. */
  private crackAt: number[] = []
  private fadeMats: Material[] = []
  private faceMat: Material | null = null
  private grooveMat: Material | null = null
  private maxRadius = 40
  /** Delays (s) until each pigeon that is on its way appears. */
  private pending: number[] = []
  private firstCalled = false
  private lookTime = 0
  /** Direction (local XZ) the birds fly in from: away from the viewer, so they are seen coming. */
  private flyFromX = 0
  private flyFromZ = -1
  private seed = 11
  private placed = false
  private placeFrames = 0
  private hitSession: HitTestSession | null = null
  private hitTime = 0
  /** Centre of the food stand on the floor (local XZ). */
  private standX = 0
  private standZ = 0
  private standTop = STAND_TOP
  private dishX = 0
  private dishZ = 3
  private realDt = 0
  private handPos: {[k: string]: vec3 | null} = {left: null, right: null}
  private handVel: {[k: string]: vec3} = {left: vec3.zero(), right: vec3.zero()}
  // sound
  private ambience: AudioComponent | null = null
  private ambienceLevel = 0.08
  private presence = 0
  private birdVoices: AudioComponent[] = []
  private peckVoices: AudioComponent[] = []
  private handVoices: AudioComponent[] = []
  private cooTimer = 5
  private lastPeckSound = 0
  private clock = 0
  // look
  private glowTex: Texture | null = null
  private quadMesh: RenderMesh | null = null
  private moteHaloMat: Material | null = null
  private moteCoreMat: Material | null = null
  private contactMat: Material | null = null
  private billboards: SceneObject[] = []
  private pulses: {obj: SceneObject; size: number; phase: number}[] = []
  private sparks: {obj: SceneObject; pos: vec3; vel: vec3; life: number; max: number; size: number}[] = []
  private ripples: {obj: SceneObject; mat: Material; age: number}[] = []
  private cloudLayer: SceneObject | null = null
  private cloudShift = 0
  // startClosed: what is hidden until reveal(), and the glass fading in after it
  private started = false
  private closed = false
  private closedObjects: SceneObject[] = []
  private hiddenGlass: SceneObject[] = []
  private glassAlpha = 1
  private glassFadeT = 1
  private glassFades: {pass: Pass; color: vec4}[] = []

  onAwake() {
    if (!this.camera) {
      this.camera = this.findCamera()
    }
    this.buildOutline()
    this.recording = this.debugTimeScale < 1
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    // Mouse or trackpad in the Preview panel: acts on the press itself, so no hold or drag is ever needed.
    this.createEvent("TouchStartEvent").bind((ev: TouchStartEvent) => this.onScreenPress(ev.getTouchPosition()))
  }

  /** First enabled object in the scene with a Camera component (a prefab cannot point at the scene camera). */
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

  // ---------------------------------------------------------------- setup

  private onStart() {
    if (this.glassMaterial) {
      this.glassMaterial = this.glassMaterial.clone()
    }
    this.buildLook()
    this.buildHoleMeshes()
    this.buildSkyDepth()
    if (this.glass) {
      this.buildGlassInteractable()
    } else {
      this.openSky()
    }
    if (this.foodStand) {
      this.buildStand()
    }
    this.buildRubble()
    this.buildAudio()

    for (const handType of ["left", "right"] as const) {
      const hand = IK.HandInputData.getHand(handType)
      hand.onPinchDown.add(() => this.pickUp(handType))
      hand.onPinchUp.add(() => this.letGo(handType))
      hand.onPinchCancel.add(() => this.letGo(handType))
    }
    if (this.startClosed) {
      this.close()
    }
    this.started = true
  }

  // ---------------------------------------------------------------- closed floor (startClosed)

  /** Hides everything under this object and silences the sky until reveal(). */
  private close() {
    this.closed = true
    for (let i = 0; i < this.sceneObject.getChildrenCount(); i++) {
      const child = this.sceneObject.getChild(i)
      if (child.enabled) {
        child.enabled = false
        this.closedObjects.push(child)
      }
    }
    if (this.ambience) {
      this.ambience.stop(false)
    }
  }

  /** Open hole: no sheen on a pane that is not there, and a deeper sky whose clouds drift a little faster. */
  private openSky() {
    for (let i = 0; i < this.sceneObject.getChildrenCount(); i++) {
      const child = this.sceneObject.getChild(i)
      if (child.name.indexOf("GlassSheen") === 0) {
        child.enabled = false
      } else if (child.name === "Sky") {
        const visual = child.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        if (visual && visual.mainMaterial) {
          visual.mainMaterial = visual.mainMaterial.clone()
          const pass = visual.mainMaterial.mainPass as any
          // FW_Sky carries the teammate's "clouds less" sky (Skyhole/SkyClouds.png). His SH_Sky lifts it
          // by 1.2 (brightness, contrast, saturation); this lift does the same for its blue and keeps the
          // clouds white, so it reads as light on SPECS.
          pass.baseColor = new vec4(1.0, 1.14, 1.26, 1)
          try {
            pass.uv2Offset = new vec2(0.012, 0.0045) // cloud drift
          } catch (e) {
            // a sky material without scrolling keeps still
          }
        }
      }
    }
  }

  /** False when the window was built as an open hole. */
  hasGlass(): boolean {
    return this.glass
  }

  private isGlass(o: SceneObject): boolean {
    return o.name.indexOf("Glass") === 0
  }

  /** True once the window is placed and has stopped looking for the real floor. */
  isReady(): boolean {
    return this.started && !(this.autoPlace && this.camera && !this.placed) && !this.hitSession
  }

  /** The hole's outline: radius (cm) per rim sample, at angle i / count * 2π from +X toward +Z, in this object's space. */
  getOutline(): number[] {
    return this.rimTop.slice()
  }

  /** Thickness of the floor slab at the edge of the hole, cm. */
  getSlabDepth(): number {
    return SLAB_DEPTH
  }

  getCameraObject(): SceneObject | null {
    return this.camera
  }

  /** Shows the hole, sky, stand and sound after startClosed, and lets the birds come. The glass waits for showGlass() unless showGlass is true. */
  reveal(showGlass: boolean) {
    if (this.closed) {
      this.closed = false
      for (const o of this.closedObjects) {
        if (isNull(o)) {
          continue
        }
        if (this.isGlass(o)) {
          this.hiddenGlass.push(o)
        } else {
          o.enabled = true
        }
      }
      this.closedObjects = []
      if (this.ambience) {
        this.ambience.play(-1)
      }
    }
    if (showGlass) {
      this.showGlass()
    }
  }

  /** Brings in the glass held back by reveal(false), fading it in. */
  showGlass() {
    if (this.hiddenGlass.length === 0) {
      return
    }
    this.glassFades = []
    for (const o of this.hiddenGlass) {
      if (isNull(o)) {
        continue
      }
      o.enabled = true
      const visual = o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (visual && visual.mainMaterial && o.name !== "GlassPane") {
        // The pane's own material is faded through glassAlpha in updateLook.
        visual.mainMaterial = visual.mainMaterial.clone()
        const pass = visual.mainMaterial.mainPass
        this.glassFades.push({pass, color: pass.baseColor})
      }
    }
    this.hiddenGlass = []
    this.glassFadeT = 0
    this.updateGlassFade(0)
  }

  isRevealed(): boolean {
    return !this.closed
  }

  private updateGlassFade(dt: number) {
    this.glassFadeT = Math.min(1, this.glassFadeT + dt / 0.6)
    this.glassAlpha = this.smooth(0, 1, this.glassFadeT)
    for (const f of this.glassFades) {
      f.pass.baseColor = new vec4(f.color.x, f.color.y, f.color.z, f.color.w * this.glassAlpha)
    }
  }

  /** A thin collider on the pane so pinching / clicking at the glass also drops a crumb there. */
  private buildGlassInteractable() {
    const obj = global.scene.createSceneObject("GlassTouch")
    obj.setParent(this.sceneObject)
    obj.getTransform().setLocalPosition(new vec3(0, 0.5, 0))
    const collider = obj.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    // Covers the whole pane; a click outside the outline just lands the food on the floor.
    shape.size = new vec3(this.maxRadius * 2, 1, this.maxRadius * 2)
    collider.shape = shape
    const interactable = obj.createComponent(Interactable.getTypeName()) as Interactable
    interactable.onInteractorTriggerStart.add((e: InteractorEvent) => this.onGlassTriggered(e))
  }

  private isHand(e: InteractorEvent): "left" | "right" | null {
    const type = e.interactor.inputType
    if (type === InteractorInputType.LeftHand) {
      return "left"
    }
    if (type === InteractorInputType.RightHand) {
      return "right"
    }
    return null
  }

  /**
   * A click in the Preview panel. On the stand it lifts a piece above the dish; on the glass it tosses
   * the lifted piece there, or takes one from the dish and tosses it in one go.
   */
  private onScreenPress(screen: vec2) {
    if (!this.placed || !this.camera || this.closed || !this.foodStand) {
      return
    }
    const cam = this.camera.getComponent("Component.Camera") as Camera
    if (!cam) {
      return
    }
    const o = this.worldToLocal(cam.screenSpaceToWorldSpace(screen, 1))
    const far = this.worldToLocal(cam.screenSpaceToWorldSpace(screen, 1000))
    const d = far.sub(o)
    let held: Crumb | null = null
    for (const c of this.crumbs) {
      if (c.state === "cursor") {
        held = c
        break
      }
    }
    // The stand: a generous box round its top, dish and card.
    const cx = this.standX + this.dishX
    const cz = this.standZ + this.dishZ
    const lo = [cx - 28, this.standTop - 14, cz - 28]
    const hi = [cx + 28, this.standTop + 24, cz + 34]
    const oo = [o.x, o.y, o.z]
    const dd = [d.x, d.y, d.z]
    let t0 = 0
    let t1 = 1
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dd[i]) < 1e-6) {
        if (oo[i] < lo[i] || oo[i] > hi[i]) {
          t0 = 2
        }
        continue
      }
      const a = (lo[i] - oo[i]) / dd[i]
      const b = (hi[i] - oo[i]) / dd[i]
      t0 = Math.max(t0, Math.min(a, b))
      t1 = Math.min(t1, Math.max(a, b))
    }
    if (t0 <= t1) {
      if (!held) {
        const c = this.spawnCrumb(new vec3(cx, this.standTop + 9, cz))
        if (c) {
          c.state = "cursor"
          this.playOne(this.handVoices, this.pickupTrack, 0.6)
        }
      }
      return
    }
    // The glass: where the click meets the floor plane, anywhere over the opening.
    if (d.y >= -1e-6) {
      return
    }
    const t = (0.5 - o.y) / d.y
    if (t <= 0 || t > 1) {
      return
    }
    const x = o.x + d.x * t
    const z = o.z + d.z * t
    if (Math.abs(x) > this.maxRadius || Math.abs(z) > this.maxRadius) {
      return
    }
    if (!held) {
      held = this.spawnCrumb(new vec3(cx, this.standTop + 9, cz))
      if (!held) {
        return
      }
      this.playOne(this.handVoices, this.pickupTrack, 0.6)
    }
    const T = 0.75
    const restY = held.baseScale.y * 0.5 + 0.3
    held.vel = new vec3((x - held.pos.x) / T, (restY - held.pos.y) / T + 0.5 * GRAVITY * T, (z - held.pos.z) / T)
    held.state = "falling"
    held.age = 0
  }

  private onGlassTriggered(e: InteractorEvent) {
    if (e.interactor.inputType === InteractorInputType.Mouse) {
      return // handled by onScreenPress
    }
    if (this.isHand(e)) {
      // Hands take food from the stand and drop or toss it through their own pinch events (below).
      return
    }
    // Mouse (editor) or another controller: a piece taken from the stand is tossed to the point that was hit.
    const info = e.interactor.targetHitInfo
    if (!info) {
      return
    }
    const local = this.worldToLocal(info.hit.position)
    for (const c of this.crumbs) {
      if (c.state === "cursor") {
        const T = 0.75
        const restY = c.baseScale.y * 0.5 + 0.3
        c.vel = new vec3((local.x - c.pos.x) / T, (restY - c.pos.y) / T + 0.5 * GRAVITY * T, (local.z - c.pos.z) / T)
        c.state = "falling"
        c.age = 0
        return
      }
    }
  }

  private onStandTriggered(e: InteractorEvent) {
    if (e.interactor.inputType === InteractorInputType.Mouse) {
      return // handled by onScreenPress
    }
    const hand = this.isHand(e)
    if (hand) {
      // Pinching at the stand from a distance also takes a piece.
      this.pickUp(hand, true)
      return
    }
    for (const c of this.crumbs) {
      if (c.state === "cursor") {
        return
      }
    }
    const c = this.spawnCrumb(new vec3(this.standX + this.dishX, this.standTop + 9, this.standZ + this.dishZ))
    if (c) {
      c.state = "cursor"
      this.playOne(this.handVoices, this.pickupTrack, 0.6)
    }
  }

  private pinchPoint(handType: "left" | "right"): vec3 {
    const hand = IK.HandInputData.getHand(handType)
    return hand.indexTip.position.add(hand.thumbTip.position).uniformScale(0.5)
  }

  /** Pinch at the dish: a piece of bread comes away between thumb and finger and stays there until the pinch opens. */
  private pickUp(handType: "left" | "right", force: boolean = false) {
    if (this.closed || !this.foodStand) {
      return
    }
    for (const c of this.crumbs) {
      if (c.state === "held" && c.hand === handType) {
        return
      }
    }
    const at = this.worldToLocal(this.pinchPoint(handType))
    if (!force) {
      const dx = at.x - this.standX
      const dz = at.z - this.standZ
      if (dx * dx + dz * dz > 32 * 32 || Math.abs(at.y - (this.standTop + 6)) > 34) {
        return
      }
    }
    const c = this.spawnCrumb(at)
    if (c) {
      c.hand = handType
      this.handPos[handType] = null
      this.handVel[handType] = vec3.zero()
      this.playOne(this.handVoices, this.pickupTrack, 0.6)
    }
  }

  /** The pinch opens: the piece keeps whatever motion the hand had, so a flick of the wrist tosses it. */
  private letGo(handType: "left" | "right") {
    for (const c of this.crumbs) {
      if (c.state === "held" && c.hand === handType) {
        c.state = "falling"
        c.hand = null
        c.age = 0
        let v = this.handVel[handType]
        const speed = v.length
        if (speed < 30) {
          v = vec3.zero()
        } else if (speed > 520) {
          v = v.uniformScale(520 / speed)
        }
        // A little is lost as the fingers open.
        c.vel = v.uniformScale(0.85)
      }
    }
  }

  private worldToLocal(p: vec3): vec3 {
    return this.getTransform().getInvertedWorldTransform().multiplyPoint(p)
  }

  // ---------------------------------------------------------------- the hole

  /** Small seeded generator so the hole has the same outline every time. */
  private rnd(): number {
    let t = (this.seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  private buildOutline() {
    this.seed = Math.floor(this.shapeSeed) * 7919 + 13
    const base = this.openingSize * 0.45
    const p1 = this.rnd() * 6.28
    const p2 = this.rnd() * 6.28
    const p3 = this.rnd() * 6.28
    // Coarse breaks every few samples (interpolated) plus a little grit on each sample,
    // so the edge reads as fractured chunks rather than a regular sawtooth.
    const coarse: number[] = []
    const flake: number[] = []
    const CHUNK = 4
    for (let i = 0; i < RIM_N / CHUNK; i++) {
      coarse.push((this.rnd() - 0.5) * 11)
      flake.push(this.rnd() < 0.3 ? 2 + this.rnd() * 5 : 0)
    }
    this.minRadius = 1e9
    this.maxRadius = 0
    for (let i = 0; i < RIM_N; i++) {
      const a = (i / RIM_N) * Math.PI * 2
      const lobes = 1 + 0.13 * Math.sin(2 * a + p1) + 0.1 * Math.sin(3 * a + p2) + 0.06 * Math.sin(5 * a + p3)
      const c0 = Math.floor(i / CHUNK)
      const c1 = (c0 + 1) % coarse.length
      const k = (i % CHUNK) / CHUNK
      const top = base * lobes + coarse[c0] * (1 - k) + coarse[c1] * k + (this.rnd() - 0.5) * 2.2
      const mid = top - (0.8 + this.rnd() * 3)
      const bot = mid - (2 + this.rnd() * 4.5)
      this.rimTop.push(top)
      this.rimMid.push(mid)
      this.rimBot.push(bot)
      // A thin chipped edge, with the odd shallow flake off the surface.
      this.lipOut.push(top + 0.5 + this.rnd() * 1.1 + flake[c0] * (1 - k) + flake[c1] * k)
      this.minRadius = Math.min(this.minRadius, bot)
    }
    // Each crack splits the rim: a wedge opens outward through the slab edge and the lip,
    // and the crack itself runs on from the tip of that wedge.
    const cracks = 7
    const wedge = [0.8, 3.5, 11, 3.5, 0.8]
    for (let j = 0; j < cracks; j++) {
      const ic = Math.floor(((j + 0.05 + this.rnd() * 0.9) / cracks) * RIM_N) % RIM_N
      this.crackAt.push(ic)
      const deep = 0.8 + this.rnd() * 0.5
      for (let d = -2; d <= 2; d++) {
        const i = (ic + d + RIM_N) % RIM_N
        const w = wedge[d + 2] * deep
        this.rimTop[i] += w
        this.rimMid[i] += w * 0.95
        this.rimBot[i] += w * 0.8
        if (Math.abs(d) <= 1) {
          this.lipOut[i] = this.rimTop[i] + (d === 0 ? 0.2 : 0.9)
        } else {
          this.lipOut[i] = Math.max(this.lipOut[i], this.rimTop[i] + 0.6)
        }
      }
    }
    for (let i = 0; i < RIM_N; i++) {
      this.maxRadius = Math.max(this.maxRadius, this.rimTop[i])
    }
  }

  /** Radius of an outline table in the direction `angle` (radians, measured from +X towards +Z). */
  private radiusAt(table: number[], angle: number): number {
    let f = (angle / (Math.PI * 2)) * RIM_N
    f = ((f % RIM_N) + RIM_N) % RIM_N
    const i = Math.floor(f)
    const k = f - i
    return table[i] * (1 - k) + table[(i + 1) % RIM_N] * k
  }

  private insideOutline(x: number, z: number, table: number[], margin: number): boolean {
    return Math.sqrt(x * x + z * z) <= this.radiusAt(table, Math.atan2(z, x)) - margin
  }

  /** Pulls a point back inside an outline; returns (x, z) as a vec2. */
  private clampToOutline(x: number, z: number, table: number[], margin: number): vec2 {
    const r = Math.sqrt(x * x + z * z)
    const max = Math.max(2, this.radiusAt(table, Math.atan2(z, x)) - margin)
    if (r <= max || r < 0.001) {
      return new vec2(x, z)
    }
    return new vec2((x / r) * max, (z / r) * max)
  }

  /** Repeatable pseudo-random number in 0..1 for a pair of integers (does not disturb the seeded outline). */
  private hash(i: number, k: number): number {
    const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453
    return x - Math.floor(x)
  }

  /** Smoothly varying 0..1 value round the rim. */
  private rimNoise(i: number, k: number): number {
    const c = 3
    const a = Math.floor(i / c)
    const f = (i % c) / c
    const n = Math.ceil(RIM_N / c)
    return this.hash(a % n, k) * (1 - f) + this.hash((a + 1) % n, k) * f
  }

  private tri(t: number): number {
    t -= Math.floor(t)
    return 1 - Math.abs(2 * t - 1)
  }

  /** Broken concrete seen in section: flecks of aggregate, uneven tone, a crisp pale top edge and a gentle falloff with depth. */
  private brokenFaceTexture(): Texture {
    const lattice = (x: number, y: number, k: number) => {
      const xi = Math.floor(x)
      const yi = Math.floor(y)
      const fx = x - xi
      const fy = y - yi
      const sx = fx * fx * (3 - 2 * fx)
      const sy = fy * fy * (3 - 2 * fy)
      const a = this.hash(xi + yi * 57, k)
      const b = this.hash(xi + 1 + yi * 57, k)
      const c = this.hash(xi + (yi + 1) * 57, k)
      const d = this.hash(xi + 1 + (yi + 1) * 57, k)
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
    }
    const CELLS = 80
    return this.makeTexture(256, (u, v, o) => {
      const tone = 0.9 + 0.2 * (lattice(u * 5, v * 5, 11) * 0.6 + lattice(u * 17, v * 17, 12) * 0.4)
      let fleck = 1
      let cool = 0
      const gx = u * CELLS
      const gy = v * CELLS
      const cx = Math.floor(gx)
      const cy = Math.floor(gy)
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const id = cx + i + (cy + j) * 131
          const pick = this.hash(id, 21)
          if (pick > 0.2) {
            continue
          }
          const px = cx + i + this.hash(id, 22)
          const py = cy + j + this.hash(id, 23)
          const r = 0.14 + this.hash(id, 24) * 0.3
          const ddx = (gx - px) * (0.7 + this.hash(id, 25) * 0.6)
          const ddy = gy - py
          if (ddx * ddx + ddy * ddy < r * r) {
            if (pick < 0.12) {
              fleck = 0.78
              cool = 1
            } else {
              fleck = 1.14
            }
          }
        }
      }
      const depth = v * FACE_SPAN
      const arris = depth < 0.4 ? 1.4 : 1
      const fall = 1 - 0.5 * this.smooth(0.3, 10, depth)
      const k = tone * fleck * arris * fall
      o[0] = 0.6 * k * (cool ? 0.95 : 1)
      o[1] = 0.53 * k * (cool ? 0.97 : 1)
      o[2] = 0.44 * k * (cool ? 1.03 : 1)
      o[3] = 1
    })
  }

  /** A band of broken face between two outlines with its own depth at every sample. */
  private wallBand(ra: number[], ya: number[], rb: number[], yb: number[]) {
    const verts: number[] = []
    const indices: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      const a = (i / RIM_N) * Math.PI * 2
      const cx = Math.cos(a)
      const cz = Math.sin(a)
      const u = this.tri((i * 4.2) / (FACE_SPAN * 2) + this.hash(i, 31) * 0.08)
      verts.push(cx * ra[i], ya[i], cz * ra[i], 0, 1, 0, u, Math.min(0.99, -ya[i] / FACE_SPAN))
      verts.push(cx * rb[i], yb[i], cz * rb[i], 0, 1, 0, u, Math.min(0.99, -yb[i] / FACE_SPAN))
      const j = (i + 1) % RIM_N
      indices.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1)
    }
    return {verts, indices}
  }

  /** A flat band lying on the floor between two outlines given as offsets beyond the lip. */
  private fadeMaterial(alpha: number): Material {
    const m = this.concreteMaterial.clone()
    const c = this.concreteMaterial.mainPass.baseColor
    m.mainPass.baseColor = new vec4(c.x, c.y, c.z, alpha)
    m.mainPass.blendMode = BlendMode.Normal
    m.mainPass.depthWrite = false
    m.mainPass.twoSided = true
    return m
  }

  /** Folds a floor coordinate back and forth across the clean part of the photo, so it never runs off it. */
  private fold(d: number): number {
    let t = d / (UV_SPAN * 2) + 0.5
    t -= Math.floor(t)
    return 1 - Math.abs(2 * t - 1)
  }

  private planarU(x: number): number {
    return UV_U0 + this.fold(x) * UV_DU
  }

  private planarV(z: number): number {
    return UV_V0 + this.fold(z) * UV_DV
  }

  private makeVisual(
    name: string,
    verts: number[],
    indices: number[],
    material: Material,
    order: number,
    twoSided: boolean,
    parent: SceneObject | null = null
  ): SceneObject | null {
    if (!material || indices.length === 0) {
      return null
    }
    const builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    builder.topology = MeshTopology.Triangles
    builder.indexType = MeshIndexType.UInt16
    builder.appendVerticesInterleaved(verts)
    builder.appendIndices(indices)
    if (twoSided) {
      const back: number[] = []
      for (let i = 0; i < indices.length; i += 3) {
        back.push(indices[i], indices[i + 2], indices[i + 1])
      }
      builder.appendIndices(back)
    }
    builder.updateMesh()
    const obj = global.scene.createSceneObject(name)
    obj.setParent(parent ? parent : this.sceneObject)
    obj.layer = this.sceneObject.layer
    const visual = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    visual.mesh = builder.getMesh()
    visual.mainMaterial = material
    visual.setRenderOrder(order)
    return obj
  }

  /** A band between two outlines. `wall` maps the texture along the rim instead of flat onto the floor. */
  private ringBand(ra: number[], ya: number, rb: number[], yb: number, wall: boolean, va: number, vb: number) {
    const verts: number[] = []
    const indices: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      const a = (i / RIM_N) * Math.PI * 2
      const cx = Math.cos(a)
      const cz = Math.sin(a)
      const t = i / RIM_N
      const tt = (t * 3) % 1
      const u = UV_U0 + UV_DU * (1 - Math.abs(2 * tt - 1))
      const ax = cx * ra[i]
      const az = cz * ra[i]
      const bx = cx * rb[i]
      const bz = cz * rb[i]
      verts.push(ax, ya, az, 0, 1, 0, wall ? u : this.planarU(ax), wall ? va : this.planarV(az))
      verts.push(bx, yb, bz, 0, 1, 0, wall ? u : this.planarU(bx), wall ? vb : this.planarV(bz))
      const j = (i + 1) % RIM_N
      indices.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1)
    }
    return {verts, indices}
  }

  private buildHoleMeshes() {
    const far: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      far.push(3000)
    }
    // Everything below the floor is hidden except through the hole.
    const occ = this.ringBand(this.rimTop, -0.2, far, -0.2, false, 0, 0)
    this.makeVisual("FloorOccluder", occ.verts, occ.indices, this.occluderMaterial, -100, true)

    // Broken slab edge: uneven facets, one material from the arris down.
    const face = this.brokenFaceTexture()
    this.faceMat = this.breakMaterial.clone()
    this.faceMat.mainPass.baseTex = face
    this.faceMat.mainPass.baseColor = new vec4(1, 1, 1, 1)
    this.grooveMat = this.crackWallMaterial.clone()
    this.grooveMat.mainPass.baseTex = face
    this.grooveMat.mainPass.baseColor = new vec4(1, 1, 1, 1)
    const yTop: number[] = []
    const yMid: number[] = []
    const yBot: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      yTop.push(0)
      yMid.push(-SLAB_DEPTH * (0.16 + 0.34 * this.hash(i, 1)))
      yBot.push(-SLAB_DEPTH * (0.78 + 0.4 * this.rimNoise(i, 2)))
    }
    const upper = this.wallBand(this.rimTop, yTop, this.rimMid, yMid)
    this.makeVisual("SlabEdgeUpper", upper.verts, upper.indices, this.faceMat, 0, true)
    const lower = this.wallBand(this.rimMid, yMid, this.rimBot, yBot)
    this.makeVisual("SlabEdgeLower", lower.verts, lower.indices, this.faceMat, 0, true)

    if (!this.glass) {
      // Open hole on SPECS, where anything laid flat on the floor only adds light and reads as a glowing
      // outline: no lip, feather or pane. The broken face is warm sand, and the cracks glow with sky light,
      // brightest where they are deepest.
      this.faceMat.mainPass.baseColor = new vec4(1.12, 0.96, 0.76, 1)
      this.grooveMat.mainPass.baseTex = this.makeTexture(32, (u, v, o) => {
        const k = 0.45 + 0.55 * this.smooth(0, 0.45, v)
        o[0] = k
        o[1] = k
        o[2] = k
        o[3] = 1
      })
      this.grooveMat.mainPass.baseColor = new vec4(0.5, 0.7, 1, 1)
      this.buildCracks()
      return
    }

    // Chipped lip lying on the real floor around the hole.
    const lip = this.ringBand(this.rimTop, 0.1, this.lipOut, 0.1, false, 0, 0)
    this.makeVisual("FloorLip", lip.verts, lip.indices, this.concreteMaterial, 2, true)

    // The pane, following the outline.
    const gv: number[] = [0, -0.15, 0, 0, 1, 0, 0.5, 0.5]
    const gi: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      const a = (i / RIM_N) * Math.PI * 2
      const r = this.rimTop[i] - 0.3
      gv.push(Math.cos(a) * r, -0.15, Math.sin(a) * r, 0, 1, 0, 0.5, 0.5)
      gi.push(0, 1 + ((i + 1) % RIM_N), 1 + i)
    }
    this.makeVisual("GlassPane", gv, gi, this.glassMaterial, 50, false)

    // The lip fades out into the real floor instead of ending in a hard line.
    const edgeIn: number[] = []
    const edgeOut: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      edgeOut.push(this.rimTop[i] - 0.3)
      edgeIn.push(this.rimTop[i] - 1.3)
    }
    // The lip thins away into the real floor over an uneven width, in the floor's own tone.
    this.fadeMats = [this.texMat(this.rampTexture(), new vec4(0.33, 0.3, 0.27, 0.7), BlendMode.Normal)]
    const lipFar: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      const n = this.rimNoise(i, 40) * 0.75 + this.hash(i, 50) * 0.25
      lipFar.push(this.lipOut[i] + 1 + n * 5.5)
    }
    const feather = this.ringBand(this.lipOut, 0.1, lipFar, 0.1, true, 0.03, 0.97)
    this.makeVisual("FloorLipFeather", feather.verts, feather.indices, this.fadeMats[0], 1, true)

    // The cut edge of the pane catches a little light.
    const edge = this.ringBand(edgeIn, -0.12, edgeOut, -0.12, false, 0, 0)
    const edgeMat = this.crackMaterial.clone()
    edgeMat.mainPass.baseColor = new vec4(0.92, 0.98, 0.97, 0.45)
    edgeMat.mainPass.blendMode = BlendMode.Normal
    edgeMat.mainPass.depthWrite = false
    this.makeVisual("GlassEdge", edge.verts, edge.indices, edgeMat, 52, true)
    // A broader, fainter band inside it: the thickness of the pane seen at its edge.
    const softIn: number[] = []
    for (let i = 0; i < RIM_N; i++) {
      softIn.push(this.rimTop[i] - 3.2 - this.rimNoise(i, 60) * 2.5)
    }
    const soft = this.ringBand(softIn, -0.12, edgeIn, -0.12, false, 0, 0)
    const softMat = edgeMat.clone()
    softMat.mainPass.baseColor = new vec4(0.88, 0.96, 1, 0.1)
    this.makeVisual("GlassEdgeSoft", soft.verts, soft.indices, softMat, 51, true)

    this.buildCracks()
  }

  /**
   * Cracks running out across the floor, built as part of the same broken surface as the hole.
   * Each is a real groove cut into the floor: its mouth is the notch in the rim, its walls are the slab
   * edge carrying on outward and getting shallower, and the chipped lip and its soft edge run along both
   * sides. The groove is only visible through its own mouth (a depth mask drawn before the floor mask).
   */
  private buildCracks() {
    const lipV: number[] = []
    const lipI: number[] = []
    const fthV: number[] = []
    const fthI: number[] = []
    const maskV: number[] = []
    const maskI: number[] = []
    const capV: number[] = []
    const capI: number[] = []
    const upV: number[] = []
    const upI: number[] = []
    const loV: number[] = []
    const loI: number[] = []
    // Same mapping down the broken face as the slab edge round the hole.
    const vOf = (depth: number) => Math.min(0.99, depth / FACE_SPAN)
    const uOf = (dist: number) => this.tri(dist / (FACE_SPAN * 2))
    let crackId = 0
    type P = {x: number; y: number; z: number; u: number; v: number}
    const floorPt = (x: number, z: number, y: number): P => ({x, y, z, u: this.planarU(x), v: this.planarV(z)})
    const band = (verts: number[], indices: number[], a: P[], b: P[]) => {
      const start = verts.length / 8
      for (let k = 0; k < a.length; k++) {
        verts.push(a[k].x, a[k].y, a[k].z, 0, 1, 0, a[k].u, a[k].v)
        verts.push(b[k].x, b[k].y, b[k].z, 0, 1, 0, b[k].u, b[k].v)
        if (k > 0) {
          const i = start + k * 2
          indices.push(i - 2, i, i - 1, i - 1, i, i + 1)
        }
      }
    }
    type Start = {x: number; z: number; nx: number; nz: number; half: number} | null
    const crack = (
      x: number,
      z: number,
      heading: number,
      length: number,
      half: number,
      depth: number,
      level: number,
      mouth: Start
    ) => {
      const steps = level === 0 ? 16 : 9
      const cx: number[] = []
      const cz: number[] = []
      const hl: number[] = []
      const hr: number[] = []
      const ll: number[] = []
      const lr: number[] = []
      const dist: number[] = []
      let dir = heading
      let side = this.rnd() < 0.5 ? -1 : 1
      const forkAt = 3 + Math.floor(this.rnd() * (steps - 6))
      let run = 0
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        const w = half * Math.pow(1 - t, 1.5) + 0.04
        cx.push(x)
        cz.push(z)
        dist.push(run)
        if (k === 0) {
          hl.push(half)
          hr.push(half)
          ll.push(mouth ? 0.7 : 0.4)
          lr.push(mouth ? 0.7 : 0.4)
        } else {
          hl.push(w * (0.5 + this.rnd() * 1.0))
          hr.push(w * (0.5 + this.rnd() * 1.0))
          const fade = 0.3 + 0.7 * Math.pow(1 - t, 0.6)
          ll.push((0.45 + this.rnd() * 0.9 + (this.rnd() < 0.2 ? 1.2 + this.rnd() * 2.6 : 0)) * fade)
          lr.push((0.45 + this.rnd() * 0.9 + (this.rnd() < 0.2 ? 1.2 + this.rnd() * 2.6 : 0)) * fade)
        }
        if (level < 2 && k === forkAt && this.rnd() < (level === 0 ? 0.7 : 0.4)) {
          crack(
            x,
            z,
            dir - side * (0.5 + this.rnd() * 0.6),
            length * (0.22 + this.rnd() * 0.3),
            w * 0.8,
            depth * Math.pow(1 - t, 0.9) * 0.8,
            level + 1,
            null
          )
        }
        // Short straight runs with sharp turns, wandering about the overall heading.
        if (this.rnd() < 0.62) {
          side = -side
        }
        dir = k === 0 && mouth ? heading : heading + side * this.rnd() * this.rnd() * 0.95
        if (this.rnd() < 0.25) {
          heading += (this.rnd() - 0.5) * 0.5
        }
        let step = (length / steps) * (0.3 + this.rnd() * 1.4)
        if (k === 0 && mouth) {
          step = Math.max(step, 6)
        }
        x += Math.cos(dir) * step
        z += Math.sin(dir) * step
        run += step
      }
      const L: P[] = []
      const R: P[] = []
      const LL: P[] = []
      const RR: P[] = []
      const LM: P[] = []
      const LF: P[] = []
      const RM: P[] = []
      const RF: P[] = []
      crackId++
      const mL: P[] = []
      const mR: P[] = []
      const cL: P[] = []
      const cR: P[] = []
      const gL: P[] = []
      const gR: P[] = []
      const gLm: P[] = []
      const gRm: P[] = []
      const gB: P[] = []
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        // Edge of the groove follows every kink; the lip and its soft edge follow a slightly smoothed line.
        const side1 = (span: number) => {
          const a = Math.max(0, k - span)
          const b = Math.min(steps, k + span)
          let dx = cx[b] - cx[a]
          let dz = cz[b] - cz[a]
          const len = Math.sqrt(dx * dx + dz * dz) || 1
          return [-dz / len, dx / len]
        }
        let n = side1(1)
        let n2 = side1(2)
        if (k === 0 && mouth) {
          n = [mouth.nx, mouth.nz]
          n2 = n
        }
        const px = cx[k]
        const pz = cz[k]
        const lx = px + n[0] * hl[k]
        const lz = pz + n[1] * hl[k]
        const rx = px - n[0] * hr[k]
        const rz = pz - n[1] * hr[k]
        const llx = px + n2[0] * (hl[k] + ll[k])
        const llz = pz + n2[1] * (hl[k] + ll[k])
        const rrx = px - n2[0] * (hr[k] + lr[k])
        const rrz = pz - n2[1] * (hr[k] + lr[k])
        const taper = (0.3 + 0.7 * (1 - t)) * (level === 0 ? 1 : 0.6)
        const fl1 = (0.3 + 1.6 * this.hash(k, crackId * 7 + 1)) * taper
        const fl2 = fl1 + (0.4 + 2.2 * this.hash(k, crackId * 7 + 2)) * taper
        const fr1 = (0.3 + 1.6 * this.hash(k, crackId * 7 + 3)) * taper
        const fr2 = fr1 + (0.4 + 2.2 * this.hash(k, crackId * 7 + 4)) * taper
        L.push(floorPt(lx, lz, 0.1))
        R.push(floorPt(rx, rz, 0.1))
        LL.push(floorPt(llx, llz, 0.1))
        RR.push(floorPt(rrx, rrz, 0.1))
        LM.push({x: llx, y: 0.1, z: llz, u: 0.5, v: 0.03})
        LF.push({x: llx + n2[0] * fl2, y: 0.1, z: llz + n2[1] * fl2, u: 0.5, v: 0.97})
        RM.push({x: rrx, y: 0.1, z: rrz, u: 0.5, v: 0.03})
        RF.push({x: rrx - n2[0] * fr2, y: 0.1, z: rrz - n2[1] * fr2, u: 0.5, v: 0.97})
        mL.push({x: lx, y: 0.12, z: lz, u: 0, v: 0})
        mR.push({x: rx, y: 0.12, z: rz, u: 0, v: 0})
        cL.push({x: lx, y: 0.14, z: lz, u: 0, v: 0})
        cR.push({x: rx, y: 0.14, z: rz, u: 0, v: 0})
        const d = Math.max(0.2, depth * Math.pow(1 - t, 0.9))
        const u = uOf(dist[k])
        const dm = d * 0.4
        gL.push({x: lx, y: 0.1, z: lz, u, v: vOf(0)})
        gR.push({x: rx, y: 0.1, z: rz, u, v: vOf(0)})
        gLm.push({x: lx + (px - lx) * 0.4, y: 0.1 - dm, z: lz + (pz - lz) * 0.4, u, v: vOf(dm)})
        gRm.push({x: rx + (px - rx) * 0.4, y: 0.1 - dm, z: rz + (pz - rz) * 0.4, u, v: vOf(dm)})
        gB.push({x: px, y: 0.1 - d, z: pz, u, v: vOf(d)})
      }
      band(lipV, lipI, LL, RR)
      band(fthV, fthI, LM, LF)
      band(fthV, fthI, RM, RF)
      if (mouth) {
        // The groove is closed where it meets the slab, so no sight line passes out through its end.
        const i0 = loV.length / 8
        for (const q of [gL[0], gR[0], gB[0]]) {
          loV.push(q.x, q.y, q.z, 0, 1, 0, q.u, q.v)
        }
        loI.push(i0, i0 + 1, i0 + 2)
      }
      band(maskV, maskI, mL, mR)
      band(capV, capI, cL, cR)
      band(upV, upI, gL, gLm)
      band(upV, upI, gR, gRm)
      band(loV, loI, gLm, gB)
      band(loV, loI, gRm, gB)
    }
    const scale = this.openingSize / 180
    for (const ic of this.crackAt) {
      const a = (ic / RIM_N) * Math.PI * 2
      // The mouth is the notch itself: its two corners lie on the rim either side of the notch's point.
      const pt = (i: number) => {
        const j = (i + RIM_N) % RIM_N
        const b = (j / RIM_N) * Math.PI * 2
        return [Math.cos(b) * this.rimTop[j], Math.sin(b) * this.rimTop[j]]
      }
      const apex = pt(ic)
      const next = pt(ic + 1)
      const prev = pt(ic - 1)
      const f = 0.42
      const l0 = [apex[0] + (next[0] - apex[0]) * f, apex[1] + (next[1] - apex[1]) * f]
      const r0 = [apex[0] + (prev[0] - apex[0]) * f, apex[1] + (prev[1] - apex[1]) * f]
      let nx = l0[0] - r0[0]
      let nz = l0[1] - r0[1]
      const w = Math.sqrt(nx * nx + nz * nz) || 1
      nx /= w
      nz /= w
      const u = this.rnd()
      let reach = (32 + u * u * 135) * scale
      // A crack heading for the food stand stops short of it.
      let off = a - (Math.PI * (90 - this.standAngle)) / 180
      off = Math.atan2(Math.sin(off), Math.cos(off))
      if (this.foodStand && Math.abs(off) < 0.35) {
        reach = Math.min(reach, Math.max(12, this.standGap - 26))
      }
      // An open hole has thin, shallow cracks: lines of light rather than grooves.
      const open = !this.glass
      crack((l0[0] + r0[0]) * 0.5, (l0[1] + r0[1]) * 0.5, a, reach, w * (open ? 0.3 : 0.5), open ? 3 : SLAB_DEPTH, 0, {
        x: 0,
        z: 0,
        nx,
        nz,
        half: w * 0.5
      })
    }
    const mask = this.occluderMaterial.clone()
    mask.mainPass.twoSided = true
    mask.mainPass.colorMask = new vec4b(false, false, false, false)
    // Order matters: mouths, then the grooves seen through them, then the floor mask, then caps that
    // keep the lip and soft edge of any neighbouring break from being drawn across an open crack.
    this.makeVisual("CrackMouths", maskV, maskI, mask, -104, false)
    this.makeVisual("CrackWallsUpper", upV, upI, this.grooveMat, -103, false)
    this.makeVisual("CrackWallsLower", loV, loI, this.grooveMat, -102, false)
    this.makeVisual("CrackCaps", capV, capI, mask, -99, false)
    if (this.fadeMats.length) {
      // Fainter than the fade round the hole, so the cracks stay fine lines rather than glowing ones.
      const faint = this.texMat(this.rampTexture(), new vec4(0.3, 0.27, 0.24, 0.42), BlendMode.Normal)
      this.makeVisual("CrackFeather", fthV, fthI, faint, 1, true)
    }
    if (this.glass) {
      this.makeVisual("CrackLips", lipV, lipI, this.concreteMaterial, 2, true)
    }
  }

  // ---------------------------------------------------------------- look

  private makeTexture(size: number, fill: (u: number, v: number, out: number[]) => void): Texture {
    const tex = ProceduralTextureProvider.create(size, size, Colorspace.RGBA)
    const data = new Uint8Array(size * size * 4)
    const px = [0, 0, 0, 0]
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        fill((x + 0.5) / size, (y + 0.5) / size, px)
        const o = (y * size + x) * 4
        data[o] = Math.max(0, Math.min(255, px[0] * 255))
        data[o + 1] = Math.max(0, Math.min(255, px[1] * 255))
        data[o + 2] = Math.max(0, Math.min(255, px[2] * 255))
        data[o + 3] = Math.max(0, Math.min(255, px[3] * 255))
      }
    }
    ;(tex.control as ProceduralTextureProvider).setPixels(0, 0, size, size, data)
    return tex
  }

  private smooth(a: number, b: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }

  /** A textured, unlit, see-through material made from the concrete one. */
  private texMat(tex: Texture, color: vec4, blend: BlendMode): Material {
    const m = this.concreteMaterial.clone()
    m.mainPass.baseTex = tex
    m.mainPass.baseColor = color
    m.mainPass.blendMode = blend
    m.mainPass.depthWrite = false
    m.mainPass.twoSided = true
    return m
  }

  /** Opaque at one side, clear at the other. */
  private rampTexture(): Texture {
    return this.makeTexture(32, (u, v, o) => {
      const a = 1 - this.smooth(0, 1, v)
      o[0] = 1
      o[1] = 1
      o[2] = 1
      o[3] = a
    })
  }

  private glow(r: number, g: number, b: number, strength: number): Material {
    return this.texMat(this.glowTex, new vec4(r * strength, g * strength, b * strength, 1), BlendMode.Add)
  }

  private buildLook() {
    // Soft round glow, used for the food, its sparks and the lights mirrored in the pane.
    this.glowTex = this.makeTexture(64, (u, v, o) => {
      const r = Math.min(1, Math.sqrt((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5)) * 2)
      const f = Math.pow(1 - r, 2.2)
      o[0] = f
      o[1] = f
      o[2] = f
      o[3] = f
    })
    const b = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2}
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    b.appendVerticesInterleaved([-0.5, -0.5, 0, 0, 0, 1, 0, 0, 0.5, -0.5, 0, 0, 0, 1, 1, 0, 0.5, 0.5, 0, 0, 0, 1, 1, 1, -0.5, 0.5, 0, 0, 0, 1, 0, 1])
    b.appendIndices([0, 1, 2, 0, 2, 3])
    b.updateMesh()
    this.quadMesh = b.getMesh()
    this.moteHaloMat = this.glow(1, 0.72, 0.3, 1)
    this.moteCoreMat = this.flat(1, 0.82, 0.42)
    this.contactMat = this.glow(0.85, 0.93, 1, 0.13)
  }

  private quadObject(name: string, parent: SceneObject, material: Material, order: number): SceneObject {
    const o = global.scene.createSceneObject(name)
    o.setParent(parent)
    o.layer = this.sceneObject.layer
    const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = this.quadMesh
    v.mainMaterial = material
    v.setRenderOrder(order)
    return o
  }

  /** A small light: a pale core inside a soft halo that always faces the viewer and breathes slowly. */
  private makeMote(parent: SceneObject, name: string, size: number): {obj: SceneObject; halo: SceneObject} {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(parent)
    obj.layer = this.sceneObject.layer
    const v = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = this.crumbMesh
    v.mainMaterial = this.moteCoreMat
    v.setRenderOrder(60)
    obj.getTransform().setLocalScale(new vec3(size, size, size))
    const halo = this.quadObject("Halo", obj, this.moteHaloMat, 61)
    halo.getTransform().setLocalScale(new vec3(7, 7, 7))
    this.billboards.push(halo)
    this.pulses.push({obj: halo, size: 7, phase: Math.random() * 6.28})
    return {obj, halo}
  }

  private spawnSpark(pos: vec3, vel: vec3, life: number, size: number) {
    if (this.sparks.length >= 70 || !this.crumbsRoot) {
      return
    }
    const obj = this.quadObject("Spark", this.crumbsRoot, this.moteHaloMat, 62)
    obj.getTransform().setLocalPosition(pos)
    obj.getTransform().setLocalScale(new vec3(size, size, size))
    this.billboards.push(obj)
    this.sparks.push({obj, pos, vel, life, max: life, size})
  }

  /** A ring of light spreading on the pane where food comes to rest. */
  private spawnRipple(pos: vec3) {
    if (this.ripples.length >= 4 || !this.crumbsRoot) {
      return
    }
    const mat = this.glow(1, 0.8, 0.45, 0.34)
    const obj = this.quadObject("Ripple", this.crumbsRoot, mat, 59)
    obj.getTransform().setLocalPosition(new vec3(pos.x, 0.25, pos.z))
    obj.getTransform().setLocalRotation(quat.angleAxis(-Math.PI / 2, vec3.right()))
    this.ripples.push({obj, mat, age: 0})
  }

  private updateGlowFx(dt: number) {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i]
      s.life -= dt
      if (s.life <= 0) {
        s.obj.destroy()
        this.sparks.splice(i, 1)
        continue
      }
      s.vel = s.vel.uniformScale(Math.max(0, 1 - dt * 1.8))
      s.pos = s.pos.add(s.vel.uniformScale(dt))
      const k = s.life / s.max
      const sc = s.size * k * (2 - k)
      s.obj.getTransform().setLocalPosition(s.pos)
      s.obj.getTransform().setLocalScale(new vec3(sc, sc, sc))
    }
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i]
      r.age += dt
      const k = r.age / 0.9
      if (k >= 1) {
        r.obj.destroy()
        this.ripples.splice(i, 1)
        continue
      }
      const sc = 8 + 34 * (1 - (1 - k) * (1 - k))
      const f = 0.5 * (1 - k) * (1 - k)
      r.obj.getTransform().setLocalScale(new vec3(sc, sc, sc))
      r.mat.mainPass.baseColor = new vec4(f, 0.8 * f, 0.45 * f, 1)
    }
    // The cloud layer nearer the pane drifts a little faster than the sky far below.
    if (this.cloudLayer) {
      this.cloudShift = (this.cloudShift + dt * (this.glass ? 7 : 14)) % 900
      this.cloudLayer.getTransform().setLocalPosition(new vec3(this.cloudShift, -520, this.cloudShift * 0.35))
    }
  }

  /** Every frame, in real time: glows face the viewer and the pane mirrors more at a glancing angle. */
  private updateLook() {
    if (!this.camera) {
      return
    }
    const camT = this.camera.getTransform()
    const rot = camT.getWorldRotation()
    const t = getTime()
    for (let i = this.billboards.length - 1; i >= 0; i--) {
      const o = this.billboards[i]
      if (isNull(o)) {
        this.billboards.splice(i, 1)
        continue
      }
      o.getTransform().setWorldRotation(rot)
    }
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i]
      if (isNull(p.obj)) {
        this.pulses.splice(i, 1)
        continue
      }
      const sc = p.size * (1 + 0.11 * Math.sin(t * 1.7 + p.phase))
      p.obj.getTransform().setLocalScale(new vec3(sc, sc, sc))
    }
    if (this.glassMaterial && this.glass) {
      const eye = this.worldToLocal(camT.getWorldPosition())
      const len = Math.max(1, eye.length)
      const cos = Math.max(0, Math.min(1, eye.y / len))
      const fres = Math.pow(1 - cos, 3)
      this.glassMaterial.mainPass.baseColor = new vec4(0.86, 0.93, 1, (0.08 + 0.36 * fres) * this.glassAlpha)
    }
  }

  /** Depth below the pane: haze toward the distance, a nearer layer of thin cloud, and the room's lights mirrored faintly. */
  private buildSkyDepth() {
    const flat = quat.angleAxis(-Math.PI / 2, vec3.right())
    const hazeTex = this.makeTexture(64, (u, v, o) => {
      const r = Math.sqrt((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5)) * 2
      o[0] = 1
      o[1] = 1
      o[2] = 1
      o[3] = this.smooth(0.07, 0.55, r)
    })
    // An open hole keeps its sky a deep blue: only a thin blue haze toward the distance.
    const hazeColor = this.glass ? new vec4(0.8, 0.88, 0.97, 0.7) : new vec4(0.45, 0.64, 0.95, 0.18)
    const haze = this.quadObject("SkyHaze", this.sceneObject, this.texMat(hazeTex, hazeColor, BlendMode.Normal), 1)
    haze.getTransform().setLocalPosition(new vec3(0, -880, 0))
    haze.getTransform().setLocalRotation(flat)
    haze.getTransform().setLocalScale(new vec3(12400, 12400, 1))

    // Thin cloud, repeating without seams.
    const P = [4, 8, 16, 32]
    const hash = (x: number, y: number, p: number) => {
      const n = Math.sin(((x % p) + p) % p * 127.1 + (((y % p) + p) % p) * 311.7 + p * 17.3) * 43758.5453
      return n - Math.floor(n)
    }
    const noise = (u: number, v: number, p: number) => {
      const x = u * p
      const y = v * p
      const xi = Math.floor(x)
      const yi = Math.floor(y)
      const fx = this.smooth(0, 1, x - xi)
      const fy = this.smooth(0, 1, y - yi)
      const a = hash(xi, yi, p)
      const b = hash(xi + 1, yi, p)
      const c = hash(xi, yi + 1, p)
      const d = hash(xi + 1, yi + 1, p)
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
    }
    const cloudTex = this.makeTexture(128, (u, v, o) => {
      let f = 0
      let w = 0.5
      for (const p of P) {
        f += noise(u, v, p) * w
        w *= 0.5
      }
      o[0] = 1
      o[1] = 1
      o[2] = 1
      o[3] = this.smooth(0.5, 0.78, f / 0.9375)
    })
    const verts: number[] = []
    const indices: number[] = []
    const N = 6
    const S = 900
    for (let ix = 0; ix < N; ix++) {
      for (let iz = 0; iz < N; iz++) {
        const x0 = (ix - N / 2) * S - S
        const z0 = (iz - N / 2) * S - S
        const n = verts.length / 8
        verts.push(x0, 0, z0, 0, 1, 0, 0, 0, x0 + S, 0, z0, 0, 1, 0, 1, 0, x0 + S, 0, z0 + S, 0, 1, 0, 1, 1, x0, 0, z0 + S, 0, 1, 0, 0, 1)
        indices.push(n, n + 1, n + 2, n, n + 2, n + 3)
      }
    }
    const cloudColor = new vec4(1, 0.99, 0.96, this.glass ? 0.4 : 0.2)
    this.cloudLayer = this.makeVisual("SkyCloudLayer", verts, indices, this.texMat(cloudTex, cloudColor, BlendMode.Normal), 2, true)

    if (!this.glass) {
      return // no pane to mirror the ceiling lights
    }
    // Ceiling lights mirrored in the pane: they sit as far below it as the lights hang above the floor.
    const lightMat = this.glow(0.9, 0.95, 1, 0.14)
    const spots = [
      [-45, 40, 95],
      [75, -70, 80],
      [5, -170, 110],
      [-10, -40, 250]
    ]
    for (const sp of spots) {
      const o = this.quadObject("LightReflection", this.sceneObject, lightMat, 3)
      o.getTransform().setLocalPosition(new vec3(sp[0], -380, sp[1]))
      o.getTransform().setLocalRotation(flat)
      o.getTransform().setLocalScale(new vec3(sp[2], sp[2], 1))
    }
  }

  // ---------------------------------------------------------------- food stand

  private flat(r: number, g: number, b: number): Material {
    const m = this.crackMaterial.clone()
    m.mainPass.baseColor = new vec4(r, g, b, 1)
    return m
  }

  /** One rectangle (a, b, c, d in order round its edge). */
  private quad(verts: number[], indices: number[], a: number[], b: number[], c: number[], d: number[]) {
    const n = verts.length / 8
    for (const p of [a, b, c, d]) {
      verts.push(p[0], p[1], p[2], 0, 1, 0, 0.5, 0.5)
    }
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3)
  }

  /** The four upright faces of a box between two heights. */
  private boxSides(verts: number[], indices: number[], hx: number, hz: number, y0: number, y1: number) {
    const c = [
      [-hx, -hz],
      [hx, -hz],
      [hx, hz],
      [-hx, hz]
    ]
    for (let i = 0; i < 4; i++) {
      const p = c[i]
      const q = c[(i + 1) % 4]
      this.quad(verts, indices, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]])
    }
  }

  /**
   * A plain pedestal on the viewer's side of the hole with a dish of bread and a small card.
   * Flat colours, lit as if from above: the top is brightest and the sides fall off downward.
   */
  private buildStand() {
    // The viewer starts on +Z; the stand sits to the right of the path to the hole, within reach of its edge.
    const a = Math.PI * ((90 - this.standAngle) / 180)
    const r = this.radiusAt(this.lipOut, a) + this.standGap
    this.standX = Math.cos(a) * r
    this.standZ = Math.sin(a) * r

    const root = global.scene.createSceneObject("FoodStand")
    root.setParent(this.sceneObject)
    root.layer = this.sceneObject.layer
    root.getTransform().setLocalPosition(new vec3(this.standX, 0, this.standZ))

    // A modelled stand, if one is given: its Dish holds the food and its SignCard carries the words.
    let dishNode: SceneObject | null = null
    let cardNode: SceneObject | null = null
    if (this.standPrefab) {
      const model = this.standPrefab.instantiate(root)
      dishNode = this.findChild(model, "Dish")
      cardNode = this.findChild(model, "SignCard")
      // A deeper, warmer chalky paint, so the stand holds its form on a see-through display.
      const tints: {[k: string]: Material} = {}
      const paint = (o: SceneObject) => {
        if (o !== dishNode && o !== cardNode) {
          const rmv = o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
          if (rmv && rmv.mainMaterial) {
            const key = rmv.mainMaterial.name
            if (!tints[key]) {
              const m = rmv.mainMaterial.clone()
              ;(m.mainPass as any).baseColorFactor = new vec4(0.8, 0.71, 0.58, 1)
              tints[key] = m
            }
            rmv.mainMaterial = tints[key]
          }
        }
        for (let i = 0; i < o.getChildrenCount(); i++) {
          paint(o.getChild(i))
        }
      }
      try {
        paint(model)
      } catch (e) {
        // keeps the stand as modelled
      }
    }
    const modelled = !!dishNode
    let dx = 0
    let dz = 3
    let dishY = STAND_TOP + 0.5
    if (dishNode) {
      const d = dishNode.getTransform().getWorldPosition().sub(root.getTransform().getWorldPosition())
      dx = d.x
      dz = d.z
      dishY = d.y + 0.8
      this.standTop = d.y
      // A muted blue-grey bowl, so the lights in it are what glows.
      try {
        const rmv = dishNode.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        const m = rmv.mainMaterial.clone()
        ;(m.mainPass as any).baseColorFactor = new vec4(0.42, 0.5, 0.62, 1)
        rmv.mainMaterial = m
      } catch (e) {
        // keeps the bowl as modelled
      }
    }
    this.dishX = dx
    this.dishZ = dz
    const T = this.standTop
    if (!modelled) {

    const top: number[] = []
    const topI: number[] = []
    const hi: number[] = []
    const hiI: number[] = []
    const mid: number[] = []
    const midI: number[] = []
    const lo: number[] = []
    const loI: number[] = []
    // Column in three bands, then the slab on top.
    this.boxSides(lo, loI, 12, 12, 0, 30)
    this.boxSides(mid, midI, 12, 12, 30, 62)
    this.boxSides(hi, hiI, 12, 12, 62, T - 3)
    this.boxSides(hi, hiI, STAND_HX, STAND_HZ, T - 3, T)
    this.quad(mid, midI, [-STAND_HX, T - 3, -STAND_HZ], [STAND_HX, T - 3, -STAND_HZ], [STAND_HX, T - 3, STAND_HZ], [-STAND_HX, T - 3, STAND_HZ])
    this.quad(top, topI, [-STAND_HX, T, -STAND_HZ], [STAND_HX, T, -STAND_HZ], [STAND_HX, T, STAND_HZ], [-STAND_HX, T, STAND_HZ])
    this.makeVisual("StandTop", top, topI, this.flat(0.86, 0.81, 0.7), 5, true, root)
    this.makeVisual("StandUpper", hi, hiI, this.flat(0.6, 0.55, 0.45), 5, true, root)
    this.makeVisual("StandMiddle", mid, midI, this.flat(0.47, 0.43, 0.35), 5, true, root)
    this.makeVisual("StandLower", lo, loI, this.flat(0.36, 0.33, 0.27), 5, true, root)

    // Dish: a pale disc with a slightly darker rim.
    const dish: number[] = []
    const dishI: number[] = []
    const rim: number[] = []
    const rimI: number[] = []
    const N = 28
    dish.push(0, T + 0.5, dz, 0, 1, 0, 0.5, 0.5)
    for (let i = 0; i < N; i++) {
      const t = (i / N) * Math.PI * 2
      const cx = Math.cos(t)
      const cz = Math.sin(t)
      dish.push(cx * 9, T + 0.5, dz + cz * 9, 0, 1, 0, 0.5, 0.5)
      dishI.push(0, 1 + ((i + 1) % N), 1 + i)
      rim.push(cx * 9, T + 0.5, dz + cz * 9, 0, 1, 0, 0.5, 0.5)
      rim.push(cx * 10.5, T + 1.1, dz + cz * 10.5, 0, 1, 0, 0.5, 0.5)
      const j = (i + 1) % N
      rimI.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1)
    }
    this.makeVisual("Dish", dish, dishI, this.flat(0.3, 0.36, 0.46), 6, true, root)
    this.makeVisual("DishRim", rim, rimI, this.flat(0.6, 0.63, 0.7), 6, true, root)
    }

    // A small cluster of lights in the dish, and their glow on the dish itself.
    const pile = [
      [-3.5, 0, 1.5, 1.5],
      [2.5, 0, 0.5, 1.7],
      [0, 0, 5.5, 1.4],
      [-1, 0, -2.5, 1.5],
      [4.5, 0, 4.5, 1.3],
      [0.5, 1.6, 2, 1.5]
    ]
    for (const b of pile) {
      const m = this.makeMote(root, "FoodLight", b[3])
      m.obj.getTransform().setLocalPosition(new vec3(dx + b[0] * 0.8, dishY + 1.6 + b[1], dz + (b[2] - 1.5) * 0.8))
    }
    const pool = this.quadObject("DishGlow", root, this.glow(1, 0.78, 0.4, 0.35), 58)
    pool.getTransform().setLocalPosition(new vec3(dx, dishY + 0.4, dz))
    pool.getTransform().setLocalRotation(quat.angleAxis(-Math.PI / 2, vec3.right()))
    pool.getTransform().setLocalScale(new vec3(30, 30, 1))

    // The card: cream, a thin brown edge, brown script. It leans back at the far edge of the top.
    const card = global.scene.createSceneObject("SignCard")
    card.setParent(root)
    card.layer = this.sceneObject.layer
    const ct = card.getTransform()
    ct.setLocalPosition(new vec3(0, T + 6.6, -STAND_HZ + 3.2))
    ct.setLocalRotation(quat.angleAxis(-0.42, vec3.right()))
    let cw = 16.5
    let ch = 6.4
    if (cardNode) {
      // Lies on the modelled card, a hair above its face.
      const src = cardNode.getTransform()
      cw = 10.6
      ch = 4.1
      ct.setWorldRotation(src.getWorldRotation())
      ct.setWorldPosition(src.getWorldPosition().add(src.forward.uniformScale(0.15)))
    }
    const edge: number[] = []
    const edgeI: number[] = []
    const face: number[] = []
    const faceI: number[] = []
    this.quad(edge, edgeI, [-cw - 0.45, -ch - 0.45, -0.06], [cw + 0.45, -ch - 0.45, -0.06], [cw + 0.45, ch + 0.45, -0.06], [-cw - 0.45, ch + 0.45, -0.06])
    this.quad(face, faceI, [-cw, -ch, 0], [cw, -ch, 0], [cw, ch, 0], [-cw, ch, 0])
    if (!cardNode) {
      this.makeVisual("CardEdge", edge, edgeI, this.flat(0.3, 0.18, 0.09), 6, true, card)
      this.makeVisual("CardFace", face, faceI, this.flat(0.93, 0.86, 0.66), 7, true, card)
    }
    const label = global.scene.createSceneObject("SignText")
    label.setParent(card)
    label.layer = this.sceneObject.layer
    label.getTransform().setLocalPosition(new vec3(0, 0, 0.12))
    const text = label.createComponent("Component.Text") as Text
    if (this.signFont) {
      text.font = this.signFont
    }
    text.text = this.signLine1 + "\n" + this.signLine2
    text.horizontalAlignment = HorizontalAlignment.Center
    text.verticalAlignment = VerticalAlignment.Center
    text.worldSpaceRect = Rect.create(-cw + 1, cw - 1, -ch + 0.6, ch - 0.6)
    text.sizeToFit = true
    text.depthTest = true
    text.textFill.color = new vec4(0.1, 0.05, 0.02, 1)
    text.setRenderOrder(8)

    // Reaching, pointing or clicking at the top of the stand takes a piece.
    const touch = global.scene.createSceneObject("StandTouch")
    touch.setParent(root)
    touch.getTransform().setLocalPosition(new vec3(0, T + 5, 0))
    const collider = touch.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    shape.size = new vec3(STAND_HX * 2 + 4, 16, STAND_HZ * 2 + 4)
    collider.shape = shape
    const interactable = touch.createComponent(Interactable.getTypeName()) as Interactable
    interactable.onInteractorTriggerStart.add((e: InteractorEvent) => this.onStandTriggered(e))
  }

  private findChild(o: SceneObject, name: string): SceneObject | null {
    if (o.name === name) {
      return o
    }
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const r = this.findChild(o.getChild(i), name)
      if (r) {
        return r
      }
    }
    return null
  }

  /** A few fragments of the broken floor lying round the hole, clear of the pane and of the way up to it. */
  private buildRubble() {
    if (!this.rubblePrefab) {
      return
    }
    const holder = global.scene.createSceneObject("Rubble")
    holder.setParent(this.sceneObject)
    const inst = this.rubblePrefab.instantiate(holder)
    const toWorld = this.sceneObject.getTransform().getWorldTransform()
    // angle round the hole (degrees; the viewer arrives from 90) and distance beyond the lip, cm
    const spots = [
      [200, 4],
      [236, 11],
      [300, 3],
      [332, 20],
      [158, 6],
      [22, 26],
      [263, 5]
    ]
    let tinted: Material | null = null
    for (let i = 0; i < spots.length; i++) {
      const node = this.findChild(inst, "Rubble_0" + (i + 1))
      if (!node) {
        continue
      }
      // Toned to the sandy break colour of the slab rather than bright white.
      try {
        const rmv = node.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        if (!tinted) {
          tinted = rmv.mainMaterial.clone()
          ;(tinted.mainPass as any).baseColorFactor = new vec4(0.72, 0.66, 0.57, 1)
        }
        rmv.mainMaterial = tinted
      } catch (e) {
        // keeps the fragment as modelled
      }
      const a = (spots[i][0] / 180) * Math.PI
      const r = this.radiusAt(this.lipOut, a) + spots[i][1]
      const t = node.getTransform()
      t.setWorldPosition(toWorld.multiplyPoint(new vec3(Math.cos(a) * r, 0.15, Math.sin(a) * r)))
      t.setWorldRotation(quat.angleAxis(i * 1.7 + 0.4, vec3.up()).multiply(t.getWorldRotation()))
    }
  }

  // ---------------------------------------------------------------- sound

  private makeVoice(lowLatency: boolean): AudioComponent {
    const a = this.sceneObject.createComponent("Component.AudioComponent") as AudioComponent
    a.playbackMode = lowLatency ? Audio.PlaybackMode.LowLatency : Audio.PlaybackMode.LowPower
    return a
  }

  /** A quiet, sparse mix: a few shared voices, so only so many sounds can ever overlap. */
  private buildAudio() {
    try {
      for (let i = 0; i < 3; i++) {
        this.birdVoices.push(this.makeVoice(false))
      }
      for (let i = 0; i < 2; i++) {
        this.peckVoices.push(this.makeVoice(false))
        this.handVoices.push(this.makeVoice(true))
      }
      if (this.ambienceTrack) {
        this.ambience = this.makeVoice(false)
        this.ambience.audioTrack = this.ambienceTrack
        this.ambience.volume = this.ambienceLevel * this.masterVolume
        this.ambience.play(-1)
      }
    } catch (e) {
      print("FloorWindow: audio unavailable: " + e)
    }
  }

  /** Plays a one-shot on the first free voice of a group; dropped if they are all busy. */
  private playOne(voices: AudioComponent[], track: AudioTrackAsset, volume: number) {
    if (!track || this.recording) {
      return
    }
    for (const v of voices) {
      if (!v.isPlaying()) {
        try {
          v.audioTrack = track
          v.volume = Math.max(0, Math.min(1, volume * this.masterVolume))
          v.play(1)
        } catch (e) {
          // a missing or unsupported track must never stop the Lens
        }
        return
      }
    }
  }

  private pick(a: AudioTrackAsset, b: AudioTrackAsset, c: AudioTrackAsset | null): AudioTrackAsset {
    const list = [a, b, c].filter((t) => !!t)
    return list.length ? list[Math.floor(Math.random() * list.length)] : null
  }

  private updateAudio(dt: number) {
    this.clock += dt
    if (this.ambience) {
      // The sky is a little louder close to the hole and when looking down into it.
      const target = 0.04 + 0.06 * this.presence // soft, under the voices
      this.ambienceLevel += (target - this.ambienceLevel) * Math.min(1, dt * 1.5)
      this.ambience.volume = Math.max(0, Math.min(1, this.ambienceLevel * this.masterVolume))
    }
    this.cooTimer -= dt
    if (this.cooTimer <= 0) {
      this.cooTimer = 4 + Math.random() * 7
      let idle = 0
      for (const p of this.pigeons) {
        if (p.state === "idle" || p.state === "wander") {
          idle++
        }
      }
      if (idle > 0) {
        this.playOne(this.birdVoices, this.pick(this.cooTrack1, this.cooTrack2, this.cooTrack3), 0.3 + Math.random() * 0.12)
      }
    }
  }

  // ---------------------------------------------------------------- placement

  private updatePlacement(dt: number) {
    if (!this.autoPlace || !this.camera) {
      return
    }
    const t = this.getTransform()
    if (!this.placed) {
      // Give device tracking a few frames to report a real pose.
      this.placeFrames++
      if (this.placeFrames < 5) {
        return
      }
      const camT = this.camera.getTransform()
      const camPos = camT.getWorldPosition()
      let fwd = camT.back
      fwd = new vec3(fwd.x, 0, fwd.z)
      fwd = fwd.length > 0.01 ? fwd.normalize() : new vec3(0, 0, -1)
      const p = camPos.add(fwd.uniformScale(this.placeDistance))
      t.setWorldPosition(new vec3(p.x, camPos.y - this.eyeHeight, p.z))
      t.setWorldRotation(quat.lookAt(fwd.uniformScale(-1), vec3.up()))
      this.placed = true
      this.startFloorSearch()
      return
    }
    // Refine the height once from the real floor, if the device can see it.
    if (this.hitSession) {
      this.hitTime += dt
      const p = t.getWorldPosition()
      const camY = this.camera.getTransform().getWorldPosition().y
      const session = this.hitSession
      session.hitTest(new vec3(p.x, camY - 20, p.z), new vec3(p.x, camY - 260, p.z), (hit) => {
        if (!hit || this.hitSession !== session) {
          return
        }
        if (hit.normal.y > 0.85) {
          const cur = this.getTransform().getWorldPosition()
          this.getTransform().setWorldPosition(new vec3(cur.x, hit.position.y, cur.z))
          this.stopFloorSearch()
        }
      })
      if (this.hitTime > 4) {
        this.stopFloorSearch()
      }
    }
  }

  private startFloorSearch() {
    try {
      const worldQuery = require("LensStudio:WorldQueryModule") as WorldQueryModule
      const options = HitTestSessionOptions.create()
      options.filter = true
      this.hitSession = worldQuery.createHitTestSessionWithOptions(options)
      this.hitSession.start()
    } catch (e) {
      this.hitSession = null
    }
  }

  private stopFloorSearch() {
    if (this.hitSession) {
      try {
        this.hitSession.stop()
      } catch (e) {
        // ignore
      }
      this.hitSession = null
    }
  }

  // ---------------------------------------------------------------- crumbs

  private spawnCrumb(localPos: vec3): Crumb | null {
    if (this.crumbs.length >= 40 || !this.crumbsRoot) {
      return null
    }
    const s = 1.5 + Math.random() * 0.3
    const mote = this.makeMote(this.crumbsRoot, "Crumb", s)
    const obj = mote.obj
    const baseScale = new vec3(s, s, s)
    const startY = localPos.y
    const pos = new vec3(localPos.x, startY, localPos.z)
    const t = obj.getTransform()
    t.setLocalScale(baseScale)
    t.setLocalPosition(pos)
    const crumb: Crumb = {
      obj,
      pos,
      vel: new vec3((Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8),
      state: "held",
      hand: null,
      baseScale,
      bitesLeft: CRUMB_BITES,
      eaters: 0,
      slots: [],
      slotBase: Math.random() * Math.PI * 2,
      halo: mote.halo,
      phase: 0,
      trail: 0,
      age: 0,
      shrink: 1
    }
    this.crumbs.push(crumb)
    return crumb
  }

  /** Food on the pane calls more birds up from below. */
  private onFoodLanded() {
    const expected = this.pigeons.length + this.pending.length
    const room = Math.floor(this.pigeonCount) - expected
    if (room <= 0) {
      return
    }
    const n = Math.min(room, expected === 0 ? 1 : Math.random() < 0.55 ? 2 : 1)
    for (let i = 0; i < n; i++) {
      this.pending.push(0.4 + i * 1.3 + Math.random() * 0.8)
    }
    this.firstCalled = true
  }

  private updateCrumbs(dt: number) {
    for (let i = this.crumbs.length - 1; i >= 0; i--) {
      const c = this.crumbs[i]
      c.age += dt
      if (c.state === "cursor") {
        // Taken with a click: waits above the dish until the glass is clicked.
        c.obj.getTransform().setLocalPosition(new vec3(c.pos.x, c.pos.y + Math.sin(getTime() * 3) * 0.8, c.pos.z))
        continue
      }
      if (c.state === "held") {
        const hand = c.hand ? IK.HandInputData.getHand(c.hand) : null
        if (!hand || (c.age > 0.25 && !hand.isPinching())) {
          // The pinch ended without an event (e.g. tracking dropped out): let it go.
          if (c.hand) {
            this.letGo(c.hand)
          } else {
            c.state = "falling"
          }
        } else if (hand.isTracked()) {
          c.pos = this.worldToLocal(this.pinchPoint(c.hand))
          c.obj.getTransform().setLocalPosition(c.pos)
          // Remember how the hand is moving, for the toss.
          const prev = this.handPos[c.hand]
          if (prev && this.realDt > 0.001) {
            const inst = c.pos.sub(prev).uniformScale(1 / this.realDt)
            const k = Math.min(1, this.realDt * 16)
            this.handVel[c.hand] = this.handVel[c.hand].add(inst.sub(this.handVel[c.hand]).uniformScale(k))
          }
          this.handPos[c.hand] = c.pos
        }
        continue
      }
      if (c.state === "falling") {
        c.vel.y -= GRAVITY * dt
        c.pos = c.pos.add(c.vel.uniformScale(dt))
        // A faint trail of light behind it.
        c.trail += dt
        if (c.trail > 0.035) {
          c.trail = 0
          this.spawnSpark(c.pos, vec3.zero(), 0.4, 4.2)
        }
        // Dropped straight back onto the stand: it rejoins the pile.
        if (
          c.vel.y < 0 &&
          c.pos.y <= this.standTop + 2 &&
          c.pos.y > this.standTop - 12 &&
          Math.abs(c.pos.x - this.standX) < STAND_HX &&
          Math.abs(c.pos.z - this.standZ) < STAND_HZ
        ) {
          c.obj.destroy()
          this.crumbs.splice(i, 1)
          continue
        }
        const restY = c.baseScale.y * 0.5 + 0.3
        if (c.pos.y <= restY) {
          c.pos.y = restY
          if (Math.abs(c.vel.y) > 45) {
            // one small, dull bounce
            c.vel = new vec3(c.vel.x * 0.5, -c.vel.y * 0.22, c.vel.z * 0.5)
          } else {
            c.vel = vec3.zero()
            const onGlass = this.insideOutline(c.pos.x, c.pos.z, this.rimTop, 1.5)
            c.state = onGlass ? "onGlass" : "offGlass"
            c.age = 0
            if (onGlass) {
              this.spawnRipple(c.pos)
              this.onFoodLanded()
              this.playOne(this.handVoices, this.crumbLandTrack, 0.4)
            }
          }
        }
        c.obj.getTransform().setLocalPosition(c.pos)
      } else if (c.state === "offGlass" && c.age > 5) {
        // Out of the pigeons' reach: quietly goes away.
        c.shrink = Math.max(0, c.shrink - dt * 1.5)
      }
      const target = c.state === "onGlass" ? (c.bitesLeft <= 0 ? 0 : 0.35 + 0.65 * (c.bitesLeft / CRUMB_BITES)) : c.shrink
      c.shrink += (Math.max(0, target) - c.shrink) * Math.min(1, dt * 10)
      c.obj.getTransform().setLocalScale(c.baseScale.uniformScale(Math.max(0.001, c.shrink)))
      const gone = (c.state === "onGlass" && c.bitesLeft <= 0 && c.shrink < 0.06) || (c.state === "offGlass" && c.shrink <= 0.01)
      if (gone) {
        for (const p of this.pigeons) {
          if (p.crumb === c) {
            p.crumb = null
            p.slot = -1
          }
        }
        if (c.state === "onGlass") {
          // Eaten: what is left drifts apart as a few fading lights.
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + Math.random()
            this.spawnSpark(c.pos, new vec3(Math.cos(a) * 14, 10 + Math.random() * 16, Math.sin(a) * 14), 0.9 + Math.random() * 0.5, 3.4)
          }
        }
        c.obj.destroy()
        this.crumbs.splice(i, 1)
      }
    }
  }

  // ---------------------------------------------------------------- pigeons

  /** A new pigeon appears far below, beyond the hole, and flies up to land under the pane. */
  private spawnPigeon() {
    if (!this.pigeonPrefab || !this.pigeonsRoot) {
      return
    }
    const p = new Pigeon()
    p.holder = global.scene.createSceneObject("Pigeon_" + this.pigeons.length)
    p.holder.setParent(this.pigeonsRoot)
    p.pitchNode = global.scene.createSceneObject("Pitch")
    p.pitchNode.setParent(p.holder)
    const inst = this.pigeonPrefab.instantiate(p.pitchNode)
    const it = inst.getTransform()
    it.setLocalPosition(vec3.zero())
    it.setLocalRotation(quat.quatIdentity())
    // Age: the first bird is full grown, later ones are a mix of adults and young.
    let growth = 1
    if (this.pigeons.length > 0 && Math.random() < this.juvenileShare) {
      const lo = Math.max(0, Math.min(1, this.youngestGrowth))
      const hi = Math.max(lo, Math.min(1, this.oldestJuvenileGrowth))
      growth = lo + Math.random() * (hi - lo)
    }
    let ageScale = 1
    const grower = this.findGrowth(inst)
    if (grower) {
      // Young birds are part-way to the adult colouring, so the chick's yellow is a wash rather than a block.
      try {
        grower.colorStart = -0.6
        grower.colorEnd = 0.25
      } catch (e) {
        // colouring stays as the package sets it
      }
      grower.setGrowth(growth)
      // Same size curve as the pigeon's own growth script.
      const baby = typeof grower.babyScale === "number" ? grower.babyScale : 0.5
      const ease = typeof grower.easeOut === "number" ? grower.easeOut : 0.4
      const eased = growth + ease * (1 - (1 - growth) * (1 - growth) - growth)
      ageScale = baby + (1 - baby) * eased
    }
    const size = this.pigeonScale * (0.95 + Math.random() * 0.1)
    p.size = size * ageScale
    p.radius = BODY_RADIUS * p.size
    p.reach = BEAK_REACH * p.size
    p.pitchNode.getTransform().setLocalScale(new vec3(size, size, size))
    p.player = inst.getComponent("Component.AnimationPlayer") as AnimationPlayer
    if (p.player) {
      for (const name of ALL_CLIPS) {
        const clip = p.player.getClip(name)
        if (clip) {
          clip.disabled = false
          clip.weight = name === CLIP_FLAP ? 1 : 0
        }
      }
      p.player.playAll()
      // de-synchronise the flock
      const idle = p.player.getClip(CLIP_IDLE)
      if (idle) {
        p.idleRate = 0.85 + Math.random() * 0.3
      }
    }
    // Small birds take smaller steps.
    p.speedScale = (0.9 + Math.random() * 0.25) * (0.6 + 0.4 * ageScale)

    // Land in a clear spot: near food if there is any, otherwise somewhere on the pane,
    // always a body's width or more from every other bird and from where others are about to land.
    let food: Crumb | null = null
    for (const c of this.crumbs) {
      if (c.state === "onGlass" && c.bitesLeft > 0) {
        food = c
        break
      }
    }
    let bestX = 0
    let bestZ = 0
    let bestClear = -1e9
    for (let k = 0; k < 28; k++) {
      const a = Math.random() * Math.PI * 2
      let cx: number
      let cz: number
      if (food && k < 16) {
        const r = 26 + Math.random() * 22
        cx = food.pos.x + Math.cos(a) * r
        cz = food.pos.z + Math.sin(a) * r
      } else {
        const r = Math.sqrt(Math.random()) * this.minRadius * 0.75
        cx = Math.cos(a) * r
        cz = Math.sin(a) * r
      }
      const spot = this.clampToOutline(cx, cz, this.rimBot, 12)
      let clear = 60
      for (const o of this.pigeons) {
        const ox = o.state === "arrive" ? o.landX : o.x
        const oz = o.state === "arrive" ? o.landZ : o.z
        const d = Math.sqrt((spot.x - ox) * (spot.x - ox) + (spot.y - oz) * (spot.y - oz)) - (p.radius + o.radius)
        clear = Math.min(clear, d)
      }
      for (const c of this.crumbs) {
        if (c.state === "onGlass") {
          const d = Math.sqrt((spot.x - c.pos.x) * (spot.x - c.pos.x) + (spot.y - c.pos.z) * (spot.y - c.pos.z)) - 20
          clear = Math.min(clear, d)
        }
      }
      if (clear > bestClear) {
        bestClear = clear
        bestX = spot.x
        bestZ = spot.y
      }
    }
    p.landX = bestX
    p.landZ = bestZ

    // Start deep in the sky, out beyond the far side of the hole, so the bird is seen coming.
    const spread = (Math.random() - 0.5) * 0.9
    const cs = Math.cos(spread)
    const sn = Math.sin(spread)
    const dx = this.flyFromX * cs - this.flyFromZ * sn
    const dz = this.flyFromX * sn + this.flyFromZ * cs
    const depth = 420 + Math.random() * 160
    const out = depth * (0.9 + Math.random() * 0.4)
    p.startX = p.landX + dx * out
    p.startZ = p.landZ + dz * out
    p.startY = -depth
    p.flyDur = 4.2 + Math.random() * 1.4
    p.flyT = 0
    p.state = "arrive"
    p.clip = CLIP_FLAP
    p.x = p.startX
    p.y = p.startY
    p.z = p.startZ
    p.heading = Math.atan2(p.landX - p.startX, p.landZ - p.startZ)
    this.pigeons.push(p)
    this.applyPigeonTransform(p)
  }

  private findGrowth(o: SceneObject): any {
    for (const c of o.getComponents("Component.ScriptComponent")) {
      if (typeof (c as any).setGrowth === "function") {
        return c
      }
    }
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const r = this.findGrowth(o.getChild(i))
      if (r) {
        return r
      }
    }
    return null
  }

  /** The viewer has come up to the hole and is looking down into it: the first bird answers. */
  private updateApproach(dt: number) {
    if (!this.camera || (this.autoPlace && !this.placed) || this.closed) {
      return
    }
    const camT = this.camera.getTransform()
    const eye = this.worldToLocal(camT.getWorldPosition())
    const ahead = this.worldToLocal(camT.getWorldPosition().add(camT.back))
    const dx = ahead.x - eye.x
    const dy = ahead.y - eye.y
    const dz = ahead.z - eye.z

    // Birds come from the side of the hole away from the viewer.
    const flat = Math.sqrt(eye.x * eye.x + eye.z * eye.z)
    if (flat > 20) {
      this.flyFromX = -eye.x / flat
      this.flyFromZ = -eye.z / flat
    }
    const near = Math.max(0, Math.min(1, 1 - (flat - this.maxRadius) / 260))
    this.presence = near * (dy < -0.25 ? 1 : 0.55)
    if (this.firstCalled) {
      return
    }
    let looking = false
    if (flat < this.maxRadius + this.approachDistance && eye.y > 20 && dy < -0.25) {
      // Where the line of sight meets the floor.
      const t = -eye.y / dy
      looking = this.insideOutline(eye.x + dx * t, eye.z + dz * t, this.rimTop, -10)
    }
    this.lookTime = looking ? this.lookTime + dt : 0
    if (this.lookTime > 0.8) {
      this.firstCalled = true
      this.pending.push(0.5)
    }
  }

  private updateArrivals(dt: number) {
    if (this.closed) {
      return
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      this.pending[i] -= dt
      if (this.pending[i] <= 0) {
        this.pending.splice(i, 1)
        if (this.pigeons.length < Math.floor(this.pigeonCount)) {
          this.spawnPigeon()
        }
      }
    }
  }

  /** Flight up from the depths: fast at first, slowing into the landing. */
  private updateArrival(p: Pigeon, dt: number) {
    p.flyT += dt / p.flyDur
    const t = Math.min(1, p.flyT)
    const e = 1 - (1 - t) * (1 - t)
    p.x = p.startX + (p.landX - p.startX) * e
    p.z = p.startZ + (p.landZ - p.startZ) * e
    // Climbs steeply first and levels out under the pane.
    p.y = -0.6 + (p.startY + 0.6) * (1 - e) * (1 - e)
    // Tip the body back as it brakes to land.
    p.pitch = -0.5 * Math.max(0, (t - 0.75) / 0.25) * (1 - Math.max(0, (t - 0.94) / 0.06))
    this.setClip(p, CLIP_FLAP, dt)
    if (!p.flapPlayed && (1 - t) * p.flyDur <= 2.75) {
      // Timed so the settle at the end of the sound meets the touchdown.
      p.flapPlayed = true
      this.playOne(this.birdVoices, this.pick(this.flapTrack1, this.flapTrack2, null), 0.7)
    }
    if (t >= 1) {
      this.playOne(this.birdVoices, this.landTrack, 0.45)
      p.y = -0.6
      p.pitch = 0
      p.state = "idle"
      p.timer = 0.8 + Math.random() * 1.5
      p.reaction = 0
    }
    this.applyPigeonTransform(p)
  }

  /** Where a bird stands at place `k` round a piece of food (local XZ as a vec2). */
  private slotPoint(c: Crumb, k: number, reach: number): vec2 {
    const a = c.slotBase + (k / SLOTS) * Math.PI * 2
    const ring = reach + 2.5
    return new vec2(c.pos.x + Math.cos(a) * ring, c.pos.z + Math.sin(a) * ring)
  }

  /** The nearest free place at any piece of food, or -1. Places that fall outside the pane are skipped. */
  private freeSlotFor(p: Pigeon, c: Crumb): number {
    let best = -1
    let bestD = 1e9
    for (let k = 0; k < SLOTS; k++) {
      if (c.slots[k]) {
        continue
      }
      const s = this.slotPoint(c, k, p.reach)
      if (!this.insideOutline(s.x, s.y, this.rimBot, 7.5)) {
        continue
      }
      const d = (s.x - p.x) * (s.x - p.x) + (s.y - p.z) * (s.y - p.z)
      if (d < bestD) {
        bestD = d
        best = k
      }
    }
    if (best < 0 && c.eaters === 0) {
      // Food right at the edge: one bird can still get at it from the inside.
      return 0
    }
    return best
  }

  private freeCrumbFor(p: Pigeon): Crumb | null {
    let best: Crumb | null = null
    let bestD = 1e9
    for (const c of this.crumbs) {
      if (c.state !== "onGlass" || c.bitesLeft <= 0 || this.freeSlotFor(p, c) < 0) {
        continue
      }
      const d = (c.pos.x - p.x) * (c.pos.x - p.x) + (c.pos.z - p.z) * (c.pos.z - p.z) + c.eaters * 400
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
    return best
  }

  private releaseCrumb(p: Pigeon) {
    if (p.crumb) {
      p.crumb.eaters = Math.max(0, p.crumb.eaters - 1)
      if (p.slot >= 0 && p.crumb.slots[p.slot] === p) {
        p.crumb.slots[p.slot] = null
      }
      p.crumb = null
    }
    p.slot = -1
  }

  private updatePigeon(p: Pigeon, dt: number) {
    const reach = p.reach
    if (p.state === "arrive") {
      this.updateArrival(p, dt)
      return
    }
    p.timer -= dt

    // A crumb that has been eaten or removed frees the bird.
    if ((p.state === "seek" || p.state === "peck") && (!p.crumb || p.crumb.bitesLeft <= 0)) {
      this.releaseCrumb(p)
      p.state = "idle"
      p.timer = 0.6 + Math.random() * 1.5
    }

    // Notice food, after a short and slightly different delay for each bird.
    if (p.state === "idle" || p.state === "wander") {
      const c = this.freeCrumbFor(p)
      if (c) {
        p.reaction += dt
        if (p.reaction > 0.25 + (p.speedScale - 0.9) * 3) {
          p.crumb = c
          p.slot = this.freeSlotFor(p, c)
          c.slots[p.slot] = p
          c.eaters++
          p.state = "seek"
          p.reaction = 0
        }
      } else {
        p.reaction = 0
      }
    }

    let desiredClip = CLIP_IDLE
    let targetPitch = 0

    if (p.state === "idle") {
      if (p.timer <= 0) {
        if (Math.random() < 0.7) {
          p.state = "wander"
          const a = Math.random() * Math.PI * 2
          let waitAt: Crumb | null = null
          for (const c of this.crumbs) {
            if (c.state === "onGlass" && c.bitesLeft > 0) {
              waitAt = c
            }
          }
          if (waitAt && Math.random() < 0.65) {
            // No place at the food: hang about just behind the birds that are eating.
            const r = 30 + Math.random() * 16
            const w = this.clampToOutline(waitAt.pos.x + Math.cos(a) * r, waitAt.pos.z + Math.sin(a) * r, this.rimBot, 9)
            p.targetX = w.x
            p.targetZ = w.y
          } else {
            const r = Math.sqrt(Math.random()) * (this.radiusAt(this.rimBot, a) - 9)
            p.targetX = Math.cos(a) * r
            p.targetZ = Math.sin(a) * r
          }
        } else {
          // Looks round: a slow turn on the spot with a couple of small steps.
          p.turnTo = p.heading + (Math.random() - 0.5) * 1.8
          p.timer = 2 + Math.random() * 4
        }
      }
      if (p.turnTo !== null) {
        p.heading = this.turnTowards(p.heading, p.turnTo, 1.9 * dt)
        if (Math.abs(p.turnTo - p.heading) < 0.03) {
          p.turnTo = null
        } else {
          desiredClip = CLIP_WALK
          p.walkRate = 0.8
        }
      }
    } else if (p.state === "wander") {
      p.turnTo = null
      const arrived = this.moveTowards(p, p.targetX, p.targetZ, 9 * p.speedScale, 2, dt)
      p.walkRate = Math.max(0.7, Math.min(1.9, (9 * p.speedScale) / (64 * p.size)))
      desiredClip = CLIP_WALK
      if (arrived) {
        p.state = "idle"
        p.timer = 2 + Math.random() * 5
      }
    } else if (p.state === "seek" && p.crumb) {
      const c = p.crumb
      // Each bird has its own place in the ring round the food, far enough back that the beak,
      // not the feet, ends up under it; never further out than birds can stand.
      const place = this.slotPoint(c, Math.max(0, p.slot), reach)
      const stand = this.clampToOutline(place.x, place.y, this.rimBot, 7.5)
      const tx = stand.x
      const tz = stand.y
      const dist = Math.sqrt((tx - p.x) * (tx - p.x) + (tz - p.z) * (tz - p.z))
      let speed = 13
      desiredClip = CLIP_WALK
      if (dist > 38) {
        speed = 46
        desiredClip = CLIP_FLAP
      } else if (dist > 16) {
        speed = 26
        desiredClip = CLIP_HOP
      }
      p.turnTo = null
      p.walkRate = Math.max(0.7, Math.min(1.9, (speed * p.speedScale) / (64 * p.size)))
      const arrived = this.moveTowards(p, tx, tz, speed * p.speedScale, 1.5, dt)
      if (arrived) {
        p.state = "peck"
        p.peckPhase = Math.random() * 0.5
        p.bitten = false
      }
    } else if (p.state === "peck" && p.crumb) {
      const c = p.crumb
      const want = Math.atan2(c.pos.x - p.x, c.pos.z - p.z)
      p.heading = this.turnTowards(p.heading, want, 8 * dt)
      // Peck cycle: quick dip, quick return, short pause.
      p.peckPhase += dt * 1.35 * p.speedScale
      const ph = p.peckPhase % 1
      const dip = ph < 0.22 ? ph / 0.22 : ph < 0.42 ? 1 - (ph - 0.22) / 0.2 : 0
      targetPitch = dip * 0.75
      if (ph >= 0.2 && ph < 0.42 && !p.bitten) {
        p.bitten = true
        c.bitesLeft -= 1
        const sa = Math.random() * Math.PI * 2
        this.spawnSpark(c.pos, new vec3(Math.cos(sa) * 9, 8 + Math.random() * 10, Math.sin(sa) * 9), 0.7, 2.6)
        if (this.clock - this.lastPeckSound > 0.09) {
          this.lastPeckSound = this.clock
          this.playOne(this.peckVoices, this.pick(this.peckTrack1, this.peckTrack2, this.peckTrack3), 0.1 + Math.random() * 0.08)
        }
      }
      if (ph < 0.2) {
        p.bitten = false
      }
    }

    // Personal space: no bird stands inside another's body, whatever either is doing.
    // A bird that is eating holds its place; one walking to food gives way less than one idling.
    if (p.state !== "peck") {
      const settle = Math.min(1, dt * 14)
      for (const o of this.pigeons) {
        if (o === p || o.state === "arrive") {
          continue
        }
        const dx = p.x - o.x
        const dz = p.z - o.z
        const d2 = dx * dx + dz * dz
        const min = p.radius + o.radius
        if (d2 >= min * min) {
          continue
        }
        const d = Math.sqrt(d2)
        let share = 0.5
        if (o.state === "peck") {
          share = 1
        } else if (p.state === "seek" && o.state !== "seek") {
          share = 0.25
        } else if (p.state !== "seek" && o.state === "seek") {
          share = 0.75
        }
        // Birds exactly on top of each other part along an arbitrary direction.
        const nx = d > 0.01 ? dx / d : Math.cos(p.heading * 7.3)
        const nz = d > 0.01 ? dz / d : Math.sin(p.heading * 7.3)
        const push = (min - d) * share * settle
        p.x += nx * push
        p.z += nz * push
      }
    }
    const kept = this.clampToOutline(p.x, p.z, this.rimBot, 7)
    p.x = kept.x
    p.z = kept.y

    p.pitch += (targetPitch - p.pitch) * Math.min(1, dt * 30)
    this.setClip(p, desiredClip, dt)
    this.applyPigeonTransform(p)
  }

  /** Walks towards a point; returns true once within `stop` cm. */
  private moveTowards(p: Pigeon, tx: number, tz: number, speed: number, stop: number, dt: number): boolean {
    const dx = tx - p.x
    const dz = tz - p.z
    const d = Math.sqrt(dx * dx + dz * dz)
    if (d <= stop) {
      return true
    }
    p.heading = this.turnTowards(p.heading, Math.atan2(dx, dz), 5 * dt)
    const step = Math.min(d, speed * dt)
    p.x += (dx / d) * step
    p.z += (dz / d) * step
    return false
  }

  private turnTowards(from: number, to: number, maxStep: number): number {
    let diff = to - from
    while (diff > Math.PI) {
      diff -= Math.PI * 2
    }
    while (diff < -Math.PI) {
      diff += Math.PI * 2
    }
    return from + Math.max(-maxStep, Math.min(maxStep, diff))
  }

  private setClip(p: Pigeon, name: string, dt: number) {
    if (!p.player) {
      return
    }
    p.clip = name
    const k = Math.min(1, dt * 8)
    for (const n of ALL_CLIPS) {
      const clip = p.player.getClip(n)
      if (clip) {
        clip.weight += ((n === name ? 1 : 0) - clip.weight) * k
        // Steps keep pace with the ground covered, so feet do not slide.
        const rate = n === CLIP_WALK ? p.walkRate : n === CLIP_IDLE ? p.idleRate : 1
        clip.playbackSpeed = rate * (this.recording ? this.animSpeed : 1)
      }
    }
  }

  private applyPigeonTransform(p: Pigeon) {
    const t = p.holder.getTransform()
    // Feet on the underside of the pane, body hanging down into the sky.
    t.setLocalPosition(new vec3(p.x, p.y, p.z))
    const flip = quat.angleAxis(Math.PI, vec3.forward())
    t.setLocalRotation(quat.angleAxis(p.heading, vec3.up()).multiply(flip))
    p.pitchNode.getTransform().setLocalRotation(quat.angleAxis(p.pitch, vec3.right()))
    // Where the feet meet the pane it catches a little light.
    if (!p.contact && this.contactMat) {
      p.contact = this.quadObject("FootContact", this.sceneObject, this.contactMat, 58)
      p.contact.getTransform().setLocalRotation(quat.angleAxis(-Math.PI / 2, vec3.right()))
    }
    if (p.contact) {
      const down = p.state !== "arrive"
      p.contact.enabled = down
      if (down) {
        const sc = 120 * p.size
        p.contact.getTransform().setLocalPosition(new vec3(p.x, 0.2, p.z))
        p.contact.getTransform().setLocalScale(new vec3(sc, sc, 1))
      }
    }
  }

  // ---------------------------------------------------------------- frame loop

  private onUpdate() {
    const real = Math.min(getDeltaTime(), 0.05)
    this.realDt = real
    this.updatePlacement(real)
    if (this.glassFadeT < 1) {
      this.updateGlassFade(real)
    }
    this.updateLook()
    if (this.recording) {
      // Capturing the preview drops it to a couple of frames a second. Each such frame advances
      // the Lens by one fixed step, so a captured sequence plays back as steady motion.
      const now = Date.now()
      const raw = (now - this.lastWall) / 1000
      this.lastWall = now
      const STEP = 0.125
      if (raw < 0.15 || raw > 30) {
        this.animSpeed = 0
        this.simulate(0)
        return
      }
      this.animSpeed = STEP / raw
      for (let k = 0; k < 4; k++) {
        this.simulate(STEP / 4)
      }
      this.simClock += STEP
      return
    }
    this.simulate(real)
  }

  private simulate(dt: number) {
    this.updateApproach(dt)
    this.updateArrivals(dt)
    this.updateAudio(dt)
    this.updateGlowFx(dt)

    this.updateCrumbs(dt)
    for (const p of this.pigeons) {
      this.updatePigeon(p, dt)
    }
  }
}
