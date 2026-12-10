// DovePetMain.ts
// Owns: the phase flow Pick -> Aim -> Hatching -> Hatched and Start Over. Reads like an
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
  @hint("Flip ON to wireframe every collider under DovePetRoot (takes effect on preview restart)")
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
  @hint("Main camera; used to face the dove toward the user and re-pose the eggs on Start Over")
  cameraObject: SceneObject

  @input
  @hint("On Start Over, move the egg row back in front of the user's current head pose")
  repositionEggsOnRestart: boolean = true

  @input pickTitle: string = "Pick an egg"
  @input pickHint: string = "Choose grass, fire or water"
  @input aimTitle: string = "Aim at a table"
  @input aimHint: string = "Aim at a table and pinch to place"
  @input hatchingTitle: string = "Hatching..."
  @input hatchingHint: string = "Watch closely!"
  @input
  @hint("{element} is replaced with grass / fire / water")
  hatchedTextTemplate: string = "Your {element} dove has hatched!"
  @input hatchedHint: string = "Tap Start Over to try another egg"

  private state = new DovePetState()
  private started = false
  private wired = false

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

    this.picker.onEggPicked.add((element) => this.handleEggPicked(element))
    this.placer.onPlaced.add((result) => this.handlePlaced(result))
    this.hatch.onEggLanded.add(() => this.audio.playPlace())
    this.hatch.onCrack.add(() => this.audio.playCrack())
    this.hatch.onHatched.add(() => this.handleHatched())
    this.ui.onRestart.add(() => this.handleRestart())

    this.started = true
    this.applyPhase(this.state.phase)
  }

  // --- Event handlers ---------------------------------------------------------

  private handleEggPicked(element: EggElement): void {
    if (!this.started) return
    // Stop the bob/hover before the egg leaves the row (picker contract).
    this.picker.setPickingEnabled(false)
    if (!this.state.selectEgg(element)) return
    this.audio.playSelect()
  }

  private handlePlaced(result: PlacementResult): void {
    if (!this.started) return
    const element = this.state.selectedElement
    if (element === null) return
    if (!this.state.beginHatching()) return
    this.hatch.playHatch(this.picker.getEggObject(element), element, result.position, this.viewerPosition())
  }

  private handleHatched(): void {
    if (!this.started) return
    this.audio.playChirp()
    this.state.completeHatch()
  }

  private handleRestart(): void {
    if (!this.started) return
    this.placer.stopPlacement()
    this.hatch.resetAll()
    this.picker.resetEggs()
    if (this.repositionEggsOnRestart && !isNull(this.cameraObject)) {
      this.picker.repositionInFrontOf(this.cameraObject.getTransform())
    }
    this.state.reset()
  }

  // --- Phase presentation -----------------------------------------------------

  private applyPhase(phase: DovePetPhase): void {
    if (!this.started) return
    const element = this.state.selectedElement
    switch (phase) {
      case DovePetPhase.Pick:
        this.placer.stopPlacement()
        this.picker.showAll()
        this.picker.setPickingEnabled(true)
        this.ui.showPromptPanel()
        this.ui.setPrompt(this.pickTitle, this.pickHint, "egg")
        this.ui.setEggLabelHighlighted(null)
        this.ui.showEggLabels()
        this.ui.hideRestartButton()
        break
      case DovePetPhase.Aim:
        if (element !== null) {
          this.picker.showOnly(element)
          this.ui.setEggLabelHighlighted(element)
        }
        this.ui.hideEggLabels()
        this.ui.setPrompt(this.aimTitle, this.aimHint, "touch_app")
        this.placer.startPlacement()
        break
      case DovePetPhase.Hatching:
        this.placer.stopPlacement()
        this.ui.setPrompt(this.hatchingTitle, this.hatchingHint, "none")
        break
      case DovePetPhase.Hatched: {
        const name = element !== null ? ELEMENT_DISPLAY_NAMES[element] : ""
        this.ui.setPrompt(this.hatchedTextTemplate.replace("{element}", name), this.hatchedHint, "none")
        this.ui.showRestartButton()
        break
      }
    }
  }

  // --- Helpers ----------------------------------------------------------------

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
