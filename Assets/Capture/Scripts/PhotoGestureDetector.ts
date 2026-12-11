// PhotoGestureDetector.ts
// Owns: detecting the "take a photo" hand gesture on SPECS and telling listeners about it.
//   Gestures (chosen in the Inspector):
//   - frame:     two-hand photographer frame (thumb + index spread on both hands, hands on
//                opposite diagonal corners), held still for holdSeconds.
//   - pinchHold: either hand pinches and keeps the pinch still for holdSeconds
//                (a short pinch is NOT a shot: pinches also press buttons / catch the bird).
//   - peace:     either hand makes a peace sign (index + middle straight and spread in a V, ring +
//                pinky curled), back of the hand toward you, held still for holdSeconds.
//   - palmTap:   GestureModule palm tap (index of one hand taps the other palm).
//   - any:       all three. none: nothing (button-only mode).
//   Reports hold progress (0..1) for a "hold still..." hint; progress 0 when idle.
// @inputs: mode, holdSeconds, cooldownSeconds.
// Raw hand / GestureModule events do not fire in the Lens Studio editor; a button fallback
// exists elsewhere. All lookups are guarded and retried every frame until IK is ready.
// Must NOT: take the photo itself, touch other areas' objects, or keep static/module state.

import { IK } from "InteractionKit.lspkg/IK"
import TrackedHand from "InteractionKit.lspkg/Providers/HandInputData/TrackedHand"
import { InteractorInputType } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import { GameBus } from "../../Core/Scripts/GameBus"

export interface GestureShot {
  gesture: string
  // Two-hand frame only, else null. World positions in this order:
  // [leftIndexTip, leftThumbTip, rightIndexTip, rightThumbTip]
  frameCorners: vec3[] | null
}

// Thresholds (cm, world units)
const PINCH_MAX_DRIFT_CM = 4
const FRAME_MIN_SPREAD_CM = 5 // thumbTip-indexTip distance on each hand
const FRAME_MIN_HANDS_CM = 12
const FRAME_MAX_HANDS_CM = 60
const FRAME_MIN_DIAGONAL_CM = 3 // one hand's L must be at least this much higher than the other's
const FRAME_MAX_DRIFT_CM = 3
const FRAME_GRACE_SECONDS = 0.2 // tolerate short tracking flicker before resetting the hold
// Peace sign: a finger counts as straight when its tip is this many times farther from the wrist
// than its knuckle (about 1.8 when straight, about 1 when curled), and curled below PEACE_CURLED.
const PEACE_STRAIGHT = 1.45
const PEACE_CURLED = 1.25
const PEACE_MIN_SPREAD_CM = 3 // index tip to middle tip: the V is open
const PEACE_MAX_DRIFT_CM = 4
const PEACE_GRACE_SECONDS = 0.25

interface PinchState {
  hand: TrackedHand
  holding: boolean
  consumed: boolean // already fired during this pinch; wait for release
  startTime: number
  startPoint: vec3 | null
  unsubs: (() => void)[]
}

@component
export class PhotoGestureDetector extends BaseScriptComponent {
  @input
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("Two-hand frame", "frame"),
      new ComboBoxItem("Peace sign", "peace"),
      new ComboBoxItem("Pinch and hold", "pinchHold"),
      new ComboBoxItem("Palm tap", "palmTap"),
      new ComboBoxItem("Any of them", "any"),
      new ComboBoxItem("None (button only)", "none")
    ])
  )
  mode: string = "any"

  @input
  @hint("Pinch hold time, and how long the two-hand frame must be held still (seconds)")
  holdSeconds: number = 0.8

  @input
  @hint("Ignore new shots for this long after one (seconds)")
  cooldownSeconds: number = 2

  private enabledFlag = true
  private started = false
  private lastShotTime = -1000

  private shotListeners: ((shot: GestureShot) => void)[] = []
  private progressListeners: ((gesture: string, progress01: number) => void)[] = []
  private lastProgressGesture = ""
  private lastProgress = 0

  private pinchStates: PinchState[] = []
  private handsReady = false

  private gestureModule: GestureModule | null = null
  private palmTapRegs: { type: GestureModule.HandType; reg: EventRegistration }[] = []
  private palmTapReady = false

  // two-hand frame hold
  private frameHolding = false
  private frameStartTime = 0
  private frameLastOkTime = 0
  private frameRefLeft: vec3 | null = null
  private frameRefRight: vec3 | null = null
  private frameConsumed = false

  // peace sign hold (per hand index 0 = left, 1 = right)
  private peaceStart: number[] = [-1, -1]
  private peaceRef: (vec3 | null)[] = [null, null]
  private peaceLastOk: number[] = [0, 0]
  private peaceConsumed: boolean[] = [false, false]

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      this.started = true
      this.trySetupHands()
      this.trySetupPalmTap()
    })
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanup())
  }

  // ---------- public API ----------

  setEnabled(on: boolean): void {
    this.enabledFlag = on
    if (!on) {
      this.resetAll()
    }
  }

  addShotListener(fn: (shot: GestureShot) => void): void {
    if (fn && this.shotListeners.indexOf(fn) < 0) {
      this.shotListeners.push(fn)
    }
  }

  removeShotListener(fn: (shot: GestureShot) => void): void {
    this.shotListeners = this.shotListeners.filter((f) => f !== fn)
  }

  addProgressListener(fn: (gesture: string, progress01: number) => void): void {
    if (fn && this.progressListeners.indexOf(fn) < 0) {
      this.progressListeners.push(fn)
    }
  }

  removeProgressListener(fn: (gesture: string, progress01: number) => void): void {
    this.progressListeners = this.progressListeners.filter((f) => f !== fn)
  }

  // ---------- setup / cleanup ----------

  private trySetupHands(): void {
    if (this.handsReady) {
      return
    }
    try {
      const data = IK.HandInputData
      if (!data) {
        return
      }
      const left = data.getHand("left")
      const right = data.getHand("right")
      if (!left || !right) {
        return
      }
      this.pinchStates = [this.makePinchState(left), this.makePinchState(right)]
      this.handsReady = true
    } catch (e) {
      // IK not ready yet; retry next frame
    }
  }

  private makePinchState(hand: TrackedHand): PinchState {
    const st: PinchState = {
      hand: hand,
      holding: false,
      consumed: false,
      startTime: 0,
      startPoint: null,
      unsubs: []
    }
    st.unsubs.push(
      hand.onPinchDown.add(() => {
        st.holding = true
        st.consumed = false
        st.startTime = getTime()
        st.startPoint = this.pinchPoint(hand)
      })
    )
    const release = () => {
      st.holding = false
      st.consumed = false
      st.startPoint = null
    }
    st.unsubs.push(hand.onPinchUp.add(release))
    st.unsubs.push(hand.onPinchCancel.add(release))
    return st
  }

  private trySetupPalmTap(): void {
    if (this.palmTapReady) {
      return
    }
    try {
      if (!this.gestureModule) {
        this.gestureModule = require("LensStudio:GestureModule") as GestureModule
      }
      if (!this.gestureModule) {
        return
      }
      const types = [GestureModule.HandType.Left, GestureModule.HandType.Right]
      for (let i = 0; i < types.length; i++) {
        const t = types[i]
        const reg = this.gestureModule.getPalmTapDownEvent(t).add(() => this.onPalmTap())
        this.palmTapRegs.push({ type: t, reg: reg })
      }
      this.palmTapReady = true
    } catch (e) {
      // GestureModule unavailable (e.g. editor); retry next frame
      this.removePalmTapRegs()
    }
  }

  private removePalmTapRegs(): void {
    if (this.gestureModule) {
      for (let i = 0; i < this.palmTapRegs.length; i++) {
        try {
          this.gestureModule.getPalmTapDownEvent(this.palmTapRegs[i].type).remove(this.palmTapRegs[i].reg)
        } catch (e) {
          // ignore
        }
      }
    }
    this.palmTapRegs = []
  }

  private cleanup(): void {
    for (let i = 0; i < this.pinchStates.length; i++) {
      const unsubs = this.pinchStates[i].unsubs
      for (let j = 0; j < unsubs.length; j++) {
        try {
          unsubs[j]()
        } catch (e) {
          // ignore
        }
      }
    }
    this.pinchStates = []
    this.handsReady = false
    this.removePalmTapRegs()
    this.palmTapReady = false
    this.shotListeners = []
    this.progressListeners = []
  }

  // ---------- per frame ----------

  private onUpdate(): void {
    if (!this.started) {
      return
    }
    this.trySetupHands()
    this.trySetupPalmTap()

    // A stop that asks for the two-hand frame (the bread table) turns it on even when the mode is none.
    if (!this.enabledFlag || (this.mode === "none" && !GameBus.photoToBird)) {
      this.resetAll()
      return
    }

    const now = getTime()
    const inCooldown = now - this.lastShotTime < this.cooldownSeconds
    const hold = Math.max(0.05, this.holdSeconds)

    let bestGesture = ""
    let bestProgress = 0

    if (this.wants("pinchHold")) {
      const r = this.updatePinchHold(now, hold, inCooldown)
      if (r > bestProgress) {
        bestProgress = r
        bestGesture = "pinchHold"
      }
    } else {
      this.resetPinches()
    }

    if (this.wants("peace")) {
      const r = this.updatePeace(now, hold, inCooldown)
      if (r > bestProgress) {
        bestProgress = r
        bestGesture = "peace"
      }
    } else {
      this.resetPeace()
    }

    if (this.wants("frame")) {
      const r = this.updateFrame(now, hold, inCooldown)
      if (r > bestProgress) {
        bestProgress = r
        bestGesture = "frame"
      }
    } else {
      this.resetFrame()
    }

    this.emitProgress(bestGesture, bestProgress)
  }

  private wants(g: string): boolean {
    if (GameBus.photoToBird && g === "frame") return true
    return this.mode === g || this.mode === "any"
  }

  // Returns progress 0..1; fires when complete.
  private updatePinchHold(now: number, hold: number, inCooldown: boolean): number {
    let best = 0
    for (let i = 0; i < this.pinchStates.length; i++) {
      const st = this.pinchStates[i]
      if (!st.holding || st.consumed) {
        continue
      }
      let tracked = false
      let pinching = false
      try {
        tracked = st.hand.isTracked()
        pinching = tracked && st.hand.isPinching()
      } catch (e) {
        tracked = false
      }
      if (!pinching) {
        st.holding = false
        st.startPoint = null
        continue
      }
      // A pinch that is holding a button, panel or object (any Interactable) is not a photo.
      if (this.handIsInteracting(st.hand)) {
        st.startPoint = null
        continue
      }
      const p = this.pinchPoint(st.hand)
      if (!p) {
        continue
      }
      if (!st.startPoint || p.distance(st.startPoint) > PINCH_MAX_DRIFT_CM) {
        // moved too much (or no start point yet): restart the hold from here
        st.startPoint = p
        st.startTime = now
        continue
      }
      if (inCooldown) {
        st.startTime = now
        continue
      }
      const prog = Math.min(1, (now - st.startTime) / hold)
      if (prog >= 1) {
        st.consumed = true
        this.fire({ gesture: "pinchHold", frameCorners: null })
        return 0
      }
      best = Math.max(best, prog)
    }
    return best
  }

  private updateFrame(now: number, hold: number, inCooldown: boolean): number {
    const corners = this.readFrameCorners()
    if (!corners) {
      this.frameConsumed = false
      if (this.frameHolding && now - this.frameLastOkTime > FRAME_GRACE_SECONDS) {
        this.resetFrame()
      }
      return this.frameHolding ? Math.min(1, (now - this.frameStartTime) / hold) : 0
    }
    if (this.frameConsumed) {
      // already fired for this pose; wait until the user breaks the frame
      return 0
    }
    this.frameLastOkTime = now
    const leftC = this.mid(corners[0], corners[1])
    const rightC = this.mid(corners[2], corners[3])

    if (
      !this.frameHolding ||
      !this.frameRefLeft ||
      !this.frameRefRight ||
      leftC.distance(this.frameRefLeft) > FRAME_MAX_DRIFT_CM ||
      rightC.distance(this.frameRefRight) > FRAME_MAX_DRIFT_CM ||
      inCooldown
    ) {
      this.frameHolding = true
      this.frameStartTime = now
      this.frameRefLeft = leftC
      this.frameRefRight = rightC
      return 0
    }
    const prog = Math.min(1, (now - this.frameStartTime) / hold)
    if (prog >= 1) {
      this.resetFrame()
      this.frameConsumed = true
      this.fire({ gesture: "frame", frameCorners: corners })
      return 0
    }
    return prog
  }

  // Peace sign on either hand, held still for `hold`. Returns progress 0..1; fires when complete.
  private updatePeace(now: number, hold: number, inCooldown: boolean): number {
    let best = 0
    for (let i = 0; i < this.pinchStates.length && i < 2; i++) {
      const tip = this.peaceTip(this.pinchStates[i].hand)
      if (!tip) {
        if (now - this.peaceLastOk[i] > PEACE_GRACE_SECONDS) {
          this.peaceStart[i] = -1
          this.peaceRef[i] = null
          this.peaceConsumed[i] = false
        }
        continue
      }
      this.peaceLastOk[i] = now
      if (this.peaceConsumed[i]) continue
      const ref = this.peaceRef[i]
      if (this.peaceStart[i] < 0 || !ref || tip.distance(ref) > PEACE_MAX_DRIFT_CM || inCooldown) {
        this.peaceStart[i] = now
        this.peaceRef[i] = tip
        continue
      }
      const prog = Math.min(1, (now - this.peaceStart[i]) / hold)
      if (prog >= 1) {
        this.peaceConsumed[i] = true
        this.peaceStart[i] = -1
        this.peaceRef[i] = null
        print("[PhotoGesture] peace sign (" + (i === 0 ? "left" : "right") + " hand)")
        this.fire({ gesture: "peace", frameCorners: null })
        return 0
      }
      best = Math.max(best, prog)
    }
    return best
  }

  /** Middle of the V (index and middle tips) when this hand makes a peace sign, else null. */
  private peaceTip(hand: TrackedHand): vec3 | null {
    try {
      if (!hand || !hand.isTracked() || hand.isPinching()) return null
      // Palm toward the eyes is the hand menu's pose; the peace sign is shown back of hand to you.
      if (hand.isFacingCamera && hand.isFacingCamera()) return null
      const w = hand.wrist.position
      const ext = (tip: vec3, knuckle: vec3) => tip.distance(w) > PEACE_STRAIGHT * knuckle.distance(w)
      const curl = (tip: vec3, knuckle: vec3) => tip.distance(w) < PEACE_CURLED * knuckle.distance(w)
      const it = hand.indexTip.position
      const mt = hand.middleTip.position
      if (!w || !it || !mt) return null
      if (!ext(it, hand.indexKnuckle.position) || !ext(mt, hand.middleKnuckle.position)) return null
      if (!curl(hand.ringTip.position, hand.ringKnuckle.position)) return null
      if (!curl(hand.pinkyTip.position, hand.pinkyKnuckle.position)) return null
      if (it.distance(mt) < PEACE_MIN_SPREAD_CM) return null
      return this.mid(it, mt)
    } catch (e) {
      return null
    }
  }

  private resetPeace(): void {
    this.peaceStart = [-1, -1]
    this.peaceRef = [null, null]
    this.peaceConsumed = [false, false]
  }

  // [leftIndexTip, leftThumbTip, rightIndexTip, rightThumbTip] when the frame pose is held, else null.
  private readFrameCorners(): vec3[] | null {
    if (!this.handsReady || this.pinchStates.length < 2) {
      return null
    }
    try {
      const left = this.pinchStates[0].hand
      const right = this.pinchStates[1].hand
      if (!left.isTracked() || !right.isTracked()) {
        return null
      }
      if (left.isPinching() || right.isPinching()) {
        return null
      }
      const li = left.indexTip.position
      const lt = left.thumbTip.position
      const ri = right.indexTip.position
      const rt = right.thumbTip.position
      if (!li || !lt || !ri || !rt) {
        return null
      }
      if (li.distance(lt) < FRAME_MIN_SPREAD_CM || ri.distance(rt) < FRAME_MIN_SPREAD_CM) {
        return null
      }
      const lc = this.mid(li, lt)
      const rc = this.mid(ri, rt)
      const apart = lc.distance(rc)
      if (apart < FRAME_MIN_HANDS_CM || apart > FRAME_MAX_HANDS_CM) {
        return null
      }
      // opposite diagonal corners: one hand's L clearly higher than the other's (world up = +Y)
      if (Math.abs(lc.y - rc.y) < FRAME_MIN_DIAGONAL_CM) {
        return null
      }
      return [li, lt, ri, rt]
    } catch (e) {
      return null
    }
  }

  private onPalmTap(): void {
    if (!this.enabledFlag || !this.wants("palmTap")) {
      return
    }
    if (getTime() - this.lastShotTime < this.cooldownSeconds) {
      return
    }
    this.fire({ gesture: "palmTap", frameCorners: null })
  }

  // ---------- helpers ----------

  private handIsInteracting(hand: TrackedHand): boolean {
    try {
      const type = hand.handType === "left" ? InteractorInputType.LeftHand : InteractorInputType.RightHand
      const list = IK.InteractionManager.getInteractorsByType(type)
      for (let i = 0; i < list.length; i++) {
        if (list[i] && list[i].currentInteractable) return true
      }
    } catch (e) {}
    return false
  }

  private pinchPoint(hand: TrackedHand): vec3 | null {
    try {
      if (!hand.isTracked()) {
        return null
      }
      const t = hand.thumbTip.position
      const i = hand.indexTip.position
      if (!t || !i) {
        return null
      }
      return this.mid(t, i)
    } catch (e) {
      return null
    }
  }

  private mid(a: vec3, b: vec3): vec3 {
    return a.add(b).uniformScale(0.5)
  }

  private fire(shot: GestureShot): void {
    this.lastShotTime = getTime()
    print("[PhotoGestureDetector] shot: " + shot.gesture)
    this.resetPinchHolds()
    this.resetFrame()
    this.emitProgress("", 0)
    const list = this.shotListeners.slice()
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](shot)
      } catch (e) {
        print("[PhotoGestureDetector] shot listener error: " + e)
      }
    }
  }

  private emitProgress(gesture: string, progress01: number): void {
    if (gesture === this.lastProgressGesture && Math.abs(progress01 - this.lastProgress) < 0.001) {
      return
    }
    this.lastProgressGesture = gesture
    this.lastProgress = progress01
    const list = this.progressListeners.slice()
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](gesture, progress01)
      } catch (e) {
        print("[PhotoGestureDetector] progress listener error: " + e)
      }
    }
  }

  // Restart running pinch holds but keep "consumed" so a still-held pinch does not refire.
  private resetPinchHolds(): void {
    for (let i = 0; i < this.pinchStates.length; i++) {
      const st = this.pinchStates[i]
      if (st.holding) {
        st.consumed = true
      }
    }
  }

  private resetPinches(): void {
    for (let i = 0; i < this.pinchStates.length; i++) {
      const st = this.pinchStates[i]
      st.holding = false
      st.consumed = false
      st.startPoint = null
    }
  }

  private resetFrame(): void {
    this.frameHolding = false
    this.frameRefLeft = null
    this.frameRefRight = null
  }

  private resetAll(): void {
    this.resetPinches()
    this.resetFrame()
    this.resetPeace()
    this.frameConsumed = false
    this.emitProgress("", 0)
  }
}
