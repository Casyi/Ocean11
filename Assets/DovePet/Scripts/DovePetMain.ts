// DovePetMain.ts
// Owns: the phase flow Surface -> Pick -> Hatching -> Hatched and Start Over. The user first
// looks at a table (SPECS surface detection) and pinches or keeps looking to choose a spot.
// With skyHole wired (the walk-up intro), a crack and a spotlight appear on that spot; walking
// up opens it onto a sky beneath the floor, an adult dove crosses that sky and one egg of a
// random element rises out of the hole; pinching it hatches it there. Without skyHole, the
// three eggs stand behind the spot and the picked egg hops onto it. Reads like an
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
import { DovePetSkyHole } from "./DovePetSkyHole"
import { DovePetTreatTrail, TreatProgress } from "./DovePetTreatTrail"
import { DovePetHandSeeds } from "./DovePetHandSeeds"
import { DovePetPhase, DovePetState } from "./DovePetState"
import { EggElement, EGG_ELEMENTS, ELEMENT_DISPLAY_NAMES, PlacementResult } from "./DovePetSceneContracts"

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
  @hint("Walk-up intro: crack, sky hole and the adult dove bringing one egg. Leave empty for the three-egg row.")
  skyHole: DovePetSkyHole

  @input
  @allowUndefined
  @hint("First feeding: glowing seeds to pick up and hold out to the dove. Leave empty to skip.")
  handSeeds: DovePetHandSeeds

  @input
  @allowUndefined
  @hint("After hatching: treats in the wearer's steps, and growing every N steps. Leave empty to skip.")
  treatTrail: DovePetTreatTrail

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
  @input walkTitle: string = "Something is cracking"
  @input walkHint: string = "Walk up to the crack."
  @input skyTitle: string = "Something is coming"
  @input skyHint: string = "Look up!"
  @input eggTitle: string = "An egg!"
  @input eggHint: string = "Pinch the egg."
  @input feedTitle: string = "Take a walk"
  @input
  @hint("{left} is replaced with the steps still needed to grow")
  feedHint: string = "It eats the treats in your steps. {left} steps to grow."
  @input seedsHint: string = "Pinch the glowing seeds to pick them up."
  @input holdSeedsTitle: string = "Hold out your hand"
  @input holdSeedsHint: string = "Your dove is coming to eat."
  @input fedTitle: string = "It loves you!"
  @input fedHint: string = "Take a walk, it follows your steps."
  @input grewTitle: string = "Your dove grew!"
  @input fullGrownHint: string = "It's fully grown."

  private state = new DovePetState()
  private started = false
  private wired = false
  // Set when another area (B Behaviour's walk-to-the-circle) chooses the hatch spot.
  private externalSpot = false
  private pendingSpot: PlacementResult | null = null
  // The walk-up intro's single egg.
  private introElement: EggElement | null = null
  private introEggRest: vec3 = vec3.zero()
  // Treat trail progress, for the prompt.
  private feedProgress: TreatProgress | null = null
  private grewUntil = 0
  private doveOnHand = false
  // First feeding: 0 off, 1 seeds on the floor, 2 seeds in the hand, 3 fed.
  private seedStage = 0
  // The floor the dove hatched on: the trail's treats go there, even when the dove is up at a hand.
  private doveFloorY = 0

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
    if (this.useIntro()) {
      this.skyHole.onOpened.add(() => this.handleSkyOpened())
      this.skyHole.onEggDelivered.add(() => this.handleEggDelivered())
    }
    this.placer.onPlaced.add((result) => this.handleSurfaceChosen(result))
    this.hatch.onEggLanded.add(() => this.audio.playPlace())
    this.hatch.onCrack.add(() => this.audio.playCrack())
    this.hatch.onBurst.add(() => this.audio.playHatch())
    this.hatch.onChirp.add(() => this.audio.playChirp())
    this.hatch.onPetted.add(() => this.audio.playChirp())
    this.hatch.onPerchChanged.add((onHand) => this.handlePerchChanged(onHand))
    this.hatch.onAskPalmUp.add(() => this.handleAskPalmUp())
    this.hatch.onHatched.add(() => this.handleHatched())
    if (!isNull(this.handSeeds)) {
      this.handSeeds.onPickedUp.add(() => this.handleSeedsPickedUp())
      this.hatch.onHandFed.add(() => this.handleHandFed())
    }
    if (!isNull(this.treatTrail)) {
      this.treatTrail.onProgress.add((p) => this.handleFeedProgress(p))
      this.treatTrail.onGrew.add(() => this.handleGrew())
    }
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
    if (this.useIntro()) {
      this.hideOtherAreaRing()
      if (this.skyHole.isBusy()) return
    }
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
    // The chosen egg drops onto the table spot and hatches there. After the walk-up intro it
    // hatches where it landed, on the hole's edge (the spot itself is open sky).
    const hatchAt = this.useIntro() && element === this.introElement ? this.floorUnder(this.introEggRest, surface.position.y) : surface.position
    this.hatch.playHatch(this.picker.getEggObject(element), element, hatchAt, this.viewerPosition())
  }

  private handleHatched(): void {
    if (!this.started) return
    this.audio.playChirp()
    this.state.completeHatch()
    this.feedProgress = null
    this.doveOnHand = false
    this.doveFloorY = this.hatch.getDovePosition().y
    if (!isNull(this.handSeeds)) {
      // First feeding before the walk: seeds on the floor beside the dove, toward the wearer.
      const dove = this.hatch.getDovePosition()
      const viewer = this.viewerPosition()
      const toViewer = new vec3(viewer.x - dove.x, 0, viewer.z - dove.z)
      const dir = toViewer.length > 1 ? toViewer.normalize() : vec3.forward()
      const side = vec3.up().cross(dir)
      this.handSeeds.show(dove.add(dir.uniformScale(14)).add(side.uniformScale(8)))
      this.seedStage = 1
      this.ui.setPrompt(this.hatchedTitle(), this.seedsHint, "none")
      return
    }
    this.startFollowing()
  }

  private handleSeedsPickedUp(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched || this.seedStage !== 1) return
    this.seedStage = 2
    this.audio.playSelect()
    this.ui.setPrompt(this.holdSeedsTitle, this.holdSeedsHint, "none")
    this.hatch.startHandFeed(() => this.handSeeds.getSeedPosition())
  }

  private handleHandFed(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched || this.seedStage !== 2) return
    this.seedStage = 3
    this.handSeeds.eat()
    this.audio.playChirp()
    this.ui.setPrompt(this.fedTitle, this.fedHint, "none")
    this.startFollowing()
  }

  /** From now on every step leaves a treat and the dove follows the wearer's path. */
  private startFollowing(): void {
    if (isNull(this.treatTrail)) return
    const cam = isNull(this.cameraObject) ? null : this.cameraObject.getTransform()
    this.treatTrail.start(this.hatch, this.doveFloorY, cam)
  }

  private handleFeedProgress(p: TreatProgress): void {
    this.feedProgress = p
    if (p.steps > 0) this.showFeedPrompt()
  }

  private handleGrew(): void {
    this.grewUntil = getTime() + 3
    this.audio.playChirp()
    this.showFeedPrompt()
  }

  /** "Take a walk / N steps to grow", or "Your dove grew!" for a moment after each stage. */
  private showFeedPrompt(): void {
    const p = this.feedProgress
    if (!this.started || this.state.phase !== DovePetPhase.Hatched || this.doveOnHand || p === null) return
    const left = Math.max(0, p.stepsPerStage * (p.stage + 1) - p.steps)
    const full = p.stage >= p.maxStages
    const title = full || getTime() < this.grewUntil ? this.grewTitle : this.feedTitle
    const hint = full ? this.fullGrownHint : this.feedHint.replace("{left}", "" + left)
    this.ui.setPrompt(title, hint, "none")
  }

  /** The dove hopped onto the user's palm (true) or back down (false). */
  private handlePerchChanged(onHand: boolean): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched) return
    this.doveOnHand = onHand
    if (onHand) {
      this.ui.setPrompt(this.onHandTitle, this.onHandHint, "none")
    } else if (this.feedProgress !== null && this.feedProgress.steps > 0) {
      this.showFeedPrompt()
    } else if (this.seedStage === 1) {
      this.ui.setPrompt(this.hatchedTitle(), this.seedsHint, "none")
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

  // --- Walk-up intro (steps 2-4) -------------------------------------------------

  private useIntro(): boolean {
    return !isNull(this.skyHole)
  }

  /** Crack and spotlight on the spot; one egg of a random element waits in the sky below. */
  private startIntro(): void {
    const surface = this.state.surface
    if (surface === null) return
    this.picker.setPickingEnabled(false)
    this.picker.hideAll()
    this.ui.hideEggLabels()
    this.introElement = EGG_ELEMENTS[Math.floor(Math.random() * EGG_ELEMENTS.length)]
    // The egg lands on solid floor at the hole's edge nearest the user, not over the open sky.
    const viewer = this.viewerPosition()
    const toViewer = new vec3(viewer.x - surface.position.x, 0, viewer.z - surface.position.z)
    const away = toViewer.length > 0.01 ? toViewer.normalize() : vec3.forward()
    const eggSpot = surface.position.add(away.uniformScale(this.skyHole.holeRadiusCm + 9))
    this.introEggRest = this.picker.placeSingleOnSurface(this.introElement, eggSpot, viewer)
    if (this.skyHole.isOpen()) {
      // Start Over: the hole is already open, so the bird brings a new egg straight away.
      this.handleSkyOpened()
      return
    }
    this.skyHole.begin(surface.position, surface.rotation, isNull(this.cameraObject) ? null : this.cameraObject.getTransform())
    if (!this.externalSpot) {
      this.ui.showPromptPanel()
      this.ui.setPrompt(this.walkTitle, this.walkHint, "none")
    }
  }

  private handleSkyOpened(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Pick || this.introElement === null) return
    this.audio.playCrack()
    this.ui.showPromptPanel()
    this.ui.setPrompt(this.skyTitle, this.skyHint, "none")
    this.skyHole.deliver(this.picker.getEggObject(this.introElement), this.introEggRest)
  }

  private handleEggDelivered(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Pick || this.introElement === null) return
    this.audio.playPlace()
    this.picker.showOnly(this.introElement)
    this.picker.setPickingEnabled(true)
    this.ui.showPromptPanel()
    this.ui.setPrompt(this.eggTitle, this.eggHint, "egg")
  }

  /**
   * B Behaviour marks the spot with a ring; with the walk-up intro the crack marks it instead.
   * Found by what it can do (setMarkerVisible), so A Dove needs nothing from B's code.
   */
  private hideOtherAreaRing(): void {
    const visit = (obj: SceneObject): boolean => {
      const scripts = obj.getComponents("Component.ScriptComponent") as any[]
      for (let i = 0; i < scripts.length; i++) {
        if (scripts[i] && typeof scripts[i].setMarkerVisible === "function") {
          scripts[i].setMarkerVisible("HatchAnchor", false)
          return true
        }
      }
      for (let i = 0; i < obj.getChildrenCount(); i++) {
        if (visit(obj.getChild(i))) return true
      }
      return false
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      if (visit(global.scene.getRootObject(i))) return
    }
  }

  private handleRestart(): void {
    if (!this.started) return
    this.placer.stopPlacement()
    if (!isNull(this.treatTrail)) this.treatTrail.stop()
    if (!isNull(this.handSeeds)) this.handSeeds.hide()
    this.seedStage = 0
    this.feedProgress = null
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
        if (this.useIntro()) {
          // The crack marks the spot instead of the ring.
          this.placer.stopPlacement(false)
          this.ui.hideRestartButton()
          this.startIntro()
          break
        }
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

  private floorUnder(p: vec3, floorY: number): vec3 {
    return new vec3(p.x, floorY, p.z)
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
