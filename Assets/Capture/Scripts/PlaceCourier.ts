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

const ARRIVE_SEC = 4.5
const LEAVE_SEC = 3.5
const GROW_SEC = 0.8
const FOLD_SEC = 0.8

enum Stage {
  Waiting,
  Arriving,
  Hovering,
  Viewing,
  Kept
}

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

  onAwake() {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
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
    const onFollow = () => {
      if (this.armedAt < 0) this.armedAt = getTime()
    }
    GameBus.chickFollowing.add(onFollow)
    this.createEvent("OnDestroyEvent").bind(() => GameBus.chickFollowing.remove(onFollow))
    this.log("ready, the dove comes " + this.delaySeconds + " s after the chick starts following")
  }

  private onUpdate() {
    const now = getTime()
    const cam = Head.object()
    if (!cam) return
    const head = cam.getTransform()
    if (this.stage === Stage.Waiting) {
      if (this.armedAt >= 0 && now - this.armedAt >= this.delaySeconds) this.arrive(head, now)
    } else if (this.stage === Stage.Arriving) this.updateArriving(head, now)
    else if (this.stage === Stage.Hovering) this.updateHovering(head, now)
    else if (this.stage === Stage.Viewing) this.updateViewing(head, now)
    else this.updateKept(head, now)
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
    Sounds.play("memory_open", this.card.getTransform().getWorldPosition())
    Prompts.show(this.placeName, this.placeLine)
    this.viewFor = this.viewSeconds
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
    this.log("message taken: " + this.placeName)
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
    if (t < this.viewFor) return
    Prompts.show("Go there", "and show it to your chick.")
    this.setStage(Stage.Kept, now)
  }

  // ---- 17: it folds into a small card that stays by the wearer ----

  private updateKept(head: Transform, now: number) {
    const t = Math.min(1, (now - this.stageStart) / FOLD_SEC)
    const ct = this.card.getTransform()
    const spot = this.inFront(head, 50, -22, 20)
    ct.setWorldPosition(vec3.lerp(ct.getWorldPosition(), spot, Math.min(1, getDeltaTime() * 3)))
    this.face(ct, head)
    ct.setLocalScale(this.cardScale.uniformScale(3.2 - 2.6 * this.smooth(t)))
  }

  private leaveStart = 0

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
