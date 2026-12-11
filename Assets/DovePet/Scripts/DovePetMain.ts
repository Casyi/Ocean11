// DovePetMain.ts
// Owns: the hatch flow Surface -> Pick -> Hatching -> Hatched of the integrated Lens.
// B's FirstSteps chooses the hatch spot on the shared floor and calls placeEggsAt(); a spotlight
// marks it; B's FloorCrack opens the floor when the wearer walks up (GameBus.floorOpened); the
// adult dove (DovePetSkyHole) brings one egg of a random element out of the hole; pinching it
// hatches it; then seeds, hand feeding and the walk with treats.
// All text goes through the shared Prompts (Core/Scripts/Prompts.ts).
// Sounds go through the shared Sounds (Core/Scripts/Sounds.ts), played where the egg or dove is.
// @inputs: picker (holds the egg objects), hatch, skyHole, handSeeds, treatTrail, prompts.

import { DovePetEggPicker } from "./DovePetEggPicker"
import { DovePetHatchController } from "./DovePetHatchController"
import { GameBus } from "../../Core/Scripts/GameBus"
import { Sounds } from "../../Core/Scripts/Sounds"
import { DovePetSkyHole } from "./DovePetSkyHole"
import { DovePetTreatTrail, TreatProgress } from "./DovePetTreatTrail"
import { DovePetHandSeeds, makePuffCloud } from "./DovePetHandSeeds"
import { makePillowCloud, reshapePillowCloud } from "./PillowCloud"
import { Floor } from "../../Core/Scripts/Floor"
import { DovePetPhase, DovePetState } from "./DovePetState"
import { EggElement, EGG_ELEMENTS, ELEMENT_DISPLAY_NAMES, PlacementResult } from "./DovePetSceneContracts"
import { Head } from "../../Core/Scripts/Head"
import { Prompts } from "../../Core/Scripts/Prompts"

const EGG_AHEAD_CM = 107 // the floating egg: 3.5 ft in front of the eyes, well inside the small field of view
const EGG_BELOW_EYES_CM = 25 // and a little below them (about 13 deg down)
const CHICK_LAND_AHEAD_CM = 45 // the chick lands this much further ahead than the egg floated
const EGG_DRIFT_CM = 12 // it sticks to its spot in front: follows once it is this far off
const EGG_SEEN_SEC = 0.8 // looked at this long: the egg stays put, so the wearer can walk up to it
const EGG_SEEN_DEG = 15
const EGG_LOST_SEC = 6 // stayed put but out of view this long: it comes back in front again
const SET_DOWN_CM = 15 // let go with the egg's base this close to the floor: it is set down
const GRAVITY_CM = 980 // the egg set down drops the last bit to the floor like a real one
const FEED_DELAY_SEC = 1 // the food is in the hand: the dove comes a second later

@component
export class DovePetMain extends BaseScriptComponent {
  @input
  @hint("Flip ON to wireframe every collider under A_Dove (takes effect on preview restart)")
  debugColliders: boolean = false

  @input
  picker: DovePetEggPicker

  @input
  hatch: DovePetHatchController

  @input
  @hint("The adult dove bringing the egg out of the hole when the floor opens")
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
  @allowUndefined
  @hint("Material of the cloud the egg rises on (e.g. MagritteCloud); empty: the seeds' base material")
  eggCloudMaterial: Material

  @input
  @hint("Size of the old round cloud, used when Egg Pillow Material is empty (1 = about 20 cm wide)")
  eggCloudScale: number = 1.5

  @input
  @allowUndefined
  @hint("Unlit material with a base texture, cloned for the egg's painterly pillow cloud (e.g. FloorOpening/Materials/FW_Concrete). Empty: the old round cloud.")
  eggPillowMaterial: Material

  @input
  @allowUndefined
  @hint("Cloud puff for the pillow (DovePet/Textures/PillowCloudPuff.png). Empty: drawn at runtime, slower.")
  eggCloudTexture: Texture

  @input
  @hint("Width of the egg's pillow cloud, in cm")
  eggCloudWidthCm: number = 17

  @input
  @hint("On: once fed, the dove leads the wearer to the next place (GameBus.doveLead). Off: it follows the wearer's steps.")
  doveLeads: boolean = true

  @input tapTitle: string = "Something is moving inside"
  @input tapHint: string = "Tap the egg."
  @input tapAgainHint: string = "Tap it again."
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
  @input skyHint: string = "Look down into the hole."
  @input eggTitle: string = "An egg on a cloud"
  @input eggHint: string = "Grab it with your hand and put it down on the floor."
  @input carryHint: string = "Now put it down on the floor."
  @input airHint: string = "All the way down: put it on the floor."
  @input feedTitle: string = "Take a walk"
  @input
  @hint("{left} is replaced with the steps still needed to grow")
  feedHint: string = "It eats the treats in your steps. {left} steps to grow."
  @input seedsHint: string = "Pinch the glowing seeds to pick them up."
  @input cloudTitle: string = "Hold out your hand"
  @input cloudHint: string = "Palm up, under the little cloud."
  @input holdSeedsTitle: string = "Hold out your hand"
  @input holdSeedsHint: string = "Your dove is coming to eat."
  @input fedTitle: string = "It loves you!"
  @input fedHint: string = "Follow it!"
  @input grewTitle: string = "Your dove grew!"
  @input fullGrownHint: string = "It's fully grown."

  private state = new DovePetState()
  private started = false
  private wired = false
  // Set when another area (B Behaviour's walk-to-the-circle) chooses the hatch spot.
  private externalSpot = true // the spot always comes from B (GameBus.hatchSpotChosen)
  private pendingSpot: PlacementResult | null = null
  // The walk-up intro's single egg.
  private introElement: EggElement | null = null
  private introEggRest: vec3 = vec3.zero()
  private eggFloating = false // the delivered egg hovers in front of the wearer until picked
  private eggStays = false // seen: no longer follows the wearer
  private eggSeenFor = 0
  private eggLostFor = 0
  private eggGliding = false // it is on its way back in front of the wearer
  private eggCloud: SceneObject | null = null
  private settle: { element: EggElement; from: vec3; to: vec3; start: number } | null = null
  private feedAt = -1
  // Treat trail progress, for the prompt.
  private feedProgress: TreatProgress | null = null
  private grewUntil = 0
  private doveOnHand = false
  // First feeding: 0 off, 1 seeds on the floor, 2 seeds in the hand, 3 fed.
  private seedStage = 0
  // The floor the dove hatched on: the trail's treats go there, even when the dove is up at a hand.
  private doveFloorY = 0

  /** A prompt that floats above what it is about: the egg until it hatches, then the dove. */
  private say(title: string, hint: string): void {
    Prompts.focusOn(() => this.focusPoint())
    Prompts.show(title, hint)
  }

  private focusPoint(): vec3 | null {
    const p = this.state.phase
    if (p === DovePetPhase.Hatching) {
      const egg = this.hatch.getEggPosition()
      if (egg !== null) return egg
    }
    if (p === DovePetPhase.Hatched || p === DovePetPhase.Hatching) return this.hatch.getDovePosition()
    if (this.introElement !== null) return this.picker.getEggObject(this.introElement).getTransform().getWorldPosition()
    return null
  }

  onAwake(): void {
    // Own-component work only: siblings have not awoken yet.
    const missing: string[] = []
    if (isNull(this.picker)) missing.push("picker")
    if (isNull(this.hatch)) missing.push("hatch")
    if (isNull(this.skyHole)) missing.push("skyHole")
    if (missing.length > 0) {
      print("[DovePetMain] Required @input not wired: " + missing.join(", ") + ". Check bootstrap Phase B.")
      return
    }
    this.wired = true
    if (this.debugColliders) {
      this.setColliderDebugAll(this.getSceneObject(), true)
    }
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => {
      this.keepEggInView()
      this.updateSettle()
      this.updateFeedDelay()
    })
  }

  private onStart(): void {
    if (!this.wired) return
    this.state.onPhaseChanged = (phase) => this.applyPhase(phase)
    // Aim with the user's gaze; the dove keeps turning toward the same camera.
    if (isNull(this.cameraObject)) {
      this.cameraObject = Head.object()
    }
    const cameraTransform = isNull(this.cameraObject) ? null : this.cameraObject.getTransform()
    if (cameraTransform === null) {
      print("[DovePetMain] No camera found - gaze aiming and facing the user are off.")
    }
    this.hatch.setViewer(cameraTransform)

    this.picker.onEggPicked.add((element) => this.handleEggPicked(element))
    this.picker.onEggGrabbed.add((element) => this.handleEggGrabbed(element))
    this.skyHole.onOpened.add(() => this.handleSkyOpened())
    this.skyHole.onEggDelivered.add(() => this.handleEggDelivered())
    const onSpot = (a: { position: vec3; rotation: quat }) => this.placeEggsAt(a.position, a.rotation)
    GameBus.hatchSpotChosen.add(onSpot)
    const onLead = (a: { target: vec3 | null }) => {
      if (a.target) {
        this.hatch.startLead(a.target)
        print("[DovePetMain] the dove leads to " + a.target.toString())
      } else this.hatch.stopLead()
    }
    GameBus.doveLead.add(onLead)
    this.hatch.onLeadWaiting.add((w) => GameBus.doveWaiting.invoke(w))
    this.createEvent("OnDestroyEvent").bind(() => GameBus.doveLead.remove(onLead))
    this.createEvent("OnDestroyEvent").bind(() => GameBus.hatchSpotChosen.remove(onSpot))
    this.hatch.onEggLanded.add(() => this.sfx("egg_place"))
    this.hatch.onCrack.add(() => this.sfx("egg_crack"))
    // Tap to crack: ask for the taps, then watch it open.
    this.hatch.onTapStep.add((step) => {
      if (step === 0) this.say(this.tapTitle, this.tapHint)
      else if (step === 1) this.say(this.tapTitle, this.tapAgainHint)
      else this.say(this.hatchingTitle, this.hatchingHint)
    })
    this.hatch.onBurst.add(() => {
      this.sfx("hatch_pop")
      this.sfx("hatch_sparkle")
    })
    this.hatch.onChirp.add(() => this.sfx("chick_chirp"))
    this.hatch.onPetted.add(() => this.sfx("chick_chirp"))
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

    this.started = true
    this.applyPhase(this.state.phase)
    if (this.pendingSpot !== null) {
      const spot = this.pendingSpot
      this.pendingSpot = null
      this.placeEggsAt(spot.position, spot.rotation)
    }
  }

  // --- For other areas ---------------------------------------------------------

  /** B's FirstSteps chooses the hatch spot (kept for its call; the spot always comes from there). */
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
    if (this.skyHole.isBusy()) return
    if (!this.started) {
      this.pendingSpot = { position: position, rotation: rotation }
      return
    }
    this.standEggsAt(position, rotation)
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

  /** The egg is taken in the hand: it leaves its cloud, which waits where it was. */
  private handleEggGrabbed(element: EggElement): void {
    if (!this.started || !this.useIntro() || element !== this.introElement) return
    if (this.eggCloud !== null && !isNull(this.eggCloud)) {
      this.eggCloud.setParentPreserveWorldTransform(this.picker.getSceneObject())
    }
    this.say(this.eggTitle, this.carryHint)
  }

  private handleEggPicked(element: EggElement): void {
    if (!this.started) return
    const surface = this.state.surface
    if (surface === null) return
    if (this.useIntro() && element === this.introElement && !global.deviceInfoSystem.isEditor()) {
      // It has to be put on the floor: let go higher up, it floats back onto its cloud.
      const at = this.picker.getEggObject(element).getTransform().getWorldPosition()
      if (at.y - Floor.below(at).y > SET_DOWN_CM) {
        this.picker.returnEgg(element)
        this.say(this.eggTitle, this.airHint)
        return
      }
    }
    // Stop the bob/hover before the egg leaves the row (picker contract).
    this.picker.setPickingEnabled(false)
    if (!this.state.selectEgg(element)) return
    this.sfx("egg_select")
    // The chosen egg drops onto the table spot and hatches there. After the walk-up intro it
    // hatches where it landed, on the hole's edge (the spot itself is open sky).
    if (this.useIntro() && element === this.introElement) {
      // Set down: the egg drops the last few cm onto the floor under where it was let go, and
      // hatches right there (updateSettle -> hatchSettled). In the Lens Studio Preview the mouse
      // cannot reach the floor, so it falls from wherever it is let go.
      this.eggFloating = false
      const from = this.picker.getEggObject(element).getTransform().getWorldPosition()
      let floorY = surface.position.y
      try {
        const f = Floor.below(from)
        if (f) floorY = f.y
      } catch (e) {}
      let to = new vec3(from.x, Math.min(from.y, floorY), from.z)
      // Not into the hole: let go over it, the egg settles on the rim nearest the wearer.
      const hole = surface.position
      const r = (this.skyHole.holeRadiusCm || 40) + 18
      const off = new vec3(to.x - hole.x, 0, to.z - hole.z)
      if (off.length < r) {
        const v = this.viewerPosition()
        let dir = off.length > 3 ? off.normalize() : new vec3(v.x - hole.x, 0, v.z - hole.z)
        dir = dir.length > 0.01 ? dir.normalize() : new vec3(0, 0, 1)
        to = new vec3(hole.x + dir.x * r, to.y, hole.z + dir.z * r)
      }
      this.settle = { element, from, to, start: getTime() }
      this.say(this.hatchingTitle, this.hatchingHint)
      return
    }
    this.hatch.playHatch(this.picker.getEggObject(element), element, surface.position, this.viewerPosition())
  }

  /** The egg drops onto its spot on the floor, like a real one; then it hatches there. */
  private updateSettle(): void {
    const s = this.settle
    if (s === null) return
    const egg = this.picker.getEggObject(s.element)
    const drop = Math.max(0, s.from.y - s.to.y)
    const sec = Math.max(0.12, Math.sqrt((2 * drop) / GRAVITY_CM))
    const u = Math.min(1, (getTime() - s.start) / sec)
    // Falling: faster and faster down; sideways (onto the rim, if let go over the hole) smoothly.
    const side = vec3.lerp(s.from, s.to, u * u * (3 - 2 * u))
    egg.getTransform().setWorldPosition(new vec3(side.x, s.from.y - drop * u * u, side.z))
    if (u < 1) return
    this.settle = null
    print("[DovePetMain] egg set down at " + s.to.toString() + ": hatching")
    this.hatchSettled(s.element, s.to)
  }

  private hatchSettled(element: EggElement, eggAt: vec3): void {
    const surface = this.state.surface
    if (surface === null) return
    // The egg stands on the floor and hatches there: the chick pops out at floor level. Its cloud
    // waits where the egg was taken from (it becomes the little rain cloud after the hatch).
    if (this.eggCloud !== null && !isNull(this.eggCloud)) this.eggCloud.setParentPreserveWorldTransform(this.getSceneObject())
    this.hatch.playHatch(this.picker.getEggObject(element), element, eggAt, this.viewerPosition(), null, true)
  }

  private handleHatched(): void {
    if (!this.started) return
    this.sfx("chick_chirp")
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
      // A small cloud brings the treat from above the chick to hang in front of the wearer;
      // a hand held under it gets the seeds (storyboard 8).
      // The egg's pillow becomes a little cumulus and brings it, if there is one.
      let cloud: SceneObject | null = null
      if (this.eggCloud !== null && !isNull(this.eggCloud) && this.eggPillowMaterial) {
        cloud = this.eggCloud
        reshapePillowCloud(cloud, true)
        this.eggCloud = null // the seeds now own it
      }
      this.handSeeds.showCloud(dove.add(new vec3(0, 45, 0)).add(dir.uniformScale(-20)), () => this.cloudSpot(), cloud)
      this.seedStage = 1
      this.say(this.cloudTitle, this.cloudHint)
      return
    }
    this.startFollowing()
  }

  private handleSeedsPickedUp(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched || this.seedStage !== 1) return
    this.seedStage = 2
    this.sfx("egg_select")
    this.say(this.holdSeedsTitle, this.holdSeedsHint)
    // A second later the dove flies up to the hand to eat.
    this.feedAt = getTime() + FEED_DELAY_SEC
  }

  private updateFeedDelay(): void {
    if (this.feedAt < 0 || getTime() < this.feedAt) return
    this.feedAt = -1
    if (this.seedStage !== 2) return
    // Only to a hand: if the hand went out of view, the dove waits until it is back (on SPECS it
    // flew to the seeds left in the air and seemed to eat on its own).
    if (!this.handSeeds.hasHand()) {
      this.feedAt = getTime() + 0.3
      return
    }
    this.hatch.startHandFeed(() => (this.handSeeds.hasHand() ? this.handSeeds.getSeedPosition() : null))
  }

  private handleHandFed(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched || this.seedStage !== 2) return
    this.seedStage = 3
    this.handSeeds.eat()
    this.sfx("chick_chirp")
    this.say(this.fedTitle, this.fedHint)
    this.startFollowing()
  }

  /** From now on every step leaves a treat and the dove follows the wearer's path. */
  private startFollowing(): void {
    if (this.doveLeads) {
      // The dove leads now (C's PlaceCourier picks the place and sends GameBus.doveLead).
      GameBus.chickFollowing.invoke()
      return
    }
    if (isNull(this.treatTrail)) return
    const cam = isNull(this.cameraObject) ? null : this.cameraObject.getTransform()
    this.treatTrail.start(this.hatch, this.doveFloorY, cam)
    GameBus.chickFollowing.invoke()
  }

  private handleFeedProgress(p: TreatProgress): void {
    this.feedProgress = p
    if (p.steps > 0) this.showFeedPrompt()
  }

  private handleGrew(): void {
    this.grewUntil = getTime() + 3
    this.sfx("chick_chirp")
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
    this.say(title, hint)
  }

  /** The dove hopped onto the user's palm (true) or back down (false). */
  private handlePerchChanged(onHand: boolean): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched) return
    this.doveOnHand = onHand
    if (onHand) {
      this.say(this.onHandTitle, this.onHandHint)
    } else if (this.feedProgress !== null && this.feedProgress.steps > 0) {
      this.showFeedPrompt()
    } else if (this.seedStage === 1) {
      this.say(this.hatchedTitle(), this.seedsHint)
    } else {
      this.say(this.hatchedTitle(), this.hatchedHint)
    }
  }

  private handleAskPalmUp(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatched) return
    this.say(this.hatchedTitle(), this.palmUpHint)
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
    if (!this.externalSpot) this.say(this.walkTitle, this.walkHint)
  }

  private handleSkyOpened(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Pick || this.introElement === null) return
    this.sfx("egg_crack")
    this.say(this.skyTitle, this.skyHint)
    // The egg is brought to a spot floating in front of the wearer at chest height (storyboard
    // step 4), not onto the floor by the hole, so it is always in view and in reach.
    this.introEggRest = this.picker.placeSingleOnSurface(this.introElement, this.floatSpot(), this.viewerPosition())
    this.putEggOnCloud(this.picker.getEggObject(this.introElement))
    this.skyHole.deliver(this.picker.getEggObject(this.introElement), this.introEggRest)
  }

  /** A fluffy cloud under the egg: it rises on it, and is carried and set down with it. */
  private putEggOnCloud(egg: SceneObject): void {
    if (this.eggCloud !== null && !isNull(this.eggCloud)) this.eggCloud.destroy()
    this.eggCloud = null
    if (this.eggPillowMaterial) {
      // A small painterly pillow the egg sits in, sized in world cm (the egg slot is scaled).
      const tex = this.eggCloudTexture ? this.eggCloudTexture : null
      this.eggCloud = makePillowCloud(egg, tex, this.eggPillowMaterial, this.eggCloudWidthCm || 17, "EggCloud")
      return
    }
    const mat = this.eggCloudMaterial ? this.eggCloudMaterial : !isNull(this.handSeeds) ? this.handSeeds.baseMaterial : null
    if (!mat) return
    const c = makePuffCloud(egg, mat, "EggCloud")
    // The puffs reach about 8.4 units up: sink the cloud by its own height so the egg sits ON
    // top of it, in plain view (on SPECS it was buried inside the cloud).
    const k = this.eggCloudScale || 1.5
    c.getTransform().setLocalPosition(new vec3(0, -(8.4 * k - 2), 0))
    c.getTransform().setLocalScale(vec3.one().uniformScale(k))
    this.eggCloud = c
  }

  private handleEggDelivered(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Pick || this.introElement === null) return
    this.sfx("egg_place")
    this.picker.showOnly(this.introElement)
    this.picker.setPickingEnabled(true)
    this.eggFloating = true
    this.eggStays = false
    this.eggSeenFor = 0
    this.eggLostFor = 0
    this.say(this.eggTitle, this.eggHint)
  }

  // --- Phase presentation -----------------------------------------------------

  /** A sound from where the egg or the dove is now. */
  private sfx(name: string): void {
    Sounds.play(name, this.hatch.getSoundPosition())
  }

  private applyPhase(phase: DovePetPhase): void {
    if (!this.started) return
    const element = this.state.selectedElement
    switch (phase) {
      case DovePetPhase.Surface:
        // B's FirstSteps chooses the spot and gives the prompt.
        this.picker.setPickingEnabled(false)
        this.picker.hideAll()
        break
      case DovePetPhase.Pick:
        this.startIntro()
        break
      case DovePetPhase.Hatching:
        if (element !== null) this.picker.showOnly(element)
        this.say(this.hatchingTitle, this.hatchingHint)
        break
      case DovePetPhase.Hatched:
        this.say(this.hatchedTitle(), this.hatchedHint)
        break
    }
  }

  // --- The floating egg ---------------------------------------------------------

  /** In front of the wearer, EGG_AHEAD_CM out at chest height (world cm). */
  private floatSpot(): vec3 {
    const v = this.viewerPosition()
    let flat = new vec3(0, 0, -1)
    if (!isNull(this.cameraObject)) {
      const back = this.cameraObject.getTransform().back
      if (Math.abs(back.x) + Math.abs(back.z) > 0.05) flat = new vec3(back.x, 0, back.z).normalize()
    }
    return v.add(flat.uniformScale(EGG_AHEAD_CM)).add(new vec3(0, -EGG_BELOW_EYES_CM, 0))
  }

  /** Where the treat cloud hangs: in front of the wearer, a little below the eyes, so a hand fits under it. */
  private cloudSpot(): vec3 {
    const v = this.viewerPosition()
    let flat = new vec3(0, 0, -1)
    if (!isNull(this.cameraObject)) {
      const back = this.cameraObject.getTransform().back
      if (Math.abs(back.x) + Math.abs(back.z) > 0.05) flat = new vec3(back.x, 0, back.z).normalize()
    }
    return v.add(flat.uniformScale(50)).add(new vec3(0, -8, 0))
  }

  /** Until it is picked, the egg glides back in front of the wearer when they turn or walk away. */
  private keepEggInView(): void {
    if (!this.eggFloating) return
    if (!this.started || this.state.phase !== DovePetPhase.Pick) {
      this.eggFloating = false
      return
    }
    if (this.picker.isCarrying()) return // in the hand: its cloud stays put
    const root = this.picker.getSceneObject().getTransform()
    const here = root.getWorldPosition()
    const dt = getDeltaTime()
    // Once the wearer has looked at it, it stays where it is: they can walk up to it. If it is then
    // out of view for a while (they turned away or wandered off), it comes back in front.
    const seen = Head.sees(here, EGG_SEEN_DEG)
    if (!this.eggStays) {
      this.eggSeenFor = seen && !this.eggGliding ? this.eggSeenFor + dt : 0
      if (this.eggSeenFor >= EGG_SEEN_SEC) {
        this.eggStays = true
        this.eggLostFor = 0
        print("[DovePetMain] egg seen: it stays put, walk up to it")
      }
    } else {
      this.eggLostFor = Head.sees(here, 40) ? 0 : this.eggLostFor + dt
      if (this.eggLostFor < EGG_LOST_SEC) return
      this.eggStays = false
      this.eggSeenFor = 0
      this.eggGliding = true
      print("[DovePetMain] egg out of view too long: back in front")
    }
    const target = this.floatSpot()
    const off = here.distance(target)
    if (off > EGG_DRIFT_CM) this.eggGliding = true
    if (!this.eggGliding) return
    if (off < 2) {
      this.eggGliding = false // back in place: rest until the wearer moves away again
      return
    }
    const k = Math.min(1, dt * 3)
    const next = vec3.lerp(here, target, k)
    root.setWorldPosition(next)
    const v = this.viewerPosition()
    root.setWorldRotation(quat.angleAxis(Math.atan2(v.x - next.x, v.z - next.z), vec3.up()))
    this.introEggRest = this.picker.getEggObject(this.introElement).getTransform().getWorldPosition()
  }

  // --- Helpers ----------------------------------------------------------------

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

