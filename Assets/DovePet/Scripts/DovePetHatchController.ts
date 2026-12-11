// DovePetHatchController.ts
// Owns: the hatch sequence (egg hops to the spot -> wobble -> crack -> shell bursts -> baby dove
// pops out -> lively idle), the per-element dove tint (one cloned material shared by every
// RenderMeshVisual under babyDove), the dove's smile, and the events other modules use for audio
// and prompts (onEggLanded, onCrack, onBurst, onHatched, onChirp).
// Cute beats: the egg hops from wherever the hand let it go, wobbles with little jumps, stretches,
// squashes and bursts into tumbling shell pieces and sparkles. The dove pops out with a spin and a
// jump, smiles, and floats hearts. Then it keeps moving - hops, waddles, head tilts - and always
// turns to face the user (setViewer). Hearts float up whenever the user comes close.
// With tapToCrack (default) the egg lands, wobbles a little and waits: tap 1 cracks it, tap 2
// cracks it more, then it opens. The glowing cracks are DovePetEggCracks.
// Effects are built by DovePetHatchEffects (procedural meshes, no assets).
// @inputs: babyDove, doveMaterial (optional), effectMaterial (optional), grassTint, fireTint,
//          waterTint, wobbleCount, hatchDelaySec, dropHeightCm, proceduralIdle, doveFrontIsPlusZ,
//          wanderRadiusCm, smile, smileOffset, smileWidth, blush, blushOffset, blushSize,
//          heartsNearCm, tapToCrack.
// Produces: onEggLanded, onCrack, onTapStep, onBurst, onHatched(EggElement), onChirp, playHatch(),
//           tap(), resetAll(), isPlaying(), setViewer().
// Must NOT: import UIKit or *UI.ts, create Text, play audio (emit events instead), or restore
// egg transforms (DovePetEggPicker.resetEggs does that).
// Lifecycle: onAwake touches only own inputs (validate, capture dove base scale, build the face,
// disable dove, bind events). Everything else runs when playHatch() is called by a sibling.

import { SquishThing } from "../../World/Squish"
import { Head } from "../../Core/Scripts/Head"
import { addNeckScroll } from "../../Core/Scripts/Pigeons"
import { GameBus } from "../../Core/Scripts/GameBus"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { EggElement } from "./DovePetSceneContracts"
import { DovePetHatchEffects, easeOutBack } from "./DovePetHatchEffects"
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { DovePetEggCracks } from "./DovePetEggCracks"
import { DovePetEggShell } from "./DovePetEggShell"

const HOLE_KEEP_OUT_CM = 80 // the new floor's hole is about 130 cm wide, plus its ragged rim
const enum Stage {
  Idle = 0,
  Drop = 1,
  Wobble = 2,
  Crack = 3,
  Pop = 4,
  DoveIdle = 5,
  WaitTap = 6 // on the floor, waiting for the taps that crack it
}

const enum Move {
  Rest = 0,
  Hop = 1,
  Waddle = 2,
  Tilt = 3,
  Pet = 4
}

const DROP_SEC = 0.55
const SQUASH_SEC = 0.14
const CRACK_STRETCH_SEC = 0.5 // shake and stretch up
const CRACK_SQUASH_SEC = 0.14 // gather down, then burst
const POP_SEC = 0.6
const POP_AIR_SEC = 1.6 // hatched in the air: grow in, then the jump down to the floor
const POP_JUMP_CM = 4
const WOBBLE_ACTIVE_FRACTION = 0.7 // rest of each pulse slot is a pause
const WOBBLE_MIN_DEG = 10
const WOBBLE_MAX_DEG = 18
const WOBBLE_HOP_CM = 1.2
const CRACK_SHAKE_DEG = 4
const CRACK_JITTER_CM = 0.35
const SHELL_PIECES = 9
// Tap to crack: a short wobble on landing, then the egg waits for two taps.
const TAP_WOBBLE_SEC = 1.0
const TAP_WOBBLE_PULSES = 3
const TAP_WOBBLE_AMP = 0.55 // of the full wobble
const TAP_DEBOUNCE_SEC = 0.35
const TAP_IDLE_SEC = 8 // no tap this long: a gentle pulse and the hint again
const TAP_TWITCH_EVERY_SEC = 2.6 // a little stir inside while it waits
const TAP_OPEN_SEC = 0.8 // second tap -> the shell bursts
// Pokes to open the egg; each one makes it jump on its cloud, a little more every time.
// (The walk-up intro's first poke picks the egg: with these 4, it takes 5 pokes in all.)
export const TAPS_TO_OPEN = 4
const JOLT_SEC = [0.5, 0.55, 0.55, 0.6]
const JOLT_DEG = [5, 6, 7, 9]
const JOLT_HOP_CM = [3, 3.5, 4, 5]
// An egg model with a blend shape (the new egg) cracks along its own seams (DovePetEggShell):
// how open they are after each poke, of the full shape.
const SHELL_SEAMS = [0.02, 0.035, 0.05, 0.065]
const SPARKLES = 18
const HOP_SEC = 0.5
const HOP_CM = 2.6
const WADDLE_SEC = 1.0
const TILT_SEC = 0.9
const TURN_SPEED = 5 // how fast the dove turns toward the user (1/s)
const HEART_EVERY_SEC = 1.4
const PET_SEC = 0.9 // one happy reaction to a touch
const PET_HEART_EVERY_SEC = 0.45 // hearts while the hand stays on the dove
const DOVE_CENTER_CM = 4.5 // the dove's body centre above its feet
const PERCH_HOP_ON_SEC = 0.6 // hop from the table onto the palm
const PERCH_HOP_OFF_SEC = 0.7 // hop from the palm back to its spot
const PALM_UP_ON = 0.55 // palm normal . up needed to count as "palm up"
const PALM_UP_OFF = 0.25 // below this the palm has turned over: hop off
const PALM_LOST_SEC = 0.4 // hand not seen this long: hop off
const PALM_WALK_CM = 2.2 // how far the dove strolls from the palm centre
const ASK_PALM_UP_EVERY_SEC = 4
const PECK_SEC = 0.75 // two quick pecks at a treat
const CHASE_MIN_SPEED = 22 // cm/s when the treat is close
const CHASE_MAX_SPEED = 110 // cm/s when it has fallen far behind
const GROW_SEC = 1.1 // the grow-up bounce
const FEED_FLY_UP_SEC = 0.9 // flutter up to the seeds in the hand
const FEED_PECK_SEC = 1.8 // three pecks at the seeds
const FEED_FLY_DOWN_SEC = 0.8 // flutter back down to the floor
// Leading the wearer to a place: the dove flies a little below eye level toward it, and hovers
// where it is (facing the wearer) when they fall too far behind.
const LEAD_SPEED_CM = 55 // per second
const LEAD_BELOW_EYES_CM = 40
const LEAD_WAIT_CM = 170 // further than this from the wearer: it waits
const LEAD_GO_CM = 130 // back within this: it flies on
const LEAD_LAND_SEC = 1.0
// The walk companion: spots around the wearer it moves between (degrees from where they face,
// positive to the left): ahead, left, behind, right... and how far, how low, how fast.
const COMPANION_DEG = [20, 75, 150, 200, 285, 340]
const COMPANION_CM = 90
const COMPANION_BELOW_EYES_CM = 55
const COMPANION_SPEED_CM = 70
const AWAY_SEC = 2.6 // a circle and off out of sight
const BACK_SEC = 1.4 // back in front of the wearer

const enum Perch {
  None = 0,
  HopOn = 1,
  OnHand = 2,
  HopOff = 3
}

type Palm = { hand: "left" | "right"; center: vec3; normal: vec3 }

@component
export class DovePetHatchController extends BaseScriptComponent {
  @input
  @hint("Baby dove root (disabled until hatch). Its origin is at the feet.")
  babyDove: SceneObject

  @input
  @allowUndefined
  @hint("Animated pigeon (Pigeon_v2 prefab with PigeonGrowth). Spawned inside babyDove at start and used instead of its mesh: starts as a baby and grows into the adult form. Leave empty to keep the old mesh.")
  pigeonPrefab: ObjectPrefab

  @input
  @hint("Size of the pigeon (its adult size; the baby is half of it)")
  pigeonScale: number = 1

  @input
  @hint("Turns the pigeon around the vertical axis (degrees) so its beak points where the dove faces")
  pigeonYawDeg: number = 0

  @input
  @allowUndefined
  @hint("Optional: draw the pigeon with this material instead of its own (leave empty to keep its own shader)")
  pigeonMaterial: Material

  @input
  @allowUndefined
  @hint("Optional: texture for that material (only used with Pigeon Material)")
  pigeonTexture: Texture

  @input
  @widget(new ColorWidget())
  @hint("Tint of the newly hatched chick; it fades to the texture's own colours as it grows up")
  chickTint: vec4 = new vec4(1.0, 0.92, 0.62, 1)

  @input
  @allowUndefined
  @hint("Optional dove material. If empty, the first RenderMeshVisual material under babyDove is used.")
  doveMaterial: Material

  @input
  @allowUndefined
  @hint("Optional material for sparkles, hearts and the smile (an Unlit material gives the brightest colours). If empty, the egg's material is cloned.")
  effectMaterial: Material

  @input
  @widget(new ColorWidget())
  grassTint: vec4 = new vec4(0.62, 0.9, 0.55, 1)

  @input
  @widget(new ColorWidget())
  fireTint: vec4 = new vec4(1.0, 0.62, 0.42, 1)

  @input
  @widget(new ColorWidget())
  waterTint: vec4 = new vec4(0.55, 0.82, 1.0, 1)

  @input
  @hint("Number of wobble pulses before the crack")
  wobbleCount: number = 3

  @input
  @hint("Total wobble duration (seconds) before the egg cracks")
  hatchDelaySec: number = 2.5

  @input
  @hint("The egg waits on the floor until it is tapped: tap 1 cracks it, tap 2 cracks it more and it opens. Off: it hatches by itself.")
  tapToCrack: boolean = true

  @input
  @hint("Height (cm) of the hop that carries the egg onto the spot")
  dropHeightCm: number = 15

  @input
  @hint("Keep the hatched dove moving: hops, waddles and head tilts")
  proceduralIdle: boolean = true

  @input
  @hint("The dove model's beak points along +Z (BabyDove.glb does). Turn off for a model that faces -Z.")
  doveFrontIsPlusZ: boolean = true

  @input
  @hint("How far (cm) the dove may waddle from where it hatched")
  wanderRadiusCm: number = 4

  @input
  @hint("Give the dove a smile")
  smile: boolean = true

  @input
  @hint("Smile position in the dove mesh's own units (BabyDove.glb spans -0.5..0.5; beak at +Z)")
  smileOffset: vec3 = new vec3(0, 0.05, 0.47)

  @input
  @hint("Smile width in the dove mesh's own units")
  smileWidth: number = 0.16

  @input
  @hint("Pink blush cheeks next to the smile")
  blush: boolean = true

  @input
  @hint("Right cheek position in mesh units (the left one is mirrored)")
  blushOffset: vec3 = new vec3(0.19, 0.2, 0.36)

  @input
  @hint("Cheek radius in mesh units")
  blushSize: number = 0.05

  @input
  @hint("Hearts float up while the user is closer than this (cm) to the dove (0 = only at hatch)")
  heartsNearCm: number = 45

  @input
  @hint("A hand (fingertips or palm) closer than this (cm) to the dove's body pets it")
  petRadiusCm: number = 8

  @input
  @hint("Flames (fire), bubbles (water) or leaves (grass) around the hatched dove")
  elementAura: boolean = true

  @input
  @hint("Hold a hand palm up this close (cm, measured along the table) and the dove hops onto it")
  palmReachCm: number = 30

  private onEggLandedEvent = new Event<void>()
  readonly onEggLanded: PublicApi<void> = this.onEggLandedEvent.publicApi()

  private onCrackEvent = new Event<void>()
  readonly onCrack: PublicApi<void> = this.onCrackEvent.publicApi()

  private onTapStepEvent = new Event<number>()
  /** Tap to crack: 0 waiting for the first tap, 1 waiting for the second, 2 opening. Sent again as a reminder. */
  readonly onTapStep: PublicApi<number> = this.onTapStepEvent.publicApi()

  private onBurstEvent = new Event<void>()
  /** The shell bursts open (play the hatch sound here). */
  readonly onBurst: PublicApi<void> = this.onBurstEvent.publicApi()

  private onHatchedEvent = new Event<EggElement>()
  readonly onHatched: PublicApi<EggElement> = this.onHatchedEvent.publicApi()

  private onPettedEvent = new Event<void>()
  /** A hand touched the dove (play a happy sound here). */
  readonly onPetted: PublicApi<void> = this.onPettedEvent.publicApi()

  private onPerchChangedEvent = new Event<boolean>()
  /** true: the dove hopped onto the user's palm; false: it hopped back down. */
  readonly onPerchChanged: PublicApi<boolean> = this.onPerchChangedEvent.publicApi()

  private onAskPalmUpEvent = new Event<void>()
  /** The user touched the dove with the palm facing down: ask them to turn it up. */
  readonly onAskPalmUp: PublicApi<void> = this.onAskPalmUpEvent.publicApi()

  private onChirpEvent = new Event<void>()
  /** The hatched dove chirps now and then (after some hops). */
  readonly onChirp: PublicApi<void> = this.onChirpEvent.publicApi()
  private onAteEvent = new Event<void>()
  /** The dove reached the treat set with setFoodTarget and pecked it up. */
  readonly onAte: PublicApi<void> = this.onAteEvent.publicApi()
  private onHandFedEvent = new Event<void>()
  /** The dove has pecked up the seeds held in the wearer's hand (it then flies back down). */
  readonly onHandFed: PublicApi<void> = this.onHandFedEvent.publicApi()
  private onLeadWaitingEvent = new Event<boolean>()
  /** Leading: true when the dove stops to wait for the wearer, false when it flies on. */
  readonly onLeadWaiting: PublicApi<boolean> = this.onLeadWaitingEvent.publicApi()

  private wired = false
  private stage: Stage = Stage.Idle
  private landPos: vec3 | null = null // hatching in the air: where the chick lands on the floor
  private stageStart = 0

  private doveTransform: Transform = null
  private doveBaseScale: vec3 = vec3.one()
  private doveVisuals: RenderMeshVisual[] = []
  private doveMat: Material = null
  private materialPrepared = false
  private tintWarned = false
  private effects: DovePetHatchEffects = null
  private smileObject: SceneObject = null
  private smileBaseScale: vec3 = vec3.one()
  private viewer: Transform = null

  // Current sequence state
  private egg: SceneObject = null
  private eggTransform: Transform = null
  private eggBaseScale: vec3 = vec3.zero()
  private element: EggElement = "grass"
  private targetPos: vec3 = vec3.zero()
  private hopStart: vec3 = vec3.zero()
  private eggYaw: quat = quat.quatIdentity()
  private landTime = -1
  // Tap to crack
  private cracks: DovePetEggCracks | null = null
  private shell: DovePetEggShell | null = null // keeps running after the burst, until its pieces fade
  private tapUnsub: (() => void) | null = null
  private tapCount = 0
  private lastTapTime = -10
  private lastNudge = 0
  private twitchStart = -10
  private twitchDeg = 0

  // Dove motion state
  private doveYawAngle = 0
  private doveHome: vec3 = vec3.zero()
  private dovePos: vec3 = vec3.zero()
  private move: Move = Move.Rest
  private moveStart = 0
  private moveDuration = 1
  private waddleFrom: vec3 = vec3.zero()
  private waddleTo: vec3 = vec3.zero()
  private tiltSide = 1
  private hopsSinceChirp = 0
  private lastHeartTime = 0
  private touching = false
  private lastPetTime = -10
  private lastPetHeartTime = 0
  private auraTimer = 0
  private perch: Perch = Perch.None
  private perchHand: "left" | "right" = "right"
  private perchStart = 0
  private perchFrom: vec3 = vec3.zero()
  private palmPos: vec3 = vec3.zero()
  private palmNormal: vec3 = vec3.up()
  private palmLostTime = 0
  private walkFrom: vec3 = vec3.zero()
  private walkTo: vec3 = vec3.zero()
  private walkStart = 0
  private walkDuration = 1
  private lastAskPalmUp = -10
  // Treat following and growing up (DovePetTreatTrail drives these).
  private foodTarget: vec3 | null = null
  private peckStart = -1
  private doveOrigScale: vec3 = vec3.one()
  private growFrom = 1
  private growTo = 1
  private growStart = -10
  // Feeding from the hand: 0 none, 1 flying up, 2 pecking, 3 flying down.
  private feedPhase = 0
  private leadPhase = 0 // 0 off, 1 leading, 2 landing, 3 flying away, 4 back in front of the wearer
  private leadGoal: vec3 = vec3.zero()
  private leadWaiting = false
  private leadFrom: vec3 = vec3.zero()
  private leadStart = 0
  private feedStart = 0
  private feedFrom: vec3 = vec3.zero()
  private feedTarget: (() => vec3 | null) | null = null
  private feedLast: vec3 = vec3.zero()
  // After eating from the hand it does not hop straight back onto it: the palm must go away first.
  private perchBlocked = false
  // The animated pigeon, when pigeonPrefab is set.
  private pigeon: SceneObject | null = null
  private pigeonAnim: AnimationPlayer | null = null
  private pigeonGrowth: any = null
  private pigeonClip = ""
  private pigeonMat: Material | null = null
  private growthFrom = 0
  private growthTo = 0
  private lastAnimPos: vec3 = vec3.zero()

  onAwake(): void {
    GameBus.floorOpened.add((a) => {
      if (a && a.position) this.holeCenter = a.position
    })
    if (isNull(this.babyDove)) {
      print("[DovePetHatchController] babyDove input not wired - hatch sequence disabled.")
      return
    }
    this.wired = true
    this.doveTransform = this.babyDove.getTransform()
    this.doveBaseScale = this.doveTransform.getLocalScale()
    this.doveOrigScale = this.doveBaseScale
    this.spawnPigeon()
    this.collectVisuals(this.babyDove)
    this.effects = new DovePetHatchEffects(
      this.getSceneObject(),
      isNull(this.effectMaterial) ? null : this.effectMaterial
    )
    if (this.smile && this.pigeon === null) {
      this.buildFace()
    }
    this.babyDove.enabled = false
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.effects.clear())
  }

  /** The user's head (camera). The hatched dove keeps turning toward it. */
  setViewer(viewer: Transform | null): void {
    this.viewer = viewer
  }

  /** Runs hop -> wobble -> crack -> burst -> pop (-> idle). Cancels any running sequence first. */
  /**
   * Hatch the egg at position. With landAt, the egg hatches where it floats (position, in the
   * air) and the chick jumps down from there to landAt on the floor.
   */
  /**
   * Starts the hatch. The egg hops from where it is onto `position`; with `alreadyDown` it has
   * just been set down there by hand, so it skips the hop and goes straight to the wobble.
   */
  playHatch(
    egg: SceneObject,
    element: EggElement,
    position: vec3,
    viewerPosition: vec3,
    landAt: vec3 | null = null,
    alreadyDown: boolean = false
  ): void {
    if (!this.wired) {
      print("[DovePetHatchController] playHatch ignored - babyDove not wired.")
      return
    }
    if (isNull(egg)) {
      print("[DovePetHatchController] playHatch ignored - egg is null.")
      return
    }
    this.cancelSequence()
    this.effects.clear()

    this.egg = egg
    this.eggTransform = egg.getTransform()
    this.eggBaseScale = this.eggTransform.getLocalScale()
    this.element = element
    this.targetPos = new vec3(position.x, position.y, position.z)
    this.landPos = landAt

    // Egg: treat its front as +Z. Rotating +Z by θ about +Y gives (sinθ, 0, cosθ) => θ = atan2(dx, dz).
    this.eggYaw = quat.angleAxis(this.yawToward(position, viewerPosition, true), vec3.up())
    this.doveYawAngle = this.yawToward(position, viewerPosition, this.doveFrontIsPlusZ)

    // Make sure the dove is hidden and reset before the egg starts.
    this.babyDove.enabled = false
    this.doveTransform.setLocalScale(this.doveBaseScale)

    // The egg hops from wherever it is now (the hand may have carried it) onto the spot.
    egg.enabled = true
    this.hopStart = this.eggTransform.getWorldPosition()
    this.landTime = -1
    if (alreadyDown) {
      this.eggTransform.setWorldPosition(this.targetPos)
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.landTime = getTime() // the little squash of landing
      this.enterStage(Stage.Wobble)
      this.onEggLandedEvent.invoke()
      return
    }
    this.enterStage(Stage.Drop)
  }

  /** Cancel the sequence, clear effects, hide the dove, restore its base scale. Does not touch the egg. */
  resetAll(): void {
    this.cancelSequence()
    if (!this.wired) {
      return
    }
    this.effects.clear()
    this.babyDove.enabled = false
    this.foodTarget = null
    this.peckStart = -1
    this.feedPhase = 0
    this.feedTarget = null
    this.perchBlocked = false
    this.growthFrom = 0
    this.growthTo = 0
    this.setPigeonGrowth(0)
    this.growFrom = 1
    this.growTo = 1
    this.growStart = -10
    this.doveBaseScale = this.doveOrigScale
    this.doveTransform.setLocalScale(this.doveBaseScale)
  }

  isPlaying(): boolean {
    return this.stage === Stage.Drop || this.stage === Stage.Wobble || this.stage === Stage.Crack || this.stage === Stage.Pop || this.stage === Stage.WaitTap
  }

  /** The egg's base while it is out (dropping, waiting or cracking); null otherwise. */
  getEggPosition(): vec3 | null {
    return !isNull(this.eggTransform) && this.stage !== Stage.Idle ? this.eggTransform.getWorldPosition() : null
  }

  /** A tap on the waiting egg: the first cracks it, the second cracks it more and it opens. */
  /**
   * While the egg waits for pokes (in the air, on its cloud), it can be moved: it follows the
   * wearer's gaze. Returns false once it can no longer move (the last poke, or hatched).
   */
  moveWaitingEgg(p: vec3): boolean {
    if (!this.tapToCrack || this.tapCount >= TAPS_TO_OPEN) return false
    if (this.stage !== Stage.Drop && this.stage !== Stage.Wobble && this.stage !== Stage.WaitTap) return false
    // The chick's landing spot moves with the egg (it keeps its lift above the egg).
    if (this.landPos) this.landPos = this.landPos.add(p.sub(this.targetPos))
    this.targetPos = p
    return true
  }

  /** Where the waiting egg rests now (for the gaze follow). */
  getEggTarget(): vec3 {
    return this.targetPos
  }

  tap(): void {
    // A poke while the egg is still settling counts: skip the settle (players poke straight away).
    if (this.tapToCrack && (this.stage === Stage.Drop || this.stage === Stage.Wobble) && !isNull(this.eggTransform)) {
      this.eggTransform.setWorldPosition(this.targetPos)
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.eggTransform.setLocalScale(this.eggBaseScale)
      this.landTime = -1
      this.enterWaitTap()
    }
    if (this.stage !== Stage.WaitTap || this.tapCount >= TAPS_TO_OPEN) {
      print("[DovePetHatchController] tap ignored: stage " + this.stage + ", taps " + this.tapCount)
      return
    }
    const now = getTime()
    if (now - this.lastTapTime < TAP_DEBOUNCE_SEC) return
    this.lastTapTime = now
    this.lastNudge = now
    this.tapCount++
    if (this.shell !== null) {
      // The new egg: its own seams open.
      this.shell.setSeams(SHELL_SEAMS[this.tapCount - 1])
    } else {
      if (this.cracks === null) {
        const seed = 7 + (this.element === "fire" ? 1 : this.element === "water" ? 2 : 0)
        this.cracks = new DovePetEggCracks(this.egg, this.findVisual(this.egg), this.effectMaterial, seed)
      }
      // Two crack stages: the first poke, then the third.
      if (this.tapCount === 1) this.cracks.open(1)
      if (this.tapCount === 3) this.cracks.open(2)
    }
    if (this.tapCount === TAPS_TO_OPEN) {
      // A couple of tiny shell chips flick off the crack.
      this.stopTapListen()
      const f = this.shell !== null ? this.shell.frontPoint() : this.cracks.frontPoint()
      const floorY = this.landPos ? this.landPos.y : this.targetPos.y
      this.effects.burstChips(this.findVisual(this.egg), f.at, f.out, floorY, 3)
    }
    this.onCrackEvent.invoke()
    this.onTapStepEvent.invoke(this.tapCount)
  }

  // ---------------------------------------------------------------------------

  private cancelSequence(): void {
    if (this.perch !== Perch.None) {
      this.perch = Perch.None
      this.onPerchChangedEvent.invoke(false)
    }
    if (!isNull(this.eggTransform) && this.eggBaseScale.length > 0) {
      this.eggTransform.setLocalScale(this.eggBaseScale)
    }
    this.stopTapListen()
    this.clearCracks()
    this.dropShell()
    this.stage = Stage.Idle
    this.egg = null
    this.eggTransform = null
    this.landTime = -1
  }

  private clearCracks(): void {
    if (this.cracks !== null) this.cracks.destroy()
    this.cracks = null
  }

  /** Puts the egg's shell back as it was (an egg that already burst stays hidden). */
  private dropShell(): void {
    if (this.shell === null) return
    if (this.shell.isBursting() && !isNull(this.shell.eggObject())) this.shell.eggObject().enabled = false
    this.shell.restore()
    this.shell = null
  }

  private stopTapListen(): void {
    if (this.tapUnsub !== null) this.tapUnsub()
    this.tapUnsub = null
  }

  /** Taps on this egg's own Interactable (poke, pinch, or the mouse in the Preview). */
  private listenForTaps(): void {
    this.stopTapListen()
    const hit = this.findInteractable(this.egg)
    if (hit === null) {
      print("[DovePetHatchController] no Interactable on the egg - call tap() to crack it")
      return
    }
    this.tapUnsub = hit.onTriggerStart.add(() => this.tap())
  }

  private findInteractable(obj: SceneObject): Interactable | null {
    if (isNull(obj)) return null
    const own = obj.getComponent(Interactable.getTypeName()) as Interactable
    if (own) return own
    for (let i = 0; i < obj.getChildrenCount(); i++) {
      const found = this.findInteractable(obj.getChild(i))
      if (found) return found
    }
    return null
  }

  private enterStage(s: Stage): void {
    this.stage = s
    this.stageStart = getTime()
  }

  /** Yaw (radians) that turns a model's front (+Z, or -Z) at `from` toward `to`. */
  private yawToward(from: vec3, to: vec3, frontIsPlusZ: boolean): number {
    const dx = to.x - from.x
    const dz = to.z - from.z
    if (dx * dx + dz * dz < 1e-6) {
      return 0
    }
    // Rotating +Z by θ about +Y gives (sinθ, 0, cosθ); rotating -Z gives (-sinθ, 0, -cosθ).
    return frontIsPlusZ ? Math.atan2(dx, dz) : Math.atan2(-dx, -dz)
  }

  // --- Treats and growing up ------------------------------------------------------

  /** The hatched dove runs to this point and pecks; onAte fires when it is eaten. null = stop. */
  setFoodTarget(target: vec3 | null): void {
    this.foodTarget = target
    if (target === null) this.peckStart = -1
  }

  /**
   * The dove flutters up to the seeds held in the wearer's hand (getTarget gives where they are
   * each frame), pecks them up, fires onHandFed, and flutters back down to the floor.
   */
  startHandFeed(getTarget: () => vec3 | null): void {
    if (!this.wired || this.stage !== Stage.DoveIdle) return
    if (this.perch !== Perch.None) {
      this.perch = Perch.None
      this.onPerchChangedEvent.invoke(false)
    }
    this.foodTarget = null
    this.feedTarget = getTarget
    const first = getTarget()
    this.feedLast = first !== null ? first : this.dovePos
    this.feedFrom = this.dovePos
    this.feedPhase = 1
    this.feedStart = getTime()
    this.onChirpEvent.invoke()
  }

  /** The dove flies ahead of the wearer to `goal` (a floor spot) and waits there. */
  startLead(goal: vec3): void {
    if (!this.wired || this.stage !== Stage.DoveIdle) return
    if (this.perch !== Perch.None) {
      this.perch = Perch.None
      this.onPerchChangedEvent.invoke(false)
    }
    this.foodTarget = null
    this.leadGoal = goal
    this.leadPhase = 1
    this.leadWaiting = false
    this.onChirpEvent.invoke()
  }

  /** At a stop: one circle, then off up and away out of sight (the wearer plays alone). */
  flyAway(): void {
    if (!this.wired || this.stage !== Stage.DoveIdle) return
    if (this.perch !== Perch.None) {
      this.perch = Perch.None
      this.onPerchChangedEvent.invoke(false)
    }
    if (this.leadWaiting) {
      this.leadWaiting = false
      this.onLeadWaitingEvent.invoke(false)
    }
    this.foodTarget = null
    const v = this.viewerPos()
    const pos = this.dovePos
    // Away from the wearer, past where it is, and up high.
    let away = v !== null ? new vec3(pos.x - v.x, 0, pos.z - v.z) : new vec3(0, 0, -1)
    away = away.length > 1 ? away.normalize() : new vec3(0, 0, -1)
    const side = vec3.up().cross(away).normalize().uniformScale(Math.random() < 0.5 ? -1 : 1)
    this.leadFrom = pos
    this.leadGoal = pos.add(away.uniformScale(320)).add(side.uniformScale(180)).add(new vec3(0, 170, 0))
    this.leadStart = getTime()
    this.leadPhase = 3
    this.onChirpEvent.invoke()
  }

  private neckScroll: SceneObject | null = null

  /** The message scroll round its neck (after it ate its first picture). */
  showScroll(on: boolean): void {
    if (this.neckScroll && !isNull(this.neckScroll)) this.neckScroll.enabled = on
  }

  /** Back into view: it flies to just in front of the wearer and hovers there, facing them. */
  comeBack(spot: vec3 | null = null): void {
    this.backSpot = spot
    if (!this.wired || this.stage !== Stage.DoveIdle) return
    if (this.leadPhase === 0) {
      this.leadPhase = 4
      this.leadFrom = this.dovePos
      this.leadStart = getTime()
      return
    }
    this.leadFrom = this.dovePos
    this.leadStart = getTime()
    this.leadPhase = 4
    this.onChirpEvent.invoke()
  }

  /** In front of the wearer, a little below the eyes (where the dove waits to eat the picture). */
  private backSpot: vec3 | null = null

  private frontSpot(): vec3 {
    if (this.backSpot) return this.backSpot
    const v = this.viewerPos()
    if (v === null) return this.dovePos
    const f = Head.forward()
    let flat = new vec3(f.x, 0, f.z)
    flat = flat.length > 0.05 ? flat.normalize() : new vec3(0, 0, -1)
    // On the floor in front of the wearer: the dove always stays on the ground.
    const ahead = v.add(flat.uniformScale(85))
    return new vec3(ahead.x, this.doveHome.y, ahead.z)
  }

  /** Walk companion: it flies around the wearer (ahead, beside, behind), never leading. */
  startCompanion(): void {
    if (!this.wired || this.stage !== Stage.DoveIdle) return
    if (this.perch !== Perch.None) {
      this.perch = Perch.None
      this.onPerchChangedEvent.invoke(false)
    }
    if (this.leadWaiting) {
      this.leadWaiting = false
      this.onLeadWaitingEvent.invoke(false)
    }
    this.foodTarget = null
    this.companionNext = 0
    this.leadPhase = 5
    this.onChirpEvent.invoke()
  }

  /** Ends the company: the dove flutters down to the floor where it is. */
  stopCompanion(): void {
    if (this.leadPhase !== 5) return
    this.leadPhase = 2
    this.leadFrom = this.dovePos
    this.leadGoal = new vec3(this.dovePos.x, this.doveHome.y, this.dovePos.z)
    this.leadStart = getTime()
  }

  private companionSlot = 0
  private companionNext = 0

  /** Stops leading: the dove flutters down to the floor where it is. */
  stopLead(): void {
    if (this.leadPhase === 3 || this.leadPhase === 4) return // away, or back to eat: not landing
    if (this.leadPhase !== 1) return
    this.leadPhase = 2
    this.leadFrom = this.dovePos
    this.leadStart = getTime()
    if (this.leadWaiting) {
      this.leadWaiting = false
      this.onLeadWaitingEvent.invoke(false)
    }
  }

  isLeading(): boolean {
    return this.leadPhase !== 0
  }

  private updateLead(now: number, dt: number, growLift: number): void {
    const b = this.doveBaseScale
    const viewer = this.viewerPos()
    let pos = this.dovePos
    let faceYaw = this.doveYawAngle
    let roll = 8 * Math.sin(now * 26)
    const sx = 1 + 0.07 * Math.sin(now * 38)
    if (this.leadPhase === 1) {
      const eyeY = viewer !== null ? viewer.y : this.leadGoal.y + 160
      const above = new vec3(this.leadGoal.x, eyeY - LEAD_BELOW_EYES_CM, this.leadGoal.z)
      let far = 0
      if (viewer !== null) far = Math.sqrt((pos.x - viewer.x) * (pos.x - viewer.x) + (pos.z - viewer.z) * (pos.z - viewer.z))
      const wasWaiting = this.leadWaiting
      // It only flies on while the wearer can see it; out of view it waits too.
      const seen = Head.sees(pos, 40)
      if (!this.leadWaiting && (far > LEAD_WAIT_CM || !seen)) this.leadWaiting = true
      else if (this.leadWaiting && far < LEAD_GO_CM && seen) this.leadWaiting = false
      if (wasWaiting !== this.leadWaiting) this.onLeadWaitingEvent.invoke(this.leadWaiting)
      const to = above.sub(pos)
      if (!this.leadWaiting && to.length > 2) {
        const step = Math.min(to.length, LEAD_SPEED_CM * dt)
        pos = pos.add(to.normalize().uniformScale(step))
        faceYaw = this.yawToward(pos, above, this.doveFrontIsPlusZ)
      } else if (viewer !== null) {
        // Waiting (or there): flaps in place, turned to the wearer.
        faceYaw = this.yawToward(pos, viewer, this.doveFrontIsPlusZ)
        roll = 5 * Math.sin(now * 20)
      }
      pos = new vec3(pos.x, pos.y, pos.z)
      this.dovePos = pos
      pos = pos.add(new vec3(0, 2 * Math.sin(now * 6), 0))
    } else if (this.leadPhase === 5) {
      // Company: every few seconds it moves to another spot around the wearer (ahead, beside, behind).
      if (viewer !== null) {
        if (now >= this.companionNext) {
          this.companionSlot = (this.companionSlot + 1) % COMPANION_DEG.length
          this.companionNext = now + 5 + Math.random() * 3
        }
        const f = Head.forward()
        let flat = new vec3(f.x, 0, f.z)
        flat = flat.length > 0.05 ? flat.normalize() : new vec3(0, 0, -1)
        const dir = quat.angleAxis(COMPANION_DEG[this.companionSlot] * MathUtils.DegToRad, vec3.up()).multiplyVec3(flat)
        // It walks along on the floor: around the wearer, never in the air.
        const around = viewer.add(dir.uniformScale(COMPANION_CM))
        const target = new vec3(around.x, this.doveHome.y, around.z)
        const to = target.sub(pos)
        if (to.length > 3) {
          pos = pos.add(to.normalize().uniformScale(Math.min(to.length, COMPANION_SPEED_CM * dt)))
          faceYaw = this.yawToward(pos, target, this.doveFrontIsPlusZ)
        } else faceYaw = this.yawToward(pos, viewer, this.doveFrontIsPlusZ)
      }
      this.dovePos = pos
      // on the floor: no hover bob
    } else if (this.leadPhase === 3) {
      // Away: a fast arc up and off; once far, it just waits out of sight.
      const u = Math.min(1, (now - this.leadStart) / AWAY_SEC)
      const e = u * u * (3 - 2 * u)
      const loop = Math.sin(u * Math.PI) * 35
      const mid = vec3.lerp(this.leadFrom, this.leadGoal, e)
      pos = mid.add(new vec3(Math.cos(u * Math.PI * 2) * loop * 0.5, loop * 0.3, Math.sin(u * Math.PI * 2) * loop * 0.5))
      faceYaw = this.yawToward(pos, this.leadGoal, this.doveFrontIsPlusZ)
      this.dovePos = pos
    } else if (this.leadPhase === 4) {
      // Back: flies in front of the wearer (following their gaze) and hovers there.
      const target = this.frontSpot()
      const u = Math.min(1, (now - this.leadStart) / BACK_SEC)
      const e = u * u * (3 - 2 * u)
      if (u < 1) pos = vec3.lerp(this.leadFrom, target, e).add(new vec3(0, 8 * Math.sin(u * Math.PI), 0))
      else pos = vec3.lerp(pos, target, Math.min(1, dt * 2))
      if (viewer !== null) faceYaw = this.yawToward(pos, viewer, this.doveFrontIsPlusZ)
      roll = 5 * Math.sin(now * 20)
      this.dovePos = pos
      // Standing on the floor: still, no hover bob.
      if (u >= 1) roll = 0
    } else {
      const u = Math.min(1, (now - this.leadStart) / LEAD_LAND_SEC)
      const e = u * u * (3 - 2 * u)
      const floor = new vec3(this.leadFrom.x, this.leadGoal.y, this.leadFrom.z)
      pos = vec3.lerp(this.leadFrom, floor, e)
      if (viewer !== null) faceYaw = this.yawToward(pos, viewer, this.doveFrontIsPlusZ)
      this.dovePos = pos
      if (u >= 1) {
        this.dovePos = floor
        this.doveHome = floor
        this.leadPhase = 0
        this.perchBlocked = true
        this.startMove(Move.Hop, now)
      }
    }
    this.doveYawAngle += wrapAngle(faceYaw - this.doveYawAngle) * Math.min(1, dt * TURN_SPEED * 2)
    const rot = quat
      .angleAxis(this.doveYawAngle, vec3.up())
      .multiply(quat.angleAxis(roll * MathUtils.DegToRad, vec3.forward()))
    this.doveTransform.setWorldRotation(rot)
    this.doveTransform.setWorldPosition(pos.add(new vec3(0, growLift, 0)))
    this.doveTransform.setLocalScale(new vec3(b.x * sx, b.y, b.z * sx))
  }

  isHandFeeding(): boolean {
    return this.feedPhase !== 0
  }

  /** Where the dove's feet go to reach the seeds: just past them, a little lower. */
  private feedPerch(seeds: vec3): vec3 {
    const k = this.doveBaseScale.x / Math.max(0.0001, this.doveOrigScale.x)
    const viewer = this.viewerPos()
    let away = new vec3(0, 0, -1)
    if (viewer !== null) {
      const d = new vec3(seeds.x - viewer.x, 0, seeds.z - viewer.z)
      if (d.length > 0.5) away = d.normalize()
    }
    return seeds.add(away.uniformScale(5 * k)).add(new vec3(0, -4 * k, 0))
  }

  private updateHandFeed(now: number, dt: number, growLift: number): void {
    const live = this.feedTarget !== null ? this.feedTarget() : null
    if (live !== null) this.feedLast = live
    const seeds = this.feedLast
    const t = now - this.feedStart
    const b = this.doveBaseScale
    let pos = this.dovePos
    let pitch = 0
    let roll = 0
    let sx = 1
    let sy = 1
    let faceYaw = this.doveYawAngle

    if (this.feedPhase === 1) {
      const u = Math.min(1, t / FEED_FLY_UP_SEC)
      const e = u * u * (3 - 2 * u)
      const to = this.feedPerch(seeds)
      pos = vec3.lerp(this.feedFrom, to, e).add(new vec3(0, 12 * Math.sin(u * Math.PI), 0))
      roll = 10 * Math.sin(now * 30)
      sx = 1 + 0.08 * Math.sin(now * 40)
      pitch = -12
      faceYaw = this.yawToward(pos, seeds, this.doveFrontIsPlusZ)
      if (u >= 1) {
        this.feedPhase = 2
        this.feedStart = now
      }
    } else if (this.feedPhase === 2) {
      const u = Math.min(1, t / FEED_PECK_SEC)
      pos = this.feedPerch(seeds).add(new vec3(0, 0.6 * Math.sin(now * 18), 0))
      pitch = 36 * Math.abs(Math.sin(u * Math.PI * 3))
      sx = 1 + 0.05 * Math.sin(now * 40)
      faceYaw = this.yawToward(pos, seeds, this.doveFrontIsPlusZ)
      if (u >= 1) {
        this.onHandFedEvent.invoke()
        this.onChirpEvent.invoke()
        for (let i = 0; i < 6; i++) {
          this.effects.spawnHeart(pos.add(new vec3((i - 2.5) * 2.2, 7, 0)), 1.4)
        }
        this.feedPhase = 3
        this.feedStart = now
        this.feedFrom = pos
      }
    } else {
      const u = Math.min(1, t / FEED_FLY_DOWN_SEC)
      const e = u * u * (3 - 2 * u)
      const floor = new vec3(this.feedFrom.x, this.doveHome.y, this.feedFrom.z)
      pos = vec3.lerp(this.feedFrom, floor, e).add(new vec3(0, 6 * Math.sin(u * Math.PI), 0))
      roll = 8 * Math.sin(now * 28)
      sx = 1 + 0.06 * Math.sin(now * 36)
      const viewer = this.viewerPos()
      if (viewer !== null) faceYaw = this.yawToward(pos, viewer, this.doveFrontIsPlusZ)
      if (u >= 1) {
        pos = floor
        this.doveHome = floor
        this.feedPhase = 0
        this.feedTarget = null
        this.perchBlocked = true
        this.startMove(Move.Hop, now)
      }
    }
    this.dovePos = pos
    this.doveYawAngle += wrapAngle(faceYaw - this.doveYawAngle) * Math.min(1, dt * TURN_SPEED * 2)
    const rot = quat
      .angleAxis(this.doveYawAngle, vec3.up())
      .multiply(quat.angleAxis(roll * MathUtils.DegToRad, vec3.forward()))
      .multiply(quat.angleAxis(pitch * MathUtils.DegToRad, vec3.right()))
    this.doveTransform.setWorldRotation(rot)
    this.doveTransform.setWorldPosition(pos.add(new vec3(0, growLift, 0)))
    this.doveTransform.setLocalScale(new vec3(b.x * sx, b.y * sy, b.z * sx))
    this.setSmile(this.feedPhase === 2 ? 1.2 : 1)
  }

  /** True while it is running to, or pecking at, a treat. */
  isChasingFood(): boolean {
    return this.foodTarget !== null
  }

  /** True once the dove is out and free to walk (not hatching, not on a hand). */
  canWalk(): boolean {
    return this.wired && this.stage === Stage.DoveIdle && this.perch === Perch.None && this.feedPhase === 0
  }

  /** Feet position of the dove (world, cm). */
  getDovePosition(): vec3 {
    return this.dovePos
  }

  /** Grow to (1 + growthPerStage * stage) times the hatchling size, with a happy bounce. */
  growUp(stage: number, growthPerStage: number, maxStages: number = 0): void {
    if (!this.wired) return
    if (this.pigeon !== null) {
      // The pigeon changes shape, size and colour itself: 0 = baby, 1 = adult at the last stage.
      this.growthFrom = this.currentGrowth()
      this.growthTo = maxStages > 0 ? Math.min(1, stage / maxStages) : Math.min(1, stage * growthPerStage)
      this.growFrom = 1
      this.growTo = 1
    } else {
      this.growFrom = this.doveBaseScale.x / Math.max(0.0001, this.doveOrigScale.x)
      this.growTo = 1 + growthPerStage * stage
    }
    this.growStart = getTime()
    this.onChirpEvent.invoke()
    for (let i = 0; i < 5; i++) {
      this.effects.spawnHeart(this.dovePos.add(new vec3((i - 2) * 2.5, 8 * this.growTo, 0)), 1.6)
    }
    this.effects.burstSparkles(this.dovePos.add(new vec3(0, 5 * this.growTo, 0)), new vec4(1, 0.9, 0.5, 1), 14)
  }

  /** Eases the size toward the latest stage (called every frame while the dove is out). */
  private updateGrowth(now: number): number {
    const t = now - this.growStart
    if (t < 0 || t > GROW_SEC) {
      this.setPigeonGrowth(this.growthTo)
      const k = this.growTo
      this.doveBaseScale = this.doveOrigScale.uniformScale(k)
      return 0
    }
    const u = t / GROW_SEC
    const e = 1 - Math.pow(1 - u, 3)
    this.setPigeonGrowth(this.growthFrom + (this.growthTo - this.growthFrom) * e)
    const k = this.growFrom + (this.growTo - this.growFrom) * e
    this.doveBaseScale = this.doveOrigScale.uniformScale(k)
    // A bounce on top: returns an extra lift in cm.
    return 3 * Math.sin(u * Math.PI)
  }

  /** Run (hop-run) to the treat, facing where it goes, then two pecks, then onAte. */
  private updateChase(now: number, dt: number, growLift: number): void {
    const target = this.foodTarget!
    const to = new vec3(target.x - this.dovePos.x, 0, target.z - this.dovePos.z)
    const dist = to.length
    const b = this.doveBaseScale
    let lift = growLift
    let pitch = 0
    let roll = 0
    let sx = 1
    let sy = 1
    let faceYaw = this.doveYawAngle

    if (dist > 2.5 && this.peckStart < 0) {
      const speed = Math.max(CHASE_MIN_SPEED, Math.min(CHASE_MAX_SPEED, dist * 1.4))
      const step = Math.min(dist, speed * dt)
      const dir = to.uniformScale(1 / dist)
      this.dovePos = new vec3(this.dovePos.x + dir.x * step, target.y, this.dovePos.z + dir.z * step)
      this.doveHome = this.dovePos
      // Little hop-run: bob, lean in, rock.
      const hz = 9 + speed * 0.05
      lift += 1.4 * Math.abs(Math.sin(now * hz))
      pitch = 8
      roll = 6 * Math.sin(now * hz)
      sy = 1 + 0.05 * Math.sin(now * hz * 2)
      faceYaw = this.yawToward(this.dovePos, target, this.doveFrontIsPlusZ)
    } else {
      if (this.peckStart < 0) this.peckStart = now
      const u = Math.min(1, (now - this.peckStart) / PECK_SEC)
      // Two pecks: tip forward, back, forward, back.
      pitch = 38 * Math.abs(Math.sin(u * Math.PI * 2))
      sy = 1 - 0.06 * Math.abs(Math.sin(u * Math.PI * 2))
      faceYaw = dist > 0.3 ? this.yawToward(this.dovePos, target, this.doveFrontIsPlusZ) : this.doveYawAngle
      if (u >= 1) {
        this.peckStart = -1
        this.foodTarget = null
        this.onAteEvent.invoke()
        this.startMove(Move.Rest, now)
      }
    }
    this.doveYawAngle += wrapAngle(faceYaw - this.doveYawAngle) * Math.min(1, dt * TURN_SPEED * 2)

    const rot = quat
      .angleAxis(this.doveYawAngle, vec3.up())
      .multiply(quat.angleAxis(roll * MathUtils.DegToRad, vec3.forward()))
      .multiply(quat.angleAxis(pitch * MathUtils.DegToRad, vec3.right()))
    this.doveTransform.setWorldRotation(rot)
    this.doveTransform.setWorldPosition(this.dovePos.add(new vec3(0, lift, 0)))
    this.doveTransform.setLocalScale(new vec3(b.x * sx, b.y * sy, b.z * sx))
  }

  /** Where the egg or the dove is right now (for spatial sound); null when neither is out. */
  getSoundPosition(): vec3 | null {
    if (!isNull(this.eggTransform)) {
      return this.eggTransform.getWorldPosition()
    }
    if (this.wired && this.babyDove.enabled) {
      return this.doveTransform.getWorldPosition().add(new vec3(0, DOVE_CENTER_CM, 0))
    }
    return null
  }

  private viewerPos(): vec3 | null {
    return this.viewer && !isNull(this.viewer) ? this.viewer.getWorldPosition() : null
  }

  private squish: SquishThing | null = null

  private onUpdate(): void {
    if (this.squish) this.squish.update(Math.min(0.1, getDeltaTime()))
    this.updateFrame()
    this.updatePigeonAnim()
  }

  private updateFrame(): void {
    const dt = getDeltaTime()
    if (this.effects) {
      this.effects.update(dt, this.viewerPos())
    }
    if (this.shell !== null && this.shell.isBursting()) {
      // The pieces of the burst egg fly and fade while the dove pops out.
      this.shell.update()
      if (this.shell.isDone()) this.shell = null
    }
    if (this.stage === Stage.Idle) {
      return
    }
    // A sibling may have destroyed the egg mid-sequence.
    if ((this.stage === Stage.Drop || this.stage === Stage.Wobble || this.stage === Stage.Crack || this.stage === Stage.WaitTap) &&
        (isNull(this.egg) || isNull(this.eggTransform))) {
      this.cancelSequence()
      return
    }
    const now = getTime()
    const t = now - this.stageStart

    switch (this.stage) {
      case Stage.Drop:
        this.updateDrop(t)
        break
      case Stage.Wobble:
        this.updateWobble(t, now)
        break
      case Stage.Crack:
        this.updateCrack(t)
        break
      case Stage.WaitTap:
        this.updateWaitTap(now)
        break
      case Stage.Pop:
        this.updatePop(t)
        break
      case Stage.DoveIdle:
        this.updateIdle(now, dt)
        this.keepOffHole()
        break
    }
  }

  // The open floor (the sky hole) is not walked on: on SPECS the chick strolled over the sky.
  private holeCenter: vec3 | null = null

  private keepOffHole(): void {
    const c = this.holeCenter
    if (c === null || this.perch !== Perch.None || this.feedPhase !== 0) return
    const p = this.dovePos
    const dx = p.x - c.x
    const dz = p.z - c.z
    const d = Math.sqrt(dx * dx + dz * dz)
    if (d >= HOLE_KEEP_OUT_CM) return
    let ux = 0
    let uz = 1
    if (d > 1) {
      ux = dx / d
      uz = dz / d
    } else {
      const v = this.viewerPos()
      const vx = v.x - c.x
      const vz = v.z - c.z
      const vl = Math.sqrt(vx * vx + vz * vz)
      if (vl > 1) {
        ux = vx / vl
        uz = vz / vl
      }
    }
    const shift = new vec3(c.x + ux * HOLE_KEEP_OUT_CM - p.x, 0, c.z + uz * HOLE_KEEP_OUT_CM - p.z)
    this.dovePos = p.add(shift)
    const h = this.doveHome
    if (Math.sqrt((h.x - c.x) * (h.x - c.x) + (h.z - c.z) * (h.z - c.z)) < HOLE_KEEP_OUT_CM) this.doveHome = h.add(shift)
    this.doveTransform.setWorldPosition(this.doveTransform.getWorldPosition().add(shift))
  }

  // --- Egg -------------------------------------------------------------------

  private updateDrop(t: number): void {
    const u = Math.min(1, t / DROP_SEC)
    // Arc from where the egg was to the spot, with a spin of joy on the way.
    const e = u * u * (3 - 2 * u)
    const peak = this.landPos ? 3 : Math.max(this.dropHeightCm * 0.5, this.hopStart.y - this.targetPos.y + 4)
    const arc = 4 * u * (1 - u) * peak
    const p = vec3.lerp(this.hopStart, this.targetPos, e)
    const y = this.hopStart.y + (this.targetPos.y - this.hopStart.y) * (u * u) + arc
    this.eggTransform.setWorldPosition(new vec3(p.x, y, p.z))
    const spin = quat.angleAxis((1 - e) * Math.PI * 2, vec3.up())
    this.eggTransform.setWorldRotation(this.eggYaw.multiply(spin))
    if (u >= 1) {
      this.eggTransform.setWorldPosition(this.targetPos)
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.landTime = getTime()
      this.enterStage(Stage.Wobble)
      this.onEggLandedEvent.invoke()
    }
  }

  private applyLandingSquash(now: number): boolean {
    if (this.landTime < 0) {
      return false
    }
    const st = now - this.landTime
    if (st >= SQUASH_SEC) {
      this.eggTransform.setLocalScale(this.eggBaseScale)
      this.landTime = -1
      return false
    }
    // 0 -> 1 -> 0 over the squash window
    const k = Math.sin((st / SQUASH_SEC) * Math.PI)
    this.setEggSquash(1 + 0.1 * k, 1 - 0.18 * k)
    return true
  }

  private setEggSquash(xz: number, y: number): void {
    const b = this.eggBaseScale
    this.eggTransform.setLocalScale(new vec3(b.x * xz, b.y * y, b.z * xz))
  }

  private updateWobble(t: number, now: number): void {
    const squashing = this.applyLandingSquash(now)

    const tapMode = this.tapToCrack
    const total = tapMode ? TAP_WOBBLE_SEC : Math.max(0.01, this.hatchDelaySec)
    const pulses = tapMode ? TAP_WOBBLE_PULSES : Math.max(1, Math.round(this.wobbleCount))
    const ampK = tapMode ? TAP_WOBBLE_AMP : 1
    const slot = total / pulses
    let angleDeg = 0
    let hop = 0
    if (t < total) {
      const idx = Math.min(pulses - 1, Math.floor(t / slot))
      const local = t - idx * slot
      const active = slot * WOBBLE_ACTIVE_FRACTION
      if (local < active) {
        const u = local / active
        const grow = pulses > 1 ? idx / (pulses - 1) : 1
        const amp = (WOBBLE_MIN_DEG + (WOBBLE_MAX_DEG - WOBBLE_MIN_DEG) * grow) * ampK
        // Damped rocking: two full swings decaying to rest.
        angleDeg = amp * Math.sin(u * Math.PI * 4) * (1 - u)
        // A little jump at the start of each pulse, as if something inside kicks.
        if (u < 0.25) {
          hop = WOBBLE_HOP_CM * ampK * (0.6 + 0.4 * grow) * Math.sin((u / 0.25) * Math.PI)
          if (!squashing) {
            const k = Math.sin((u / 0.25) * Math.PI)
            this.setEggSquash(1 - 0.05 * k, 1 + 0.08 * k)
          }
        } else if (!squashing) {
          this.eggTransform.setLocalScale(this.eggBaseScale)
        }
      }
    }
    this.eggTransform.setWorldPosition(this.targetPos.add(new vec3(0, hop, 0)))
    // Egg origin sits at its base, so rolling about local Z rocks around the base.
    this.eggTransform.setWorldRotation(
      this.eggYaw.multiply(quat.angleAxis(angleDeg * MathUtils.DegToRad, vec3.forward()))
    )

    if (t >= total) {
      this.eggTransform.setWorldPosition(this.targetPos)
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.eggTransform.setLocalScale(this.eggBaseScale)
      this.landTime = -1
      if (tapMode) {
        this.enterWaitTap()
        return
      }
      this.enterStage(Stage.Crack)
      this.onCrackEvent.invoke()
    }
  }

  private enterWaitTap(): void {
    this.enterStage(Stage.WaitTap)
    this.tapCount = 0
    this.lastTapTime = -10
    this.lastNudge = getTime()
    this.twitchStart = getTime() + 0.6
    this.twitchDeg = 3
    this.listenForTaps()
    this.dropShell()
    this.shell = DovePetEggShell.from(this.egg, this.findVisual(this.egg))
    this.onTapStepEvent.invoke(0)
  }

  /** Waits for taps: little stirs inside, a jolt per tap, then the build-up and the burst. */
  private updateWaitTap(now: number): void {
    let roll = 0
    let hop = 0
    let sxz = 1
    let sy = 1
    const sinceTap = now - this.lastTapTime
    const j = Math.min(JOLT_SEC.length - 1, this.tapCount - 1)
    const last = this.tapCount >= TAPS_TO_OPEN
    if (this.tapCount > 0 && sinceTap < JOLT_SEC[j]) {
      // The jolt of a tap: a quick squash, a little hop and a damped shake.
      const u = sinceTap / JOLT_SEC[j]
      roll = JOLT_DEG[j] * Math.sin(u * Math.PI * 5) * Math.pow(1 - u, 1.5)
      if (u < 0.4) hop = JOLT_HOP_CM[j] * Math.sin((u / 0.4) * Math.PI)
      if (u < 0.2) {
        const k = Math.sin((u / 0.2) * Math.PI)
        sxz = 1 + 0.05 * k
        sy = 1 - 0.08 * k
      }
    } else if (last) {
      // About to open: a fast tremble, a slight swell and more and more light.
      const u = Math.min(1, (sinceTap - JOLT_SEC[j]) / Math.max(0.01, TAP_OPEN_SEC - JOLT_SEC[j]))
      roll = 1.6 * Math.sin(now * 70)
      sxz = 1 - 0.02 * u
      sy = 1 + 0.05 * u
    } else {
      if (now - this.lastNudge > TAP_IDLE_SEC) {
        // Nothing for a while: a bigger stir, a glow pulse and the hint again.
        this.lastNudge = now
        this.twitchStart = now
        this.twitchDeg = 7
        if (this.cracks !== null) this.cracks.pulse()
        if (this.shell !== null) this.shell.pulse()
        this.onTapStepEvent.invoke(this.tapCount)
      } else if (now - this.twitchStart > TAP_TWITCH_EVERY_SEC) {
        this.twitchStart = now
        this.twitchDeg = 2.5 + Math.random() * 1.5
      }
      const v = (now - this.twitchStart) / 0.5
      if (v >= 0 && v < 1) {
        roll = this.twitchDeg * Math.sin(v * Math.PI * 3) * (1 - v)
        if (this.twitchDeg > 5 && v < 0.3) hop = 0.5 * Math.sin((v / 0.3) * Math.PI)
      }
    }
    if (this.cracks !== null) {
      this.cracks.setIntensity(last ? 1 + 1.4 * Math.min(1, sinceTap / TAP_OPEN_SEC) : 1)
      this.cracks.update()
    }
    let lift = 0
    if (this.shell !== null) {
      this.shell.setGlow(last ? 1 + 1.4 * Math.min(1, sinceTap / TAP_OPEN_SEC) : 1)
      this.shell.update()
      lift = this.shell.liftCm() // the seams push the bottom piece down: keep it on the floor
    }
    this.eggTransform.setWorldPosition(this.targetPos.add(new vec3(0, hop + lift, 0)))
    this.eggTransform.setWorldRotation(this.eggYaw.multiply(quat.angleAxis(roll * MathUtils.DegToRad, vec3.forward())))
    this.setEggSquash(sxz, sy)
    if (last && sinceTap >= TAP_OPEN_SEC) {
      this.burst()
    }
  }

  private updateCrack(t: number): void {
    if (t < CRACK_STRETCH_SEC) {
      // Faster and faster shaking while the egg stretches up.
      const u = t / CRACK_STRETCH_SEC
      const shake = CRACK_SHAKE_DEG * (0.4 + 0.6 * u)
      const roll = shake * Math.sin(t * (50 + 40 * u)) * MathUtils.DegToRad
      this.eggTransform.setWorldRotation(this.eggYaw.multiply(quat.angleAxis(roll, vec3.forward())))
      const jitter = CRACK_JITTER_CM * Math.sin(t * 53)
      const right = this.eggYaw.multiplyVec3(vec3.right())
      this.eggTransform.setWorldPosition(this.targetPos.add(right.uniformScale(jitter)))
      this.setEggSquash(1 - 0.06 * u, 1 + 0.14 * u)
      return
    }
    const s = t - CRACK_STRETCH_SEC
    if (s < CRACK_SQUASH_SEC) {
      // Gather down before the burst.
      const u = s / CRACK_SQUASH_SEC
      this.eggTransform.setWorldPosition(this.targetPos)
      this.eggTransform.setWorldRotation(this.eggYaw)
      this.setEggSquash(0.94 + 0.2 * u, 1.14 - 0.3 * u)
      return
    }
    this.burst()
  }

  /**
   * The shell bursts and the dove pops out. The new egg throws its own six pieces apart, which fade
   * (DovePetEggShell); an egg without a blend shape is hidden and copies of it fly off as shell pieces.
   */
  private burst(): void {
    this.stopTapListen()
    this.clearCracks()
    const eggVisual = this.findVisual(this.egg)
    if (this.shell === null) this.shell = DovePetEggShell.from(this.egg, eggVisual)
    this.effects.setFallbackMaterial(eggVisual ? eggVisual.mainMaterial : null)
    const center = this.targetPos.add(new vec3(0, 3, 0))
    const floorY = this.landPos ? this.landPos.y : this.targetPos.y
    if (this.shell !== null) {
      const f = this.shell.frontPoint()
      this.effects.burstChips(eggVisual, this.shell.centerWorld(), f.out, floorY, 4)
    } else {
      this.effects.burstShell(eggVisual, center, floorY, SHELL_PIECES)
    }
    this.effects.burstSparkles(center, this.tintFor(this.element), this.landPos ? SPARKLES * 2 : SPARKLES)
    if (!this.landPos) this.effects.burstSplash(this.targetPos, this.targetPos.y, this.splashColorFor(this.element), 1)

    this.eggTransform.setWorldPosition(this.targetPos)
    this.eggTransform.setWorldRotation(this.eggYaw)
    this.eggTransform.setLocalScale(this.eggBaseScale)
    if (this.shell !== null) {
      this.shell.burst(this.targetPos) // hides the egg itself once its pieces have faded
    } else {
      this.egg.enabled = false
    }
    this.onBurstEvent.invoke()
    this.startPop()
  }

  // --- Dove ------------------------------------------------------------------

  private startPop(): void {
    this.egg = null
    this.eggTransform = null
    this.applyTint(this.element)
    const home = this.landPos ? this.landPos : this.targetPos
    this.doveHome = home
    this.dovePos = home
    this.doveTransform.setLocalScale(this.doveBaseScale.uniformScale(0.001))
    this.doveTransform.setWorldPosition(this.targetPos)
    this.doveTransform.setWorldRotation(quat.angleAxis(this.doveYawAngle, vec3.up()))
    this.setSmile(0)
    this.babyDove.enabled = true
    this.enterStage(Stage.Pop)
  }

  private updatePop(t: number): void {
    const u = Math.min(1, t / (this.landPos ? POP_AIR_SEC : POP_SEC))
    const s = Math.max(0.001, easeOutBack(this.landPos ? Math.min(1, u / 0.35) : u))
    // Squash-stretch while it pops: tall in the air, wide on landing.
    const stretch = 1 + 0.15 * Math.sin(u * Math.PI)
    const b = this.doveBaseScale
    this.doveTransform.setLocalScale(new vec3(b.x * s / Math.sqrt(stretch), b.y * s * stretch, b.z * s / Math.sqrt(stretch)))
    // A jump and a full happy spin that ends facing the user.
    const jump = 4 * u * (1 - u) * POP_JUMP_CM
    if (this.landPos) {
      // Born in the air: it grows in where the egg was, then jumps down in an arc to the floor.
      const air = Math.min(1, u / 0.35)
      const d = Math.max(0, (u - 0.35) / 0.65)
      const arc = 4 * d * (1 - d) * 18
      const p = vec3.lerp(this.targetPos, this.landPos, d * d)
      this.doveTransform.setWorldPosition(new vec3(p.x, p.y + arc * (air >= 1 ? 1 : 0), p.z))
    } else {
      this.doveTransform.setWorldPosition(this.targetPos.add(new vec3(0, jump, 0)))
    }
    const spin = (1 - easeOutCubic(u)) * Math.PI * 2
    this.doveTransform.setWorldRotation(quat.angleAxis(this.doveYawAngle + spin, vec3.up()))
    // The smile grows in during the second half.
    this.setSmile(u < 0.5 ? 0 : easeOutBack((u - 0.5) / 0.5))
    if (u >= 1) {
      if (this.landPos) {
        this.targetPos = this.landPos
        this.landPos = null
      }
      this.doveTransform.setLocalScale(this.doveBaseScale)
      this.doveTransform.setWorldPosition(this.targetPos)
      this.setSmile(1)
      // A small splash as it lands from the pop-out jump.
      this.effects.burstSplash(this.targetPos, this.targetPos.y, this.splashColorFor(this.element), 0.5)
      for (let i = 0; i < 3; i++) {
        this.effects.spawnHeart(this.targetPos.add(new vec3(0, 7 + i * 1.5, 0)), 1.6 - i * 0.2)
      }
      this.lastHeartTime = getTime()
      this.hopsSinceChirp = 0
      this.startMove(Move.Hop, getTime())
      if (this.proceduralIdle) {
        this.enterStage(Stage.DoveIdle)
      } else {
        this.stage = Stage.Idle
      }
      this.onHatchedEvent.invoke(this.element)
    }
  }

  private startMove(move: Move, now: number): void {
    this.move = move
    this.moveStart = now
    switch (move) {
      case Move.Hop:
        this.moveDuration = HOP_SEC
        break
      case Move.Waddle: {
        this.moveDuration = WADDLE_SEC
        this.waddleFrom = this.dovePos
        const a = Math.random() * Math.PI * 2
        const r = this.wanderRadiusCm * (0.4 + 0.6 * Math.random())
        this.waddleTo = this.doveHome.add(new vec3(Math.sin(a) * r, 0, Math.cos(a) * r))
        break
      }
      case Move.Tilt:
        this.moveDuration = TILT_SEC
        this.tiltSide = Math.random() < 0.5 ? -1 : 1
        break
      case Move.Pet:
        this.moveDuration = PET_SEC
        break
      default:
        this.moveDuration = 0.6 + Math.random() * 0.9
    }
  }

  private pickNextMove(now: number): void {
    const r = Math.random()
    const next = r < 0.35 ? Move.Hop : r < 0.6 ? Move.Waddle : r < 0.8 ? Move.Tilt : Move.Rest
    this.startMove(next, now)
  }

  /** Lively idle: hops, waddles, head tilts and rests, always turning to face the user. */
  private updateIdle(now: number, dt: number): void {
    this.updatePetting(now)
    this.updateAura(dt)
    const growLift = this.updateGrowth(now)
    if (this.feedPhase !== 0) {
      this.updateHandFeed(now, dt, growLift)
      return
    }
    if (this.leadPhase !== 0) {
      this.updateLead(now, dt, growLift)
      return
    }
    if (this.updatePerch(now, dt)) {
      return
    }
    if (this.foodTarget !== null && this.move !== Move.Pet) {
      this.updateChase(now, dt, growLift)
      return
    }
    const t = now - this.moveStart
    const u = Math.min(1, t / this.moveDuration)
    const b = this.doveBaseScale
    let lift = 0
    let roll = 0
    let pitch = 0
    let sx = 1
    let sy = 1

    switch (this.move) {
      case Move.Hop: {
        // Crouch, jump, land with a squash.
        if (u < 0.2) {
          const k = Math.sin((u / 0.2) * Math.PI)
          sx = 1 + 0.12 * k
          sy = 1 - 0.16 * k
        } else if (u < 0.8) {
          const a = (u - 0.2) / 0.6
          lift = 4 * a * (1 - a) * HOP_CM
          sx = 0.94
          sy = 1.1
          pitch = -8 * Math.sin(a * Math.PI)
        } else {
          const k = Math.sin(((u - 0.8) / 0.2) * Math.PI)
          sx = 1 + 0.1 * k
          sy = 1 - 0.14 * k
        }
        break
      }
      case Move.Waddle: {
        const e = u * u * (3 - 2 * u)
        this.dovePos = vec3.lerp(this.waddleFrom, this.waddleTo, e)
        // Side-to-side rocking with tiny steps.
        roll = 9 * Math.sin(u * Math.PI * 6)
        lift = 0.5 * Math.abs(Math.sin(u * Math.PI * 6))
        break
      }
      case Move.Tilt: {
        // Curious head tilt: lean, hold, come back.
        roll = 14 * this.tiltSide * Math.sin(u * Math.PI)
        break
      }
      case Move.Pet: {
        // Happy wiggle: squish down into the hand, a little bounce, a shake from side to side.
        const k = Math.sin(u * Math.PI)
        sx = 1 + 0.12 * k * (0.6 + 0.4 * Math.sin(u * Math.PI * 6))
        sy = 1 - 0.14 * k * (0.6 + 0.4 * Math.sin(u * Math.PI * 6))
        lift = 1.2 * Math.abs(Math.sin(u * Math.PI * 3)) * k
        roll = 12 * Math.sin(u * Math.PI * 5) * k
        pitch = -10 * k
        break
      }
      default: {
        // Breathing.
        sy = 1 + 0.03 * Math.sin(t * 3)
      }
    }

    // Always turn toward the user, smoothly.
    const viewer = this.viewerPos()
    if (viewer !== null) {
      const want = this.yawToward(this.dovePos, viewer, this.doveFrontIsPlusZ)
      this.doveYawAngle += wrapAngle(want - this.doveYawAngle) * Math.min(1, dt * TURN_SPEED)
    }

    const fwd = vec3.forward()
    const right = vec3.right()
    const rot = quat
      .angleAxis(this.doveYawAngle, vec3.up())
      .multiply(quat.angleAxis(roll * MathUtils.DegToRad, fwd))
      .multiply(quat.angleAxis(pitch * MathUtils.DegToRad, right))
    this.doveTransform.setWorldRotation(rot)
    this.doveTransform.setWorldPosition(this.dovePos.add(new vec3(0, lift + growLift, 0)))
    this.doveTransform.setLocalScale(new vec3(b.x * sx, b.y * sy, b.z * sx))
    // Big smile on every hop.
    this.setSmile(this.move === Move.Hop ? 1 + 0.25 * Math.sin(u * Math.PI)
      : this.move === Move.Pet ? 1 + 0.4 * Math.sin(u * Math.PI) : 1)

    // Hearts while the user is close.
    if (viewer !== null && this.heartsNearCm > 0 && viewer.distance(this.dovePos) < this.heartsNearCm &&
        now - this.lastHeartTime > HEART_EVERY_SEC) {
      this.lastHeartTime = now
      this.effects.spawnHeart(this.dovePos.add(new vec3(0, 8, 0)), 1.3)
    }

    if (u >= 1) {
      if (this.move === Move.Hop) {
        this.hopsSinceChirp++
        if (this.hopsSinceChirp >= 2 || Math.random() < 0.4) {
          this.hopsSinceChirp = 0
          this.onChirpEvent.invoke()
        }
      }
      this.pickNextMove(now)
    }
  }

  // --- Petting ---------------------------------------------------------------

  /** Is a tracked hand (fingertips or palm) touching the dove's body? */
  private handTouchesDove(): boolean {
    let hands: HandInputData
    try {
      hands = HandInputData.getInstance()
    } catch (e) {
      return false
    }
    if (!hands) return false
    const center = this.dovePos.add(new vec3(0, DOVE_CENTER_CM, 0))
    const types: ("left" | "right")[] = ["left", "right"]
    for (let i = 0; i < types.length; i++) {
      if (this.perch !== Perch.None && types[i] === this.perchHand) continue
      const hand = hands.getHand(types[i])
      if (!hand || !hand.isTracked()) continue
      const points: (vec3 | null)[] = [
        hand.indexTip ? hand.indexTip.position : null,
        hand.middleTip ? hand.middleTip.position : null,
        hand.thumbTip ? hand.thumbTip.position : null,
        hand.getPalmCenter()
      ]
      for (let k = 0; k < points.length; k++) {
        const pt = points[k]
        if (pt && pt.distance(center) < this.petRadiusCm) return true
      }
    }
    return false
  }

  /** A new touch starts a happy reaction; a hand that stays keeps hearts coming. */
  private updatePetting(now: number): void {
    const touching = this.handTouchesDove()
    if (touching && !this.touching && now - this.lastPetTime > PET_SEC * 0.6) {
      this.lastPetTime = now
      this.lastPetHeartTime = now
      this.startMove(Move.Pet, now)
      const top = this.dovePos.add(new vec3(0, 9, 0))
      for (let i = 0; i < 3; i++) {
        this.effects.spawnHeart(top.add(new vec3(0, i * 1.5, 0)), 1.5 - i * 0.2)
      }
      this.effects.burstSparkles(this.dovePos.add(new vec3(0, DOVE_CENTER_CM, 0)), this.splashColorFor(this.element), 8)
      print("[DovePetHatchController] Petted")
      this.onPettedEvent.invoke()
      // Touched with the back of the hand up: tell the user to turn the palm over.
      if (this.perch === Perch.None && this.findPalmUp(PALM_UP_ON, false) === null &&
          now - this.lastAskPalmUp > ASK_PALM_UP_EVERY_SEC) {
        this.lastAskPalmUp = now
        this.onAskPalmUpEvent.invoke()
      }
    } else if (touching && now - this.lastPetHeartTime > PET_HEART_EVERY_SEC) {
      this.lastPetHeartTime = now
      this.effects.spawnHeart(this.dovePos.add(new vec3(0, 9, 0)), 1.3)
      if (this.move !== Move.Pet) this.startMove(Move.Pet, now)
    }
    this.touching = touching
  }

  // --- Perching on the palm ------------------------------------------------------

  /**
   * The palm of a tracked hand, if it faces up at least `minUp` (normal . world up).
   * The palm normal comes from the wrist and the index and pinky knuckles; it points out of
   * the palm, so it is up for a palm held flat and face up. With `onlyPerchHand`, only the
   * hand the dove stands on is checked.
   */
  private findPalmUp(minUp: number, onlyPerchHand: boolean): Palm | null {
    let hands: HandInputData
    try {
      hands = HandInputData.getInstance()
    } catch (e) {
      return null
    }
    if (!hands) return null
    const types: ("left" | "right")[] = onlyPerchHand ? [this.perchHand] : ["right", "left"]
    for (let i = 0; i < types.length; i++) {
      const hand = hands.getHand(types[i])
      if (!hand || !hand.isTracked() || !hand.wrist || !hand.indexKnuckle || !hand.pinkyKnuckle) continue
      const wrist = hand.wrist.position
      const toIndex = hand.indexKnuckle.position.sub(wrist)
      const toPinky = hand.pinkyKnuckle.position.sub(wrist)
      let normal = types[i] === "right" ? toIndex.cross(toPinky) : toPinky.cross(toIndex)
      if (normal.length < 1e-4) continue
      normal = normal.normalize()
      if (normal.dot(vec3.up()) < minUp) continue
      const center = hand.getPalmCenter()
      if (!center) continue
      return { hand: types[i], center, normal }
    }
    return null
  }

  /** Feet position on the palm: a little out of the palm along its normal. */
  private palmFeet(): vec3 {
    return this.palmPos.add(this.palmNormal.uniformScale(1.0))
  }

  /**
   * Hopping onto an upturned palm, strolling on it and hopping back down.
   * Returns true while the perch drives the dove (the normal idle then waits).
   */
  private updatePerch(now: number, dt: number): boolean {
    if (this.perch === Perch.None) {
      // Only the right hand: the left palm turned up opens the hand menu (Photo, Museum).
      this.perchHand = "right"
      const palm = this.findPalmUp(PALM_UP_ON, true)
      if (this.perchBlocked) {
        // Wait until the feeding hand is lowered or turned over before perching again.
        if (palm === null) this.perchBlocked = false
        return false
      }
      if (palm === null) return false
      const flat = new vec3(palm.center.x - this.dovePos.x, 0, palm.center.z - this.dovePos.z)
      if (flat.length > this.palmReachCm || palm.center.y < this.dovePos.y - 2) return false
      this.perch = Perch.HopOn
      this.perchHand = palm.hand
      this.perchStart = now
      this.perchFrom = this.dovePos
      this.palmPos = palm.center
      this.palmNormal = palm.normal
      this.palmLostTime = 0
      this.onChirpEvent.invoke()
      print("[DovePetHatchController] Hopping onto the " + palm.hand + " palm")
    }

    // Follow the palm smoothly; notice when it turns over or goes away.
    const palm = this.findPalmUp(this.perch === Perch.HopOff ? -2 : PALM_UP_OFF, true)
    if (palm !== null) {
      const k = 1 - Math.exp(-dt * 18)
      this.palmPos = vec3.lerp(this.palmPos, palm.center, k)
      this.palmNormal = vec3.lerp(this.palmNormal, palm.normal, k).normalize()
      this.palmLostTime = 0
    } else {
      this.palmLostTime += dt
    }
    if ((this.perch === Perch.HopOn || this.perch === Perch.OnHand) && palm === null && this.palmLostTime > PALM_LOST_SEC) {
      this.startHopOff(now)
    }

    const t = now - this.perchStart
    const b = this.doveBaseScale
    let feet = this.dovePos
    let up = vec3.up()
    let roll = 0
    let sx = 1
    let sy = 1

    if (this.perch === Perch.HopOn || this.perch === Perch.HopOff) {
      const dur = this.perch === Perch.HopOn ? PERCH_HOP_ON_SEC : PERCH_HOP_OFF_SEC
      const u = Math.min(1, t / dur)
      const e = u * u * (3 - 2 * u)
      const to = this.perch === Perch.HopOn ? this.palmFeet() : this.doveHome
      const arc = 4 * u * (1 - u) * (6 + Math.max(0, to.y - this.perchFrom.y) * 0.3)
      feet = vec3.lerp(this.perchFrom, to, e).add(new vec3(0, arc, 0))
      sy = 1 + 0.12 * Math.sin(u * Math.PI)
      sx = 1 - 0.06 * Math.sin(u * Math.PI)
      if (u >= 1) {
        if (this.perch === Perch.HopOn) {
          this.perch = Perch.OnHand
          this.walkFrom = vec3.zero()
          this.walkTo = vec3.zero()
          this.walkStart = now
          this.walkDuration = 0.8
          for (let i = 0; i < 3; i++) {
            this.effects.spawnHeart(this.palmFeet().add(new vec3(0, 9 + i * 1.5, 0)), 1.5 - i * 0.2)
          }
          this.onPerchChangedEvent.invoke(true)
        } else {
          this.perch = Perch.None
          this.dovePos = this.doveHome
          this.startMove(Move.Hop, now)
          this.onPerchChangedEvent.invoke(false)
          print("[DovePetHatchController] Hopped back down")
        }
      }
    } else {
      // On the palm: stroll to a nearby spot now and then, rocking as it walks.
      let wu = Math.min(1, (now - this.walkStart) / this.walkDuration)
      if (wu >= 1) {
        this.walkFrom = this.walkTo
        const a = Math.random() * Math.PI * 2
        const r = Math.random() < 0.35 ? 0 : PALM_WALK_CM * (0.4 + 0.6 * Math.random())
        this.walkTo = new vec3(Math.sin(a) * r, 0, Math.cos(a) * r)
        this.walkStart = now
        this.walkDuration = this.walkFrom.distance(this.walkTo) < 0.3 ? 0.8 + Math.random() : 0.9 + Math.random() * 0.5
        wu = 0
        if (Math.random() < 0.25) this.onChirpEvent.invoke()
      }
      const walking = this.walkFrom.distance(this.walkTo) >= 0.3
      const e = wu * wu * (3 - 2 * wu)
      const local = vec3.lerp(this.walkFrom, this.walkTo, e)
      // Lay the stroll offset in the palm's plane.
      const tilt = quat.rotationFromTo(vec3.up(), this.palmNormal)
      feet = this.palmFeet().add(tilt.multiplyVec3(local))
      up = this.palmNormal
      if (walking) {
        roll = 9 * Math.sin(wu * Math.PI * 6)
        feet = feet.add(up.uniformScale(0.4 * Math.abs(Math.sin(wu * Math.PI * 6))))
      } else {
        sy = 1 + 0.03 * Math.sin(now * 3)
      }
      if (now - this.lastHeartTime > HEART_EVERY_SEC) {
        this.lastHeartTime = now
        this.effects.spawnHeart(feet.add(new vec3(0, 9, 0)), 1.3)
      }
    }

    this.dovePos = feet
    const viewer = this.viewerPos()
    if (viewer !== null) {
      const want = this.yawToward(feet, viewer, this.doveFrontIsPlusZ)
      this.doveYawAngle += wrapAngle(want - this.doveYawAngle) * Math.min(1, dt * TURN_SPEED)
    }
    const rot = quat
      .rotationFromTo(vec3.up(), up)
      .multiply(quat.angleAxis(this.doveYawAngle, vec3.up()))
      .multiply(quat.angleAxis(roll * MathUtils.DegToRad, vec3.forward()))
    this.doveTransform.setWorldRotation(rot)
    this.doveTransform.setWorldPosition(feet)
    this.doveTransform.setLocalScale(new vec3(b.x * sx, b.y * sy, b.z * sx))
    this.setSmile(this.perch === Perch.OnHand ? 1.15 : 1)
    return true
  }

  private startHopOff(now: number): void {
    this.perch = Perch.HopOff
    this.perchStart = now
    this.perchFrom = this.dovePos
  }

  // --- Element aura ------------------------------------------------------------

  private updateAura(dt: number): void {
    if (!this.elementAura) return
    // Flames flicker densely; bubbles and leaves come more gently.
    const every = this.element === "fire" ? 0.045 : this.element === "water" ? 0.14 : 0.2
    this.auraTimer += dt
    while (this.auraTimer >= every) {
      this.auraTimer -= every
      this.effects.spawnAura(this.element, this.dovePos)
    }
  }

  // --- Pigeon ----------------------------------------------------------------

  /** Spawns the animated pigeon inside babyDove and hides the old mesh. */
  private spawnPigeon(): void {
    if (isNull(this.pigeonPrefab)) return
    try {
      const n = this.babyDove.getChildrenCount()
      for (let i = 0; i < n; i++) this.babyDove.getChild(i).enabled = false
      // A holder takes size and turn; the pigeon's own root is scaled by its growth script.
      const holder = global.scene.createSceneObject("PigeonHolder")
      holder.setParent(this.babyDove)
      const ht = holder.getTransform()
      ht.setLocalPosition(vec3.zero())
      ht.setLocalRotation(quat.angleAxis(this.pigeonYawDeg * MathUtils.DegToRad, vec3.up()))
      ht.setLocalScale(vec3.one().uniformScale(this.pigeonScale))
      const inst = this.pigeonPrefab.instantiate(holder)
      inst.getTransform().setLocalPosition(vec3.zero())
      inst.getTransform().setLocalRotation(quat.quatIdentity())
      this.pigeon = inst
      // The message scroll, hidden until it eats its first picture (it is a carrier pigeon now).
      this.neckScroll = addNeckScroll(inst)
      // Poke the chick (later the dove): it squashes. Pull it: it stretches, bursts, grows back.
      this.squish = new SquishThing(holder, 9, inst, null)
      this.squish.radiusFn = () => 9 * (this.doveBaseScale.x / Math.max(0.0001, this.doveOrigScale.x))
      this.pigeonAnim = this.findComponentBelow(inst, "Component.AnimationPlayer") as AnimationPlayer
      this.applyPigeonMaterial(inst)
      const scripts = inst.getComponents("Component.ScriptComponent") as any[]
      for (const sc of scripts) {
        if (sc && typeof sc.setGrowth === "function") this.pigeonGrowth = sc
      }
      this.setPigeonGrowth(0)
      this.playPigeon("Idle")
      print("[DovePetHatchController] Using the animated pigeon" +
        (this.pigeonAnim ? "" : " (no AnimationPlayer found)") + (this.pigeonGrowth ? "" : " (no PigeonGrowth found)"))
    } catch (e) {
      print("[DovePetHatchController] Could not spawn the pigeon: " + e)
      this.pigeon = null
    }
  }

  private findComponentBelow(obj: SceneObject, type: string): Component | null {
    const own = obj.getComponent(type as any) as Component
    if (own) return own
    const n = obj.getChildrenCount()
    for (let i = 0; i < n; i++) {
      const found = this.findComponentBelow(obj.getChild(i), type)
      if (found) return found
    }
    return null
  }

  /** Swaps in a material that shows on the glasses, with the pigeon's texture. */
  private applyPigeonMaterial(inst: SceneObject): void {
    if (isNull(this.pigeonMaterial)) return
    const rmv = this.findComponentBelow(inst, "Component.RenderMeshVisual") as RenderMeshVisual
    if (!rmv) return
    const mat = this.pigeonMaterial.clone()
    const pass = mat.mainPass as any
    if (!isNull(this.pigeonTexture)) {
      // glTF materials call it baseColorTexture, Lens Studio's own ones baseTex.
      try { pass.baseColorTexture = this.pigeonTexture } catch (e) { /* not a glTF material */ }
      try { pass.baseTex = this.pigeonTexture } catch (e) { /* not a Lens Studio material */ }
      // The borrowed material's metal/roughness map belongs to another model: keep the pigeon matte.
      try { pass.metallicFactor = 0 } catch (e) { /* no such slot */ }
      try { pass.roughnessFactor = 0.85 } catch (e) { /* no such slot */ }
    }
    this.pigeonMat = mat
    rmv.mainMaterial = mat
    this.tintPigeon(0)
  }

  /** Chick tint at 0, the texture's own colours at 1. */
  private tintPigeon(g: number): void {
    if (this.pigeonMat === null) return
    const k = Math.min(1, g / 0.6)
    const c = this.chickTint
    const tint = new vec4(c.x + (1 - c.x) * k, c.y + (1 - c.y) * k, c.z + (1 - c.z) * k, 1)
    const pass = this.pigeonMat.mainPass as any
    try {
      if (pass.baseColorFactor !== undefined) pass.baseColorFactor = tint
      else pass.baseColor = tint
    } catch (e) {
      // No tint slot: keep the texture as it is.
    }
  }

  private currentGrowth(): number {
    return this.pigeonGrowth ? Number(this.pigeonGrowth.growth) || 0 : 0
  }

  private setPigeonGrowth(g: number): void {
    const v = Math.max(0, Math.min(1, g))
    if (this.pigeonGrowth) this.pigeonGrowth.setGrowth(v)
    this.tintPigeon(v)
  }

  /** Plays one of the pigeon's clips (Idle, Walk, Hop, Flap), looping, and stops the others. */
  private playPigeon(name: string): void {
    const player = this.pigeonAnim
    if (!player || this.pigeonClip === name) return
    let target = ""
    const clips = player.clips
    for (let i = 0; i < clips.length; i++) {
      if (clips[i].name.endsWith("_" + name) || clips[i].name.endsWith("|" + name) || clips[i].name === name) {
        target = clips[i].name
      }
    }
    if (target === "") return
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i].name
      if (c !== target) {
        player.stopClip(c)
        player.setClipEnabled(c, false)
      }
    }
    player.setClipEnabled(target, true)
    player.playClip(target)
    this.pigeonClip = name
  }

  /** Picks the clip from what the dove is doing this frame. */
  private updatePigeonAnim(): void {
    if (this.pigeon === null || !this.wired || !this.babyDove.enabled) return
    const dt = Math.max(1e-3, getDeltaTime())
    const d = this.dovePos.sub(this.lastAnimPos)
    this.lastAnimPos = this.dovePos
    const flat = Math.sqrt(d.x * d.x + d.z * d.z) / dt
    const up = Math.abs(d.y) / dt
    let clip = "Idle"
    if (this.feedPhase === 1 || this.feedPhase === 3 || this.leadPhase !== 0 || this.perch === Perch.HopOn || this.perch === Perch.HopOff ||
        this.stage === Stage.Pop) {
      clip = "Flap"
    } else if (up > 40 && flat < 20) {
      clip = "Hop"
    } else if (flat > 60) {
      clip = "Hop"
    } else if (flat > 6) {
      clip = "Walk"
    }
    this.playPigeon(clip)
  }

  // --- Face ------------------------------------------------------------------

  private buildFace(): void {
    const meshVisual = this.findVisual(this.babyDove)
    if (!meshVisual) {
      print("[DovePetHatchController] No dove mesh found - smile skipped.")
      return
    }
    const fallback = isNull(this.doveMaterial) ? meshVisual.mainMaterial : this.doveMaterial
    this.effects.setFallbackMaterial(fallback)
    this.smileObject = this.effects.buildFace(
      meshVisual.getSceneObject(), this.smileOffset, this.smileWidth, this.blush, this.blushOffset, this.blushSize
    )
    this.smileBaseScale = this.smileObject.getTransform().getLocalScale()
  }

  /** 0 = no smile, 1 = normal smile, above 1 = a wider, happier smile. */
  private setSmile(k: number): void {
    if (isNull(this.smileObject)) {
      return
    }
    const s = this.smileBaseScale
    const w = Math.max(0.001, k)
    this.smileObject.getTransform().setLocalScale(new vec3(s.x * w, s.y * Math.max(0.001, Math.min(k, 1)), s.z))
  }

  // --- Tint ------------------------------------------------------------------

  /** First RenderMeshVisual on obj or below it. */
  private findVisual(obj: SceneObject): RenderMeshVisual | null {
    if (isNull(obj)) {
      return null
    }
    const own = obj.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (own && !isNull(own.mesh)) {
      return own
    }
    const n = obj.getChildrenCount()
    for (let i = 0; i < n; i++) {
      const found = this.findVisual(obj.getChild(i))
      if (found) {
        return found
      }
    }
    return null
  }

  private collectVisuals(obj: SceneObject): void {
    const comps = obj.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (let i = 0; i < comps.length; i++) {
      this.doveVisuals.push(comps[i])
    }
    const n = obj.getChildrenCount()
    for (let i = 0; i < n; i++) {
      this.collectVisuals(obj.getChild(i))
    }
  }

  private prepareMaterial(): void {
    if (this.materialPrepared) {
      return
    }
    this.materialPrepared = true
    try {
      let source: Material = this.doveMaterial
      if (isNull(source)) {
        for (let i = 0; i < this.doveVisuals.length; i++) {
          const v = this.doveVisuals[i]
          if (!isNull(v) && !isNull(v.mainMaterial)) {
            source = v.mainMaterial
            break
          }
        }
      }
      if (isNull(source)) {
        print("[DovePetHatchController] No dove material found - tint disabled.")
        return
      }
      this.doveMat = source.clone()
      for (let i = 0; i < this.doveVisuals.length; i++) {
        const v = this.doveVisuals[i]
        if (!isNull(v)) {
          v.mainMaterial = this.doveMat
        }
      }
    } catch (e) {
      print("[DovePetHatchController] Could not prepare dove material: " + e)
      this.doveMat = null
    }
  }

  private tintFor(element: EggElement): vec4 {
    switch (element) {
      case "fire":
        return this.fireTint
      case "water":
        return this.waterTint
      default:
        return this.grassTint
    }
  }

  /** Strong colour for the hatch splash (the tints above are pale on purpose, for the dove). */
  private splashColorFor(element: EggElement): vec4 {
    switch (element) {
      // A little over 1 so the drops stay bright under soft room lighting.
      case "fire":
        return new vec4(1.3, 0.55, 0.18, 1)
      case "water":
        return new vec4(0.35, 0.85, 1.3, 1)
      default:
        return new vec4(0.45, 1.1, 0.38, 1)
    }
  }

  private applyTint(element: EggElement): void {
    if (this.pigeon !== null) return
    this.prepareMaterial()
    if (isNull(this.doveMat)) {
      return
    }
    try {
      // Materials imported from glTF (BabyDove.glb) colour with baseColorFactor; others use baseColor.
      const pass = this.doveMat.mainPass as any
      const tint = this.tintFor(element)
      if (pass.baseColorFactor !== undefined) {
        pass.baseColorFactor = tint
      } else {
        pass.baseColor = tint
      }
    } catch (e) {
      if (!this.tintWarned) {
        this.tintWarned = true
        print("[DovePetHatchController] Dove material has no baseColor - tint skipped: " + e)
      }
    }
  }
}

function easeOutCubic(x: number): number {
  const p = 1 - x
  return 1 - p * p * p
}

/** Wraps an angle difference into -PI..PI so the dove turns the short way round. */
function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}
