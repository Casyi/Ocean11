// CaptureFlow.ts
// Owns: the area C capture loop.
//   gesture / button -> countdown -> card appears in front -> Keep / Cancel / Retry ->
//   card glides to the catch point -> dove steals it -> dove flies off forward with a light trail ->
//   MemoryCourier takes the photo (birds, left-hand palette, memories); the next photo can start.
// @inputs: camera, card, card photo face, dove, capture button, trail, courier, demo photo, tuning.
// Talks to other areas only through GameBus (Docs/CONTRACT_C.md).
// Must NOT: find other areas' objects by name.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { IK } from "InteractionKit.lspkg/IK"
import { GameBus } from "../../Core/Scripts/GameBus"
import { CourierTrail } from "./CourierTrail"
import { CaptureResult, ImageRect, PhotoCapture } from "./PhotoCapture"
import { GestureShot, PhotoGestureDetector } from "./PhotoGestureDetector"
import { Viewfinder } from "./Viewfinder"
import { MemoryCourier } from "./MemoryCourier"
import { Prompts } from "../../Core/Scripts/Prompts"
import { Pigeon, Pigeons } from "../../Core/Scripts/Pigeons"
import { Head } from "../../Core/Scripts/Head"

// Offer: how close a pinch must be to take the picture, how close to the bird to give it, and
// how long the picture waits before the bird comes for it on its own.
const OFFER_GRAB_CM = 15
const OFFER_GIVE_CM = 35
const OFFER_WAIT_SEC = 25

enum Phase {
  Idle,
  CardAppear,
  CardToHand,
  DoveApproach,
  FlyOff,
  Countdown,
  Review,
  Offer // the kept picture floats in front: pinch it and give it to the pet bird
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
  @hint("Photo used until real capture exists (M2), and in demo mode")
  demoPhoto: Texture

  @input
  @allowUndefined
  @hint("Label template for the Keep / Cancel / Retry buttons (never shown itself; prompts go to the shared Prompts)")
  hintText: Text
  @ui.group_end

  @ui.group_start("Hints")
  @input
  @hint("Show guidance texts. Switch off when E's onboarding takes over.")
  showHints: boolean = true

  @ui.group_end

  @ui.group_start("Behaviour")
  @input
  @widget(new ComboBoxWidget([new ComboBoxItem("From hand", "hand"), new ComboBoxItem("In the air", "air")]))
  stealFrom: string = "hand"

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
  @hint("The picture flies straight into your own dove, which eats it (no check, no sky bird)")
  feedPetDove: boolean = true

  @input
  @allowUndefined
  @hint("Birds, left-hand palette and memories (MemoryCourier): takes each photo after the dove")
  courier: MemoryCourier

  @input
  @allowUndefined
  @hint("Corner brackets that show what the photo will contain during the countdown")
  viewfinder: Viewfinder

  @input
  @hint("Countdown before the photo (s), so the hands are out of the picture. 0 = no countdown.")
  countdownSeconds: number = 3

  @input
  @hint("Where the card waits for the dove: in front of you, or above your tracked left/right hand")
  @widget(new ComboBoxWidget([new ComboBoxItem("In front", "front"), new ComboBoxItem("Left hand", "left"), new ComboBoxItem("Right hand", "right")]))
  catchAt: string = "front"

  @input
  @hint("Extra yaw (deg) if the bird model faces the wrong way")
  modelYawOffset: number = 0

  @input
  @hint("Length (cm) of the courier pigeon at full size")
  doveLengthCm: number = 26

  @input
  @hint("The courier is a sky dove: its body shows blue sky with clouds (storyboard step 13)")
  skyDove: boolean = true
  @ui.group_end

  private phase: Phase = Phase.Idle
  private moves: Move[] = []
  private photoId = ""
  private carrier: SceneObject | null = null
  private cardBaseScale: vec3 = vec3.one()
  private pigeon: Pigeon | null = null
  private doveBaseScale: vec3 = vec3.one()
  private photoMaterial: Material | null = null
  private headPos: vec3 = vec3.zero()
  private headFwd: vec3 = new vec3(0, 0, -1)
  private headRight: vec3 = vec3.right()
  private ready = false
  private demoMode = false
  private returnNow = false
  private photoCounter = 0
  private busUnsubs: (() => void)[] = []
  private photoTex: Texture | null = null
  private doveMat: Material | null = null
  private photoFov: number | null = null
  private pendingShot: GestureShot | null = null
  private lastGestureP = 0
  private countLeft = 0
  private countShown = -1
  private reviewRoot: SceneObject | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanup())
  }

  private cleanup(): void {
    // GameBus is shared: drop our listeners so a re-spawned copy starts clean.
    // If we die while the dove is carrying the photo away, tell D and E the loop ended.
    if (this.phase === Phase.FlyOff && this.photoId !== "") {
      GameBus.onCourierCancelled.invoke({ photoId: this.photoId })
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

  // ---------- setup ----------

  private onStart(): void {
    const cam = Head.object()
    if (cam) this.cameraObject = cam
    if (!this.cameraObject || !this.card || !this.dove || !this.captureButton || !this.courier) {
      print("[CaptureFlow] ERROR: missing scene inputs")
      return
    }
    this.cardBaseScale = this.card.getTransform().getLocalScale()
    this.doveBaseScale = this.dove.getTransform().getLocalScale()
    // The courier is the shared animated pigeon (adult, flapping); it faces the dove's +Z itself.
    this.pigeon = Pigeons.dress(this.dove, { lengthCm: this.doveLengthCm || 26, growth: 1, clip: "Flap", name: "CourierPigeon", sky: this.skyDove })
    if (this.pigeon) this.modelYawOffset = 0
    if (this.cardPhoto) {
      this.photoMaterial = this.cardPhoto.mainMaterial.clone()
      this.cardPhoto.mainMaterial = this.photoMaterial
    }
    this.card.enabled = false
    this.dove.enabled = false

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
    this.prepareDoveTint()
    if (GameBus.currentDoveTint) this.applyDoveTint(GameBus.currentDoveTint)
    this.listen<vec4>(GameBus.doveTint, (c) => this.applyDoveTint(c))

    this.listen<void>(GameBus.requestCapture, () => this.requestShot(null))
    this.listen<void>(GameBus.forceReturn, () => {
      // Birds already out return now; a photo still on its way is sent back as soon as the dove is out of sight.
      this.returnNow = true
      this.courier.returnAllNow()
    })
    this.listen<void>(GameBus.demoStart, () => {
      this.demoMode = true
      if (this.photoCapture) this.photoCapture.demoMode = true
      this.startCapture(null)
    })

    this.registerUiForPhotos()
    this.courier.hint = (text: string, seconds: number) => {
      if (this.phase === Phase.Countdown || this.phase === Phase.Review) return
      this.setHint(text, seconds)
    }

    if (this.hintText) this.hintText.getSceneObject().enabled = false
    this.placeButton()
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
    this.setHint("Keep this photo?", 60)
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
      if (this.feedPetDove && GameBus.dovePosition && GameBus.dovePosition()) this.offerToBird()
      else if (this.stealFrom === "air") this.doveSteal()
      else this.cardToHand()
      return
    }
    this.card.enabled = false
    this.phase = Phase.Idle
    if (choice === "cancel") {
      GameBus.onCourierCancelled.invoke({ photoId: this.photoId })
      this.photoId = ""
      this.placeButton()
      this.setHint(this.idleHint(false))
      return
    }
    this.requestShot(null)
  }

  /** Button, gesture or bus: start the countdown (if any), then the photo. */
  private requestShot(shot: GestureShot | null): void {
    if (this.phase !== Phase.Idle) return
    if (!this.courier.canTakePhoto()) {
      this.setHint("Your doves are busy.\nWait for a bird to come back", 3)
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
    if (mode === "peace") g = "Make a peace sign,\nback of your hand to you,"
    else if (mode === "frame") g = "Frame it with both hands"
    else if (mode === "pinchHold") g = "Pinch and hold"
    else if (mode === "palmTap") g = "Tap your palm"
    else if (mode === "any") g = "Frame it with both hands"
    if (g !== "" && this.showButton) return g + "\nor poke the blue button for " + what
    if (g !== "") return g + "\nto take " + what
    if (this.showButton) return "Poke the blue button\nto take " + what
    return "Show your left palm and poke\nthe Photo button for " + what
  }

  private onGestureProgress(gesture: string, p: number): void {
    if (this.phase !== Phase.Idle) return
    if (p > 0 && this.lastGestureP <= 0) this.sfx("hold_ready", this.cameraObject)
    this.lastGestureP = p
    if (p > 0) this.setHint("Hold still...", 1)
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
    GameBus.onSfx.invoke({ name, position: at.getTransform().getWorldPosition() })
  }

  // ---------- the loop ----------

  private startCapture(shot: GestureShot | null, fromCountdown: boolean = false): void {
    if (this.phase !== Phase.Idle && this.phase !== Phase.Countdown) return
    this.moves = []
    this.captureHead()
    this.pendingShot = null
    if (this.viewfinder && !fromCountdown) this.viewfinder.hide() // the countdown's own shot keeps its flash
    this.photoCounter++
    this.photoId = "photo_" + Date.now() + "_" + this.photoCounter
    const id = this.photoId
    this.returnNow = false
    if (this.gestureDetector) this.gestureDetector.setEnabled(false)
    this.photoTex = null
    this.photoFov = null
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
          GameBus.onPhotoTaken.invoke({ photoId: id, texture: r.texture, width: r.width, height: r.height })
        }
      })
    } else {
      this.setCardPhoto(this.demoPhoto)
      if (this.demoPhoto) {
        GameBus.onPhotoTaken.invoke({
          photoId: id,
          texture: this.demoPhoto,
          width: this.demoPhoto.getWidth(),
          height: this.demoPhoto.getHeight()
        })
      }
    }
    this.captureButton.enabled = false

    // Card pops up in front of the user.
    const p = this.inFront(this.cardDistance, -3, 0)
    this.card.enabled = true
    this.card.getTransform().setWorldPosition(p)
    this.faceCamera(this.card)
    this.phase = Phase.CardAppear
    this.sfx("shutter", this.card)
    this.sfx("card_appear", this.card)
    this.addMove(this.card, p, p, p, 0.5, 0.01, 1, false, () => {
      if (this.feedPetDove && GameBus.dovePosition && GameBus.dovePosition()) {
        // Look at it first (Keep / Retry), then pinch it and give it to the bird.
        if (this.photoCheck !== "none" && !this.demoMode) this.showReview()
        else this.offerToBird()
      } else if (this.photoCheck !== "none" && !this.demoMode) {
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
    add(Prompts.panelObject())
    add(this.captureButton)
    add(this.reviewRoot)
    add(this.card)
    add(this.viewfinder ? this.viewfinder.meshObject() : null)
    if (this.courier && this.courier.palette) add(this.courier.palette.container())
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
      if (this.courier && this.courier.photoBirdsOnly) this.eatPhoto()
      else this.flyOff()
    })
  }

  /** The sky bird eats the photo: the card shrinks into it, and it becomes a bird made of the photo. */
  private eatPhoto(): void {
    this.phase = Phase.FlyOff
    const at = this.dove.getTransform().getWorldPosition()
    const cardAt = this.card.getTransform().getWorldPosition()
    this.addMove(this.card, cardAt, vec3.lerp(cardAt, at, 0.5), at, 0.6, 1, 0.05, false, () => {
      this.sfx("peck", this.dove)
      this.dove.enabled = false
      this.card.enabled = false
      this.carrier = null
      if (this.trail) this.trail.stopTrail()
      GameBus.onCourierDeparted.invoke({ photoId: this.photoId })
      this.courier.addPhoto(this.photoId, this.photoTex ? this.photoTex : this.demoPhoto, this.photoFov, at)
      this.phase = Phase.Idle
      this.placeButton()
      print("[CaptureFlow] the dove ate photo " + this.photoId)
    })
  }

  // ---- Offer: pinch the kept picture and give it to the pet bird (on the floor) ----

  private offerStart = 0
  private heldBy = ""
  private offerHome: vec3 = vec3.zero()

  /** The kept picture floats in front; the bird comes to stand on the floor in front of the wearer. */
  private offerToBird(): void {
    this.phase = Phase.Offer
    this.offerStart = getTime()
    this.heldBy = ""
    this.offerHome = this.card.getTransform().getWorldPosition()
    if (!GameBus.photoToBird) GameBus.doveBack.invoke()
    this.setHint("Pinch the picture\nand give it to your bird", 30)
    print("[CaptureFlow] photo " + this.photoId + " offered: pinch it and give it to the bird")
  }

  /** The pinch point of a hand (between thumb and index tips), or null when not pinching. */
  private pinchPoint(side: string): vec3 | null {
    try {
      const hand = IK.HandInputData.getHand(side as any)
      if (!hand || !hand.isTracked() || !hand.isPinching()) return null
      return vec3.lerp(hand.thumbTip.position, hand.indexTip.position, 0.5)
    } catch (e) {
      return null
    }
  }

  private updateOffer(dt: number): void {
    const t = this.card.getTransform()
    const at = t.getWorldPosition()
    const dove = GameBus.dovePosition ? GameBus.dovePosition() : null
    if (this.heldBy) {
      const p = this.pinchPoint(this.heldBy)
      if (!p) {
        // Let go: it glides down to the bird.
        this.sfx("release", this.card)
        this.giveToBird()
        return
      }
      t.setWorldPosition(vec3.lerp(at, p.add(new vec3(0, 4, 0)), Math.min(1, dt * 14)))
      this.faceCamera(this.card)
      if (dove && at.distance(dove) < OFFER_GIVE_CM) this.giveToBird()
      return
    }
    for (const side of ["right", "left"]) {
      const p = this.pinchPoint(side)
      if (p && p.distance(at) < OFFER_GRAB_CM) {
        this.heldBy = side
        this.sfx("grab", this.card)
        this.setHint("Now give it to your bird.\nBring it down, or let go.", 20)
        return
      }
    }
    // Waiting to be taken: a gentle float in place.
    const now = getTime()
    t.setWorldPosition(this.offerHome.add(new vec3(0, 1.2 * Math.sin(now * 2.2), 0)))
    this.faceCamera(this.card)
    // Nobody takes it (or no hands): the bird comes for it.
    if (now - this.offerStart > OFFER_WAIT_SEC) {
      this.setHint("Your bird takes it", 3)
      this.giveToBird()
    }
  }

  /** The picture flies down into the pet bird on the floor, which eats it (and grows). */
  private giveToBird(): void {
    this.phase = Phase.FlyOff
    this.heldBy = ""
    this.feedThePetDove(1.6)
  }

  /** The picture stays a moment (until the photo is in), then flies into the pet dove, which eats it. */
  private feedThePetDove(waited: number): void {
    this.phase = Phase.FlyOff
    // The dove was away while the wearer played: it comes back into view to eat the picture.
    if (waited === 0 && !GameBus.photoToBird) GameBus.doveBack.invoke()
    const at = this.card.getTransform().getWorldPosition()
    if (waited < 1.6 || (!this.photoTex && waited < 4)) {
      this.addMove(this.card, at, at, at, 0.4, 1, 1, false, () => this.feedThePetDove(waited + 0.4))
      return
    }
    if (GameBus.photoToBird) {
      // This picture becomes a sky bird made of the photo: a memory (its splat is made in the background).
      this.addMove(this.card, at, at.add(new vec3(0, 6, 0)), at.add(new vec3(0, 10, 0)), 0.7, 1, 0.05, false, () => {
        this.card.enabled = false
        this.sfx("dove_steal", this.card)
        this.courier.addPhoto(this.photoId, this.photoTex ? this.photoTex : this.demoPhoto, this.photoFov, at)
        GameBus.onCourierDeparted.invoke({ photoId: this.photoId })
        this.phase = Phase.Idle
        this.placeButton()
        print("[CaptureFlow] photo " + this.photoId + " became a bird")
      })
      return
    }
    const dove = GameBus.dovePosition ? GameBus.dovePosition() : null
    if (!dove) {
      this.cardToHand()
      return
    }
    const to = dove.add(new vec3(0, 4, 0))
    const ctrl = vec3.lerp(at, to, 0.5).add(new vec3(0, 25, 0))
    this.sfx("card_to_hand", this.card)
    this.addMove(this.card, at, ctrl, to, 1.4, 1, 0.05, false, () => {
      this.card.enabled = false
      GameBus.onSfx.invoke({ name: "peck", position: to })
      GameBus.onSfx.invoke({ name: "dove_grow", position: to })
      this.courier.keepPhoto(this.photoId, this.photoTex ? this.photoTex : this.demoPhoto, this.photoFov)
      GameBus.onCourierDeparted.invoke({ photoId: this.photoId })
      this.phase = Phase.Idle
      this.placeButton()
      print("[CaptureFlow] the pet dove ate photo " + this.photoId)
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
    GameBus.onCourierDeparted.invoke({ photoId: this.photoId })
    this.addMove(this.dove, from, ctrl, to, dur, 1, 0.15, true, () => {
      this.dove.enabled = false
      this.card.enabled = false
      this.carrier = null
      if (this.trail) this.trail.stopTrail()
      // The courier takes it from here; the user can take the next photo right away.
      this.courier.addPhoto(this.photoId, this.photoTex ? this.photoTex : this.demoPhoto, this.photoFov)
      if (this.returnNow || this.demoMode) this.courier.returnAllNow()
      this.phase = Phase.Idle
      this.placeButton()
      this.setHint("The dove is turning your photo into a memory.\nA bird will bring it back", 4)
    })
  }

  /** One cloned material for the dove, so A's hatch colour can be applied. */
  private prepareDoveTint(): void {
    if (this.pigeon !== null) return // the pigeon keeps its own material (its colour is its age)
    const visuals: RenderMeshVisual[] = []
    const collect = (o: SceneObject) => {
      const comps = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      for (let i = 0; i < comps.length; i++) visuals.push(comps[i])
      for (let i = 0; i < o.getChildrenCount(); i++) collect(o.getChild(i))
    }
    collect(this.dove)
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

  // ---------- per frame ----------

  private onUpdate(): void {
    if (!this.ready) return
    const dt = getDeltaTime()
    if (this.phase === Phase.Countdown) this.updateCountdown(dt)
    if (this.phase === Phase.Offer) this.updateOffer(dt)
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
      const base = m.obj === this.card ? this.cardBaseScale : this.doveBaseScale
      const s = m.scaleFrom + (m.scaleTo - m.scaleFrom) * e
      tr.setLocalScale(base.uniformScale(s))
      if (m.t >= 1) {
        this.moves.splice(this.moves.indexOf(m), 1)
        m.onDone()
      }
    }

    // The carried card hangs under the dove and shrinks with it as it flies away.
    if (this.carrier && this.card.enabled) {
      const c = this.carrier.getTransform().getWorldPosition()
      this.card.getTransform().setWorldPosition(c.add(new vec3(0, -9, 0)))
      this.faceCamera(this.card)
      const k = this.dove.getTransform().getLocalScale().x / Math.max(0.0001, this.doveBaseScale.x)
      this.card.getTransform().setLocalScale(this.cardBaseScale.uniformScale(0.85 * k))
    }

    // Wing flap stand-in: a small bob on the flying dove.
    if (this.pigeon === null) this.flap(this.dove)
  }

  /** A short message on the shared prompt (first line = title, rest = hint). */
  private setHint(text: string, seconds: number = 4): void {
    if (!this.showHints) return
    const nl = text.indexOf("\n")
    const title = nl >= 0 ? text.substring(0, nl) : text
    const hint = nl >= 0 ? text.substring(nl + 1) : ""
    Prompts.flash(title, hint, seconds)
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
