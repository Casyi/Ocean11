// DovePetSurfacePlacer.ts
// Owns: finding a real table where the user looks, using SPECS surface detection (World Query
// hit test with surface classification), driving the placement reticle (show / smooth-follow /
// yaw toward user), and emitting onPlaced when the user pinches, or keeps looking at one spot
// for dwellSeconds.
// Aim: the head (gaze) ray from the camera set by setCamera(). If no camera is set, or in the
// Lens Studio Preview when the gaze ray finds nothing, the hand/mouse ray is used instead.
// Surfaces: any upward-facing surface (tables, floors, counters...) and, with acceptWalls, walls.
// Ceilings never count. This needs no classification, so no Experimental APIs.
// useClassification (needs Experimental APIs, glasses only) adds SPECS labels: then acceptFloors
// and acceptWalls can switch surfaces SPECS calls Ground or Wall off.
// @inputs: reticle, horizontalDotThreshold, wallDotThreshold, cursorSmoothing, maxRayDistanceCm,
//          acceptFloors, acceptWalls, useClassification, dwellSeconds, dwellRadiusCm,
//          useEditorFallbackSurface, fallbackSurfaceY, armDelaySec.
// Produces: onPlaced: PublicApi<PlacementResult>, startPlacement(), stopPlacement(), isActive().
// Must NOT: import UIKit or *UI.ts, create Text, play audio, move eggs, stop itself on place
//           (Main calls stopPlacement).

import { InteractionManager } from "InteractionKit.lspkg/Core/InteractionManager/InteractionManager"
import { Interactor, InteractorInputType } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { PlacementResult } from "./DovePetSceneContracts"

const RESCAN_INTERVAL_FRAMES = 30
// The glasses' hit test misses now and then for a frame or a few. Keep the last good spot
// this long through misses, so the ring does not flicker and a pinch still counts.
const MISS_GRACE_SEC = 0.6
// A pinch that comes while no surface is found yet is kept this long, and confirms the spot
// as soon as one is found.
const PENDING_PINCH_SEC = 0.8

@component
export class DovePetSurfacePlacer extends BaseScriptComponent {
  @input
  @hint("PlacementReticle mesh object (flat ring, origin at center, lies on XZ)")
  reticle: SceneObject

  @input
  @hint("dot(surfaceNormal, up) must be >= this for a surface to count as horizontal")
  horizontalDotThreshold: number = 0.9

  @input
  @hint("0 = snap, higher = smoother reticle follow")
  cursorSmoothing: number = 0.3

  @input
  @hint("Maximum hand-ray length in cm")
  maxRayDistanceCm: number = 300

  @input
  @hint("abs(dot(surfaceNormal, up)) must be <= this for a surface to count as a wall")
  wallDotThreshold: number = 0.3

  @input
  @hint("Accept floors")
  acceptFloors: boolean = true

  @input
  @hint("Accept walls (vertical surfaces)")
  acceptWalls: boolean = true

  @input
  @hint("Ask SPECS to label surfaces (table, floor, wall). Needs Experimental APIs on in Project Settings; not needed to accept floors and walls.")
  useClassification: boolean = false

  @input
  @hint("Seconds of looking at one spot that also confirm it (0 = pinch only)")
  dwellSeconds: number = 1.5

  @input
  @hint("How far (cm) the spot may drift and still count as looking at one spot")
  dwellRadiusCm: number = 4

  @input
  @hint("Editor Preview only: virtual horizontal plane when World Query has no hits")
  useEditorFallbackSurface: boolean = true

  @input
  @hint("World Y (cm) of the Editor Preview virtual plane")
  fallbackSurfaceY: number = -75

  @input
  @hint("Ignore pinches for this long (s) after startPlacement")
  armDelaySec: number = 0.35

  private placedEvent: Event<PlacementResult> = new Event<PlacementResult>()
  readonly onPlaced: PublicApi<PlacementResult> = this.placedEvent.publicApi()

  private session: HitTestSession | null = null
  private active: boolean = false
  private startTime: number = 0
  private hasValidTarget: boolean = false
  private smoothedPos: vec3 = vec3.zero()
  private targetRot: quat = quat.quatIdentity()
  private rayStart: vec3 = vec3.zero()
  private rayDir: vec3 = vec3.zero()
  private rayEnd: vec3 = vec3.zero()
  private frameCounter: number = 0
  private subscribed: Set<Interactor> = new Set<Interactor>()
  private reticleTransform: Transform | null = null
  private reticleBaseScale: vec3 = vec3.one()
  private started: boolean = false
  private cameraTransform: Transform | null = null
  private usingGaze: boolean = false
  private dwellAnchor: vec3 | null = null
  private dwellStart: number = 0
  private lastClassification: number | null = null
  // Show the ring on surfaces but never choose a spot (another area chooses it).
  private previewOnly: boolean = false
  private lastValidTime: number = -10
  private pendingPinchUntil: number = 0
  private snapSession: HitTestSession | null = null

  private readonly onHitBound = (hit?: WorldQueryHitTestResult | null): void => {
    this.handleHit(hit ? hit : null)
  }

  onAwake(): void {
    if (!this.reticle || isNull(this.reticle)) {
      print("[DovePetSurfacePlacer] ERROR: 'reticle' input is not set - assign the PlacementReticle SceneObject.")
    } else {
      this.reticleTransform = this.reticle.getTransform()
      this.reticleBaseScale = this.reticleTransform.getLocalScale()
      this.reticle.enabled = false
    }

    this.session = this.createSession(this.useClassification)
    if (this.session === null && this.useClassification) {
      // Classification refused (Experimental APIs off?): plain hit tests still find every surface.
      this.session = this.createSession(false)
    }

    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private createSession(classification: boolean): HitTestSession | null {
    try {
      const WorldQueryModule = require("LensStudio:WorldQueryModule")
      const opts = HitTestSessionOptions.create()
      opts.filter = true
      opts.classification = classification
      return WorldQueryModule.createHitTestSessionWithOptions(opts)
    } catch (e) {
      print("[DovePetSurfacePlacer] World Query session (classification " + classification + ") unavailable: " + e)
      return null
    }
  }

  private onStart(): void {
    this.started = true
    this.scanInteractors()
  }

  /** Aim with this transform's view direction (the user's gaze). */
  setCamera(camera: Transform | null): void {
    this.cameraTransform = camera
  }

  /**
   * Starts aiming. With previewOnly the ring still follows the gaze over every surface found,
   * but pinching or dwelling never chooses a spot.
   */
  startPlacement(previewOnly: boolean = false): void {
    this.previewOnly = previewOnly
    this.dwellAnchor = null
    this.active = true
    this.startTime = getTime()
    this.hasValidTarget = false
    this.pendingPinchUntil = 0
    this.frameCounter = 0
    this.hideReticle()
    if (this.session) {
      try {
        this.session.start()
      } catch (e) {
        print("[DovePetSurfacePlacer] HitTestSession.start failed: " + e)
      }
    }
    if (this.started) {
      this.scanInteractors()
    }
  }

  /** Stops aiming. With keepMarker, the reticle stays where it last was, as the chosen spot. */
  stopPlacement(keepMarker: boolean = false): void {
    this.active = false
    this.hasValidTarget = false
    if (this.session) {
      try {
        this.session.stop()
      } catch (e) {
        print("[DovePetSurfacePlacer] HitTestSession.stop failed: " + e)
      }
    }
    if (!keepMarker) {
      this.hideReticle()
    }
  }

  /**
   * Finds the real surface under (or just above) a spot another area chose, by hit-testing
   * the world mesh straight down through it, within `rangeCm` either way. Calls back with the
   * surface height, or null if nothing was found (then keep the spot as it was).
   */
  snapToSurface(position: vec3, done: (surfaceY: number | null) => void, rangeCm: number = 50): void {
    if (this.snapSession === null) {
      this.snapSession = this.createSession(false)
      if (this.snapSession !== null) {
        try {
          this.snapSession.start()
        } catch (e) {
          this.snapSession = null
        }
      }
    }
    if (this.snapSession === null) {
      done(null)
      return
    }
    const from = new vec3(position.x, position.y + rangeCm, position.z)
    const to = new vec3(position.x, position.y - rangeCm, position.z)
    try {
      this.snapSession.hitTest(from, to, (hit?: WorldQueryHitTestResult | null) => {
        if (hit && hit.normal.dot(vec3.up()) >= this.horizontalDotThreshold) {
          done(hit.position.y)
        } else {
          done(null)
        }
      })
    } catch (e) {
      done(null)
    }
  }

  /** Hides the reticle left behind by stopPlacement(true). */
  hideMarker(): void {
    this.hideReticle()
  }

  isActive(): boolean {
    return this.active
  }

  private onUpdate(): void {
    if (!this.active) {
      return
    }

    this.frameCounter++
    if (this.frameCounter % RESCAN_INTERVAL_FRAMES === 0) {
      this.scanInteractors()
    }

    // Gaze first. In the Preview the camera usually looks straight ahead and finds no
    // surface, so there the hand/mouse ray takes over while the gaze ray misses.
    this.usingGaze = this.findGazeRay()
    if (!this.usingGaze && !this.findRay()) {
      this.miss()
      return
    }

    if (this.session) {
      this.session.hitTest(this.rayStart, this.rayEnd, this.onHitBound)
    } else {
      this.handleHit(null)
    }
  }

  /** Fills rayStart/rayDir/rayEnd from the camera's view direction. */
  private findGazeRay(): boolean {
    if (!this.cameraTransform || isNull(this.cameraTransform)) {
      return false
    }
    const dir = this.cameraTransform.back.normalize()
    if (dir.length < 1e-6) {
      return false
    }
    this.rayStart = this.cameraTransform.getWorldPosition()
    this.rayDir = dir
    this.rayEnd = this.rayStart.add(dir.uniformScale(this.maxRayDistanceCm))
    return true
  }

  /** True when this hit is a surface the egg may hatch on: facing up, or a wall. Never a ceiling. */
  private isAcceptedSurface(hit: WorldQueryHitTestResult): boolean {
    const upDot = hit.normal.dot(vec3.up())
    const facesUp = upDot >= this.horizontalDotThreshold
    const isWall = Math.abs(upDot) <= this.wallDotThreshold
    if (!facesUp && !(this.acceptWalls && isWall)) {
      return false
    }
    // Labels only arrive with useClassification; without them every surface reads as None.
    const c = hit.classification
    if (c === SurfaceClassification.Ceiling) return false
    if (c === SurfaceClassification.Ground && !this.acceptFloors) return false
    if (c === SurfaceClassification.Wall && !this.acceptWalls) return false
    return true
  }

  /** Picks the best targeting interactor (hands preferred) and fills rayStart/rayDir/rayEnd. */
  private findRay(): boolean {
    const interactors = InteractionManager.getInstance().getInteractorsByType(InteractorInputType.All)
    let chosen: Interactor | null = null
    for (let i = 0; i < interactors.length; i++) {
      const it = interactors[i]
      if (!it || !it.isTargeting() || !it.startPoint || !it.direction) {
        continue
      }
      if ((it.inputType & InteractorInputType.BothHands) !== 0) {
        chosen = it
        break
      }
      if (chosen === null) {
        chosen = it
      }
    }
    if (chosen === null) {
      return false
    }
    const dir = chosen.direction!.normalize()
    if (dir.length < 1e-6) {
      return false
    }
    this.rayStart = chosen.startPoint!
    this.rayDir = dir
    this.rayEnd = this.rayStart.add(dir.uniformScale(this.maxRayDistanceCm))
    return true
  }

  private handleHit(hit: WorldQueryHitTestResult | null): void {
    if (!this.active) {
      return
    }
    if (hit && this.isAcceptedSurface(hit)) {
      this.lastClassification = hit.classification
      this.applyTarget(hit.position, hit.normal)
      return
    }
    if (this.useEditorFallbackSurface && global.deviceInfoSystem.isEditor()) {
      // The gaze may miss the virtual plane in the Preview: try the mouse ray once more.
      if (this.usingGaze && this.rayDir.y >= -1e-4 && this.findRay()) {
        this.usingGaze = false
      }
      const dy = this.rayDir.y
      if (dy < -1e-4) {
        const t = (this.fallbackSurfaceY - this.rayStart.y) / dy
        if (t > 0 && t <= this.maxRayDistanceCm) {
          this.lastClassification = null
          this.applyTarget(this.rayStart.add(this.rayDir.uniformScale(t)))
          return
        }
      }
    }
    this.miss()
  }

  /** No surface this frame: keep the last good spot for a moment before giving it up. */
  private miss(): void {
    if (this.hasValidTarget && getTime() - this.lastValidTime < MISS_GRACE_SEC) {
      return
    }
    this.invalidate()
  }

  private applyTarget(hitPos: vec3, normal: vec3 | null = null): void {
    const dx = this.rayStart.x - hitPos.x
    const dz = this.rayStart.z - hitPos.z
    if (normal !== null && normal.dot(vec3.up()) < this.horizontalDotThreshold) {
      // Wall: the flat ring lies on the wall (its up axis along the wall's normal).
      this.targetRot = quat.rotationFromTo(vec3.up(), normal.normalize())
    } else if (dx * dx + dz * dz > 1e-6) {
      // Floor or table: yaw-only rotation facing from the hit toward the ray origin.
      this.targetRot = quat.angleAxis(Math.atan2(dx, dz), vec3.up())
    } else {
      this.targetRot = quat.quatIdentity()
    }

    if (!this.hasValidTarget || this.cursorSmoothing <= 0) {
      this.smoothedPos = hitPos
    } else {
      let alpha = 1 - Math.pow(this.cursorSmoothing, getDeltaTime() * 60)
      alpha = Math.min(1, Math.max(0, alpha))
      this.smoothedPos = vec3.lerp(this.smoothedPos, hitPos, alpha)
    }
    this.hasValidTarget = true
    this.lastValidTime = getTime()

    if (this.reticleTransform) {
      this.reticleTransform.setWorldPosition(this.smoothedPos)
      this.reticleTransform.setWorldRotation(this.targetRot)
    }
    if (this.reticle && !isNull(this.reticle) && !this.reticle.enabled) {
      this.reticle.enabled = true
    }
    this.updateDwell()
    // A pinch came just before the surface was found: it counts now.
    if (this.active && this.pendingPinchUntil > getTime()) {
      this.pendingPinchUntil = 0
      this.confirm()
    }
  }

  /** Confirms the spot after dwellSeconds of steady looking; the ring grows as it fills. */
  private updateDwell(): void {
    if (this.previewOnly || this.dwellSeconds <= 0 || getTime() - this.startTime < this.armDelaySec) {
      this.setReticleFill(1)
      return
    }
    const now = getTime()
    if (this.dwellAnchor === null || this.dwellAnchor.distance(this.smoothedPos) > this.dwellRadiusCm) {
      this.dwellAnchor = this.smoothedPos
      this.dwellStart = now
    }
    const u = Math.min(1, (now - this.dwellStart) / this.dwellSeconds)
    this.setReticleFill(u)
    if (u >= 1) {
      this.dwellAnchor = null
      this.confirm()
    }
  }

  private setReticleFill(u: number): void {
    if (this.reticleTransform) {
      this.reticleTransform.setLocalScale(this.reticleBaseScale.uniformScale(0.7 + 0.3 * u))
    }
  }

  private confirm(): void {
    if (!this.active || !this.hasValidTarget || this.previewOnly) {
      return
    }
    this.setReticleFill(1)
    // With useClassification on the glasses: "table"/"floor"/"wall" means labels work; "none" every time means they don't.
    print("[DovePetSurfacePlacer] Spot chosen on surface: " + this.classificationName(this.lastClassification))
    this.placedEvent.invoke({
      position: this.smoothedPos,
      rotation: this.targetRot
    })
  }

  private classificationName(c: number | null): string {
    if (c === null) return "editor fallback plane"
    if (c === SurfaceClassification.Table) return "table"
    if (c === SurfaceClassification.Ground) return "floor"
    if (c === SurfaceClassification.Wall) return "wall"
    if (c === SurfaceClassification.None) return "none (unclassified)"
    return "other (" + c + ")"
  }

  private invalidate(): void {
    this.hasValidTarget = false
    this.dwellAnchor = null
    this.hideReticle()
  }

  private hideReticle(): void {
    if (this.reticle && !isNull(this.reticle) && this.reticle.enabled) {
      this.reticle.enabled = false
    }
  }

  /** Subscribes onTriggerEnd on any interactor not yet subscribed. */
  private scanInteractors(): void {
    const interactors = InteractionManager.getInstance().getInteractorsByType(InteractorInputType.All)
    for (let i = 0; i < interactors.length; i++) {
      const it = interactors[i]
      if (!it || this.subscribed.has(it)) {
        continue
      }
      this.subscribed.add(it)
      it.onTriggerEnd.add((interactable) => this.onPinchEnd(interactable))
    }
  }

  private onPinchEnd(interactable: unknown): void {
    if (!this.active) {
      return
    }
    if (getTime() - this.startTime < this.armDelaySec) {
      return
    }
    if (interactable !== null && interactable !== undefined) {
      return
    }
    if (!this.hasValidTarget) {
      this.pendingPinchUntil = getTime() + PENDING_PINCH_SEC
      return
    }
    this.confirm()
  }
}
