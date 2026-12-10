// DovePetMain.ts
// Owns: the phase flow Surface -> Pick -> Hatching -> Hatched and Start Over. The user first
// looks at a table (SPECS surface detection) and pinches or keeps looking to choose a spot.
// The three eggs then stand on the table behind that spot; the picked egg hops onto the spot
// and hatches there. Reads like an
// orchestration table: it forwards controller events to the state machine, the UI and audio.
// @inputs: picker, placer, hatch, audio (controllers), ui (DovePetUI), cameraObject (optional),
//          prompt strings per phase, hatchedTextTemplate, repositionEggsOnRestart, debugColliders.
// Must NOT: create Text or import UIKit (Hard Rule 3; all text goes through DovePetUI),
//           build semantic scene roots (bootstrap authors them), or call siblings from onAwake.

import { DovePetUI } from "./DovePetUI"
import { DovePetEggPicker } from "./DovePetEggPicker"
import { DovePetSurfacePlacer } from "./DovePetSurfacePlacer"
import { DovePetHatchController } from "./DovePetHatchController"
import { DovePetAudioController } from "./DovePetAudioController"
import { DovePetPhase, DovePetState } from "./DovePetState"
import { EggElement, ELEMENT_DISPLAY_NAMES, PlacementResult } from "./DovePetSceneContracts"

@component
export class DovePetMain extends BaseScriptComponent {
  @input
  @hint("Flip ON to wireframe every collider under A_Dove (takes effect on preview restart)")
  debugColliders: boolean = false

  @input
  picker: DovePetEggPicker

  @input
  placer: DovePetSurfacePlacer

  @input
  hatch: DovePetHatchController

  @input
  audio: DovePetAudioController

  @input
  ui: DovePetUI

  @input
  @allowUndefined
  @hint("Main camera, for gaze aiming and facing the dove toward the user. Leave empty in a prefab: it is found at runtime.")
  cameraObject: SceneObject

  @input
  @hint("Unused: the egg row now always stands on the chosen table")
  repositionEggsOnRestart: boolean = true

  @input
  @hint("How far (cm) behind the chosen spot the egg row stands, as seen from the user")
  eggRowBehindSpotCm: number = 14

  @input
  @hint("Height (cm) of the egg labels above the table")
  eggLabelHeightCm: number = 11

  @input pickTitle: string = "Pick an egg"
  @input pickHint: string = "Pinch an egg to choose it."
  @input surfaceTitle: string = "Find a floor or table"
  @input
  @hint("First step: what to look at and how to go on")
  surfaceHint: string = "Look at it until a ring appears, then pinch."
  @input hatchingTitle: string = "Hatching..."
  @input hatchingHint: string = "Watch closely!"
  @input
  @hint("{element} is replaced with grass / fire / water")
  hatchedTextTemplate: string = "Your {element} dove has hatched!"
  @input hatchedHint: string = "Hold out your hand, palm up."
  @input onHandTitle: string = "It's on your hand!"
  @input onHandHint: string = "Turn your hand over to let it down."
  @input
  @hint("Shown when the user touches the dove with the palm facing down")
  palmUpHint: string = "Turn your palm up."

  private state = new DovePetState()
  private started = false
  private wired = false
  // Set when another area (B Behaviour's walk-to-the-circle) chooses the hatch spot.
  private externalSpot = false
  private pendingSpot: PlacementResult | null = null

  onAwake(): void {
    // Own-component work only: siblings have not awoken yet.
    const missing: string[] = []
    if (isNull(this.picker)) missing.push("picker")
    if (isNull(this.placer)) missing.push("placer")
    if (isNull(this.hatch)) missing.push("hatch")
    if (isNull(this.audio)) missing.push("audio")
    if (isNull(this.ui)) missing.push("ui")
    if (missing.length > 0) {
      print("[DovePetMain] Required @input not wired: " + missing.join(", ") + ". Check bootstrap Phase B.")
      return
    }
    this.wired = true
    if (this.debugColliders) {
      this.setColliderDebugAll(this.getSceneObject(), true)
    }
    this.createEvent("OnStartEvent").bind(() => this.onStart())
  }

  private onStart(): void {
    if (!this.wired) return
    this.state.onPhaseChanged = (phase) => this.applyPhase(phase)
    // Aim with the user's gaze; the dove keeps turning toward the same camera.
    if (isNull(this.cameraObject)) {
      this.cameraObject = findCameraObject()
    }
    const cameraTransform = isNull(this.cameraObject) ? null : this.cameraObject.getTransform()
    if (cameraTransform === null) {
      print("[DovePetMain] No camera found - gaze aiming and facing the user are off.")
    }
    this.placer.setCamera(cameraTransform)
    this.audio.setListener(isNull(this.cameraObject) ? null : this.cameraObject)
    this.audio.setSourcePosition(() => this.hatch.getSoundPosition())
    this.hatch.setViewer(cameraTransform)

    this.picker.onEggPicked.add((element) => this.handleEggPicked(element))
    this.placer.onPlaced.add((result) => this.handleSurfaceChosen(result))
    this.hatch.onEggLanded.add(() => this.audio.playPlace())
    this.hatch.onCrack.add(() => this.audio.playCrack())
    this.hatch.onBurst.add(() => this.audio.playHatch())
    this.hatch.onChirp.add(() => this.audio.playChirp())
    this.hatch.onPetted.add(() => this.audio.playChirp())
    this.hatch.onPerchChanged.add((onHand) => this.handlePerchChanged(onHand))
    this.hatch.onAskPalmUp.add(() => this.handleAskPalmUp())
    this.hatch.onHatched.add(() => this.handleHatched())
    this.ui.onRestart.add(() => this.handleRestart())

    this.started = true
    this.applyPhase(this.state.phase)
    if (this.pendingSpot !== null) {
      const spot = this.pendingSpot
      this.pendingSpot = null
      this.placeEggsAt(spot.position, spot.rotation)
    }
  }

  // --- For other areas ---------------------------------------------------------

  /**
   * Another area will choose the hatch spot: the table search and its prompt are switched off
   * and the eggs stay hidden until placeEggsAt is called. Without this call nothing changes.
   */
  useExternalSpot(): void {
    if (this.externalSpot) return
    this.externalSpot = true
    if (this.started && this.state.phase === DovePetPhase.Surface) {
      this.applyPhase(DovePetPhase.Surface)
    }
  }

  /**
   * Stands the egg row at this spot (world space, cm), as if the wearer had chosen it. Can be
   * called again to move the row while the wearer is still picking; ignored once an egg hatches.
   */
  placeEggsAt(position: vec3, rotation: quat): void {
    this.externalSpot = true
    if (!this.started) {
      this.pendingSpot = { position: position, rotation: rotation }
      return
    }
    // A floor estimate can sit a little below the real floor: stand the eggs on the surface
    // the world mesh actually finds there (as the table placement does), if it finds one.
    this.placer.snapToSurface(position, (surfaceY) => {
      let spot = position
      if (surfaceY !== null && Math.abs(surfaceY - position.y) >= 0.5) {
        spot = new vec3(position.x, surfaceY, position.z)
        print("[DovePetMain] Spot moved " + (surfaceY - position.y).toFixed(1) + " cm onto the surface found there")
      }
      this.standEggsAt(spot, rotation)
    })
  }

  private standEggsAt(position: vec3, rotation: quat): void {
    if (!this.started) return
    if (this.state.phase === DovePetPhase.Pick) {
      this.state.reset()
    }
    if (this.state.phase !== DovePetPhase.Surface) return
    this.state.chooseSurface({ position: position, rotation: rotation })
  }

  // --- Event handlers ---------------------------------------------------------

  private handleSurfaceChosen(result: PlacementResult): void {
    if (!this.started) return
    if (!this.state.chooseSurface(result)) return
    this.audio.playSelect()
  }

  private handleEggPicked(element: EggElement): void {
    if (!this.started) return
    const surface = this.state.surface
    if (surface === null) return
    // Stop the bob/hover before the egg leaves the row (picker contract).
    this.picker.setPickingEnabled(false)
    if (!this.state.selectEgg(element)) return
    this.audio.playSelect()
    // The chosen egg drops onto the table spot and hatches there.
    this.hatch.playHatch(this.picker.getEggObject(element), element, surface.position, this.viewerPosition())
  }

  private handleHatched(): void {
    if (!this.started) return
    this.audio.playChirp()
    this.state.completeHatch()
  }

  /** The dove hopped onto the user's palm (true) or back down (false). */
  private handlePerchChanged(onHand: boolean): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched) return
    if (onHand) {
      this.ui.setPrompt(this.onHandTitle, this.onHandHint, "none")
    } else {
      this.ui.setPrompt(this.hatchedTitle(), this.hatchedHint, "none")
    }
  }

  private handleAskPalmUp(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched) return
    this.ui.setPrompt(this.hatchedTitle(), this.palmUpHint, "none")
  }

  private hatchedTitle(): string {
    const element = this.state.selectedElement
    const name = element !== null ? ELEMENT_DISPLAY_NAMES[element] : ""
    return this.hatchedTextTemplate.replace("{element}", name)
  }

  private handleRestart(): void {
    if (!this.started) return
    this.placer.stopPlacement()
    this.hatch.resetAll()
    this.picker.resetEggs()
    // Back to egg selection on the same table spot (the Pick phase stands the row there again).
    this.state.restart()
  }

  // --- Phase presentation -----------------------------------------------------

  private applyPhase(phase: DovePetPhase): void {
    if (!this.started) return
    const element = this.state.selectedElement
    switch (phase) {
      case DovePetPhase.Surface:
        this.picker.setPickingEnabled(false)
        this.picker.hideAll()
        if (this.externalSpot) {
          // Another area places the eggs and gives the prompt. The ring still shows where a
          // surface is found as the wearer looks around, but it chooses nothing.
          this.placer.startPlacement(true)
          this.ui.hidePromptPanel()
          this.ui.hideEggLabels()
          this.ui.hideRestartButton()
          break
        }
        this.ui.showPromptPanel()
        this.ui.setPrompt(this.surfaceTitle, this.surfaceHint, "touch_app")
        this.ui.hideEggLabels()
        this.ui.hideRestartButton()
        this.placer.startPlacement()
        break
      case DovePetPhase.Pick:
        // Keep the ring on the chosen spot so the user sees where the egg will hatch.
        this.placer.stopPlacement(!this.externalSpot)
        this.placeEggRowOnSurface()
        this.picker.showAll()
        this.picker.setPickingEnabled(true)
        this.ui.showPromptPanel()
        this.ui.setPrompt(this.pickTitle, this.pickHint, "egg")
        this.ui.setEggLabelHighlighted(null)
        this.ui.showEggLabels()
        this.ui.hideRestartButton()
        break
      case DovePetPhase.Hatching:
        if (element !== null) {
          this.picker.showOnly(element)
          this.ui.setEggLabelHighlighted(element)
        }
        this.ui.hideEggLabels()
        this.placer.hideMarker()
        this.ui.setPrompt(this.hatchingTitle, this.hatchingHint, "none")
        break
      case DovePetPhase.Hatched: {
        this.ui.setPrompt(this.hatchedTitle(), this.hatchedHint, "none")
        this.ui.showRestartButton()
        break
      }
    }
  }

  // --- Helpers ----------------------------------------------------------------

  /** Stands the egg row and its labels on the table, behind the chosen spot, facing the user. */
  private placeEggRowOnSurface(): void {
    const surface = this.state.surface
    if (surface === null) return
    this.picker.placeOnSurface(surface.position, this.viewerPosition(), this.eggRowBehindSpotCm)
    const labels = this.findEggLabelsRoot()
    if (labels === null) return
    const row = this.picker.getSceneObject().getTransform()
    const labelsTransform = labels.getTransform()
    labelsTransform.setWorldPosition(row.getWorldPosition().add(vec3.up().uniformScale(this.eggLabelHeightCm)))
    labelsTransform.setWorldRotation(row.getWorldRotation())
  }

  private findEggLabelsRoot(): SceneObject | null {
    if (!isNull(this.ui.eggLabelsRoot)) return this.ui.eggLabelsRoot
    const root = this.getSceneObject()
    for (let i = 0; i < root.getChildrenCount(); i++) {
      const child = root.getChild(i)
      if (child.name === "EggLabelsUIRoot") return child
    }
    return null
  }

  private viewerPosition(): vec3 {
    if (!isNull(this.cameraObject)) {
      return this.cameraObject.getTransform().getWorldPosition()
    }
    return vec3.zero()
  }

  // Hard Rule 6.7: wireframe every collider/body under a root for hit-zone diagnosis.
  private setColliderDebugAll(obj: SceneObject, enabled: boolean): void {
    const colliders = obj.getComponents("Physics.ColliderComponent") as ColliderComponent[]
    for (let i = 0; i < colliders.length; i++) {
      colliders[i].debugDrawEnabled = enabled
    }
    const bodies = obj.getComponents("Physics.BodyComponent") as BodyComponent[]
    for (let i = 0; i < bodies.length; i++) {
      bodies[i].debugDrawEnabled = enabled
    }
    const n = obj.getChildrenCount()
    for (let i = 0; i < n; i++) {
      this.setColliderDebugAll(obj.getChild(i), enabled)
    }
  }
}

/**
 * The scene's main camera, found at runtime so the area needs no input pointing outside itself
 * (it can live in a prefab). Prefers a perspective camera that is device-tracked.
 */
function findCameraObject(): SceneObject | null {
  let fallback: SceneObject | null = null
  const visit = (obj: SceneObject): SceneObject | null => {
    const cam = obj.getComponent("Component.Camera") as Camera
    if (cam && cam.type === Camera.Type.Perspective) {
      if (obj.getComponent("Component.DeviceTracking")) {
        return obj
      }
      if (fallback === null) {
        fallback = obj
      }
    }
    for (let i = 0; i < obj.getChildrenCount(); i++) {
      const found = visit(obj.getChild(i))
      if (found) return found
    }
    return null
  }
  for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
    const found = visit(global.scene.getRootObject(i))
    if (found) return found
  }
  return fallback
}
