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

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { GameBus } from "../../Core/Scripts/GameBus"
import { Head } from "../../Core/Scripts/Head"
import { Pigeon, Pigeons } from "../../Core/Scripts/Pigeons"
import { Prompts } from "../../Core/Scripts/Prompts"
import { Sounds } from "../../Core/Scripts/Sounds"
import { Floor } from "../../Core/Scripts/Floor"
import { PhotoCta } from "./PhotoCta"
import { MagritteSpheres } from "../../World/MagritteSpheres"
import { AppleInTheWay } from "../../WalkExperience/AppleInTheWay"
import { BreadTable } from "../../World/BreadTable"
import { WeirdReality } from "../../World/WeirdReality"
import { StoryVoice } from "../../World/StoryVoice"

const ARRIVE_SEC = 4.5
const LEAVE_SEC = 3.5
const GROW_SEC = 0.8
const FOLD_SEC = 0.8
// Act 5: the place is a spot of light on the floor this far ahead; reach it and take a picture.
// The light goes on open floor: rays look for walls ahead and to the sides (Specs world mesh),
// and the light lands where there is most room, 1 to 2 m away and 60 cm before any wall.
const PLACE_MAX_CM = 450 // on SPECS a 1-2 m walk felt like no walk at all
const PLACE_MIN_CM = 220
const WALL_GAP_CM = 60
const PROBE_CM = 520
// Ahead first, then the sides, then behind: in a small room the way on may be behind the wearer.
const PROBE_DEG = [0, -25, 25, -50, 50, -90, 90, -135, 135, 180]
const PLACE_NEAREST_CM = 90 // a small room: the place may be this close, never beyond a wall
// No wall seen at all (no world mesh yet, or the rays found nothing): stay this close to the wearer.
const PLACE_BLIND_CM = 120
const PROBE_EVERY_SEC = 0.5
const PLACE_REACHED_CM = 70
const BEAM_HEIGHT_CM = 140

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
  @allowUndefined
  @hint("Magritte objects: one appears at each place the dove leads to (discover it, then the dove leads on)")
  magritte: MagritteSpheres

  @input
  @allowUndefined
  @hint("The first place: a table with a bread to stretch into a baguette, then poke for the birds")
  breadTable: BreadTable

  @input
  @allowUndefined
  @hint("After the desk the dove stops leading: the weird reality to explore (rain of tiny men, the headless man, watching eyes)")
  weird: WeirdReality

  @input
  @hint("Farthest a place may be, cm: close to the wearer, so it is never in or past a wall.")
  maxPlaceCm: number = 150

  @input
  @hint("Every place stays within this distance of where the floor broke, cm (keeps the walk inside the room)")
  roomRadiusCm: number = 250

  @input
  @allowUndefined
  @hint("Scobel's apple (Wait For Stop on): it waits at the second stop and gets in your way")
  apple: AppleInTheWay

  @input
  @hint("Seconds after playing with the place's object before the dove leads on")
  moveOnAfterPlay: number = 6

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
  private playedAt = -1
  // The walk: a sphere to poke, Scobel's apple, then the photo spot (the last stop).
  private static readonly STOPS = ["float", "apple", "sky"]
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
    const onFollow = () => {
      if (this.armedAt < 0) this.armedAt = getTime()
    }
    GameBus.chickFollowing.add(onFollow)
    GameBus.doveWaiting.add((w) => {
      this.doveWaiting = w
      if (this.stage === Stage.Walking) this.walkHint = "" // refresh the prompt
    })
    GameBus.onCourierDeparted.add(() => this.photoAtPlace())
    if (this.magritte) {
      this.magritte.onPlayed(() => {
        if (this.stage === Stage.Arrived && this.playedAt < 0) {
          this.playedAt = getTime()
          Prompts.flash("Strange, isn't it?", "Look at it a moment.", 3)
        }
      })
    }
    this.createEvent("OnDestroyEvent").bind(() => GameBus.chickFollowing.remove(onFollow))
    this.log("ready, the dove comes " + this.delaySeconds + " s after the chick starts following")
  }

  private onUpdate() {
    const now = getTime()
    const cam = Head.object()
    if (!cam) return
    const head = cam.getTransform()
    if (this.stage === Stage.Waiting) {
      if (this.doveLeads) {
        const wait = this.visits > 0 ? this.leadDelaySeconds : 2
        if (this.armedAt >= 0 && now - this.armedAt >= wait) {
          this.setStage(Stage.Choosing, now)
          if (this.visits === 0) {
            // The old pigeon tells the keeper the job (storyboard steps 11 to 14).
            Prompts.show("Keeper...", "Listen to the old pigeon")
            StoryVoice.say(11)
            StoryVoice.say(12)
            StoryVoice.say(13)
            StoryVoice.say(14)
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
    else if (this.stage === Stage.Arrived && this.doveLeads && this.stopKind() !== "photo") this.updateDiscover(now)
    else if (this.stage === Stage.Deciding) this.updateDeciding(now)
    if (this.testPhotoAfter > 0 && this.stage === Stage.Arrived && now - this.arrivedAt > this.testPhotoAfter) this.decide(now, true)
    if (this.testPhotoAfter > 0 && this.stage === Stage.Deciding && this.choiceShown && now - this.decideAt > 2 + this.testPhotoAfter) this.choose(this.isLastStop() ? "home" : "continue")
    else if (this.stage === Stage.Homing) this.updateHoming(head, now)
    if (this.marker && this.marker.enabled) this.pulseMarker(now)
    if (this.leaving) this.updateLeaving(now)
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
    Prompts.show("A carrier dove", "Take the message: pinch or touch the picture.")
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
    Sounds.play("memory_open", cardAt)
    const order = this.placeOrder || []
    const i = order.length > 0 ? this.deliveries % order.length : -1
    this.deliveries++
    const title = i >= 0 && this.placeTitles && this.placeTitles[i] ? this.placeTitles[i] : i >= 0 ? order[i] : this.placeName
    const line = i >= 0 && this.placeLines && this.placeLines[i] ? this.placeLines[i] : this.placeLine
    Prompts.show(title, line)
    this.viewFor = this.viewSeconds
    // The picture opens into the place itself (Memories' PlaceStories, where the card opens).
    this.placeShown = false
    if (i >= 0) {
      const cam0 = Head.object().getTransform()
      GameBus.placeRequested.invoke({ place: order[i], position: this.inFront(cam0, 90, 0, 0) })
      this.placeShown = true
      this.log("place requested: " + order[i])
    }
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
    this.freshProbes = true
    this.buildMarker()
    if (this.marker) {
      this.marker.getTransform().setWorldPosition(this.placeSpot)
      this.marker.enabled = true
    }
    if (this.doveLeads && this.stopKind() === "apple" && this.apple) {
      this.apple.waitAt(this.placeSpot)
      if (this.marker) this.marker.enabled = false // the apple has its own ring
    }
    if (this.doveLeads && this.stopKind() === "float" && this.breadTable) {
      // The table stands there from the start: the wearer sees it and knows where to go.
      this.breadTable.begin(this.placeSpot, eye)
      if (this.marker) this.marker.enabled = false
    }
    if (this.doveLeads) {
      Prompts.show("Follow your dove", "It knows a place.")
      StoryVoice.say(16)
      GameBus.doveLead.invoke({ target: this.placeSpot })
    } else {
      Prompts.focusOn(() => this.placeSpot)
      Prompts.show("Walk to the light", "That is where the place is. Bring your chick.")
    }
    Sounds.play("egg_place", this.placeSpot)
    this.setStage(Stage.Walking, now)
    this.log("place marked at " + this.placeSpot.toString())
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
    if (this.doveLeads) hint = "walk" // one line only: the dove shows the way
    if (hint !== this.walkHint) {
      this.walkHint = hint
      if (hint === "waiting") Prompts.show("Your dove is waiting", "Follow it!")
      else if (this.doveLeads && hint === "walk") Prompts.show("Follow your dove", "It knows a place.")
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
    if (this.doveLeads) GameBus.doveAway.invoke()
    this.arrivedAt = now
    this.playedAt = -1
    const stop = this.doveLeads ? this.stopKind() : "photo"
    GameBus.photoToBird = false
    if (stop === "float" && this.breadTable) {
      // Stop 1 teaches STRETCH: a bread on a table; pull it into a baguette, poke it (crumbs),
      // the sky birds come to eat, then the dove lands on the table and asks for a picture.
      GameBus.photoToBird = true
      const spot = this.placeSpot
      if (!this.breadTable.isActive()) this.breadTable.begin(spot, eye)
      this.breadTable.arm({
        onBaguette: () => {
          Prompts.focusOn(() => spot)
          Prompts.show("A baguette!", "Poke it")
        },
        onCrumbs: () => {
          // Crumbs, sky pigeons, and from here on the world is Magritte's.
          Prompts.focusOn(null)
          Prompts.flash("Look who's hungry", "", 3)
          if (this.magritte) this.magritte.trip(spot)
        },
        onDrank: () => {
          // From here on the world is Magritte's.
          Prompts.focusOn(null)
          Prompts.flash("Oh, so refreshing...", "", 2.5)
          const later = (sec: number, fn: () => void) => {
            const ev = this.createEvent("DelayedCallbackEvent")
            ev.bind(fn)
            ev.reset(sec)
          }
          later(2.8, () => Prompts.flash("Oh... was it the water?", "", 2.5))
          later(5.6, () => {
            Prompts.flash("Or something else?", "", 3)
            this.breadTable.showBread()
          })
          later(8.8, () => {
            Prompts.focusOn(() => spot)
            Prompts.show("Where did that bread come from?", "Pinch it and pull, to stretch it")
          })
        },
        onEating: () => {
          this.playedAt = getTime()
          GameBus.doveLandOn.invoke(this.breadTable.doveSpot())
          Sounds.play("chick_chirp", spot)
        },
      })
      Prompts.focusOn(() => spot)
      Prompts.show("A glass of sky", "Pick up the glass and drink")
    } else if (stop === "apple" && this.apple) {
      Prompts.focusOn(() => this.placeSpot)
      Prompts.show("An apple is in the way", "Push it, hit it, or pinch and pull it")
    } else if ((stop === "float" || stop === "sky") && this.magritte) {
      // One strange thing to discover here, floating at chest height just past the spot. The poke
      // was learned on the egg: the first place teaches the next power, pinch and pull.
      const kind = stop === "float" ? "stretch" : stop
      const away = new vec3(this.placeSpot.x - eye.x, 0, this.placeSpot.z - eye.z)
      const u = away.length > 1 ? away.normalize() : this.flatForward(head)
      const at = new vec3(this.placeSpot.x + u.x * 40, Math.max(Floor.y() + 70, eye.y - 45), this.placeSpot.z + u.z * 40)
      this.magritte.spawnAt(at, kind)
      Prompts.focusOn(() => at)
      Prompts.show(kind === "sky" ? "A piece of sky" : "Something strange is here", MagritteSpheres.labelFor(kind))
    } else {
      Prompts.focusOn(() => this.placeSpot)
      Prompts.show("One last picture, so it remembers", "Turn your left palm to you, poke Photo")
    }
    Sounds.play("egg_select", this.placeSpot)
    StoryVoice.say(18)
    this.setStage(Stage.Arrived, now)
    this.log("place reached")
  }

  /** At a place: once the wearer has played with its object (or after a while), the dove leads on. */
  private askedPhotoAt = -1

  /** At a stop: play with its object, then a picture so the dove remembers it; the picture leads on. */
  private updateDiscover(now: number) {
    // The apple counts as played once it has flown to the wearer; give it a little longer.
    if (this.stopKind() === "apple" && this.apple && this.playedAt < 0 && this.apple.isTriggered()) this.playedAt = now
    const wait = this.stopKind() === "apple" ? this.moveOnAfterPlay + 8 : this.moveOnAfterPlay
    const played = this.playedAt >= 0 && now - this.playedAt > wait
    const bread = this.stopKind() === "float" && this.breadTable && this.breadTable.isActive()
    if (bread) {
      // The bread stop goes at the wearer's pace: the picture comes once the birds are eating.
      if (this.askedPhotoAt < 0 && this.breadTable.isReady() && now - this.playedAt > 2) this.askPhoto(now)
      if (this.askedPhotoAt >= 0 && now - this.askedPhotoAt > this.moveOnAnyway + 30) this.decide(now, false)
      return
    }
    if (this.askedPhotoAt < 0 && (played || now - this.arrivedAt > 20)) this.askPhoto(now)
    // Nobody takes the picture: the dove leads on anyway after a while.
    if (now - this.arrivedAt > this.moveOnAnyway + 15) this.decide(now, false)
  }

  private askPhoto(now: number) {
    this.askedPhotoAt = now
    // The apple has been in the way long enough: it goes, so the picture can be framed.
    if (this.stopKind() === "apple" && this.apple) this.apple.goAway()
    Prompts.focusOn(() => this.placeSpot)
    const k = this.stopKind()
    if (k === "float" && this.breadTable && this.breadTable.isActive()) {
      Prompts.show("Is this real? Take a picture of it", "Make a frame with both hands")
      this.log("asking for a picture (two-hand frame)")
      return
    }
    const title = k === "apple" ? "Hide a face behind the apple" : k === "sky" ? "Catch the sky in a picture" : "Photograph the impossible"
    Prompts.show(title, "Then turn your left palm to you and poke Photo. Your dove eats pictures.")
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
      this.goHome(now)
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

  /** The stop is over: its things go, the dove grows if it ate the picture, then the choice. */
  private decide(now: number, ate: boolean) {
    const asBird = GameBus.photoToBird
    if (this.stopKind() === "apple" && this.apple) this.apple.goAway()
    if (this.magritte) this.magritte.clearAll()
    if (this.breadTable && this.breadTable.isActive()) this.breadTable.clear()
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
    if (asBird && this.visits === 0 && this.weird) {
      // The dove has taught everything: it stops leading. Explore, and take pictures of what is strange.
      const at = this.placeSpot
      GameBus.photoToBird = true
      this.setStage(Stage.Done, now)
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => {
        Prompts.flash("Your dove lets you go now", "Its memories are strange. Touch everything", 5)
        this.weird.begin(at)
      })
      ev.reset(StoryVoice.busy() ? 9 : 4)
      this.log("the dove stops leading: free exploring")
      return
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
    if (last) Prompts.show("Your dove has seen it all", "Poke Home to see your pictures.")
    else Prompts.show("Go on, or go home?", "Continue: a new place. Home: see your pictures.")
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
      this.visits++
      GameBus.placeVisited.invoke()
      this.goHome(getTime())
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
    make("Continue", "Continue", new vec4(0.45, 1.0, 0.55, 1), -9, "continue")
    make("Home", "Home", new vec4(1.0, 0.75, 0.35, 1), 9, "home")
    root.enabled = false
    this.choiceRoot = root
    return true
  }

  /** The dove leads back to where the floor broke; there the pictures it ate hang like paintings. */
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
    this.stage = Stage.Done
    GameBus.museumToggle.invoke()
    Prompts.flash("Home", "Every picture your dove ate. Poke Museum on your left hand to close.", 8)
    this.log("home: the museum opens")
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
    this.makeInteractable(this.card, 9, () => this.take())
    this.card.enabled = false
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
    ct.setWorldPosition(dovePos.add(new vec3(0, -16, 0)))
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
