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
import { DovePetHatchController, TAPS_TO_OPEN } from "./DovePetHatchController"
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
import { DovePetVoice, DoveVoiceStep } from "./DovePetVoice"

const EGG_AHEAD_CM = 107 // the floating egg: 3.5 ft in front of the eyes, well inside the small field of view
const EGG_BELOW_EYES_CM = 25
const CHICK_ON_CLOUD_CM = 4 // the egg sits IN its pillow; the chick stands on top of it
const EGG_NEAR_CM = 45 // walking up brings the egg this close (in reach of a poke)
const EGG_FOLLOW_RATE = 2.5 // how fast it glides to where the wearer looks (per second) // and a little below them (about 13 deg down)
const CHICK_LAND_AHEAD_CM = 45 // the chick lands this much further ahead than the egg floated
const EGG_DRIFT_CM = 12 // it sticks to its spot in front: follows once it is this far off
const EGG_SEEN_SEC = 0.8 // looked at this long: the egg stays put, so the wearer can walk up to it
const EGG_SEEN_DEG = 15
const EGG_LOST_SEC = 6 // stayed put but out of view this long: it comes back in front again
const SETTLE_SEC = 0.6 // let go: the egg on its cloud sinks gently to the floor, then hatches
const PILLOW_UNDER_EGG_CM = 4 // the pillow cloud's base is this far below the egg's base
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
  @hint("The old pigeon's voice for steps 3, 4, 6, 7 and 10 (Docs/VOICE.md). Empty: the one on this object, else a new one.")
  voice: DovePetVoice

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

  @input tapTitle: string = "Tap the shell"
  @input tapHint: string = ""
  @input tapAgainHint: string = "Tap it again."
  @input hatchingTitle: string = "Hatching..."
  @input hatchingHint: string = "Watch closely!"
  @input
  @hint("{element} is replaced with grass / fire / water")
  hatchedTextTemplate: string = "Your {element} dove has hatched!"
  @input hatchedHint: string = "Hold out your hand, palm up."
  @input
  @hint("Test only: once the egg is on its cloud, poke it 5 times by itself (1 s apart)")
  testPokes: boolean = false

  @input onHandTitle: string = "It's on your hand!"
  @input onHandHint: string = "Turn your hand over to let it down."
  @input
  @hint("Shown when the user touches the dove with the palm facing down")
  palmUpHint: string = "Turn your palm up."
  @input walkTitle: string = "Something is cracking"
  @input walkHint: string = "Walk up to the crack."
  @input skyTitle: string = "Something is coming"
  @input skyHint: string = "Look down into the hole."
  @input eggTitle: string = "Tap the shell"
  @input eggHint: string = ""
  @input feedTitle: string = "Take a walk"
  @input
  @hint("{left} is replaced with the steps still needed to grow")
  feedHint: string = "It eats the treats in your steps. {left} steps to grow."
  @input seedsHint: string = "Pinch the glowing seeds to pick them up."
  @input cloudTitle: string = "Hold out your open hand"
  @input cloudHint: string = ""
  @input holdSeedsTitle: string = "Lower your hand"
  @input holdSeedsHint: string = ""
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

  /** From the egg down to the bottom of its cloud (cm). */
  private cloudDepth(): number {
    // The painterly pillow is sized in world cm; the old round cloud by its scale.
    if (this.eggPillowMaterial) return PILLOW_UNDER_EGG_CM
    return 8.1 * (this.eggCloudScale || 1.5) - 2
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
      this.followGazeWhilePoking()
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
    if (isNull(this.voice)) {
      // The one on this object (Scene: HatchAndChick, with the voice files picked), else a new one.
      const own = this.getSceneObject().getComponent(DovePetVoice.getTypeName()) as DovePetVoice
      this.voice = own && !isNull(own) ? own : (this.getSceneObject().createComponent(DovePetVoice.getTypeName()) as DovePetVoice)
      print("[DovePetMain] voice: " + (own && !isNull(own) ? "the DovePetVoice on this object" : "a new DovePetVoice (files loaded by name)"))
    }

    this.picker.onEggPicked.add((element) => this.handleEggPicked(element))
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
    const onAway = () => {
      this.hatch.flyAway()
      print("[DovePetMain] the dove flies off: the wearer plays alone")
    }
    const onBack = () => {
      this.hatch.comeBack()
      print("[DovePetMain] the dove comes back into view")
    }
    const onLandOn = (spot: vec3) => {
      this.hatch.comeBack(spot)
      print("[DovePetMain] the dove comes to stand at " + spot.toString())
    }
    GameBus.doveAway.add(onAway)
    GameBus.doveBack.add(onBack)
    GameBus.doveLandOn.add(onLandOn)
    this.createEvent("OnDestroyEvent").bind(() => {
      GameBus.doveAway.remove(onAway)
      GameBus.doveBack.remove(onBack)
      GameBus.doveLandOn.remove(onLandOn)
    })
    this.hatch.onLeadWaiting.add((w) => GameBus.doveWaiting.invoke(w))
    // C feeds the dove the pictures taken at each stop: it shows where the dove is, and it grows.
    GameBus.dovePosition = () => (this.state.phase === DovePetPhase.Hatched ? this.hatch.getDovePosition() : null)
    const onGrow = (stage: number) => {
      this.hatch.growUp(stage, 0.35, 3)
      this.sfx("chick_chirp")
      print("[DovePetMain] the dove ate a picture and grew to stage " + stage)
    }
    GameBus.doveGrow.add(onGrow)
    this.createEvent("OnDestroyEvent").bind(() => GameBus.doveGrow.remove(onGrow))
    this.createEvent("OnDestroyEvent").bind(() => GameBus.doveLead.remove(onLead))
    this.createEvent("OnDestroyEvent").bind(() => GameBus.hatchSpotChosen.remove(onSpot))
    this.hatch.onEggLanded.add(() => this.sfx("egg_place"))
    this.hatch.onCrack.add(() => this.sfx("egg_crack"))
    // Tap to crack: ask for the taps, then watch it open.
    this.hatch.onTapStep.add((step) => {
      if (step === 0) this.say(this.tapTitle, this.tapHint)
      else if (step < TAPS_TO_OPEN) this.say("Again!", TAPS_TO_OPEN - step + " more")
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

  private handleEggPicked(element: EggElement): void {
    if (!this.started) return
    const surface = this.state.surface
    if (surface === null) return
    // Stop the bob/hover before the egg leaves the row (picker contract).
    this.picker.setPickingEnabled(false)
    if (!this.state.selectEgg(element)) return
    this.sfx("egg_select")
    // The chosen egg drops onto the table spot and hatches there. After the walk-up intro it
    // hatches where it landed, on the hole's edge (the spot itself is open sky).
    if (this.useIntro() && element === this.introElement) {
      // Let go: the egg on its cloud sinks gently to the floor under where it was let go, and
      // hatches there (updateSettle -> hatchSettled).
      this.eggFloating = false
      const from = this.picker.getEggObject(element).getTransform().getWorldPosition()
      let floorY = surface.position.y
      try {
        const f = Floor.below(from)
        if (f) floorY = f.y
      } catch (e) {}
      // The egg stays on its cloud, in the air: this poke is the first of the pokes that open it.
      let to = from
      // Not into the hole: let go over it, the egg settles on the rim nearest the wearer.
      const hole = surface.position
      const r = (this.skyHole.holeRadiusCm || 40) + 18
      const off = new vec3(to.x - hole.x, 0, to.z - hole.z)
      if (false && off.length < r) {
        const v = this.viewerPosition()
        let dir = off.length > 3 ? off.normalize() : new vec3(v.x - hole.x, 0, v.z - hole.z)
        dir = dir.length > 0.01 ? dir.normalize() : new vec3(0, 0, 1)
        to = new vec3(hole.x + dir.x * r, to.y, hole.z + dir.z * r)
      }
      this.settle = { element, from, to, start: getTime() }
      this.sfx("egg_crack")
      this.say("Again!", TAPS_TO_OPEN + " more")
      return
    }
    this.hatch.playHatch(this.picker.getEggObject(element), element, surface.position, this.viewerPosition())
  }

  /** The egg sinks to its spot on the floor; then it hatches there. */
  private updateSettle(): void {
    const s = this.settle
    if (s === null) return
    const egg = this.picker.getEggObject(s.element)
    // Only while the wearer looks at it: otherwise it waits in the air.
    if (!Head.sees(egg.getTransform().getWorldPosition(), 35)) {
      s.start += getDeltaTime()
      return
    }
    const u = Math.min(1, (getTime() - s.start) / SETTLE_SEC)
    const e = u * u * (3 - 2 * u)
    // The poke: a jump on the cloud.
    const hop = u < 0.4 ? 3 * Math.sin((u / 0.4) * Math.PI) : 0
    egg.getTransform().setWorldPosition(vec3.lerp(s.from, s.to, e).add(new vec3(0, hop, 0)))
    if (u < 1) return
    this.settle = null
    print("[DovePetMain] egg set down at " + s.to.toString() + ": hatching")
    this.hatchSettled(s.element, s.to)
  }

  private hatchSettled(element: EggElement, eggAt: vec3): void {
    const surface = this.state.surface
    if (surface === null) return
    {
      const v = this.viewerPosition()
      let away = new vec3(eggAt.x - v.x, 0, eggAt.z - v.z)
      away = away.length > 0.01 ? away.normalize() : new vec3(0, 0, -1)
      // The chick is born on the cloud and stays on it (it does not hop down to the floor).
      const land = eggAt.add(new vec3(0, CHICK_ON_CLOUD_CM, 0)) // on top of the pillow, not in it
      // The hatch hides the egg slot: the cloud stays where the egg was, the chick hatches out of it.
      if (this.eggCloud !== null && !isNull(this.eggCloud)) this.eggCloud.setParentPreserveWorldTransform(this.getSceneObject())
      this.hatch.playHatch(this.picker.getEggObject(element), element, eggAt, v, land)
    }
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
      // The chick keeps its own cloud: a new cloud comes in above it and rains food.
      let cloud: SceneObject | null = null
      if (this.eggPillowMaterial) {
        const holder = global.scene.createSceneObject("RainCloud")
        holder.setParent(this.getSceneObject())
        const above = dove.add(new vec3(0, 55, 0)).add(dir.uniformScale(-15))
        holder.getTransform().setWorldPosition(above)
        const tex = this.eggCloudTexture ? this.eggCloudTexture : null
        const c = makePillowCloud(holder, tex, this.eggPillowMaterial, (this.eggCloudWidthCm || 17) * 0.9, "RainCloudPillow")
        if (c) {
          reshapePillowCloud(c, true)
          cloud = holder
        } else holder.destroy()
      }
      this.handSeeds.showCloud(dove.add(new vec3(0, 55, 0)).add(dir.uniformScale(-15)), () => this.cloudSpot(), cloud)
      this.seedStage = 1
      this.say(this.cloudTitle, this.cloudHint)
      // Step 6 about the chick, then step 7 once the treat cloud hangs in view.
      this.voiceSay(6, () => this.hatch.getDovePosition())
      this.voiceSay(7, () => this.handSeeds.getCloudPosition())
      return
    }
    this.voiceSay(6, () => this.hatch.getDovePosition())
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
    this.voiceSay(10, () => this.hatch.getDovePosition())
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
    if (this.seedStage >= 3) return // fed and walking: no more perch texts (they hid the stop's text)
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
    if (!this.started || this.state.phase !== DovePetPhase.Hatched || this.seedStage >= 3) return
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
    // The clouds of the opening are the same painterly pillows as the egg's.
    if (this.eggPillowMaterial) {
      const tex = this.eggCloudTexture ? this.eggCloudTexture : null
      const mat = this.eggPillowMaterial
      this.skyHole.cloudWidthCm = this.eggCloudWidthCm || 17
      this.skyHole.makeCloud = (parent: SceneObject, w: number, name: string) => makePillowCloud(parent, tex, mat, w, name)
    }
    this.skyHole.deliver(this.picker.getEggObject(this.introElement), this.introEggRest)
    // Step 3: the egg is let go down in the sky (once the wearer sees it there).
    const egg = this.picker.getEggObject(this.introElement)
    this.voiceSay(3, () => egg.getTransform().getWorldPosition())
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
    // Step 4: the egg has stopped in front of the wearer.
    const egg = this.picker.getEggObject(this.introElement)
    this.voiceSay(4, () => egg.getTransform().getWorldPosition())
    if (this.testPokes) {
      const el = this.introElement
      let n = 0
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => {
        n++
        print("[DovePetMain] test poke " + n)
        if (n === 1) this.handleEggPicked(el)
        else this.hatch.tap()
        if (n < TAPS_TO_OPEN + 1) ev.reset(1.2)
      })
      ev.reset(2)
    }
  }

  /** The old pigeon's line for a step (DovePetVoice: one at a time, once per run, once in view). */
  private voiceSay(step: DoveVoiceStep, where: () => vec3 | null): void {
    if (!isNull(this.voice)) this.voice.say(step, where)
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

  /** Where the treat cloud hangs: above the chick on its cloud, a little toward the wearer (a hand fits under it). */
  private cloudSpot(): vec3 {
    const v = this.viewerPosition()
    if (this.state.phase === DovePetPhase.Hatched && this.seedStage < 3) {
      const dove = this.hatch.getDovePosition()
      const to = new vec3(v.x - dove.x, 0, v.z - dove.z)
      const u = to.length > 1 ? to.normalize() : vec3.forward()
      return dove.add(new vec3(0, 38, 0)).add(u.uniformScale(Math.min(12, to.length * 0.15)))
    }
    let flat = new vec3(0, 0, -1)
    if (!isNull(this.cameraObject)) {
      const back = this.cameraObject.getTransform().back
      if (Math.abs(back.x) + Math.abs(back.z) > 0.05) flat = new vec3(back.x, 0, back.z).normalize()
    }
    return v.add(flat.uniformScale(50)).add(new vec3(0, -8, 0))
  }

  /**
   * Where the egg should be: where the wearer looks, a little below the eyes, at the distance it is
   * now (so walking up to it brings it closer), between EGG_NEAR_CM and EGG_AHEAD_CM.
   */
  private gazeSpot(now: vec3): vec3 {
    const v = this.viewerPosition()
    let flat = new vec3(0, 0, -1)
    if (!isNull(this.cameraObject)) {
      const back = this.cameraObject.getTransform().back
      if (Math.abs(back.x) + Math.abs(back.z) > 0.05) flat = new vec3(back.x, 0, back.z).normalize()
    }
    const d = Math.max(EGG_NEAR_CM, Math.min(EGG_AHEAD_CM, new vec3(now.x - v.x, 0, now.z - v.z).length))
    return v.add(flat.uniformScale(d)).add(new vec3(0, -EGG_BELOW_EYES_CM, 0))
  }

  /** After the first poke: the egg on its cloud keeps following the gaze until the last poke. */
  private followGazeWhilePoking(): void {
    if (!this.started || this.state.phase !== DovePetPhase.Hatching || this.settle !== null) return
    const at = this.hatch.getEggTarget()
    const k = Math.min(1, getDeltaTime() * EGG_FOLLOW_RATE)
    this.hatch.moveWaitingEgg(vec3.lerp(at, this.gazeSpot(at), k))
  }

  /** Until it is picked, the egg follows where the wearer looks. */
  private keepEggInView(): void {
    if (!this.eggFloating) return
    if (!this.started || this.state.phase !== DovePetPhase.Pick) {
      this.eggFloating = false
      return
    }
    const root = this.picker.getSceneObject().getTransform()
    const here = root.getWorldPosition()
    const dt = getDeltaTime()
    const target = this.gazeSpot(here)
    const k = Math.min(1, dt * EGG_FOLLOW_RATE)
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

