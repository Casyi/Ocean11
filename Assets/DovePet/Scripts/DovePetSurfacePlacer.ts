// DovePetSurfacePlacer.ts
// Owns: aiming at a real horizontal surface with the hand ray (World Query hit test),
// driving the placement reticle (show / smooth-follow / yaw toward user), and emitting
// onPlaced when the user pinches on a valid surface target.
// @inputs: reticle, horizontalDotThreshold, cursorSmoothing, maxRayDistanceCm,
//          useEditorFallbackSurface, fallbackSurfaceY, armDelaySec.
// Produces: onPlaced: PublicApi<PlacementResult>, startPlacement(), stopPlacement(), isActive().
// Must NOT: import UIKit or *UI.ts, create Text, play audio, move eggs, stop itself on place
//           (Main calls stopPlacement).

import { InteractionManager } from "InteractionKit.lspkg/Core/InteractionManager/InteractionManager"
import { Interactor, InteractorInputType } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { PlacementResult } from "./DovePetSceneContracts"

const RESCAN_INTERVAL_FRAMES = 30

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
  private started: boolean = false

  private readonly onHitBound = (hit?: WorldQueryHitTestResult | null): void => {
    this.handleHit(hit ? hit : null)
  }

  onAwake(): void {
    if (!this.reticle || isNull(this.reticle)) {
      print("[DovePetSurfacePlacer] ERROR: 'reticle' input is not set - assign the PlacementReticle SceneObject.")
    } else {
      this.reticleTransform = this.reticle.getTransform()
      this.reticle.enabled = false
    }

    try {
      const WorldQueryModule = require("LensStudio:WorldQueryModule")
      const opts = HitTestSessionOptions.create()
      opts.filter = true
      this.session = WorldQueryModule.createHitTestSessionWithOptions(opts)
    } catch (e) {
      this.session = null
      print("[DovePetSurfacePlacer] World Query unavailable (" + e + "); using editor fallback surface only.")
    }

    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private onStart(): void {
    this.started = true
    this.scanInteractors()
  }

  startPlacement(): void {
    this.active = true
    this.startTime = getTime()
    this.hasValidTarget = false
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

    if (!this.findRay()) {
      this.invalidate()
      return
    }

    if (this.session) {
      this.session.hitTest(this.rayStart, this.rayEnd, this.onHitBound)
    } else {
      this.handleHit(null)
    }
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
    if (hit && hit.normal.dot(vec3.up()) >= this.horizontalDotThreshold) {
      this.applyTarget(hit.position)
      return
    }
    if (this.useEditorFallbackSurface && global.deviceInfoSystem.isEditor()) {
      const dy = this.rayDir.y
      if (dy < -1e-4) {
        const t = (this.fallbackSurfaceY - this.rayStart.y) / dy
        if (t > 0 && t <= this.maxRayDistanceCm) {
          this.applyTarget(this.rayStart.add(this.rayDir.uniformScale(t)))
          return
        }
      }
    }
    this.invalidate()
  }

  private applyTarget(hitPos: vec3): void {
    // Yaw-only rotation facing from the hit toward the ray origin (horizontal).
    const dx = this.rayStart.x - hitPos.x
    const dz = this.rayStart.z - hitPos.z
    if (dx * dx + dz * dz > 1e-6) {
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

    if (this.reticleTransform) {
      this.reticleTransform.setWorldPosition(this.smoothedPos)
      this.reticleTransform.setWorldRotation(this.targetRot)
    }
    if (this.reticle && !isNull(this.reticle) && !this.reticle.enabled) {
      this.reticle.enabled = true
    }
  }

  private invalidate(): void {
    this.hasValidTarget = false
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
      return
    }
    this.placedEvent.invoke({
      position: this.smoothedPos,
      rotation: this.targetRot
    })
  }
}
