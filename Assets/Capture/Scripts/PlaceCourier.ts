// PlaceCourier.ts
// Act 4 of the storyboard (steps 13-17): the carrier dove brings a place.
//
//   13  A while after the chick starts following (GameBus.chickFollowing), a large sky dove
//       flies in from far away and hovers in front of the wearer.
//   14  It carries a small picture: "Take the message". Pinch or touch the picture.
//   15  The picture grows into a large view of the place, with its name and one line of text.
//   16  It stays while the voice plays (or viewSeconds), then "Go there, and show it to your chick."
//   17  It folds back into a small card that stays by the wearer's lower right; the dove flies off.
//
// The card is a copy of CaptureFlow's photo card (same frame and look), with the place picture.
// Owns: the carrier dove's flight and the place card. Talks to other areas only through GameBus.
// Must NOT: find other areas' objects by name.
//
// Clean flow (branch clean-flow): the walk imitates Brussels in the room. When the floor opens, four
// spots are planned, one per place splat (WALK_PLACES), each a wall-free walk from the last. The dove
// leads to each in turn; there the place appears, the wearer takes a picture, the dove eats it and
// grows, then Continue or Home.
// The add-ons along the way (bread table, Magritte spheres, the apple in the way, the weird
// reality and its apple ending) were taken out of this branch; they live on integrated-scene.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { GameBus } from "../../Core/Scripts/GameBus"
import { Head } from "../../Core/Scripts/Head"
import { Pigeon, Pigeons } from "../../Core/Scripts/Pigeons"
import { Prompts } from "../../Core/Scripts/Prompts"
import { Sounds } from "../../Core/Scripts/Sounds"
import { Floor } from "../../Core/Scripts/Floor"
import { PhotoCta } from "./PhotoCta"
import { StoryVoice } from "../../World/StoryVoice"
import { WalkCloudArrow } from "./WalkCloudArrow"

const ARRIVE_SEC = 4.5
const LEAVE_SEC = 3.5
const GROW_SEC = 0.8
const FOLD_SEC = 0.8
// Act 5: the place is a spot of light on the floor this far ahead; reach it and take a picture.
// The light goes on open floor: rays look for walls ahead and to the sides (Specs world mesh),
// and the light lands where there is most room, 1 to 2 m away and 60 cm before any wall.
const PLACE_MAX_CM = 500 // about 9 steps
const PLACE_MIN_CM = 350
const WALL_GAP_CM = 60
const PROBE_CM = 520
// Ahead first, then the sides, then behind: in a small room the way on may be behind the wearer.
const PROBE_DEG = [0, -25, 25, -50, 50, -90, 90, -135, 135, 180]
const PLACE_NEAREST_CM = 200 // a small room: never closer than about 4 steps, never beyond a wall
// No wall seen at all (no world mesh yet, or the rays found nothing): stay this close to the wearer.
const PLACE_BLIND_CM = 120
const PROBE_EVERY_SEC = 0.5
const PLACE_REACHED_CM = 70
const BEAM_HEIGHT_CM = 140
// The walk imitates Brussels inside the room: one spot per place splat (Memories' PlaceStories),
// all four planned as soon as the floor opens. Each leg is a straight walk from the spot before,
// checked against the room scan so it never runs into a wall. At a spot its place appears.
const WALK_PLACES = [
  { key: "Greenwich", title: "Le Greenwich" },
  { key: "La Fleur", title: "La Fleur en Papier Doré" },
  // Magritte Museum left out for now (Justin, 11 Dec): its splat stays in PlaceStories.
  { key: "Pigeon Soldier", title: "Pigeon Soldier" },
]
const LEG_MIN_CM = 350 // about 7 steps
const LEG_MAX_CM = 500 // about 9 steps
const SPOT_SPACING_CM = 250 // the spots stay this far from each other
const HOLE_CLEAR_CM = 170 // and this far from the middle of the sky hole
const PLAN_DIRS = 12
const PLAN_WAIT_SEC = 0.6 // the rays' answers come a frame or more later
const PLAN_AFTER_OPEN_SEC = 2 // let the room scan settle a moment after the floor opens
const PLACE_STORY_SEC = 27 // the place's view stays up this long: its story starts after 5 s and runs about 20 s
const FIRST_EXPLAIN_SEC = 27 // lines 12, 13 and 14 with breaths, before the first place's story
const STEP_CM = 55 // one slow indoor walking step, for the "steps left" count
const ARROW_SIZE_CM = 18
const WALK_OFF_CM = 60 // walking this far from where the picture was taken ends the place view

enum Stage {
  Waiting,
  Arriving,
  Hovering,
  Viewing,
  Kept,
  Walking, // to the spot of light
  Arrived, // waiting for a picture there
  Choosing, // dove leads: looking for room for the next place
  Deciding, // the dove ate the picture: Continue or Home?
  Homing, // the dove leads back to where the floor broke
  Done // the walk is over (the last stop's photo was taken)
}
const CHOOSE_SEC = 1.6 // rays look for room this long before the place is chosen

@component
export class PlaceCourier extends BaseScriptComponent {
  @input
  @hint("CaptureFlow's photo card root: it is copied for the place card")
  cardTemplate: SceneObject

  @input
  @hint("Name of the mesh inside the card that shows the picture")
  photoFaceName: string = "CardPhotoFace"

  @input
  @hint("The picture of the place")
  placePicture: Texture

  @input
  placeName: string = "Magritte Museum"

  @input
  placeLine: string = "Place Royale, Brussels: the world's largest collection of Magritte's work."

  @input
  @hint("The places the doves bring, in order (names as in Memories' PlaceStories). Empty: placeName only.")
  placeOrder: string[] = ["Greenwich", "La Fleur", "Magritte Museum", "Pigeon Soldier"]

  @input
  @hint("Full name shown for each place, in the same order")
  placeTitles: string[] = ["Le Greenwich", "La Fleur en Papier Doré", "Magritte Museum", "Pigeon Soldier"]

  @input
  @hint("One line shown under each place's name, in the same order")
  placeLines: string[] = [
    "Rue des Chartreux: the chess café where Magritte played.",
    "Rue des Alexiens: the surrealists' living room since 1944.",
    "Place Royale: the world's largest collection of Magritte's work.",
    "Square des Blindés: a monument to the pigeons of the First World War."
  ]

  @input
  @allowUndefined
  @hint("The voice that tells the story of the place (optional)")
  voice: AudioTrackAsset

  @input
  @hint("Seconds after the chick starts following before the dove arrives")
  delaySeconds: number = 25

  @input
  @hint("Seconds the open view stays when there is no voice")
  viewSeconds: number = 15

  @input
  @hint("Length (cm) of the carrier dove")
  doveLengthCm: number = 40

  @input
  @hint("Plain white material for the spot of light (cloned, made to glow)")
  @allowUndefined
  markerMaterial: Material

  @input
  @hint("On: no carrier dove; the pet dove leads the wearer to each place (GameBus.doveLead)")
  doveLeads: boolean = true

  @input
  @hint("Dove leads: seconds after a photo at a place before it leads to the next one")
  leadDelaySeconds: number = 12

  @input
  @hint("Farthest a place may be, cm: close to the wearer, so it is never in or past a wall.")
  maxPlaceCm: number = 150

  @input
  @hint("Every place stays within this distance of where the floor broke, cm (keeps the walk inside the room)")
  roomRadiusCm: number = 250

  @input
  @hint("Seconds at a place before the dove leads on even if nothing was touched")
  moveOnAnyway: number = 45

  @input
  @hint("Test only: start leading this many seconds after start without the chick (0 = off)")
  testLeadAfter: number = 0

  @input
  @allowUndefined
  @hint("A round button to copy for Continue / Home (CaptureFlow's capture button)")
  buttonTemplate: SceneObject

  @input
  @allowUndefined
  @hint("A Text to copy for the button labels")
  labelTemplate: Text

  @input
  @hint("Test only: seconds after reaching a stop before a fake 'picture eaten', then Continue (Home at the last). 0 = off.")
  testPhotoAfter: number = 0

  @input
  debug: boolean = true

  private stage = Stage.Waiting
  private stageStart = 0
  private armedAt = -1
  private dove: SceneObject | null = null
  private pigeon: Pigeon | null = null
  private card: SceneObject | null = null
  private cardScale = vec3.one()
  private from = vec3.zero()
  private hover = vec3.zero()
  private leaveFrom = vec3.zero()
  private leaveTo = vec3.zero()
  private leaving = false
  private viewFor = 0
  private audio: AudioComponent | null = null
  private marker: SceneObject | null = null
  private placeSpot = vec3.zero()
  private holeCenter: vec3 | null = null
  private arrivedAt = -1
  // The walk: four photo stops, one per place (WALK_PLACES).
  private static readonly STOPS = ["photo", "photo", "photo"] // one per place in WALK_PLACES
  private arrow: WalkCloudArrow | null = null
  private takenAt: vec3 | null = null
  private placeFaded = false
  private stepsShown = -1
  private planned: vec3[] = []
  private planState = 0 // 0 waiting for the floor to open, 1 planning a leg, 2 done
  private planFrom = vec3.zero()
  private planHeading = new vec3(0, 0, -1)
  private planFree: number[] = []
  private planAnswered: boolean[] = []
  private planAskedAt = 0
  private floorOpenedAt = -1
  private stopKind(): string {
    return PlaceCourier.STOPS[Math.min(this.visits, PlaceCourier.STOPS.length - 1)]
  }
  private hitSession: HitTestSession | null = null
  private hitTried = false
  private free: number[] = PROBE_DEG.map(() => PROBE_CM)
  // The rays' answers come a frame or more later: walls found are kept until a place is chosen
  // (resetting every probe threw them away just before the choice, so every way read 'no wall').
  private freshProbes = true
  private probeFwd = new vec3(0, 0, -1)
  private probeEye = vec3.zero()
  private lastProbe = -10
  private walkHint = ""
  private visits = 0
  private deliveries = 0
  private placeShown = false
  private doveWaiting = false

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    GameBus.floorOpened.add((a) => {
      if (a && a.position) this.holeCenter = a.position
      if (this.floorOpenedAt < 0) this.floorOpenedAt = getTime()
    })
  }

  /** Starts the delivery now (demo and test hook). */
  bringNow(): void {
    if (this.stage !== Stage.Waiting) return
    this.armedAt = getTime() - this.delaySeconds
  }

  private onStart() {
    if (!this.cardTemplate) {
      print("[PlaceCourier] ERROR cardTemplate must be set")
      return
    }
    if (this.testLeadAfter > 0) this.armedAt = getTime() + this.testLeadAfter - 2
    // The title, for 3 seconds as the Lens starts (Docs/TEXT_HINTS.md).
    Prompts.flash("Le Pigeon Voyageur", "For the birds that carried our messages home.", 3)
    Sounds.play("title_chime")
    const arrow = new WalkCloudArrow()
    if (arrow.build(this.getSceneObject(), ARROW_SIZE_CM)) this.arrow = arrow
    else this.log("no cloud arrow: the prompt alone guides the walk")
    const onFollow = () => {
      if (this.armedAt < 0) this.armedAt = getTime()
    }
    GameBus.chickFollowing.add(onFollow)
    GameBus.doveWaiting.add((w) => {
      this.doveWaiting = w
      if (this.stage === Stage.Walking) this.walkHint = "" // refresh the prompt
    })
    GameBus.onCourierDeparted.add(() => this.photoAtPlace())
    GameBus.endNow.add(() => this.endNow())
    this.createEvent("OnDestroyEvent").bind(() => GameBus.chickFollowing.remove(onFollow))
    this.log("ready, the dove comes " + this.delaySeconds + " s after the chick starts following")
  }

  private onUpdate() {
    const now = getTime()
    const cam = Head.object()
    if (!cam) return
    const head = cam.getTransform()
    this.updatePlan(now, head)
    if (this.stage === Stage.Waiting) {
      if (this.doveLeads) {
        const wait = this.visits > 0 ? this.leadDelaySeconds : 2
        // It waits until nobody is talking (the intro and the chick's lines finish first).
        const quiet = !StoryVoice.busy() && !(StoryVoice.otherSpeaking && StoryVoice.otherSpeaking())
        if (quiet && this.armedAt >= 0 && now - this.armedAt >= wait) {
          // A sky bird flies in with the next place's picture; taking it opens the place and its
          // story; then the cloud arrow guides the walk there (Kept -> showPlace).
          this.arrive(head, now)
          if (this.visits === 0) {
            // The old pigeon tells the keeper the job (storyboard steps 11 to 14).
            Prompts.show("Look up, keeper", "The old pigeon flies to you. Listen.")
            StoryVoice.say(11)
          }
        }
      } else if (this.armedAt >= 0 && now - this.armedAt >= this.delaySeconds) this.arrive(head, now)
    } else if (this.stage === Stage.Choosing) {
      if (now - this.lastProbe > PROBE_EVERY_SEC) this.probe(head, now)
      if (now - this.stageStart > CHOOSE_SEC) this.showPlace(head, now)
    } else if (this.stage === Stage.Arriving) this.updateArriving(head, now)
    else if (this.stage === Stage.Hovering) this.updateHovering(head, now)
    else if (this.stage === Stage.Viewing) this.updateViewing(head, now)
    else if (this.card) this.updateKept(head, now)
    if (this.stage === Stage.Kept && now - this.lastProbe > PROBE_EVERY_SEC) this.probe(head, now)
    if (this.stage === Stage.Kept && now - this.stageStart > FOLD_SEC + 1.5) this.showPlace(head, now)
    else if (this.stage === Stage.Walking) this.updateWalking(head, now)
    else if (this.stage === Stage.Arrived && this.doveLeads) this.updateAtStop(now)
    else if (this.stage === Stage.Deciding) this.updateDeciding(now)
    if (this.testPhotoAfter > 0 && this.stage === Stage.Arrived && now - this.arrivedAt > this.testPhotoAfter) this.decide(now, true)
    if (this.testPhotoAfter > 0 && this.stage === Stage.Deciding && this.choiceShown && now - this.decideAt > 2 + this.testPhotoAfter) this.choose(this.isLastStop() ? "home" : "continue")
    else if (this.stage === Stage.Homing) this.updateHoming(head, now)
    if (this.marker && this.marker.enabled) this.pulseMarker(now)
    if (this.leaving) this.updateLeaving(now)
    if (this.arrow) this.arrow.update(head, this.stage === Stage.Walking ? this.placeSpot : null)
    // The wearer walks off while the place is still showing: it fades away now.
    if (!this.placeFaded && this.takenAt && (this.stage === Stage.Viewing || this.stage === Stage.Kept)) {
      const e = head.getWorldPosition()
      if (new vec3(e.x - this.takenAt.x, 0, e.z - this.takenAt.z).length > WALK_OFF_CM) {
        this.placeFaded = true
        GameBus.placeDone.invoke()
      }
    }
  }

  // ---- 13: the dove flies in ----

  private arrive(head: Transform, now: number) {
    this.build()
    if (!this.dove || !this.card) return
    const f = this.flatForward(head)
    const right = f.cross(vec3.up()).normalize()
    const eye = head.getWorldPosition()
    this.from = eye.add(f.uniformScale(700)).add(vec3.up().uniformScale(150)).add(right.uniformScale(-200))
    this.hover = this.hoverSpot(head)
    this.dove.enabled = true
    this.card.enabled = true
    if (this.pigeon) this.pigeon.play("Flap")
    Sounds.play("dove_arrive", this.from)
    // Point the wearer at the sky bird while it flies in (an arrow when it is out of view).
    Prompts.focusOn(() => (this.dove ? this.dove.getTransform().getWorldPosition() : null))
    Prompts.show("Look up!", "A sky bird flies to you with the next place.")
    this.setStage(Stage.Arriving, now)
    this.log("dove on its way")
  }

  private updateArriving(head: Transform, now: number) {
    const t = Math.min(1, (now - this.stageStart) / ARRIVE_SEC)
    const e = 1 - Math.pow(1 - t, 3)
    this.hover = this.hoverSpot(head)
    const p = vec3.lerp(this.from, this.hover, e).add(vec3.up().uniformScale(40 * Math.sin(Math.PI * t)))
    this.placeDove(p, this.hover.sub(this.from))
    this.hangCard(p)
    if (t < 1) return
    Prompts.focusOn(() => (this.card ? this.card.getTransform().getWorldPosition() : null))
    Prompts.show("A carrier dove", "Touch the bird to see the place.")
    this.setStage(Stage.Hovering, now)
  }

  // ---- 14: it hovers in reach until the picture is taken ----

  private updateHovering(head: Transform, now: number) {
    const target = this.hoverSpot(head)
    const k = Math.min(1, getDeltaTime() * 1.5)
    this.hover = vec3.lerp(this.hover, target, k)
    const p = this.hover.add(vec3.up().uniformScale(3 * Math.sin((now - this.stageStart) * 3)))
    this.placeDove(p, head.getWorldPosition().sub(p).uniformScale(-1))
    this.hangCard(p)
  }

  private take() {
    if (this.stage !== Stage.Hovering) return
    const now = getTime()
    const cardAt = this.card.getTransform().getWorldPosition()
    // (no sound: Justin, 11 Dec)
    // The walk's place for this stop (one per Brussels splat).
    const place = WALK_PLACES[this.visits % WALK_PLACES.length]
    this.deliveries++
    const title = place.title
    const line = "Go there, and show it to your chick."
    Prompts.show(title, line)
    // The view stays while the place's story plays (it starts 5 s after the place opens).
    this.viewFor = Math.max(this.viewSeconds, PLACE_STORY_SEC)
    // The picture opens into the place itself (Memories' PlaceStories, where the card opens).
    const cam0 = Head.object().getTransform()
    // The first time, the old pigeon explains (VOICE.md 12 as the bird leaves, 13 as the place
    // appears, 14 after): the place's own story waits until he is done, and the view stays longer.
    let storyDelay = -1
    if (this.visits === 0) {
      StoryVoice.say(12)
      StoryVoice.say(13)
      StoryVoice.say(14)
      storyDelay = FIRST_EXPLAIN_SEC
      this.viewFor = Math.max(this.viewFor, FIRST_EXPLAIN_SEC + PLACE_STORY_SEC - 5)
    }
    GameBus.placeRequested.invoke({ place: place.key, position: this.inFront(cam0, 90, 0, 0), storyDelaySeconds: storyDelay >= 0 ? storyDelay : undefined })
    this.placeShown = true
    this.log("place requested: " + place.title)
    this.takenAt = cam0.getWorldPosition()
    this.placeFaded = false
    if (this.voice) {
      if (!this.audio) this.audio = this.getSceneObject().createComponent("Component.AudioComponent") as AudioComponent
      this.audio.audioTrack = this.voice
      this.audio.play(1)
      this.viewFor = Math.max(this.viewFor, this.audio.duration + 1)
    }
    // The dove's job is done: it flies off over the wearer.
    const cam = Head.object().getTransform()
    this.leaveFrom = this.dove.getTransform().getWorldPosition()
    this.leaveTo = this.leaveFrom.add(vec3.up().uniformScale(250)).add(this.flatForward(cam).uniformScale(-500))
    this.leaving = true
    this.leaveStart = now
    Sounds.play("dove_depart", this.leaveFrom)
    this.setStage(Stage.Viewing, now)
    this.log("message taken: " + title)
  }

  // ---- 15-16: the picture opens into a view of the place ----

  private updateViewing(head: Transform, now: number) {
    const t = now - this.stageStart
    const grow = Math.min(1, t / GROW_SEC)
    const ct = this.card.getTransform()
    const spot = this.inFront(head, 75, 12, 0) // a little high, so the prompt panel sits below it
    ct.setWorldPosition(vec3.lerp(ct.getWorldPosition(), spot, Math.min(1, getDeltaTime() * 4)))
    this.face(ct, head)
    ct.setLocalScale(this.cardScale.uniformScale(1 + 2.2 * this.smooth(grow)))
    // The card opens into the place: once grown, the 3D place stands where it was.
    this.card.enabled = !this.placeShown || t < GROW_SEC + 0.4
    if (t < this.viewFor) return
    this.card.enabled = true
    Prompts.show("Go there", "and show it to your chick.")
    this.setStage(Stage.Kept, now)
  }

  // ---- 17: it folds into a small card that stays by the wearer ----

  private updateKept(head: Transform, now: number) {
    const t = this.stage === Stage.Kept ? Math.min(1, (now - this.stageStart) / FOLD_SEC) : 1
    const ct = this.card.getTransform()
    const spot = this.inFront(head, 50, -22, 20)
    ct.setWorldPosition(vec3.lerp(ct.getWorldPosition(), spot, Math.min(1, getDeltaTime() * 3)))
    this.face(ct, head)
    ct.setLocalScale(this.cardScale.uniformScale(3.2 - 2.6 * this.smooth(t)))
  }

  private leaveStart = 0

  // ---- Act 5: go to the place, take a picture there, the chick grows ----

  /** Rays ahead and to the sides at chest height: how far is free before a wall (cm). */
  private probe(head: Transform, now: number) {
    this.lastProbe = now
    this.probeFwd = this.flatForward(head)
    this.probeEye = head.getWorldPosition()
    this.ensureHits()
    if (this.freshProbes) {
      this.free = PROBE_DEG.map(() => PROBE_CM)
      this.freshProbes = false
    }
    const free = this.free
    if (!this.hitSession) return
    const start = this.probeEye.add(new vec3(0, -30, 0))
    PROBE_DEG.forEach((deg, i) => {
      const dir = quat.angleAxis((deg * Math.PI) / 180, vec3.up()).multiplyVec3(this.probeFwd)
      try {
        this.hitSession!.hitTest(start, start.add(dir.uniformScale(PROBE_CM)), (hit) => {
          if (hit) free[i] = Math.min(free[i], hit.position.sub(start).length)
        })
      } catch (e) {}
    })
  }

  private showPlace(head: Transform, now: number) {
    if (now - this.lastProbe > 2) this.probe(head, now)
    // Every place stays near the spot where the floor broke (inside the room, as the wearer chose
    // it), never past a wall the rays found, and never in the sky hole. Ahead is preferred.
    // The spot planned when the floor opened; a new one from here only if a wall stands in the way.
    const planned = this.plannedSpot(head)
    if (planned) {
      this.placeSpot = planned
      this.log("leading to " + this.placeTitle() + " (planned spot)")
    } else this.chooseSpotFromHere(head)
    this.walkHint = ""
    this.freshProbes = true
    this.buildMarker()
    if (this.marker) {
      this.marker.getTransform().setWorldPosition(this.placeSpot)
      this.marker.enabled = true
    }
    if (this.doveLeads) {
      // The cloud arrow and the steps left guide the walk; the dove keeps the wearer company.
      StoryVoice.say(16)
      GameBus.placeDone.invoke()
      GameBus.doveCompanion.invoke(true)
      if (this.arrow) this.arrow.show(true)
      this.stepsShown = -1
    } else {
      Prompts.focusOn(() => this.placeSpot)
      Prompts.show("Walk to the light", "That is where the place is. Bring your chick.")
    }
    // (no sound: Justin, 11 Dec)
    this.setStage(Stage.Walking, now)
    this.log("place marked at " + this.placeSpot.toString())
  }

  /** A spot for this stop from where the wearer stands: the most room before a wall, near the hole. */
  private chooseSpotFromHere(head: Transform) {
    const sawWall = this.free.some((d) => d < PROBE_CM)
    let far = Math.max(PLACE_NEAREST_CM, this.maxPlaceCm || PLACE_MAX_CM)
    if (!sawWall) far = Math.min(far, PLACE_BLIND_CM)
    const eye = head.getWorldPosition()
    const home = this.holeCenter
    const radius = Math.max(150, this.roomRadiusCm || 250)
    const fits = (p: vec3): boolean => {
      if (!home) return true
      const d = new vec3(p.x - home.x, 0, p.z - home.z).length
      return d <= radius && d >= 120
    }
    let best = 0
    let bestDist = PLACE_NEAREST_CM
    let bestScore = -1e9
    PROBE_DEG.forEach((deg, i) => {
      const dir = quat.angleAxis((deg * Math.PI) / 180, vec3.up()).multiplyVec3(this.probeFwd)
      let d = Math.min(far, this.free[i] - WALL_GAP_CM)
      while (d >= PLACE_NEAREST_CM && !fits(eye.add(dir.uniformScale(d)))) d -= 20
      const ok = d >= PLACE_NEAREST_CM
      const score = (ok ? d : -1000) - Math.abs(deg) * 0.8
      if (score > bestScore) {
        bestScore = score
        best = i
        bestDist = ok ? d : PLACE_NEAREST_CM
      }
    })
    const dist = bestDist
    const dir = quat.angleAxis((PROBE_DEG[best] * Math.PI) / 180, vec3.up()).multiplyVec3(this.probeFwd)
    this.placeSpot = Floor.below(eye.add(dir.uniformScale(dist)))
    if (home && !fits(this.placeSpot)) {
      // Nothing fitted from here: a spot on the circle around home, on the wearer's side.
      const away = new vec3(eye.x - home.x, 0, eye.z - home.z)
      const u = away.length > 1 ? away.normalize() : dir
      this.placeSpot = Floor.below(new vec3(home.x + u.x * 170, eye.y, home.z + u.z * 170))
    }
    this.walkHint = ""
    this.log("free space " + this.free.map((d, i) => PROBE_DEG[i] + "deg:" + d.toFixed(0)).join(" ") + " -> " + PROBE_DEG[best] + "deg, " + dist.toFixed(0) + " cm" + (sawWall ? "" : " (no wall seen: kept close)"))
  }

  private updateWalking(head: Transform, now: number) {
    const eye = head.getWorldPosition()
    // The prompt follows the wearer; when the light is out of view it says which way to turn.
    let hint = "walk"
    if (!Head.sees(this.placeSpot, 35)) {
      const to = this.placeSpot.sub(eye)
      const f = this.flatForward(head)
      const side = f.cross(new vec3(to.x, 0, to.z)).y // > 0: to the left
      hint = f.dot(new vec3(to.x, 0, to.z).normalize()) < -0.5 ? "behind" : side > 0 ? "left" : "right"
    }
    if (this.doveLeads) {
      // Follow the cloud arrow: the prompt counts the steps left to the place.
      const left = Math.max(0, new vec3(eye.x - this.placeSpot.x, 0, eye.z - this.placeSpot.z).length - PLACE_REACHED_CM)
      const steps = Math.max(1, Math.ceil(left / STEP_CM))
      if (steps !== this.stepsShown) {
        this.stepsShown = steps
        Prompts.show("Follow the cloud arrow", steps + (steps === 1 ? " step" : " steps") + " to " + this.placeTitle())
      }
      hint = this.walkHint
    }
    if (hint !== this.walkHint) {
      this.walkHint = hint
      if (hint === "waiting") Prompts.show("Your dove is waiting", "Follow it!")
      else if (this.doveLeads && hint === "walk") Prompts.show("Follow your dove", "It knows the way to " + this.placeTitle() + ".")
      else if (hint === "walk") Prompts.show("Walk to the light", "That is where the place is. Bring your chick.")
      else if (hint === "behind") Prompts.show("Turn around", "The light is behind you.")
      else Prompts.show("Look " + hint, "The light is to your " + hint + ".")
    }
    const dx = eye.x - this.placeSpot.x
    const dz = eye.z - this.placeSpot.z
    const testReach = this.testPhotoAfter > 0 && now - this.stageStart > this.testPhotoAfter
    if (Math.sqrt(dx * dx + dz * dz) > PLACE_REACHED_CM && !testReach) return
    // The light has done its job: it stops shining, and the icons show how to take the photo.
    if (this.marker) this.marker.enabled = false
    // The dove circles and flies off: the wearer plays here alone; it comes back for the picture.
    if (this.arrow) this.arrow.show(false)
    if (this.doveLeads) GameBus.doveAway.invoke()
    this.arrivedAt = now
    GameBus.photoToBird = false
    GameBus.placeTitle = this.placeTitle()
    this.log("arrived at " + this.placeTitle())
    // Every stop is a photo stop: the picture is asked for right away.
    this.askPhoto(now)
    Sounds.play("place_reached", this.placeSpot)
    StoryVoice.say(18)
    if (WALK_PLACES[this.visits % WALK_PLACES.length].key === "Pigeon Soldier") StoryVoice.say(23)
    this.setStage(Stage.Arrived, now)
    this.log("place reached")
  }

  private askedPhotoAt = -1

  /** At a stop: wait for the picture; nobody takes one, the dove leads on anyway after a while. */
  private updateAtStop(now: number) {
    if (now - this.arrivedAt > this.moveOnAnyway + 15) this.decide(now, false)
  }

  private askPhoto(now: number) {
    this.askedPhotoAt = now
    Prompts.focusOn(() => this.placeSpot)
    const last = this.visits + 1 >= PlaceCourier.STOPS.length
    Prompts.show(this.placeTitle(),
      (last ? "One last picture, so it remembers." : "Take a picture, so it remembers.") + " Make a peace sign, back of your hand to you.")
    this.log("asking for a picture")
  }

  /** The dove leads to the next stop, or the walk ends after the last one. */
  private leadOn(now: number, why: string) {
    this.visits++
    this.askedPhotoAt = -1
    if (this.marker) this.marker.enabled = false
    Sounds.play("chick_chirp", this.placeSpot)
    GameBus.placeVisited.invoke()
    if (this.visits >= PlaceCourier.STOPS.length) {
      this.endJourney()
      return
    }
    Prompts.flash("Follow your dove", "It knows another place.", 4)
    this.stage = Stage.Waiting
    // Lead on after a short breath, not the full wait.
    this.armedAt = now - Math.max(0, this.leadDelaySeconds - 4)
    this.walkHint = ""
    this.log("stop " + this.visits + " done (" + why + "), leading on")
  }

  private photoAtPlace() {
    if (this.stage !== Stage.Arrived) return
    if (this.doveLeads) {
      // Every stop: the dove eats the picture and grows; then Continue or Home.
      this.decide(getTime(), true)
      return
    }
    this.visits++
    PhotoCta.hide()
    if (this.marker) this.marker.enabled = false
    if (this.card) this.card.enabled = false
    Prompts.flash("Your chick loves this place", "Look at it, it is growing!", 5)
    Sounds.play("chick_chirp", this.placeSpot)
    GameBus.placeVisited.invoke()
    if (this.doveLeads && this.visits >= PlaceCourier.STOPS.length) {
      // The last stop: the walk is over. The museum comes when the memory is ready.
      this.stage = Stage.Done
      Prompts.flash("Your dove keeps this moment", "A memory is being made. Then poke Museum on your left hand.", 8)
      this.log("the walk is over")
      return
    }
    // The next carrier dove comes after a while, with the next message (or the dove leads on).
    this.stage = Stage.Waiting
    this.armedAt = getTime()
    this.walkHint = ""
    this.log("picture at the place (visit " + this.visits + "), the next dove comes in " + this.delaySeconds + " s")
  }

  // ---- after the picture: Continue or Home ----
  private decideAt = 0
  private choiceShown = false
  private choiceRoot: SceneObject | null = null
  private homeSpot: vec3 | null = null
  private homingStart = 0

  /** The stop is over: the dove grows if it ate the picture, then the choice. */
  private decide(now: number, ate: boolean) {
    GameBus.photoToBird = false
    if (ate) {
      GameBus.doveGrow.invoke(this.visits + 1)
      Prompts.focusOn(null)
      Prompts.flash("Now this place is part of its way home", "And part of yours", 6)
      StoryVoice.say(20, () => {
        Prompts.flash("See? Stronger already", "Your dove grew", 3)
        StoryVoice.say(21)
      })
    }
    this.decideAt = now + (ate ? 3.5 : 0.5)
    this.choiceShown = false
    this.setStage(Stage.Deciding, now)
    this.log("stop " + (this.visits + 1) + " over (" + (ate ? "picture eaten" : "no picture") + ")")
  }

  private updateDeciding(now: number) {
    if (!this.choiceShown && now >= this.decideAt) this.showChoice()
    // Nobody chooses: carry on (or go home after the last stop).
    if (this.choiceShown && now - this.decideAt > 40) this.choose("continue")
  }

  private isLastStop(): boolean {
    return this.visits + 1 >= PlaceCourier.STOPS.length
  }

  private showChoice() {
    this.choiceShown = true
    const last = this.isLastStop()
    if (last) {
      // The last place: straight to the ending, every picture in a half circle.
      this.log("last place: the ending")
      this.endJourney()
      return
    }
    Prompts.show("Go on, or go home?", "Next place, or Go home to see your pictures.")
    StoryVoice.say(22)
    if (!this.buildChoice()) {
      this.log("no choice buttons (buttonTemplate not set): carrying on")
      this.choose(last ? "home" : "continue")
      return
    }
    const root = this.choiceRoot!
    root.enabled = true
    root.getChild(0).enabled = !last // Continue
    const at = Head.inFront(50, -14, 0)
    root.getTransform().setWorldPosition(at)
    const eye = Head.position()
    const to = eye.sub(at)
    root.getTransform().setWorldRotation(quat.lookAt(new vec3(to.x, 0, to.z).normalize(), vec3.up()))
  }

  private choose(which: string) {
    if (this.stage !== Stage.Deciding || !this.choiceShown) return
    if (this.choiceRoot) this.choiceRoot.enabled = false
    Sounds.play("egg_select", Head.position())
    this.log("chose " + which)
    if (which === "home" || this.isLastStop()) {
      Prompts.flash("See you next time.", "", 3)
      Sounds.play("goodbye")
      this.visits++
      GameBus.placeVisited.invoke()
      this.endJourney()
    } else this.leadOn(getTime(), "continue")
  }

  /** Continue and Home: two round buttons with a word under each. */
  private buildChoice(): boolean {
    if (this.choiceRoot) return true
    if (!this.buttonTemplate) return false
    const root = global.scene.createSceneObject("PlaceChoice")
    root.setParent(this.getSceneObject())
    const make = (name: string, label: string, color: vec4, x: number, which: string) => {
      const holder = global.scene.createSceneObject(name)
      holder.setParent(root)
      holder.getTransform().setLocalPosition(new vec3(x, 0, 0))
      const disc = holder.copySceneObject(this.buttonTemplate)
      disc.name = name + "Disc"
      disc.enabled = true
      disc.getTransform().setLocalPosition(vec3.zero())
      disc.getTransform().setLocalRotation(quat.quatIdentity())
      const rmv = disc.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (rmv && rmv.mainMaterial) {
        const m = rmv.mainMaterial.clone()
        try {
          m.mainPass.baseColor = color
        } catch (e) {}
        rmv.mainMaterial = m
      }
      if (this.labelTemplate) {
        const t = holder.copySceneObject(this.labelTemplate.getSceneObject())
        t.name = name + "Label"
        t.enabled = true
        t.getTransform().setLocalPosition(new vec3(0, -7, 0))
        t.getTransform().setLocalRotation(quat.quatIdentity())
        const txt = t.getComponent("Component.Text") as Text
        if (txt) txt.text = label
      }
      const collider = disc.createComponent("Physics.ColliderComponent") as ColliderComponent
      const shape = Shape.createSphereShape()
      const sc = disc.getTransform().getWorldScale()
      shape.radius = 6 / Math.max(0.0001, Math.max(sc.x, sc.y, sc.z))
      collider.shape = shape
      const inter = disc.createComponent(Interactable.getTypeName()) as Interactable
      inter.targetingMode = 7 // direct, indirect and poke
      inter.colliders = [collider]
      inter.onTriggerStart.add(() => this.choose(which))
    }
    make("Continue", "Next place", new vec4(0.45, 1.0, 0.55, 1), -9, "continue")
    make("Home", "Go home", new vec4(1.0, 0.75, 0.35, 1), 9, "home")
    root.enabled = false
    this.choiceRoot = root
    return true
  }

  /** The dove leads back to where the floor broke; there the pictures it ate hang like paintings. */
  /** Hand menu End: whatever is happening, the walk stops and the ending shows now. */
  private endNow() {
    if (this.stage === Stage.Done) return
    if (this.dove) this.dove.enabled = false
    if (this.card) this.card.enabled = false
    if (this.choiceRoot) this.choiceRoot.enabled = false
    this.leaving = false
    GameBus.photoToBird = false
    GameBus.placeDone.invoke() // a place still showing fades away
    this.log("End from the hand menu")
    this.endJourney()
  }

  /** The end (the last place, or Go home): no walk back, the pictures stand around the wearer. */
  private endJourney() {
    if (this.marker) this.marker.enabled = false
    if (this.arrow) this.arrow.show(false)
    Prompts.focusOn(null)
    this.arriveHome()
  }

  private goHome(now: number) {
    if (this.marker) this.marker.enabled = false
    const eye = Head.position()
    if (!this.holeCenter) {
      this.arriveHome()
      return
    }
    const h = this.holeCenter
    const away = new vec3(eye.x - h.x, 0, eye.z - h.z)
    const d = away.length
    const u = d > 1 ? away.uniformScale(1 / d) : new vec3(0, 0, 1)
    this.homeSpot = Floor.below(new vec3(h.x + u.x * Math.min(200, d), eye.y, h.z + u.z * Math.min(200, d)))
    if (this.doveLeads) GameBus.doveLead.invoke({ target: this.homeSpot })
    Prompts.focusOn(null)
    Prompts.show("Going home", "Follow your dove back to where it hatched.")
    this.homingStart = now
    this.setStage(Stage.Homing, now)
    this.log("going home to " + this.homeSpot.toString())
  }

  private updateHoming(head: Transform, now: number) {
    const eye = head.getWorldPosition()
    const p = this.homeSpot
    const near = !p || Math.sqrt((eye.x - p.x) * (eye.x - p.x) + (eye.z - p.z) * (eye.z - p.z)) < 110
    const testReach = this.testPhotoAfter > 0 && now - this.homingStart > this.testPhotoAfter
    if (near || testReach || now - this.homingStart > 40) this.arriveHome()
  }

  private arriveHome() {
    if (this.doveLeads) GameBus.doveLead.invoke({ target: null })
    GameBus.doveCompanion.invoke(false)
    StoryVoice.say(24)
    this.stage = Stage.Done
    GameBus.museumToggle.invoke()
    Prompts.flash("The places you carried home", "Look around: every picture your bird took in.", 10)
    this.log("the ending: the pictures in a half circle")
  }

  private pulseMarker(now: number) {
    const s = 1 + 0.12 * Math.sin(now * 3)
    this.marker!.getTransform().setLocalScale(new vec3(s, 1, s))
    this.marker!.getTransform().setLocalRotation(quat.angleAxis(now * 0.5, vec3.up()))
  }

  private buildMarker() {
    if (this.marker || !this.markerMaterial) return
    const mat = this.markerMaterial.clone()
    mat.mainPass.baseColor = this.doveLeads ? new vec4(0.55, 0.42, 0.16, 1) : new vec4(1.0, 0.75, 0.25, 1)
    try {
      mat.mainPass.blendMode = BlendMode.Add
      mat.mainPass.depthWrite = false
    } catch (e) {}
    // A ring on the floor and a soft open beam of light standing up out of it.
    const mb = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 }
    ])
    mb.topology = MeshTopology.Triangles
    mb.indexType = MeshIndexType.UInt16
    const N = 40
    const v: number[] = []
    const ix: number[] = []
    const ring = (r0: number, r1: number, y0: number, y1: number) => {
      const b = v.length / 8
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2
        const c = Math.cos(a), s = Math.sin(a)
        v.push(c * r0, y0, s * r0, c, 0, s, i / N, 0)
        v.push(c * r1, y1, s * r1, c, 0, s, i / N, 1)
      }
      for (let i = 0; i < N; i++) {
        const k = b + i * 2
        ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k, k + 2, k + 1, k + 1, k + 2, k + 3)
      }
    }
    ring(30, 36, 0.5, 0.5) // the ring on the floor
    // The beam only when nobody leads: with the dove leading it was a huge yellow pillar beside
    // the wearer (on SPECS). The dove shows the way; a soft ring on the floor marks the place.
    if (!this.doveLeads) ring(26, 22, 0.5, BEAM_HEIGHT_CM)
    mb.appendVerticesInterleaved(v)
    mb.appendIndices(ix)
    mb.updateMesh()
    this.marker = global.scene.createSceneObject("PlaceMarker")
    this.marker.setParent(this.getSceneObject())
    const rmv = this.marker.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mb.getMesh()
    rmv.mainMaterial = mat
    this.marker.enabled = false
  }

  private updateLeaving(now: number) {
    const t = Math.min(1, (now - this.leaveStart) / LEAVE_SEC)
    const p = vec3.lerp(this.leaveFrom, this.leaveTo, t * t)
    this.placeDove(p, this.leaveTo.sub(this.leaveFrom))
    if (t < 1) return
    this.leaving = false
    this.dove.enabled = false
  }

  // ---- building ----

  private build() {
    if (this.dove) return
    const root = this.getSceneObject()
    this.dove = global.scene.createSceneObject("CarrierDove")
    this.dove.setParent(root)
    this.pigeon = Pigeons.dress(this.dove, { lengthCm: this.doveLengthCm || 40, growth: 1, clip: "Flap", name: "CarrierPigeon", sky: true })
    this.dove.enabled = false

    this.card = root.copyWholeHierarchy(this.cardTemplate)
    this.card.name = "PlaceCard"
    this.card.setParent(root)
    this.cardScale = this.cardTemplate.getTransform().getLocalScale()
    const face = this.findNamed(this.card, this.photoFaceName)
    const visual = face ? (face.getComponent("Component.RenderMeshVisual") as RenderMeshVisual) : null
    if (visual && this.placePicture) {
      const mat = visual.mainMaterial.clone()
      mat.mainPass.baseTex = this.placePicture
      visual.mainMaterial = mat
    } else {
      print("[PlaceCourier] no " + this.photoFaceName + " in the card, or no placePicture")
    }
    // No picture under the bird any more (Justin, 11 Dec): the card stays as the bird's invisible
    // touch target, so touching or pinching the bird itself opens the place's splat.
    this.hideVisuals(this.card)
    this.makeInteractable(this.card, 20, () => this.take())
    this.card.enabled = false
  }

  private hideVisuals(obj: SceneObject) {
    const vs = obj.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (const v of vs) v.enabled = false
    const imgs = obj.getComponents("Component.Image") as Image[]
    for (const v of imgs) v.enabled = false
    const texts = obj.getComponents("Component.Text") as Text[]
    for (const v of texts) v.enabled = false
    for (let i = 0; i < obj.getChildrenCount(); i++) this.hideVisuals(obj.getChild(i))
  }

  private makeInteractable(obj: SceneObject, radius: number, onTrigger: () => void) {
    const collider = obj.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    const sc = obj.getTransform().getWorldScale()
    shape.radius = radius / Math.max(0.0001, Math.max(sc.x, sc.y, sc.z))
    collider.shape = shape
    const inter = obj.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]
    inter.onTriggerStart.add(() => onTrigger())
  }

  // ---- helpers ----

  private hoverSpot(head: Transform): vec3 {
    return this.inFront(head, 70, 8, 0)
  }

  private hangCard(dovePos: vec3) {
    const ct = this.card.getTransform()
    ct.setWorldPosition(dovePos.add(new vec3(0, -3, 0))) // on the bird: it is the bird's touch target
    const cam = Head.object()
    if (cam) this.face(ct, cam.getTransform())
  }

  private placeDove(p: vec3, heading: vec3) {
    const t = this.dove.getTransform()
    t.setWorldPosition(p)
    const flat = new vec3(heading.x, 0, heading.z)
    if (flat.length > 0.01) t.setWorldRotation(quat.angleAxis(Math.atan2(flat.x, flat.z), vec3.up())) // the pigeon faces +Z
  }

  private face(t: Transform, head: Transform) {
    const d = head.getWorldPosition().sub(t.getWorldPosition())
    t.setWorldRotation(quat.angleAxis(Math.atan2(d.x, d.z), vec3.up()))
  }

  private inFront(head: Transform, forward: number, up: number, right: number): vec3 {
    const f = this.flatForward(head)
    const r = f.cross(vec3.up()).normalize()
    return head.getWorldPosition().add(f.uniformScale(forward)).add(vec3.up().uniformScale(up)).add(r.uniformScale(right))
  }

  /** The room scan's ray session (Specs world mesh), made once. False where there is none. */
  private ensureHits(): boolean {
    if (!this.hitTried) {
      this.hitTried = true
      try {
        const wq = require("LensStudio:WorldQueryModule") as WorldQueryModule
        const o = HitTestSessionOptions.create()
        o.filter = false
        this.hitSession = wq.createHitTestSessionWithOptions(o)
        this.hitSession.start()
      } catch (e) {
        this.hitSession = null
        this.log("no world mesh here (" + e + "), the light goes straight ahead")
      }
    }
    return !!this.hitSession
  }

  // ---- The walk's four spots, planned once, a moment after the floor opens ----

  private updatePlan(now: number, head: Transform) {
    if (this.planState === 2 || !this.holeCenter || this.floorOpenedAt < 0) return
    if (this.planState === 0) {
      if (now - this.floorOpenedAt < PLAN_AFTER_OPEN_SEC) return
      this.planFrom = Floor.below(head.getWorldPosition())
      this.planHeading = this.flatForward(head)
      this.planned = []
      if (!this.ensureHits()) {
        this.planPattern()
        return
      }
      this.planState = 1
      this.castPlanRays(now)
      return
    }
    if (now - this.planAskedAt >= PLAN_WAIT_SEC) this.pickPlanSpot(now)
  }

  private planDir(i: number): vec3 {
    return quat.angleAxis((i * 2 * Math.PI) / PLAN_DIRS, vec3.up()).multiplyVec3(this.planHeading)
  }

  /** Rays all round from the last spot, at waist height: how far is free before a wall. */
  private castPlanRays(now: number) {
    this.planAskedAt = now
    const reach = LEG_MAX_CM + WALL_GAP_CM
    const free: number[] = []
    const answered: boolean[] = []
    this.planFree = free
    this.planAnswered = answered
    const from = this.planFrom.add(new vec3(0, 90, 0))
    for (let i = 0; i < PLAN_DIRS; i++) {
      free.push(reach)
      answered.push(false)
      try {
        this.hitSession!.hitTest(from, from.add(this.planDir(i).uniformScale(reach)), (hit) => {
          answered[i] = true
          if (hit) free[i] = Math.min(free[i], hit.position.sub(from).length)
        })
      } catch (e) {}
    }
  }

  /** The next spot: a straight, wall-free leg from the last one, inside the room, apart from the others. */
  private pickPlanSpot(now: number) {
    const home = this.holeCenter!
    const radius = Math.max(550, this.roomRadiusCm || 250)
    const scanned = this.planAnswered.some((a) => a)
    const k = this.planned.length
    let best: vec3 | null = null
    // First try a proper walk; in a small room accept shorter legs and closer spots.
    for (const [legMin, spacing] of [[LEG_MIN_CM, SPOT_SPACING_CM], [PLACE_NEAREST_CM, 180]]) {
      let bestScore = -1e9
      for (let i = 0; i < PLAN_DIRS; i++) {
        const room = scanned ? this.planFree[i] - WALL_GAP_CM : LEG_MIN_CM + 30
        const len = Math.min(LEG_MAX_CM, room)
        if (len < legMin) continue
        const spot = Floor.below(this.planFrom.add(new vec3(0, 60, 0)).add(this.planDir(i).uniformScale(len)))
        const fromHome = new vec3(spot.x - home.x, 0, spot.z - home.z).length
        if (fromHome > radius || fromHome < HOLE_CLEAR_CM) continue
        let near = 1e9
        for (const p of this.planned) near = Math.min(near, new vec3(spot.x - p.x, 0, spot.z - p.z).length)
        if (near < spacing) continue
        // Longer legs, away from the other spots, and gentle turns (a loop rather than zig-zags).
        const turn = Math.min(i, PLAN_DIRS - i) * (360 / PLAN_DIRS)
        const score = len + Math.min(near, 400) * 0.5 - turn * (k === 0 ? 1.5 : 0.4)
        if (score > bestScore) {
          bestScore = score
          best = spot
        }
      }
      if (best) break
    }
    if (!best) {
      this.log("walk: no free spot for place " + (k + 1) + "; it is chosen when the dove leads there")
      this.planState = 2
      return
    }
    const leg = new vec3(best.x - this.planFrom.x, 0, best.z - this.planFrom.z)
    if (leg.length > 1) this.planHeading = leg.normalize()
    this.planned.push(best)
    this.planFrom = best
    if (this.planned.length >= WALK_PLACES.length) {
      this.planState = 2
      this.log("walk planned: " + this.planned.map((p, i) => WALK_PLACES[i].title + " " + p.toString()).join(", ") + (scanned ? "" : " (no walls seen)"))
      return
    }
    this.castPlanRays(now)
  }

  /** No room scan (the editor): the four places go round the hole. */
  private planPattern() {
    const home = this.holeCenter!
    const r = Math.max(190, Math.min(250, this.roomRadiusCm || 250))
    for (let k = 0; k < WALK_PLACES.length; k++) {
      const dir = quat.angleAxis(Math.PI / 4 + (k * Math.PI) / 2, vec3.up()).multiplyVec3(this.planHeading)
      this.planned.push(Floor.below(home.add(new vec3(0, 60, 0)).add(dir.uniformScale(r))))
    }
    this.planState = 2
    this.log("walk planned round the hole (no room scan): " + this.planned.map((p) => p.toString()).join(", "))
  }

  /** The planned spot for this stop, unless the rays from where the wearer stands now see a wall before it. */
  private plannedSpot(head: Transform): vec3 | null {
    const p = this.planned[this.visits]
    if (!p) return null
    const eye = head.getWorldPosition()
    const to = new vec3(p.x - eye.x, 0, p.z - eye.z)
    const dist = to.length
    if (dist < 1) return p
    const fwd = this.probeFwd
    const ang = (Math.atan2(fwd.cross(to).y, fwd.dot(to)) * 180) / Math.PI
    let best = 0
    let bestDiff = 1e9
    PROBE_DEG.forEach((d, i) => {
      const diff = Math.abs(((d - ang + 540) % 360) - 180)
      if (diff < bestDiff) {
        bestDiff = diff
        best = i
      }
    })
    if (bestDiff <= 20 && this.free[best] < PROBE_CM && this.free[best] - WALL_GAP_CM < dist) {
      this.log("walk: a wall stands before " + WALK_PLACES[this.visits % WALK_PLACES.length].title + ", choosing a spot from here")
      return null
    }
    return p
  }

  private placeTitle(): string {
    return WALK_PLACES[this.visits % WALK_PLACES.length].title
  }

  private flatForward(head: Transform): vec3 {
    const b = head.back
    const f = new vec3(b.x, 0, b.z)
    return f.length > 0.01 ? f.normalize() : new vec3(0, 0, -1)
  }

  private smooth(t: number): number {
    return t * t * (3 - 2 * t)
  }

  private findNamed(obj: SceneObject, name: string): SceneObject | null {
    if (obj.name === name) return obj
    for (let i = 0; i < obj.getChildrenCount(); i++) {
      const f = this.findNamed(obj.getChild(i), name)
      if (f) return f
    }
    return null
  }

  private setStage(s: Stage, now: number) {
    this.stage = s
    this.stageStart = now
  }

  private log(m: string) {
    if (this.debug) print("[PlaceCourier] " + m)
  }
}
