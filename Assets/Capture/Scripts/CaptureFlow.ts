// CaptureFlow.ts
// Owns: the area C loop (M1 basic version).
//   button -> card appears in front -> card glides to the catch point -> dove steals it ->
//   dove flies off forward with a light trail -> wait -> a bird returns carrying the shining card ->
//   user pokes / pinches the bird -> card drops to the catch point -> caught.
// @inputs: camera, card, card photo face, dove, return bird, capture button, trail, demo photo, tuning.
// Talks to other areas only through CaptureBus (Docs/CONTRACT_C.md).
// Must NOT: find other areas' objects by name.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { IK } from "InteractionKit.lspkg/IK"
import { CaptureBus } from "./CaptureBus"
import { CourierTrail } from "./CourierTrail"
import { CaptureResult, ImageRect, PhotoCapture } from "./PhotoCapture"
import { GestureShot, PhotoGestureDetector } from "./PhotoGestureDetector"
import { MagritteFlock } from "./MagritteFlock"
import { MemoryParticles } from "./MemoryParticles"
import { Viewfinder } from "./Viewfinder"
import { MemorySplatDrop } from "./MemorySplatDrop"
import { MemoryCourier } from "./MemoryCourier"
import { MemoryClient, MemoryUpdate } from "../../Memories/Scripts/MemoryClient"

enum Phase {
  Idle,
  CardAppear,
  CardToHand,
  DoveApproach,
  FlyOff,
  Waiting,
  ReturnIn,
  Circling,
  Drop,
  Caught,
  Countdown,
  Review
}

interface Move {
  obj: SceneObject
  from: vec3
  ctrl: vec3
  to: vec3
  dur: number
  t: number
  scaleFrom: number
  scaleTo: number
  faceMotion: boolean
  onDone: () => void
}

@component
export class CaptureFlow extends BaseScriptComponent {
  @ui.group_start("Scene")
  @input
  @allowUndefined
  @hint("The camera (the user's head). Found automatically when empty.")
  cameraObject: SceneObject

  @input
  @hint("Photo card root (the frame box)")
  card: SceneObject

  @input
  @hint("Mesh on the card that shows the photo")
  cardPhoto: RenderMeshVisual

  @input
  @hint("Courier dove that steals the card (stand-in until B's dove)")
  dove: SceneObject

  @input
  @hint("Bird that comes back carrying the card")
  returnBird: SceneObject

  @input
  @hint("3D button that takes the photo (poke or pinch it)")
  captureButton: SceneObject

  @input
  @allowUndefined
  trail: CourierTrail

  @input
  @allowUndefined
  @hint("Takes the real photo (camera). Empty: the demo photo is used.")
  photoCapture: PhotoCapture

  @input
  @allowUndefined
  @hint("Detects the photo gesture (pick the gesture on that component)")
  gestureDetector: PhotoGestureDetector

  @input
  @hint("Show the blue button too (always works, also in the editor)")
  showButton: boolean = true

  @input
  @allowUndefined
  @hint("Photo birds that bring the photo back. Empty: the single Return Bird is used.")
  flock: MagritteFlock

  @input
  @hint("Photo used until real capture exists (M2), and in demo mode")
  demoPhoto: Texture

  @input
  @allowUndefined
  @hint("Text that tells the user what to do next")
  hintText: Text
  @ui.group_end

  @ui.group_start("Hints")
  @input
  @hint("Show guidance texts. Switch off when E's onboarding takes over.")
  showHints: boolean = true

  @input
  @hint("Hint position: forward / up / right of the head (cm)")
  hintOffset: vec3 = new vec3(60, 14, 0)
  @ui.group_end

  @ui.group_start("Behaviour")
  @input
  @widget(new ComboBoxWidget([new ComboBoxItem("From hand", "hand"), new ComboBoxItem("In the air", "air")]))
  stealFrom: string = "hand"

  @input
  @hint("After the catch: pinch the photo to see it big, or it just stays in the hand")
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("Pull it big", "pull"),
      new ComboBoxItem("Stay in hand", "stay"),
      new ComboBoxItem("Magic particles", "particles")
    ])
  )
  revealMode: string = "pull"

  @input
  @allowUndefined
  @hint("Magic particles: the MemoryParticles component")
  particles: MemoryParticles

  @input
  @allowUndefined
  @hint("Magic particles: grows the splat memory where the particles land")
  splatDrop: MemorySplatDrop

  @input
  @allowUndefined
  @hint("TEST ONLY: a stand-in memory used when there is no real one (Preview without the server). Leave empty for the real flow.")
  testMemory: GaussianSplattingAsset

  @input
  @hint("Magic particles: where the memory lands when you let go")
  @widget(new ComboBoxWidget([new ComboBoxItem("Floor where you drop", "floor"), new ComboBoxItem("In your hand", "hand")]))
  landing: string = "floor"

  @input
  @hint("Magic particles: floor height below the eyes (cm), used when no floor is known")
  floorBelowHead: number = 150

  @input
  @hint("Size of the opened photo, times the card size")
  revealScale: number = 2.6

  @input
  @hint("Seconds the courier is away before birds return (fixed-delay mode)")
  returnDelay: number = 6

  @input
  @hint("When the birds return: after the fixed delay, or when the 3D memory is made (Justin's memory server)")
  @widget(new ComboBoxWidget([new ComboBoxItem("Fixed delay", "delay"), new ComboBoxItem("When memory is ready", "memory")]))
  returnMode: string = "delay"

  @input
  @hint("Memory mode: longest wait for the memory before the birds come back anyway (s)")
  maxMemoryWait: number = 90

  @input
  @hint("Courier flight speed when leaving (cm/s). Slower = user may follow it")
  flyOffSpeed: number = 45

  @input
  @hint("How far forward the courier flies before it vanishes (cm)")
  flyOffDistance: number = 400

  @input
  @hint("Card distance in front when it appears (cm)")
  cardDistance: number = 50

  @input
  @hint("Catch point: forward / down / right of the head (cm)")
  catchOffset: vec3 = new vec3(45, 12, 6)

  @input
  @hint("After the shot: ask Keep / Retake before the dove takes the photo, or go straight on")
  @widget(new ComboBoxWidget([new ComboBoxItem("Keep / Retake", "ask"), new ComboBoxItem("No check", "none")]))
  photoCheck: string = "ask"

  @input
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("Palette: one 3D bird per photo, photos on the left hand", "palette"),
      new ComboBoxItem("Classic: one photo at a time, flock returns", "classic")
    ])
  )
  @hint("Which flow runs after the dove takes the photo")
  flowMode: string = "palette"

  @input
  @allowUndefined
  @hint("Palette flow: birds, left-hand palette and memories (MemoryCourier)")
  courier: MemoryCourier

  @input
  @allowUndefined
  @hint("Corner brackets that show what the photo will contain during the countdown")
  viewfinder: Viewfinder

  @input
  @hint("Countdown before the photo (s), so the hands are out of the picture. 0 = no countdown.")
  countdownSeconds: number = 3

  @input
  @hint("Where the dropped photo lands: in front of you, or on your tracked left/right hand (follows it)")
  @widget(new ComboBoxWidget([new ComboBoxItem("In front", "front"), new ComboBoxItem("Left hand", "left"), new ComboBoxItem("Right hand", "right")]))
  catchAt: string = "front"

  @input
  @hint("Returning birds carry the photo card, or the card only appears when you poke a bird")
  @widget(new ComboBoxWidget([new ComboBoxItem("Birds carry the card", "carry"), new ComboBoxItem("Card appears on poke", "hidden")]))
  cardOnBirds: string = "carry"

  @input
  @hint("Circle the returning bird flies: distance in front, radius (cm). Within arm's reach so it can be poked.")
  circleDistance: number = 65

  @input
  circleRadius: number = 25

  @input
  @hint("Circling speed (radians per second)")
  circleSpeed: number = 0.4

  @input
  @hint("Extra yaw (deg) if the bird model faces the wrong way")
  modelYawOffset: number = 0
  @ui.group_end

  private phase: Phase = Phase.Idle
  private moves: Move[] = []
  private photoId = ""
  private waitLeft = 0
  private circleAngle = 0
  private carrier: SceneObject | null = null
  private cardBaseScale: vec3 = vec3.one()
  private doveBaseScale: vec3 = vec3.one()
  private birdBaseScale: vec3 = vec3.one()
  private photoMaterial: Material | null = null
  private headPos: vec3 = vec3.zero()
  private headFwd: vec3 = new vec3(0, 0, -1)
  private headRight: vec3 = vec3.right()
  private ready = false
  private demoMode = false
  private returnNow = false
  private photoCounter = 0
  private busUnsubs: (() => void)[] = []
  private hintTimer = 0
  private photoTex: Texture | null = null
  private returnTimer = 0
  private revealed = false
  private doveMat: Material | null = null
  private photoFov: number | null = null
  private pendingShot: GestureShot | null = null
  private countLeft = 0
  private countShown = -1
  private reviewRoot: SceneObject | null = null
  private pullHand: any = null
  private pulling = false
  private notPinchingFor = 0
  private cardInteractor: any = null
  private cardReleased = false
  private pullTime = 0
  private memoryAnchor: SceneObject | null = null
  private anchorFollowsHand = false
  private particlesLanded = false
  private memoryAsset: GaussianSplattingAsset | null = null
  private reviewPending: GestureShot | null = null
  private memoryClient: MemoryClient | null = null
  private memoryState: "none" | "working" | "ready" | "failed" = "none"
  private memoryNote = ""
  private waitElapsed = 0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanup())
  }

  private cleanup(): void {
    // CaptureBus is shared: drop our listeners so a re-spawned copy starts clean.
    // If we die while the photo is away, tell D and E the loop ended.
    if (this.phase >= Phase.FlyOff && this.phase <= Phase.Drop && this.photoId !== "") {
      CaptureBus.onCourierCancelled.invoke({ photoId: this.photoId })
    }
    this.ready = false
    const n = this.busUnsubs.length
    for (const u of this.busUnsubs) {
      try {
        u()
      } catch (e) {
        print("[CaptureFlow] cleanup: listener removal failed: " + e)
      }
    }
    this.busUnsubs = []
    print("[CaptureFlow] cleaned up (" + n + " bus listeners removed)")
  }

  private listen<T>(ev: { add(fn: (a: T) => void): (a: T) => void; remove(fn: (a: T) => void): void }, fn: (a: T) => void): void {
    ev.add(fn)
    this.busUnsubs.push(() => ev.remove(fn))
  }

  private resolveCamera(): SceneObject | null {
    if (this.cameraObject && !isNull(this.cameraObject)) return this.cameraObject
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const obj = global.scene.getRootObject(i)
      if (obj.getComponent("Component.Camera")) return obj
    }
    return null
  }

  // ---------- setup ----------

  private onStart(): void {
    const cam = this.resolveCamera()
    if (cam) this.cameraObject = cam
    if (!this.cameraObject || !this.card || !this.dove || !this.returnBird || !this.captureButton) {
      print("[CaptureFlow] ERROR: missing scene inputs")
      return
    }
    this.cardBaseScale = this.card.getTransform().getLocalScale()
    this.doveBaseScale = this.dove.getTransform().getLocalScale()
    this.birdBaseScale = this.returnBird.getTransform().getLocalScale()
    if (this.cardPhoto) {
      this.photoMaterial = this.cardPhoto.mainMaterial.clone()
      this.cardPhoto.mainMaterial = this.photoMaterial
    }
    this.card.enabled = false
    this.dove.enabled = false
    this.returnBird.enabled = false

    this.buildReviewButtons() // before the capture button gets its collider, so the copies stay plain
    this.makeInteractable(this.captureButton, 6, () => this.requestShot(null))
    if (this.gestureDetector) {
      const onShot = (shot: GestureShot) => this.requestShot(shot)
      const onProgress = (g: string, p: number) => this.onGestureProgress(g, p)
      this.gestureDetector.addShotListener(onShot)
      this.gestureDetector.addProgressListener(onProgress)
      const det = this.gestureDetector
      this.busUnsubs.push(() => {
        if (!det || isNull(det)) return
        det.removeShotListener(onShot)
        det.removeProgressListener(onProgress)
      })
    }
    this.makeInteractable(this.returnBird, 10, () => this.onBirdTouched())
    const cardInter = this.makeInteractable(this.card, 9, () => this.onCardTouched())
    cardInter.onTriggerEnd.add(() => this.onCardReleased())
    cardInter.onTriggerCanceled.add(() => this.onCardReleased())
    this.listen<{ photoId: string; memory?: any }>(CaptureBus.memoryReady, (a) => {
      if (a && a.photoId === this.photoId && this.memoryState !== "ready") {
        this.memoryState = "ready"
        if (a.memory && a.memory.asset) this.memoryAsset = a.memory.asset as GaussianSplattingAsset
        // The splat is on its way: let the landed particles hand over to it.
        if (this.particlesLanded && this.particles) this.particles.fadeOut(1.5, 2.5)
      }
    })
    this.listen<{ photoId: string; reason: string }>(CaptureBus.memoryFailed, (a) => {
      if (a && a.photoId === this.photoId && this.memoryState !== "ready") this.memoryState = "failed"
    })
    this.prepareDoveTint()
    if (CaptureBus.currentDoveTint) this.applyDoveTint(CaptureBus.currentDoveTint)
    this.listen<vec4>(CaptureBus.doveTint, (c) => this.applyDoveTint(c))
    if (this.flock) {
      const fl = this.flock
      const onTouch = (i: number) => this.onBirdTouched(i)
      fl.addTouchListener(onTouch)
      this.busUnsubs.push(() => {
        if (!fl || isNull(fl)) return
        fl.removeTouchListener(onTouch)
      })
    }

    this.listen<void>(CaptureBus.requestCapture, () => this.requestShot(null))
    this.listen<void>(CaptureBus.forceReturn, () => {
      // In Waiting: return now. Earlier: takes effect as soon as the courier is out of sight.
      if (this.phase === Phase.Waiting) this.waitLeft = 0
      this.returnNow = true
      if (this.paletteFlow()) this.courier.returnAllNow()
    })
    this.listen<void>(CaptureBus.demoStart, () => {
      this.demoMode = true
      if (this.photoCapture) this.photoCapture.demoMode = true
      this.startCapture(null)
    })

    this.registerUiForPhotos()
    if (this.paletteFlow()) {
      this.courier.hint = (text: string, seconds: number) => {
        if (this.phase === Phase.Countdown || this.phase === Phase.Review) return
        this.setHint(text)
        this.hintTimer = seconds
      }
    }

    if (this.hintText) this.hintText.getSceneObject().enabled = this.showHints
    this.placeButton()
    this.setHint(this.idleHint(false))
    this.ready = true
    print("[CaptureFlow] ready - poke the capture button")
  }

  private makeInteractable(obj: SceneObject, radius: number, onTrigger: () => void): Interactable {
    const collider = obj.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    // Radius is in world cm: undo the object's own scale.
    const sc = obj.getTransform().getWorldScale()
    shape.radius = radius / Math.max(0.0001, Math.max(sc.x, sc.y, sc.z))
    collider.shape = shape
    const inter = obj.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]
    inter.onTriggerStart.add((e) => {
      const it = e && e.interactor ? e.interactor : null
      print("[CaptureFlow] " + obj.name + " triggered by " + (it ? it.inputType + " / " + it.activeTargetingMode : "unknown"))
      if (obj === this.card) this.cardInteractor = it
      onTrigger()
    })
    return inter
  }

  // ---------- head helpers ----------

  private captureHead(): void {
    const t = this.cameraObject.getTransform()
    this.headPos = t.getWorldPosition()
    const look = t.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    let flat = new vec3(look.x, 0, look.z)
    if (flat.length < 0.01) flat = new vec3(0, 0, -1)
    this.headFwd = flat.normalize()
    this.headRight = this.headFwd.cross(vec3.up()).normalize()
  }

  private inFront(forward: number, up: number, right: number): vec3 {
    return this.headPos
      .add(this.headFwd.uniformScale(forward))
      .add(vec3.up().uniformScale(up))
      .add(this.headRight.uniformScale(right))
  }

  private catchPoint(): vec3 {
    const hand = this.handCatchPoint()
    if (hand) return hand
    return this.inFront(this.catchOffset.x, -this.catchOffset.y, this.catchOffset.z)
  }

  /** Just above the palm of the chosen hand, or null (front mode, or the hand isn't tracked). */
  private handCatchPoint(): vec3 | null {
    if (this.catchAt !== "left" && this.catchAt !== "right") return null
    try {
      const hand = IK.HandInputData.getHand(this.catchAt as any)
      if (!hand || !hand.isTracked()) return null
      const palm = hand.getPalmCenter()
      return palm ? palm.add(new vec3(0, 8, 0)) : null
    } catch (e) {
      return null
    }
  }

  // ---------- keep / retake ----------

  /** Two round buttons (copies of the capture button's look) with labels, under the card. */
  private buildReviewButtons(): void {
    try {
      const parent = this.captureButton.getParent()
      const root = global.scene.createSceneObject("CaptureReview")
      if (parent) root.setParent(parent)
      const make = (name: string, label: string, color: vec4, x: number, onTrigger: () => void) => {
        const disc = root.copySceneObject(this.captureButton)
        disc.name = name
        disc.getTransform().setLocalPosition(new vec3(x, 0, 0))
        disc.getTransform().setLocalRotation(quat.quatIdentity())
        const rmv = disc.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        if (rmv && rmv.mainMaterial) {
          const m = rmv.mainMaterial.clone()
          try {
            m.mainPass.baseColor = color
          } catch (e) {}
          rmv.mainMaterial = m
        }
        if (this.hintText) {
          const t = root.copySceneObject(this.hintText.getSceneObject())
          t.name = name + "Label"
          t.getTransform().setLocalPosition(new vec3(x, -6, 0))
          t.getTransform().setLocalRotation(quat.quatIdentity())
          const txt = t.getComponent("Component.Text") as Text
          if (txt) txt.text = label
          t.enabled = true
        }
        this.makeInteractable(disc, 5, onTrigger)
      }
      make("KeepButton", "Keep", new vec4(0.45, 1.0, 0.55, 1), -13, () => this.onReviewChoice("keep"))
      make("CancelButton", "Cancel", new vec4(1.0, 0.4, 0.4, 1), 0, () => this.onReviewChoice("cancel"))
      make("RetakeButton", "Retry", new vec4(1.0, 0.7, 0.35, 1), 13, () => this.onReviewChoice("retry"))
      root.enabled = false
      this.reviewRoot = root
    } catch (e) {
      print("[CaptureFlow] keep/retake buttons not built: " + e)
      this.reviewRoot = null
    }
  }

  private showReview(): void {
    if (!this.reviewRoot) {
      this.cardToHand()
      return
    }
    this.phase = Phase.Review
    this.hintTimer = 0
    this.setHint("Keep this photo?")
    const t = this.reviewRoot.getTransform()
    t.setWorldPosition(this.inFront(this.cardDistance - 3, -14, 0))
    this.reviewRoot.enabled = true
    this.faceCamera(this.reviewRoot)
  }

  /** Keep: the dove takes it. Cancel: throw it away, back to idle. Retry: countdown, new photo. */
  private onReviewChoice(choice: string): void {
    if (this.phase !== Phase.Review) return
    if (this.reviewRoot) this.reviewRoot.enabled = false
    print("[CaptureFlow] photo " + (choice === "keep" ? "kept" : choice === "cancel" ? "cancelled" : "retry"))
    if (choice === "keep") {
      if (this.stealFrom === "air") this.doveSteal()
      else this.cardToHand()
      return
    }
    this.card.enabled = false
    this.phase = Phase.Idle
    if (choice === "cancel") {
      CaptureBus.onCourierCancelled.invoke({ photoId: this.photoId })
      this.photoId = ""
      this.placeButton()
      this.setHint(this.idleHint(false))
      return
    }
    this.requestShot(null)
  }

  private handPalmOf(hand: any): vec3 | null {
    try {
      if (!hand || !hand.isTracked()) return null
      const palm = hand.getPalmCenter()
      return palm ? palm.add(new vec3(0, 6, 0)) : null
    } catch (e) {
      return null
    }
  }

  /** Button, gesture or bus: start the countdown (if any), then the photo. */
  private requestShot(shot: GestureShot | null): void {
    if (this.phase !== Phase.Idle && this.phase !== Phase.Caught) return
    if (this.paletteFlow() && !this.courier.canTakePhoto()) {
      this.setHint("Your doves are busy.\nWait for a bird to come back")
      this.hintTimer = 3
      return
    }
    const n = this.demoMode ? 0 : Math.round(this.countdownSeconds)
    if (n <= 0) {
      this.startCapture(shot)
      return
    }
    this.pendingShot = shot
    this.phase = Phase.Countdown
    this.countLeft = n
    this.countShown = -1
    this.hintTimer = 0
    if (this.gestureDetector) this.gestureDetector.setEnabled(false)
    this.captureButton.enabled = false
    this.showViewfinder(shot)
    print("[CaptureFlow] countdown " + n + " s (" + (shot ? shot.gesture : "button") + ")")
  }

  /** Brackets around the square the photo will contain: the two-hand frame, or the camera's centre. */
  private showViewfinder(shot: GestureShot | null): void {
    if (!this.viewfinder) return
    const camT = this.cameraObject.getTransform()
    const camPos = camT.getWorldPosition()
    const rot = camT.getWorldRotation()
    const right = rot.multiplyVec3(vec3.right())
    const up = rot.multiplyVec3(vec3.up())
    const fwd = rot.multiplyVec3(new vec3(0, 0, -1))
    let center: vec3
    let side: number
    if (shot && shot.frameCorners && shot.frameCorners.length >= 2) {
      // The crop is a square around the framed area (see PhotoCapture.cropAndScale).
      let c = vec3.zero()
      for (const p of shot.frameCorners) c = c.add(p)
      center = c.uniformScale(1 / shot.frameCorners.length)
      let w = 0
      let h = 0
      for (const p of shot.frameCorners) {
        const d = p.sub(center)
        w = Math.max(w, Math.abs(d.dot(right)) * 2)
        h = Math.max(h, Math.abs(d.dot(up)) * 2)
      }
      side = Math.max(w, h)
    } else {
      const dist = 70
      const fov = this.photoCapture ? this.photoCapture.squareFovDeg() : null
      const deg = fov && fov > 5 ? fov : 45
      center = camPos.add(fwd.uniformScale(dist))
      side = 2 * dist * Math.tan(((deg / 2) * Math.PI) / 180)
    }
    const toCam = camPos.sub(center)
    const look = toCam.length > 0.01 ? toCam.normalize() : fwd.uniformScale(-1)
    this.viewfinder.show(center, quat.lookAt(look, up), side)
  }

  private updateCountdown(dt: number): void {
    this.countLeft -= dt
    const shown = Math.ceil(this.countLeft)
    if (shown > 0 && shown !== this.countShown) {
      this.countShown = shown
      this.setHint("Hands down!\nPhoto in " + shown)
      this.sfx("countdown_tick", this.captureButton)
    }
    if (this.countLeft <= 0) {
      const shot = this.pendingShot
      this.pendingShot = null
      if (this.viewfinder) this.viewfinder.flash()
      this.startCapture(shot, true)
    }
  }

  private idleHint(again: boolean): string {
    const mode = this.gestureDetector ? this.gestureDetector.mode : "none"
    const what = again ? "another photo" : "a photo"
    let g = ""
    if (mode === "frame") g = "Frame it with both hands"
    else if (mode === "pinchHold") g = "Pinch and hold"
    else if (mode === "palmTap") g = "Tap your palm"
    else if (mode === "any") g = "Frame it with both hands"
    if (g !== "" && this.showButton) return g + "\nor poke the blue button for " + what
    if (g !== "") return g + "\nto take " + what
    return "Poke the blue button\nto take " + what
  }

  private onGestureProgress(gesture: string, p: number): void {
    if (this.phase !== Phase.Idle && this.phase !== Phase.Caught) return
    if (p > 0) this.setHint("Hold still...")
    else this.setHint(this.idleHint(this.phase === Phase.Caught))
  }

  private placeButton(): void {
    if (this.gestureDetector) this.gestureDetector.setEnabled(true)
    if (this.photoCapture) this.photoCapture.prewarm()
    if (!this.showButton) {
      this.captureButton.enabled = false
      return
    }
    this.captureHead()
    this.captureButton.getTransform().setWorldPosition(this.inFront(50, 4, 17))
    this.captureButton.enabled = true
  }

  private faceCamera(obj: SceneObject): void {
    const p = obj.getTransform().getWorldPosition()
    const toCam = this.cameraObject.getTransform().getWorldPosition().sub(p)
    if (toCam.length < 0.01) return
    obj.getTransform().setWorldRotation(quat.lookAt(toCam.normalize(), vec3.up()))
  }

  private sfx(name: string, at: SceneObject): void {
    CaptureBus.onSfx.invoke({ name, position: at.getTransform().getWorldPosition() })
  }

  // ---------- the loop ----------

  private startCapture(shot: GestureShot | null, fromCountdown: boolean = false): void {
    if (this.phase !== Phase.Idle && this.phase !== Phase.Caught && this.phase !== Phase.Countdown) return
    this.moves = []
    this.captureHead()
    this.pendingShot = null
    if (this.viewfinder && !fromCountdown) this.viewfinder.hide() // the countdown's own shot keeps its flash
    this.photoCounter++
    this.photoId = "photo_" + Date.now() + "_" + this.photoCounter
    const id = this.photoId
    this.returnNow = false
    if (this.gestureDetector) this.gestureDetector.setEnabled(false)
    const palette = this.paletteFlow()
    if (this.flock && !palette) this.flock.hideAll()
    this.photoTex = null
    this.photoFov = null
    this.pulling = false
    this.particlesLanded = false
    this.memoryAsset = null
    if (this.splatDrop && !palette) this.splatDrop.clear() // classic: a new photo replaces the old memory
    this.cardReleased = false
    this.anchorFollowsHand = false
    this.setCardVisible(true)
    if (this.particles && !palette) this.particles.hide()
    this.memoryState = "none"
    this.memoryNote = ""
    this.revealed = false
    print("[CaptureFlow] capture by " + (shot ? shot.gesture : "button"))

    // The card shows the photo as soon as it exists (camera copy can take a frame or a still ~1-3 s).
    if (this.photoCapture) {
      this.setCardPhoto(null)
      this.photoCapture.capture(this.frameRect(shot), (r: CaptureResult) => {
        if (!this.ready || this.photoId !== id) return
        this.setCardPhoto(r.texture)
        this.photoFov = r.fovDeg
        print("[CaptureFlow] photo from " + r.source + " " + r.width + "x" + r.height)
        if (r.texture) {
          CaptureBus.onPhotoTaken.invoke({ photoId: id, texture: r.texture, width: r.width, height: r.height })
        }
      })
    } else {
      this.setCardPhoto(this.demoPhoto)
      if (this.demoPhoto) {
        CaptureBus.onPhotoTaken.invoke({
          photoId: id,
          texture: this.demoPhoto,
          width: this.demoPhoto.getWidth(),
          height: this.demoPhoto.getHeight()
        })
      }
    }
    this.captureButton.enabled = false
    this.returnBird.enabled = false

    // Card pops up in front of the user.
    const p = this.inFront(this.cardDistance, -3, 0)
    this.card.enabled = true
    this.card.getTransform().setWorldPosition(p)
    this.faceCamera(this.card)
    this.phase = Phase.CardAppear
    this.sfx("shutter", this.card)
    this.sfx("card_appear", this.card)
    this.addMove(this.card, p, p, p, 0.5, 0.01, 1, false, () => {
      if (this.photoCheck !== "none" && !this.demoMode) {
        this.showReview()
      } else if (this.stealFrom === "air") {
        this.doveSteal()
      } else {
        this.cardToHand()
      }
    })
  }

  private setCardPhoto(tex: Texture | null): void {
    if (!this.photoMaterial || !this.photoMaterial.mainPass) {
      print("[CaptureFlow] WARNING: card photo material has no pass, photo not shown")
      return
    }
    // Until the photo arrives the face stays plain bright (no texture = base colour).
    if (tex) this.photoMaterial.mainPass.baseTex = tex
    if (tex) this.photoTex = tex
  }

  /** Two-hand frame: the rectangle the fingers span, in camera-image coords. */
  private frameRect(shot: GestureShot | null): ImageRect | null {
    if (!shot || !shot.frameCorners || !this.photoCapture) return null
    let minX = 1, minY = 1, maxX = 0, maxY = 0, n = 0
    for (const c of shot.frameCorners) {
      const uv = this.photoCapture.worldToImage(c)
      if (!uv) continue
      minX = Math.min(minX, uv.x); minY = Math.min(minY, uv.y)
      maxX = Math.max(maxX, uv.x); maxY = Math.max(maxY, uv.y)
      n++
    }
    if (n < 2 || maxX - minX < 0.05 || maxY - minY < 0.05) return null
    return { min: new vec2(Math.max(0, minX), Math.max(0, minY)), max: new vec2(Math.min(1, maxX), Math.min(1, maxY)) }
  }

  /** Our UI never appears in photos (ARSnapshot keeps these out of the AR layer). */
  private registerUiForPhotos(): void {
    const snap = this.photoCapture ? this.photoCapture.arSnapshot : null
    if (!snap) return
    const add = (o: SceneObject | null) => {
      if (o) snap.addUiRoot(o)
    }
    add(this.hintText ? this.hintText.getSceneObject() : null)
    add(this.captureButton)
    add(this.reviewRoot)
    add(this.card)
    add(this.viewfinder ? this.viewfinder.meshObject() : null)
    if (this.courier && this.courier.palette) add(this.courier.palette.container())
  }

  /** The palette flow is on (and its courier is wired). */
  private paletteFlow(): boolean {
    return this.flowMode !== "classic" && !!this.courier
  }

  private cardToHand(): void {
    this.phase = Phase.CardToHand
    this.setHint("Your photo! Hold out your hand")
    const from = this.card.getTransform().getWorldPosition()
    const to = this.catchPoint()
    const ctrl = vec3.lerp(from, to, 0.5).add(new vec3(0, 6, 0))
    this.sfx("card_to_hand", this.card)
    this.addMove(this.card, from, ctrl, to, 1.2, 1, 0.85, false, () => this.doveSteal())
  }

  private doveSteal(): void {
    this.phase = Phase.DoveApproach
    this.setHint("Look, a dove is coming!")
    const target = this.card.getTransform().getWorldPosition()
    const start = this.inFront(260, 70, -90)
    const ctrl = this.inFront(120, 50, 40)
    this.dove.enabled = true
    this.dove.getTransform().setWorldPosition(start)
    this.sfx("dove_arrive", this.dove)
    if (this.trail) this.trail.startTrail(this.dove)
    this.addMove(this.dove, start, ctrl, target.add(new vec3(0, 6, 0)), 2.6, 0.6, 1, true, () => {
      this.carrier = this.dove
      this.sfx("dove_steal", this.dove)
      this.flyOff()
    })
  }

  private flyOff(): void {
    this.phase = Phase.FlyOff
    this.setHint("The dove took your photo! Follow it with your eyes")
    this.captureHead()
    const from = this.dove.getTransform().getWorldPosition()
    const to = this.inFront(this.flyOffDistance, 110, 30)
    const ctrl = this.inFront(this.flyOffDistance * 0.4, 20, -40)
    const speed = Math.max(5, this.flyOffSpeed) * (this.demoMode ? 2 : 1)
    const dur = Math.max(3, from.distance(to) / speed)
    this.sfx("dove_depart", this.dove)
    CaptureBus.onCourierDeparted.invoke({ photoId: this.photoId })
    const palette = this.paletteFlow()
    if (this.returnMode === "memory" && !palette) this.startMemory()
    this.addMove(this.dove, from, ctrl, to, dur, 1, 0.15, true, () => {
      this.dove.enabled = false
      this.card.enabled = false
      this.carrier = null
      if (this.trail) this.trail.stopTrail()
      if (palette) {
        // The courier takes it from here; the user can take the next photo right away.
        this.courier.addPhoto(this.photoId, this.photoTex ? this.photoTex : this.demoPhoto, this.photoFov)
        if (this.returnNow || this.demoMode) this.courier.returnAllNow()
        this.phase = Phase.Idle
        this.placeButton()
        this.setHint("The dove is turning your photo into a memory.\nA bird will bring it back")
        this.hintTimer = 4
        return
      }
      this.phase = Phase.Waiting
      this.setHint("Wait... the dove is carrying your memory away")
      const delay = this.demoMode ? Math.min(this.returnDelay, 2) : this.returnDelay
      this.waitLeft = this.returnNow ? 0 : Math.max(0, delay)
      this.waitElapsed = 0
    })
  }

  /** Memory mode: turn the photo into a 3D memory on Justin's server while the dove is away. */
  private startMemory(): void {
    const id = this.photoId
    const tex = this.photoTex ? this.photoTex : this.demoPhoto
    this.memoryState = "working"
    CaptureBus.memoryStarted.invoke({ photoId: id })
    const fail = (reason: string) => {
      print("[CaptureFlow] memory failed: " + reason)
      if (this.photoId === id) CaptureBus.memoryFailed.invoke({ photoId: id, reason })
    }
    try {
      if (!this.memoryClient) this.memoryClient = new MemoryClient(this)
      if (!this.memoryClient.isConfigured) {
        fail("memory server not configured (Assets/Local/memory-server.json)")
        return
      }
      if (!tex) {
        fail("no photo")
        return
      }
      print("[CaptureFlow] making memory, fov " + (this.photoFov ? this.photoFov.toFixed(1) : "unknown"))
      this.memoryClient
        .makeMemory(tex, this.photoFov, (u: MemoryUpdate) => {
          if (!this.ready || this.photoId !== id) return
          this.memoryNote = u.status + (u.etaSeconds ? " ~" + Math.round(u.etaSeconds) + " s" : "")
        })
        .then((result) => {
          if (!this.ready || this.photoId !== id) return
          print("[CaptureFlow] memory ready: " + result.splats + " splats in " + result.seconds.toFixed(1) + " s")
          CaptureBus.memoryReady.invoke({ photoId: id, memory: result })
        })
        .catch((e) => {
          if (!this.ready || this.photoId !== id) return
          fail("" + e)
        })
    } catch (e) {
      fail("" + e)
    }
  }

  private birdReturn(): void {
    this.phase = Phase.ReturnIn
    this.setHint("A bird is bringing your photo back")
    this.captureHead()
    const start = this.inFront(350, 120, 60)
    this.circleAngle = 0
    const circleStart = this.circlePoint(this.circleAngle)
    const hideCard = this.cardOnBirds === "hidden"
    this.card.enabled = !hideCard
    this.card.getTransform().setLocalScale(this.cardBaseScale.uniformScale(0.6))
    if (this.flock) {
      // Photo birds: they fly in on their own; the carrier follows the circle point.
      this.flock.setPhoto(this.photoTex ? this.photoTex : this.demoPhoto)
      this.flock.setCenter(circleStart)
      this.flock.launch(start)
      this.carrier = hideCard ? null : this.flock.carrierObject()
      this.returnTimer = 3
      this.sfx("flock_return", this.card)
      CaptureBus.onCourierReturned.invoke({ photoId: this.photoId, birdCount: this.flock.activeCount() })
      return
    }
    this.returnBird.enabled = true
    this.returnBird.getTransform().setWorldPosition(start)
    this.carrier = this.returnBird
    this.sfx("flock_return", this.returnBird)
    CaptureBus.onCourierReturned.invoke({ photoId: this.photoId, birdCount: 1 })
    const ctrl = this.inFront(200, 60, -60)
    this.addMove(this.returnBird, start, ctrl, circleStart, 3.5, 0.3, 1, true, () => {
      this.phase = Phase.Circling
      this.setHint("Poke the bird to get your photo back")
    })
  }

  private circlePoint(angle: number): vec3 {
    const c = this.inFront(this.circleDistance, -1, 0)
    return c
      .add(this.headRight.uniformScale(Math.cos(angle) * this.circleRadius))
      .add(vec3.up().uniformScale(Math.sin(angle * 2) * 5))
      .add(this.headFwd.uniformScale(Math.sin(angle) * this.circleRadius * 0.5))
  }

  private onBirdTouched(index: number = -1): void {
    if (this.phase !== Phase.Circling && this.phase !== Phase.ReturnIn) return
    this.moves = this.moves.filter((m) => m.obj !== this.returnBird)
    if (!this.card.enabled) {
      // "Card appears on poke": the photo pops out of the bird that was touched.
      let bird: SceneObject | null = this.flock ? this.flock.birdObject(index) : null
      if (!bird && this.flock) bird = this.flock.carrierObject()
      if (!bird) bird = this.returnBird
      this.card.enabled = true
      this.card.getTransform().setWorldPosition(bird.getTransform().getWorldPosition().add(new vec3(0, -6, 0)))
      this.card.getTransform().setLocalScale(this.cardBaseScale.uniformScale(0.6))
      this.faceCamera(this.card)
    }
    this.phase = Phase.Drop
    this.setHint(this.catchAt === "left" ? "Catch it!\nHold out your left hand" : this.catchAt === "right" ? "Catch it!\nHold out your right hand" : "Catch it!")
    this.carrier = null
    this.sfx("card_drop", this.card)
    this.captureHead()
    const from = this.card.getTransform().getWorldPosition()
    const to = this.catchPoint()
    const ctrl = new vec3((from.x + to.x) / 2, Math.max(from.y, to.y) + 5, (from.z + to.z) / 2)
    this.addMove(this.card, from, ctrl, to, 0.9, 0.6, 1, false, () => {
      this.phase = Phase.Caught
      this.setHint(
        this.revealMode === "pull"
          ? "You caught your memory!\nPinch it to see it big"
          : this.revealMode === "particles" && this.availableMemory()
            ? "You caught your memory!\nPinch it and pull the magic out"
            : this.revealMode === "particles"
            ? "You caught your memory!\nPinch it to see it big"
            : "You caught your memory!"
      )
      this.hintTimer = 4
      this.faceCamera(this.card)
      this.sfx("card_catch", this.card)
      CaptureBus.onPhotoCaught.invoke({ photoId: this.photoId, handPosition: to })
      this.placeButton()
    })
    // The birds leave.
    if (this.flock) {
      this.flock.scatter(this.inFront(380, 140, -120))
      return
    }
    const bFrom = this.returnBird.getTransform().getWorldPosition()
    const bTo = this.inFront(380, 140, -120)
    this.addMove(this.returnBird, bFrom, bFrom.add(new vec3(0, 40, 0)), bTo, 4, 1, 0.2, true, () => {
      this.returnBird.enabled = false
    })
  }

  /** One cloned material for both of our doves, so A's hatch colour can be applied. */
  private prepareDoveTint(): void {
    const visuals: RenderMeshVisual[] = []
    const collect = (o: SceneObject) => {
      const comps = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      for (let i = 0; i < comps.length; i++) visuals.push(comps[i])
      for (let i = 0; i < o.getChildrenCount(); i++) collect(o.getChild(i))
    }
    collect(this.dove)
    collect(this.returnBird)
    for (let i = 0; i < visuals.length; i++) {
      const v = visuals[i]
      if (!v || isNull(v.mainMaterial)) continue
      if (!this.doveMat) this.doveMat = v.mainMaterial.clone()
      v.mainMaterial = this.doveMat
    }
  }

  private applyDoveTint(c: vec4): void {
    if (!this.doveMat || !this.doveMat.mainPass) return
    try {
      // Imported glTF doves use baseColorFactor; Lens Studio materials use baseColor.
      const pass = this.doveMat.mainPass as any
      if (pass.baseColorFactor !== undefined) pass.baseColorFactor = c
      else pass.baseColor = c
      print("[CaptureFlow] dove tint " + c.x.toFixed(2) + " " + c.y.toFixed(2) + " " + c.z.toFixed(2))
    } catch (e) {
      print("[CaptureFlow] dove tint not applied: " + e)
    }
  }

  /** The card itself: while carried it counts as touching the bird; once caught it opens big. */
  private onCardTouched(): void {
    if (this.phase === Phase.Circling || this.phase === Phase.ReturnIn) {
      this.onBirdTouched()
      return
    }
    if (this.phase === Phase.Caught && this.revealMode === "particles" && this.availableMemory()) {
      this.startPull()
      return
    }
    // Particles need a memory to become; without one the photo opens big instead.
    const pullBig = this.revealMode === "pull" || (this.revealMode === "particles" && !this.availableMemory())
    if (this.phase !== Phase.Caught || !pullBig) return
    for (let i = 0; i < this.moves.length; i++) if (this.moves[i].obj === this.card) return
    this.captureHead()
    const from = this.card.getTransform().getWorldPosition()
    const k = Math.max(1, this.revealScale)
    if (!this.revealed) {
      this.revealed = true
      this.captureButton.enabled = false
      if (this.gestureDetector) this.gestureDetector.setEnabled(false)
      const to = this.inFront(75, -3, 0)
      const ctrl = new vec3((from.x + to.x) / 2, Math.max(from.y, to.y) + 8, (from.z + to.z) / 2)
      this.sfx("memory_open", this.card)
      this.addMove(this.card, from, ctrl, to, 1.0, 1, k, false, () => {
        this.faceCamera(this.card)
        this.setHint("Your memory\nPinch it again to put it back")
        this.hintTimer = 3
        CaptureBus.onMemoryOpened.invoke({
          photoId: this.photoId,
          worldPosition: to,
          worldRotation: this.card.getTransform().getWorldRotation()
        })
      })
    } else {
      this.revealed = false
      const to = this.catchPoint()
      const ctrl = new vec3((from.x + to.x) / 2, Math.max(from.y, to.y) + 4, (from.z + to.z) / 2)
      this.addMove(this.card, from, ctrl, to, 0.8, k, 1, false, () => {
        this.faceCamera(this.card)
        this.setHint(this.idleHint(true))
        this.placeButton()
      })
    }
  }

  // ---------- magic particles ----------

  /** The memory the particles become: the real one, else the test stand-in, else null. */
  private availableMemory(): GaussianSplattingAsset | null {
    if (this.memoryAsset) return this.memoryAsset
    if (this.testMemory) return this.testMemory
    return null
  }

  /** Midpoint of thumb and index tip, or null. */
  private pinchPoint(hand: any): vec3 | null {
    try {
      if (!hand || !hand.isTracked()) return null
      return hand.thumbTip.position.add(hand.indexTip.position).uniformScale(0.5)
    } catch (e) {
      return null
    }
  }

  /** The pinching hand closest to the card. */
  private findPullHand(): any {
    const cardPos = this.card.getTransform().getWorldPosition()
    let best: any = null
    let bestD = 1e9
    const names = ["left", "right"]
    for (let i = 0; i < names.length; i++) {
      try {
        const h = IK.HandInputData.getHand(names[i] as any)
        if (!h || !h.isTracked() || !h.isPinching()) continue
        const p = this.pinchPoint(h)
        if (!p) continue
        const d = p.distance(cardPos)
        if (d < bestD) {
          bestD = d
          best = h
        }
      } catch (e) {}
    }
    return best
  }

  private startPull(): void {
    if (!this.particles || this.pulling) return
    if (!this.cardPhoto) return
    this.captureHead()
    this.pulling = true
    this.revealed = true
    this.notPinchingFor = 0
    this.pullHand = this.findPullHand()
    this.captureButton.enabled = false
    if (this.gestureDetector) this.gestureDetector.setEnabled(false)
    this.cardReleased = false
    this.pullTime = 0
    this.particles.pullFrom(this.card, this.cardPhoto, this.photoTex ? this.photoTex : this.demoPhoto, this.cameraObject)
    // Keep the card (its collider holds the pinch) but hide its picture: the photo is now particles.
    this.setCardVisible(false)
    this.sfx("memory_pull", this.card)
    this.hintTimer = 0
    this.setHint(this.landing === "hand" ? "Hold your memory\nand let go" : "Carry your memory\nand let go where it should live")
    print("[CaptureFlow] pulling particles with " + (this.pullHand ? "a tracked hand" : "no tracked hand"))
  }

  private onCardReleased(): void {
    if (this.pulling) this.cardReleased = true
  }

  /** Where the pinch is: the tracked pinching hand, else the interactor's end point. */
  private currentPullPoint(): vec3 | null {
    const p = this.pinchPoint(this.pullHand)
    if (p) return p
    try {
      const it = this.cardInteractor
      if (it && it.endPoint) return it.endPoint as vec3
    } catch (e) {}
    return null
  }

  private setCardVisible(on: boolean): void {
    const walk = (o: SceneObject) => {
      const comps = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      for (let i = 0; i < comps.length; i++) comps[i].enabled = on
      for (let i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
    }
    walk(this.card)
  }

  private updatePull(dt: number): void {
    if (!this.pullHand) this.pullHand = this.findPullHand()
    const p = this.currentPullPoint()
    if (p) {
      this.particles.setTarget(p)
      this.card.getTransform().setWorldPosition(p)
    }
    // Released: the card's pinch ended, or the tracked hand stopped pinching (short grace).
    let pinching = true
    try {
      if (this.pullHand) pinching = this.pullHand.isPinching()
    } catch (e) {}
    this.notPinchingFor = pinching ? 0 : this.notPinchingFor + dt
    // Safety: never stay stuck carrying if the release signal is missed.
    this.pullTime += dt
    if (!this.cardReleased && this.notPinchingFor < 0.15 && this.pullTime < 20) return
    this.pulling = false
    this.card.enabled = false
    this.setCardVisible(true)
    const at = p ? p : this.card.getTransform().getWorldPosition()
    const floorY = this.headPos.y - Math.max(20, this.floorBelowHead)
    const mode = this.landing === "hand" ? "hand" : "floor"
    this.setHint(mode === "hand" ? "Your memory is in your hand" : "Your memory lands here")
    this.hintTimer = 3
    this.anchorFollowsHand = mode === "hand"
    this.particles.release(mode, at, floorY, (spot: vec3) => this.onParticlesLanded(spot, mode))
  }

  private onParticlesLanded(spot: vec3, mode: string): void {
    if (!this.memoryAnchor) {
      this.memoryAnchor = global.scene.createSceneObject("MemoryAnchor")
      this.memoryAnchor.setParent(this.getSceneObject())
    }
    const t = this.memoryAnchor.getTransform()
    t.setWorldPosition(spot)
    // Face the user, upright.
    const toUser = this.headPos.sub(spot)
    let flat = new vec3(toUser.x, 0, toUser.z)
    if (flat.length < 0.01) flat = new vec3(0, 0, 1)
    t.setWorldRotation(quat.lookAt(flat.normalize(), vec3.up()))
    this.sfx("memory_land", this.memoryAnchor)
    this.particlesLanded = true
    // The splat grows out of the particles, which fade into it.
    const mem = this.availableMemory()
    if (mem && this.splatDrop && this.memoryAnchor) {
      this.splatDrop.show(mem, this.memoryAnchor, mode)
      if (this.particles) this.particles.fadeOut(0.4, 1.4)
    } else if (this.memoryState === "ready" && this.particles) {
      this.particles.fadeOut(1.5, 2.5)
    }
    print("[CaptureFlow] memory landed (" + mode + ") at " + spot.x.toFixed(0) + " " + spot.y.toFixed(0) + " " + spot.z.toFixed(0))
    CaptureBus.onMemoryOpened.invoke({
      photoId: this.photoId,
      worldPosition: spot,
      worldRotation: t.getWorldRotation(),
      anchor: this.memoryAnchor,
      landing: mode
    })
    this.placeButton()
  }

  // ---------- per frame ----------

  private onUpdate(): void {
    if (!this.ready) return
    const dt = getDeltaTime()
    if (this.phase === Phase.Countdown) this.updateCountdown(dt)
    if (this.pulling && this.particles) this.updatePull(dt)
    if (this.anchorFollowsHand && this.particles) {
      const palm = this.handPalmOf(this.pullHand)
      if (palm) {
        this.particles.setAnchor(palm)
        if (this.memoryAnchor) this.memoryAnchor.getTransform().setWorldPosition(palm)
      }
    }

    // Caught on a hand: the photo rests on the palm and follows it (not while opened big).
    if (this.phase === Phase.Caught && !this.revealed && (this.catchAt === "left" || this.catchAt === "right")) {
      let moving = false
      for (let i = 0; i < this.moves.length; i++) if (this.moves[i].obj === this.card) moving = true
      const p = moving ? null : this.handCatchPoint()
      if (p) {
        const t = this.card.getTransform()
        t.setWorldPosition(vec3.lerp(t.getWorldPosition(), p, Math.min(1, dt * 12)))
        this.faceCamera(this.card)
      }
    }

    // Run moves (copy: callbacks may add new moves).
    const active = this.moves.slice()
    for (let i = 0; i < active.length; i++) {
      const m = active[i]
      if (this.moves.indexOf(m) < 0) continue
      m.t = Math.min(1, m.t + dt / m.dur)
      const e = m.t < 0.5 ? 2 * m.t * m.t : 1 - Math.pow(-2 * m.t + 2, 2) / 2
      const pos = this.bezier(m.from, m.ctrl, m.to, e)
      const tr = m.obj.getTransform()
      if (m.faceMotion) {
        const ahead = this.bezier(m.from, m.ctrl, m.to, Math.min(1, e + 0.02))
        this.faceAlong(m.obj, ahead.sub(pos))
      }
      tr.setWorldPosition(pos)
      const base = m.obj === this.card ? this.cardBaseScale : m.obj === this.dove ? this.doveBaseScale : this.birdBaseScale
      const s = m.scaleFrom + (m.scaleTo - m.scaleFrom) * e
      tr.setLocalScale(base.uniformScale(s))
      if (m.t >= 1) {
        this.moves.splice(this.moves.indexOf(m), 1)
        m.onDone()
      }
    }

    // Waiting for the memory (M1: fixed delay).
    if (this.phase === Phase.Waiting && this.returnMode === "memory") {
      // Birds return once the memory is ready (or failed), never before the normal story delay,
      // and at the latest after maxMemoryWait.
      this.waitElapsed += dt
      this.waitLeft -= dt
      const settled = this.memoryState === "ready" || this.memoryState === "failed"
      if (this.returnNow || (settled && this.waitLeft <= 0) || this.waitElapsed >= Math.max(5, this.maxMemoryWait)) {
        this.birdReturn()
      } else if (this.memoryState === "working" && this.waitLeft <= 0) {
        const t = "The dove is making your memory..." + (this.memoryNote ? "\n(" + this.memoryNote + ")" : "")
        if (this.hintText && this.hintText.text !== t) this.setHint(t)
      }
    } else if (this.phase === Phase.Waiting) {
      this.waitLeft -= dt
      if (this.waitLeft <= 0) this.birdReturn()
    }

    // Photo birds arriving.
    if (this.phase === Phase.ReturnIn && this.flock) {
      this.returnTimer -= dt
      if (this.returnTimer <= 0) {
        this.phase = Phase.Circling
        this.setHint("Poke a bird to get your photo back")
      }
    }

    // Returning bird(s) circle in front of the user.
    if (this.phase === Phase.Circling && this.flock) {
      this.circleAngle += dt * this.circleSpeed
      this.flock.setCenter(this.circlePoint(this.circleAngle))
    } else if (this.phase === Phase.Circling) {
      this.circleAngle += dt * this.circleSpeed
      const p = this.circlePoint(this.circleAngle)
      const prev = this.returnBird.getTransform().getWorldPosition()
      this.faceAlong(this.returnBird, p.sub(prev))
      this.returnBird.getTransform().setWorldPosition(p)
    }

    // The carried card hangs under its carrier and shines.
    if (this.carrier && this.card.enabled) {
      const c = this.carrier.getTransform().getWorldPosition()
      this.card.getTransform().setWorldPosition(c.add(new vec3(0, -9, 0)))
      this.faceCamera(this.card)
      if (this.carrier !== this.dove) {
        const pulse = 0.6 + 0.06 * Math.sin(getTime() * 6)
        this.card.getTransform().setLocalScale(this.cardBaseScale.uniformScale(pulse))
      } else {
        // Shrink with the courier as it flies away.
        const k = this.dove.getTransform().getLocalScale().x / Math.max(0.0001, this.doveBaseScale.x)
        this.card.getTransform().setLocalScale(this.cardBaseScale.uniformScale(0.85 * k))
      }
    }

    this.updateHint(dt)

    // Wing flap stand-in: a small bob on flying birds.
    this.flap(this.dove)
    this.flap(this.returnBird)
  }

  private setHint(text: string): void {
    this.hintTimer = 0
    if (!this.hintText) return
    this.hintText.text = text
    this.hintText.getSceneObject().enabled = this.showHints
  }

  private updateHint(dt: number): void {
    if (!this.hintText || !this.showHints) return
    if (this.hintTimer > 0) {
      this.hintTimer -= dt
      if (this.hintTimer <= 0 && this.phase === Phase.Idle && this.paletteFlow()) {
        this.setHint(this.idleHint(true))
      } else if (this.hintTimer <= 0 && this.phase === Phase.Caught) {
        if (this.revealed) this.hintText.getSceneObject().enabled = false // keep the open photo clear
        else this.setHint(this.idleHint(true))
      }
    }
    // Lazy follow: glide toward a spot in front of the eyes, facing the user.
    const camT = this.cameraObject.getTransform()
    const look = camT.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    let flat = new vec3(look.x, 0, look.z)
    if (flat.length < 0.01) flat = new vec3(0, 0, -1)
    flat = flat.normalize()
    const right = flat.cross(vec3.up()).normalize()
    const target = camT
      .getWorldPosition()
      .add(flat.uniformScale(this.hintOffset.x))
      .add(vec3.up().uniformScale(this.hintOffset.y))
      .add(right.uniformScale(this.hintOffset.z))
    const t = this.hintText.getSceneObject().getTransform()
    const k = 1 - Math.exp(-dt * 3)
    t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, k))
    this.faceCamera(this.hintText.getSceneObject())
  }

  private flap(bird: SceneObject): void {
    if (!bird.enabled) return
    const tr = bird.getTransform()
    const s = tr.getLocalScale()
    const k = 1 + 0.08 * Math.sin(getTime() * 18)
    tr.setLocalScale(new vec3(s.x, s.x * k, s.z))
  }

  private faceAlong(obj: SceneObject, dir: vec3): void {
    if (dir.length < 0.001) return
    let rot = quat.lookAt(dir.normalize(), vec3.up())
    if (this.modelYawOffset !== 0) {
      rot = rot.multiply(quat.angleAxis(this.modelYawOffset * MathUtils.DegToRad, vec3.up()))
    }
    obj.getTransform().setWorldRotation(rot)
  }

  private bezier(a: vec3, b: vec3, c: vec3, t: number): vec3 {
    const u = 1 - t
    return a.uniformScale(u * u).add(b.uniformScale(2 * u * t)).add(c.uniformScale(t * t))
  }

  private addMove(
    obj: SceneObject,
    from: vec3,
    ctrl: vec3,
    to: vec3,
    dur: number,
    scaleFrom: number,
    scaleTo: number,
    faceMotion: boolean,
    onDone: () => void
  ): void {
    this.moves = this.moves.filter((m) => m.obj !== obj)
    this.moves.push({ obj, from, ctrl, to, dur: Math.max(0.05, dur), t: 0, scaleFrom, scaleTo, faceMotion, onDone })
  }
}
