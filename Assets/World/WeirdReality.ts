// After the desk the dove stops leading: the wearer explores a weird reality and takes pictures.
//  - Eyes float around and turn to watch the wearer.
//  - Two clouds made of other pictures (night, sea, sunset, sky) drift high up: poke one, it changes.
//  - It rains tiny men in bowler hats (Golconda). Hold out a palm under one, or pinch it: CAUGHT, he
//    stands on the hand. POKE him: he tips his hat. PINCH and PULL up (or keep pinching): he grows,
//    jumps down and becomes life-size.
//  - The life-size man has the wrong head (a cloud). POKE it off. Floating heads drift around him
//    (apple, eye, face sphere, bowler hat, birdcage): PINCH one and carry it to his neck, or just poke
//    one: it flies onto his neck. Poke the head on his neck to take it off again.
// Mouse in the editor: click = pinch/poke, hold the button = keep pinching. The caught man stands
// low in front of you when no hand is tracked.
// A journey in three goals (1/3 catch a man, 2/3 give him a new head, 3/3 take his picture). Then the
// end: a green apple flies at your face, everything goes black, the weird world is gone, and you wake
// in the normal world: "Ceci n'est pas une l'eau!" (That was not the water!).
// Placeholder shapes from the sphere mesh until the models are set (the *Prefab inputs).
// begin(center) starts it; clear() removes everything.
import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import { Floor } from "../Core/Scripts/Floor"
import { GameBus } from "../Core/Scripts/GameBus"
import { Head } from "../Core/Scripts/Head"
import { Prompts } from "../Core/Scripts/Prompts"
import { Sounds } from "../Core/Scripts/Sounds"
import { SkyWater } from "./SkyWater"
import { SquishThing } from "./Squish"
import { StoryVoice } from "./StoryVoice"

const TINY_CM = 9 // a caught man, standing on the palm
const FULL_CM = 180 // a grown man
const GROW_PULL_CM = 22 // pull the hat this far up: he jumps down and grows
const RAIN_EVERY = 1.4
const RAIN_MAX = 5
const FLOOR_MEN_MAX = 6
const FALL_SPEED = 22
const EYES = 2
const CLOUDS = 2
const TAP_SEC = 0.35
const NECK_SNAP_CM = 28

type ManState = "fall" | "floor" | "held" | "jump" | "grow" | "walk" | "stand"

interface Man {
  root: SceneObject
  legs: SceneObject[]
  arms: SceneObject[]
  hat: SceneObject
  h: number
  state: ManState
  pos: vec3
  t: number
  phase: number
  hand: "left" | "right" | null
  lostT: number
  hatT: number
  lastPoke: number
  pinchY: number | null
  anim: AnimationPlayer | null
  walking: boolean
  grip: SceneObject
  gripShape: SphereShape
  gripCol: ColliderComponent
  pressT: number
  pressing: boolean
  pressFrom: vec3 | null
  pull: number
  jumpFrom: vec3
  jumpTo: vec3
}

interface HeadThing {
  kind: string
  root: SceneObject
  home: vec3
  pos: vec3
  held: boolean
  onNeck: boolean
  phase: number
  watches: boolean
  pressAt: number
  pressFrom: vec3
  squish: SquishThing | null
}

interface PictureCloud {
  root: SceneObject
  puffs: RenderMeshVisual[]
  home: vec3
  pic: number
  phase: number
  pop: number
}

@component
export class WeirdReality extends BaseScriptComponent {
  @input
  @hint("Sphere mesh (placeholder shapes)")
  sphereMesh: RenderMesh

  @input
  @hint("A material to clone and colour per part")
  material: Material

  @input
  @allowUndefined
  @hint("Sky picture: some tiny men are made of sky")
  skyTexture: Texture

  @input
  @allowUndefined
  @hint("The headless man model (GLB prefab, about 180 cm); placeholder shapes when empty")
  manPrefab: ObjectPrefab

  @input
  @allowUndefined
  eyePrefab: ObjectPrefab

  @input
  @allowUndefined
  faceSpherePrefab: ObjectPrefab

  @input
  @allowUndefined
  hatPrefab: ObjectPrefab

  @input
  @allowUndefined
  cloudPrefab: ObjectPrefab

  @input
  @allowUndefined
  cagePrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("The green apple that ends it (flies into your face)")
  applePrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("A pigeon's head: give the man one and he becomes a keeper")
  pigeonHeadPrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("Leaf pigeons standing around: poke them, stretch them, burst them")
  leafPigeonPrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("The stone pigeon of the monument, at the end")
  stonePigeonPrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("Pictures for the clouds (poke a cloud: the next picture)")
  cloudTextures: Texture[]

  @input
  @hint("TEST: start it 2 s after the lens starts, catch and grow a man and swap his head by itself")
  testAtStart: boolean = false

  private meshR = 1
  private active = false
  private root: SceneObject | null = null
  private center = vec3.zero()
  private men: Man[] = []
  private eyes: SceneObject[] = []
  private rainT = 0
  private held: Man | null = null
  private big: Man | null = null
  private wrongHead: SceneObject | null = null
  private heads: HeadThing[] = []
  private neckThing: HeadThing | null = null
  private told: { [k: string]: boolean } = {}
  private skyMat: Material | null = null
  private testMode = false
  private editor = global.deviceInfoSystem.isEditor()
  private clouds: PictureCloud[] = []
  private ending = false
  private headPlacedAt = -1
  private apple: SceneObject | null = null
  private appleT = -1
  private appleFrom = vec3.zero()
  private dark: SceneObject | null = null
  private darkMat: Material | null = null
  private darkT = -1
  private cloudMats: Material[] = []

  onAwake(): void {
    if (this.sphereMesh) SquishThing.defaultSphere = this.sphereMesh
    this.createEvent("OnStartEvent").bind(() => {
      if (this.sphereMesh) {
        const a = this.sphereMesh.aabbMax
        this.meshR = Math.max(0.001, Math.max(a.x, a.y, a.z))
      }
      if (this.skyTexture && this.material) this.skyMat = SkyWater.skyMaterial(this.material, this.skyTexture)
      print("[WeirdReality] ready")
      if (this.testAtStart) this.runTest()
    })
    this.createEvent("UpdateEvent").bind(() => this.update())
    // 3/3: the picture of the new man is taken (it flies off as a bird): the end comes.
    GameBus.onCourierDeparted.add(() => {
      if (this.active && !this.ending && this.neckThing) this.later(2.5, () => this.theEnd())
    })
  }

  private later(sec: number, fn: () => void): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(sec)
  }

  isActive(): boolean {
    return this.active
  }

  /** The weird reality begins around this point (the desk). */
  begin(center: vec3): void {
    if (this.active) return
    this.active = true
    this.ending = false
    this.monumentDone = false
    this.headPlacedAt = -1
    this.center = center
    this.root = global.scene.createSceneObject("WeirdReality")
    for (let i = 0; i < EYES; i++) {
      const a = (i / EYES) * Math.PI * 2 + 0.6
      const p = center.add(new vec3(Math.cos(a) * 170, Floor.y() + 150 + i * 25 - center.y, Math.sin(a) * 170))
      const e = this.eye(this.root, 18)
      e.getTransform().setWorldPosition(p)
      this.eyes.push(e)
      this.squish.push(new SquishThing(e, 12, e.getChildrenCount() === 1 ? e.getChild(0) : e, this.sphereMesh))
    }
    this.buildClouds(center)
    this.rainT = 0
    Prompts.show("1/3  It is raining men", "Catch one: hold out your palm under him, or pinch him")
    this.buildProps(center)
    print("[WeirdReality] begins at " + center.toString())
  }

  clear(): void {
    this.active = false
    if (this.root && !isNull(this.root)) this.root.destroy()
    this.root = null
    this.men = []
    this.eyes = []
    this.clouds = []
    this.heads = []
    this.held = null
    this.big = null
    this.wrongHead = null
    this.neckThing = null
    for (const q of this.squish) q.destroy()
    this.squish = []
  }

  // ---------------- leaf pigeons: poke, stretch, burst ----------------
  private squish: SquishThing[] = []

  /** A few leaf pigeons stand around the place: everything here can be poked and stretched. */
  private buildProps(center: vec3): void {
    if (!this.root || !this.leafPigeonPrefab) return
    const eye = Head.position()
    const toMe = new vec3(eye.x - center.x, 0, eye.z - center.z)
    const f = toMe.length > 1 ? toMe.normalize() : new vec3(0, 0, 1)
    const side = f.cross(vec3.up()).normalize()
    const spots = [side.uniformScale(-130).add(f.uniformScale(40)), side.uniformScale(140).add(f.uniformScale(10)), side.uniformScale(-60).add(f.uniformScale(-110))]
    for (let i = 0; i < spots.length; i++) {
      const size = 42 + i * 8
      const o = global.scene.createSceneObject("LeafPigeon" + i)
      o.setParent(this.root)
      const model = global.scene.createSceneObject("Model")
      model.setParent(o)
      this.fit(model, this.leafPigeonPrefab, size, false)
      const at = center.add(spots[i])
      o.getTransform().setWorldPosition(new vec3(at.x, Floor.y() + size / 2, at.z))
      o.getTransform().setWorldRotation(quat.lookAt(new vec3(-spots[i].x, 0, -spots[i].z).normalize(), vec3.up()))
      const q = new SquishThing(o, size * 0.45, model, this.sphereMesh)
      let first = true
      q.onPoke = () => {
        if (first) Prompts.flash("A leaf that is a bird", "Pinch it and pull. Pull hard.", 3)
        first = false
      }
      q.onBurst = () => Prompts.flash("Pop!", "It grows back", 2)
      this.squish.push(q)
    }
  }

  // ---------------- per frame ----------------

  private update(): void {
    const dt = Math.min(0.1, getDeltaTime())
    const now = getTime()
    this.updateEnd(dt)
    for (const q of this.squish) q.update(dt)
    if (this.monument) this.updateMonument(dt)
    if (!this.active || !this.root) return
    // No picture after a while: the end comes anyway.
    if (!this.ending && this.headPlacedAt > 0 && now - this.headPlacedAt > 45) this.theEnd()
    const head = Head.position()
    // Eyes: float and watch.
    for (let i = 0; i < this.eyes.length; i++) {
      const e = this.eyes[i]
      const tr = e.getTransform()
      const base = tr.getWorldPosition()
      const p = base.add(new vec3(Math.sin(now * 0.3 + i) * 0.25, Math.sin(now * 0.7 + i * 2) * 0.15, Math.cos(now * 0.3 + i) * 0.25))
      tr.setWorldPosition(p)
      this.watch(e, p)
    }
    this.updateClouds(dt, now)
    // Rain: a few at a time, none while one is held, only now and then once a big man stands.
    this.rainT -= dt
    const falling = this.men.filter((m) => m.state === "fall").length
    if (this.rainT <= 0 && falling < (this.big ? 2 : RAIN_MAX) && !this.held && !this.ending) {
      this.rainT = this.big ? RAIN_EVERY * 4 : RAIN_EVERY
      const a = Math.random() * Math.PI * 2
      const r = 25 + Math.random() * 90
      const p = head.add(new vec3(Math.cos(a) * r, 60 + Math.random() * 30, Math.sin(a) * r))
      this.men.push(this.makeMan(p, TINY_CM, Math.random() < 0.3))
    }
    for (const m of this.men.slice()) this.updateMan(m, dt, now)
    // Too many on the floor: the oldest goes.
    const onFloor = this.men.filter((m) => m.state === "floor")
    if (onFloor.length > FLOOR_MEN_MAX) this.removeMan(onFloor[0])
    this.updateHeads(dt, now)
  }

  private updateMan(m: Man, dt: number, now: number): void {
    m.t += dt
    const tr = m.root.getTransform()
    const floorY = Floor.y()
    if (m.state === "fall") {
      m.pos = m.pos.add(new vec3(Math.sin(now * 1.3 + m.phase) * 4 * dt, -FALL_SPEED * dt, Math.cos(now * 1.1 + m.phase) * 4 * dt))
      if (!this.held && !this.testMode) {
        const hand = this.palmUnder(m.pos)
        if (hand) this.catchMan(m, hand)
      }
      if (m.state === "fall" && m.pos.y <= floorY) {
        m.pos = new vec3(m.pos.x, floorY, m.pos.z)
        m.state = "floor"
        m.t = 0
      }
      tr.setWorldRotation(quat.angleAxis(now * 0.4 + m.phase, vec3.up()))
    } else if (m.state === "floor") {
      tr.setWorldRotation(Head.faceUser(m.pos))
    } else if (m.state === "held") {
      this.updateHeld(m, dt, now)
    } else if (m.state === "jump") {
      const u = Math.min(1, m.t / 1.1)
      const p = vec3.lerp(m.jumpFrom, m.jumpTo, u)
      m.pos = p.add(new vec3(0, Math.sin(u * Math.PI) * 30, 0))
      tr.setWorldRotation(Head.faceUser(m.pos))
      if (u >= 1) {
        m.state = "grow"
        m.t = 0
        Sounds.play("hatch_pop", m.pos)
      }
    } else if (m.state === "grow") {
      const u = Math.min(1, m.t / 1.6)
      const k = u * u * (3 - 2 * u)
      m.h = m.h + (FULL_CM - m.h) * Math.min(1, k * 0.25 + (u >= 1 ? 1 : 0))
      if (u >= 1) {
        m.h = FULL_CM
        m.state = "walk"
        m.t = 0
        m.jumpFrom = m.pos
      }
      tr.setWorldRotation(Head.faceUser(m.pos))
    } else if (m.state === "walk") {
      // He walks a few steps toward the wearer, then stops.
      const to = Head.position().sub(m.pos)
      const flat = new vec3(to.x, 0, to.z)
      if (flat.length > 115 && m.t < 3.5) {
        m.pos = m.pos.add(flat.normalize().uniformScale(dt * 45))
      } else {
        m.state = "stand"
        m.t = 0
        this.standUp(m)
      }
      if (!m.anim) {
        for (let i = 0; i < m.legs.length; i++) {
          m.legs[i].getTransform().setLocalRotation(quat.angleAxis(Math.sin(m.t * 7 + i * Math.PI) * 0.35, vec3.right()))
        }
      }
      tr.setWorldRotation(Head.faceUser(m.pos))
    } else if (m.state === "stand") {
      tr.setWorldRotation(Head.faceUser(m.pos))
      // A slow, stiff sway.
      for (let i = 0; i < m.arms.length; i++) {
        m.arms[i].getTransform().setLocalRotation(quat.angleAxis(Math.sin(now * 0.8 + i * 3) * 0.05, vec3.right()))
      }
    }
    // The hat floats a little above the empty collar and bobs.
    const lift = m.hatT > 0 ? Math.sin(Math.min(1, (now - m.hatT) / 0.9) * Math.PI) * 18 : 0
    m.hat.getTransform().setLocalPosition(new vec3(0, 178 + Math.sin(now * 2 + m.phase) * 2 + lift, 0))
    m.hat.getTransform().setLocalRotation(quat.angleAxis(lift * 0.02, vec3.right()))
    tr.setWorldPosition(m.pos)
    const s = m.h / FULL_CM
    tr.setWorldScale(new vec3(s, s, s))
    const walking = m.state === "walk"
    if (m.anim && m.walking !== walking) {
      m.walking = walking
      try {
        if (walking) m.anim.resumeAll()
        else m.anim.pauseAll()
      } catch (e) {}
    }
    if (!m.anim && !walking && m.state !== "stand") for (const l of m.legs) l.getTransform().setLocalRotation(quat.quatIdentity())
    // The grip (what a pinch, a poke or the mouse hits) wraps his body; none once he is life-size.
    const gripOn = m.state === "fall" || m.state === "floor" || m.state === "held"
    if (m.grip.enabled !== gripOn) m.grip.enabled = gripOn
    if (gripOn) {
      m.grip.getTransform().setWorldPosition(m.pos.add(new vec3(0, m.h * 0.55, 0)))
      const r = Math.max(6, m.h * 0.45)
      if (Math.abs(m.gripShape.radius - r) > 0.5) {
        m.gripShape.radius = r
        m.gripCol.shape = m.gripShape
      }
    }
  }

  private updateHeld(m: Man, dt: number, now: number): void {
    const tr = m.root.getTransform()
    let palm: vec3 | null = null
    let other: any = null
    try {
      const data = HandInputData.getInstance()
      const h = data.getHand(m.hand || "right")
      if (h && h.isTracked()) palm = h.getPalmCenter()
      const o = data.getHand(m.hand === "left" ? "right" : "left")
      if (o && o.isTracked()) other = o
    } catch (e) {}
    if (!palm && (this.editor || this.testMode)) {
      // No tracked hand (the editor): he stands low in front of you.
      palm = Head.inFront(38, -16, 6)
    }
    if (m.pressing) {
      m.pressT += dt
      const hold = m.pressT > TAP_SEC ? (m.pressT - TAP_SEC) * 14 : 0
      this.stretchMan(m, Math.max(m.pull, hold))
      if (m.state !== "held") return
    }
    if (!palm) {
      m.lostT += dt
      if (m.lostT > 1.5) {
        // The hand went away: he falls again.
        m.state = "fall"
        this.held = null
      }
      return
    }
    m.lostT = 0
    if (palm) m.pos = palm.add(new vec3(0, 1.5, 0))
    tr.setWorldRotation(Head.faceUser(m.pos))
    if (!other) return
    // POKE (the other index fingertip touches his coat): he tips his hat.
    const tip: vec3 | null = other.indexTip ? other.indexTip.position : null
    const body = m.pos.add(new vec3(0, m.h * 0.55, 0))
    if (tip && tip.distance(body) < Math.max(3.5, m.h * 0.35) && now - m.lastPoke > 1) {
      this.pokeMan(m)
    }
    // STRETCH (pinch his hat and pull up): he grows.
    const pinching = other.isPinching && other.isPinching()
    const hatPos = m.pos.add(new vec3(0, m.h * 1.0, 0))
    if (pinching && tip) {
      if (m.pinchY === null && tip.distance(hatPos) < Math.max(6, m.h * 0.4)) {
        m.pinchY = tip.y
        Sounds.play("egg_select", hatPos)
      }
      if (m.pinchY !== null) this.stretchMan(m, tip.y - m.pinchY)
    } else if (m.pinchY !== null) {
      m.pinchY = null
    } else if (m.h > TINY_CM && !m.pressing) {
      m.h = Math.max(TINY_CM, m.h - dt * 40)
    }
  }

  private pokeMan(m: Man): void {
    m.lastPoke = getTime()
    m.hatT = getTime()
    Sounds.play("chick_chirp", m.pos)
    if (!this.told.poked) {
      this.told.poked = true
      Prompts.show("He tips his hat", "Now pinch him and pull up, or keep pinching, to make him grow")
    }
  }

  private stretchMan(m: Man, pullCm: number): void {
    m.h = TINY_CM * (1 + Math.max(0, pullCm) / 6)
    if (pullCm >= GROW_PULL_CM) this.jumpDown(m)
  }

  /** A pinch, a poke or a mouse click on a man. */
  private pressMan(m: Man, e: any): void {
    if (m.state === "fall" || m.state === "floor") {
      if (this.held) return
      const side = e && e.interactor && e.interactor.inputType === 2 ? "left" : "right"
      this.catchMan(m, side)
      return
    }
    if (m.state !== "held") return
    m.pressing = true
    m.pressT = 0
    m.pull = 0
    m.pressFrom = this.handPoint(e)
    if (getTime() - m.lastPoke > 0.6) this.pokeMan(m)
  }

  private dragMan(m: Man, e: any): void {
    if (!m.pressing || !m.pressFrom) return
    const p = this.handPoint(e)
    if (p && p.distance(m.pressFrom) < 80) m.pull = Math.max(0, p.y - m.pressFrom.y)
  }

  private releaseMan(m: Man): void {
    m.pressing = false
    m.pull = 0
  }

  /** He jumps off the hand to the floor in front of the wearer and grows to life size. */
  private jumpDown(m: Man): void {
    m.pinchY = null
    m.pressing = false
    m.state = "jump"
    m.t = 0
    m.hand = null
    this.held = null
    m.jumpFrom = m.pos
    m.jumpTo = Floor.below(Head.inFront(150, 0, 0))
    Sounds.play("egg_place", m.pos)
    Prompts.flash("He is growing!", "", 3)
    // An old big man steps out of the way.
    if (this.big) this.removeMan(this.big)
    this.big = m
  }

  private catchMan(m: Man, hand: "left" | "right"): void {
    m.state = "held"
    m.hand = hand
    m.t = 0
    this.held = m
    Sounds.play("card_catch", m.pos)
    if (!this.told.caught) {
      this.told.caught = true
      Prompts.show("You caught one!", "Poke him")
    }
    print("[WeirdReality] caught a tiny man on the " + hand + " palm")
  }

  /** A tracked palm, facing up, just under a falling man. */
  private palmUnder(p: vec3): "left" | "right" | null {
    const sides: ("left" | "right")[] = ["right", "left"]
    for (const side of sides) {
      try {
        const h = HandInputData.getInstance().getHand(side)
        if (!h || !h.isTracked()) continue
        const palm = h.getPalmCenter()
        if (!palm) continue
        const dx = p.x - palm.x
        const dz = p.z - palm.z
        const dy = p.y - palm.y
        if (Math.sqrt(dx * dx + dz * dz) < 8 && dy > -3 && dy < 10) return side
      } catch (e) {
        return null
      }
    }
    return null
  }

  // ---------------- the big man and his heads ----------------

  /** Life size: the wrong head (a cloud) sits on his collar. Poke it off. */
  private standUp(m: Man): void {
    if (!this.root) return
    const neck = this.neck(m)
    const cloud = this.makeThing("cloud", 30)
    cloud.getTransform().setWorldPosition(neck)
    this.wrongHead = cloud
    m.hat.enabled = false
    const inter = this.grabbable(cloud, 18)
    inter.onTriggerStart.add(() => this.popWrongHead())
    Prompts.focusOn(() => (this.big ? this.neck(this.big) : null))
    Prompts.show("2/3  Something is wrong with his head", "Poke it off")
    print("[WeirdReality] a life-size man with a cloud for a head")
  }

  private popWrongHead(): void {
    const c = this.wrongHead
    if (!c || isNull(c) || !this.big) return
    this.wrongHead = null
    Sounds.play("egg_crack", c.getTransform().getWorldPosition())
    // It floats away and is gone.
    const from = c.getTransform().getWorldPosition()
    const ev = this.createEvent("UpdateEvent")
    let t = 0
    ev.bind(() => {
      t += getDeltaTime()
      if (isNull(c)) return
      c.getTransform().setWorldPosition(from.add(new vec3(0, t * 60, 0)))
      const k = Math.max(0.01, 1 - t / 1.5)
      c.getTransform().setLocalScale(new vec3(k, k, k))
      if (t > 1.5) {
        c.destroy()
        ev.enabled = false
      }
    })
    this.offerHeads()
  }

  /** Heads to choose from float around him: pinch one and put it on his neck. */
  private offerHeads(): void {
    if (!this.big || !this.root) return
    const kinds = ["apple", "eye", this.pigeonHeadPrefab ? "pigeon" : "face", "hat", "cage"]
    const neck = this.neck(this.big)
    const toMe = Head.position().sub(neck)
    const flat = new vec3(toMe.x, 0, toMe.z).normalize()
    const side = flat.cross(vec3.up()).normalize()
    for (let i = 0; i < kinds.length; i++) {
      // An arc around him, none in front of his neck: left and right, and one high above.
      const xs = [-115, -65, 0, 65, 115]
      const ys = [-20, 15, 55, 15, -20]
      const home = neck.add(side.uniformScale(xs[i])).add(flat.uniformScale(i === 2 ? 0 : 25)).add(new vec3(0, ys[i], 0))
      const size = kinds[i] === "hat" ? 26 : kinds[i] === "cage" ? 28 : 22
      const o = this.makeThing(kinds[i], size)
      o.getTransform().setWorldPosition(home)
      const ht: HeadThing = {
        kind: kinds[i], root: o, home, pos: home, held: false, onNeck: false, phase: Math.random() * 6,
        watches: kinds[i] === "eye" || kinds[i] === "face" || kinds[i] === "pigeon", pressAt: 0, pressFrom: home,
        squish: null,
      }
      // Heads squash when poked; held still, they stretch until they burst (and grow back).
      ht.squish = new SquishThing(o, size * 0.5, o.getChildrenCount() === 1 ? o.getChild(0) : o, this.sphereMesh, false)
      this.squish.push(ht.squish)
      const inter = this.grabbable(o, size * 0.6)
      inter.onTriggerStart.add(() => {
        ht.held = true
        ht.pressAt = getTime()
        ht.pressFrom = ht.pos
        Sounds.play("egg_select", ht.pos)
      })
      inter.onTriggerUpdate.add((e) => {
        const p = this.handPoint(e)
        if (p && ht.held) ht.pos = p
      })
      const release = () => {
        if (!ht.held) return
        ht.held = false
        const tap = getTime() - ht.pressAt < TAP_SEC || ht.pos.distance(ht.pressFrom) < 4
        if (ht.squish) {
          ht.squish.holdStill(0)
          if (ht.squish.isBurst()) return
          if (tap) ht.squish.poke()
        }
        if (tap) {
          // A poke (or a click): on his neck it comes off; anywhere else it flies onto his neck.
          ht.pos = ht.pressFrom
          if (ht.onNeck) {
            ht.onNeck = false
            this.neckThing = null
            Sounds.play("egg_crack", ht.pos)
          } else {
            this.putOnNeck(ht)
          }
          return
        }
        if (ht.onNeck) {
          ht.onNeck = false
          this.neckThing = null
        }
        this.dropHead(ht)
      }
      inter.onTriggerEnd.add(release)
      inter.onTriggerCanceled.add(release)
      this.heads.push(ht)
    }
    Prompts.show("2/3  Give him a new head", "A pigeon's head makes him a keeper. Poke one, or carry it to his neck")
  }

  private dropHead(ht: HeadThing): void {
    if (!this.big) return
    const neck = this.neck(this.big)
    if (ht.pos.distance(neck) < NECK_SNAP_CM) this.putOnNeck(ht)
    else ht.home = ht.pos
  }

  private putOnNeck(ht: HeadThing): void {
    if (!this.big) return
    const neck = this.neck(this.big)
    {
      // The old one floats back home.
      if (this.neckThing && this.neckThing !== ht) {
        this.neckThing.onNeck = false
        this.neckThing.pos = this.neckThing.home
      }
      ht.onNeck = true
      this.neckThing = ht
      Sounds.play("hatch_pop", neck)
      Prompts.focusOn(null)
      Prompts.show("3/3  A new man! Take his picture", this.editor ? "The Photo button, low on the left" : "Make a frame with both hands")
      if (this.headPlacedAt < 0) this.headPlacedAt = getTime()
      print("[WeirdReality] the man has a " + ht.kind + " for a head")
    }
  }

  private updateHeads(dt: number, now: number): void {
    for (const ht of this.heads) {
      if (isNull(ht.root)) continue
      if (ht.squish && ht.held && ht.pos.distance(ht.pressFrom) < 4) ht.squish.holdStill(now - ht.pressAt)
      const tr = ht.root.getTransform()
      let p = ht.pos
      if (ht.onNeck && this.big && !ht.held) {
        ht.pos = vec3.lerp(ht.pos, this.neck(this.big), Math.min(1, dt * 6))
        p = ht.pos
      } else if (!ht.held) {
        ht.pos = vec3.lerp(ht.pos, ht.home, Math.min(1, dt * 3))
        p = ht.pos.add(new vec3(0, Math.sin(now * 1.2 + ht.phase) * 3, 0))
      }
      tr.setWorldPosition(p)
      if (ht.watches || ht.onNeck) this.watch(ht.root, p)
      else tr.setWorldRotation(quat.angleAxis(now * 0.5 + ht.phase, vec3.up()))
    }
  }

  private neck(m: Man): vec3 {
    // The head sits just above the collar (the collar top is at 158 of 180).
    return m.pos.add(new vec3(0, m.h * (170 / FULL_CM), 0))
  }

  // ---------------- building ----------------

  /** A man in a long coat with an empty collar and a hat floating above it. Built 180 cm tall. */
  private makeMan(at: vec3, heightCm: number, sky: boolean): Man {
    const root = global.scene.createSceneObject("Man")
    root.setParent(this.root)
    const coat = new vec4(0.12, 0.12, 0.14, 1)
    const dark = new vec4(0.06, 0.06, 0.07, 1)
    const shirt = new vec4(0.9, 0.9, 0.88, 1)
    const coatMat = sky && this.skyMat ? this.skyMat : null
    const legs: SceneObject[] = []
    const arms: SceneObject[] = []
    let anim: AnimationPlayer | null = null
    if (this.manPrefab) {
      const holder = global.scene.createSceneObject("Model")
      holder.setParent(root)
      this.fit(holder, this.manPrefab, 158, true)
      anim = this.findAnim(holder)
      if (anim) {
        try {
          anim.pauseAll()
        } catch (e) {}
      }
      if (sky && this.skyTexture) SkyWater.skin(holder, this.material, this.skyTexture)
    } else {
      this.part(root, "Coat", new vec3(0, 112, 0), new vec3(44, 92, 28), coat, coatMat)
      this.part(root, "Collar", new vec3(0, 156, 0), new vec3(17, 8, 17), shirt, null)
      this.part(root, "Inside", new vec3(0, 159, 0), new vec3(12, 3, 12), new vec4(0, 0, 0, 1), null)
      for (const sx of [-1, 1]) {
        const hip = global.scene.createSceneObject("Hip")
        hip.setParent(root)
        hip.getTransform().setLocalPosition(new vec3(sx * 10, 82, 0))
        this.part(hip, "Leg", new vec3(0, -40, 0), new vec3(14, 82, 14), dark, null)
        this.part(hip, "Shoe", new vec3(0, -80, 5), new vec3(12, 6, 22), new vec4(0.02, 0.02, 0.02, 1), null)
        legs.push(hip)
        const sh = global.scene.createSceneObject("Shoulder")
        sh.setParent(root)
        sh.getTransform().setLocalPosition(new vec3(sx * 25, 148, 0))
        this.part(sh, "Arm", new vec3(sx * 3, -34, 0), new vec3(12, 70, 12), coat, coatMat)
        this.part(sh, "Hand", new vec3(sx * 3, -72, 0), new vec3(8, 10, 6), new vec4(0.85, 0.75, 0.68, 1), null)
        arms.push(sh)
      }
    }
    const hat = global.scene.createSceneObject("Hat")
    hat.setParent(root)
    if (this.hatPrefab) {
      const holder = global.scene.createSceneObject("Model")
      holder.setParent(hat)
      this.fit(holder, this.hatPrefab, 26, false)
    } else {
      this.part(hat, "Crown", new vec3(0, 7, 0), new vec3(22, 15, 22), new vec4(0.03, 0.03, 0.03, 1), null)
      this.part(hat, "Brim", new vec3(0, 0.5, 0), new vec3(34, 3, 32), new vec4(0.03, 0.03, 0.03, 1), null)
    }
    const grip = global.scene.createSceneObject("ManGrip")
    grip.setParent(this.root)
    const gripCol = grip.createComponent("Physics.ColliderComponent") as ColliderComponent
    const gripShape = Shape.createSphereShape()
    gripShape.radius = 6
    gripCol.shape = gripShape
    const inter = grip.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7
    inter.colliders = [gripCol]
    const m: Man = {
      root, legs, arms, hat, h: heightCm, state: "fall", pos: at, t: 0, phase: Math.random() * 6.28,
      hand: null, lostT: 0, hatT: 0, lastPoke: -10, pinchY: null, anim, walking: false, grip, gripShape, gripCol,
      pressT: 0, pressing: false, pressFrom: null, pull: 0, jumpFrom: at, jumpTo: at,
    }
    inter.onTriggerStart.add((e) => this.pressMan(m, e))
    inter.onTriggerUpdate.add((e) => this.dragMan(m, e))
    inter.onTriggerEnd.add(() => this.releaseMan(m))
    inter.onTriggerCanceled.add(() => this.releaseMan(m))
    const s = heightCm / FULL_CM
    root.getTransform().setWorldPosition(at)
    root.getTransform().setWorldScale(new vec3(s, s, s))
    return m
  }

  private removeMan(m: Man): void {
    const i = this.men.indexOf(m)
    if (i >= 0) this.men.splice(i, 1)
    if (this.held === m) this.held = null
    if (this.big === m) {
      this.big = null
      for (const ht of this.heads) if (!isNull(ht.root)) ht.root.destroy()
      this.heads = []
      this.neckThing = null
      if (this.wrongHead && !isNull(this.wrongHead)) this.wrongHead.destroy()
      this.wrongHead = null
    }
    if (!isNull(m.grip)) m.grip.destroy()
    if (!isNull(m.root)) m.root.destroy()
  }

  /** A floating thing (a possible head), about sizeCm across. Its +Z looks at the wearer. */
  private makeThing(kind: string, sizeCm: number): SceneObject {
    const o = global.scene.createSceneObject("Thing_" + kind)
    o.setParent(this.root)
    const prefab = kind === "eye" ? this.eyePrefab : kind === "face" ? this.faceSpherePrefab : kind === "hat" ? this.hatPrefab : kind === "cloud" ? this.cloudPrefab : kind === "cage" ? this.cagePrefab : kind === "apple" ? this.applePrefab : kind === "pigeon" ? this.pigeonHeadPrefab : null
    if (prefab) {
      const holder = global.scene.createSceneObject("Model")
      holder.setParent(o)
      this.fit(holder, prefab, sizeCm, false)
      return o
    }
    const k = sizeCm
    if (kind === "apple") {
      this.part(o, "Apple", vec3.zero(), new vec3(k, k * 0.92, k), new vec4(0.2, 0.55, 0.15, 1), null)
      this.part(o, "Stem", new vec3(0, k * 0.5, 0), new vec3(1.5, k * 0.25, 1.5), new vec4(0.3, 0.2, 0.1, 1), null)
    } else if (kind === "eye") {
      this.eyeParts(o, k)
    } else if (kind === "face") {
      this.part(o, "Ball", vec3.zero(), new vec3(k, k, k), new vec4(0.72, 0.55, 0.28, 1), null)
      this.part(o, "Face", new vec3(0, 0, k * 0.46), new vec3(k * 0.3, k * 0.38, k * 0.1), new vec4(0.85, 0.7, 0.62, 1), null)
      for (const sx of [-1, 1]) this.part(o, "Eye", new vec3(sx * k * 0.06, k * 0.04, k * 0.51), new vec3(k * 0.04, k * 0.03, k * 0.02), new vec4(0.1, 0.1, 0.1, 1), null)
    } else if (kind === "hat") {
      this.part(o, "Crown", new vec3(0, k * 0.2, 0), new vec3(k * 0.65, k * 0.45, k * 0.65), new vec4(0.03, 0.03, 0.03, 1), null)
      this.part(o, "Brim", new vec3(0, 0, 0), new vec3(k, k * 0.08, k * 0.95), new vec4(0.03, 0.03, 0.03, 1), null)
    } else if (kind === "cloud") {
      const white = new vec4(0.97, 0.97, 1, 1)
      this.part(o, "Puff", vec3.zero(), new vec3(k * 0.7, k * 0.6, k * 0.6), white, null)
      this.part(o, "Puff", new vec3(-k * 0.3, -k * 0.08, 0), new vec3(k * 0.5, k * 0.42, k * 0.5), white, null)
      this.part(o, "Puff", new vec3(k * 0.32, -k * 0.06, k * 0.05), new vec3(k * 0.48, k * 0.4, k * 0.45), white, null)
    } else if (kind === "cage") {
      const metal = new vec4(0.35, 0.3, 0.22, 1)
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI
        const bar = this.part(o, "Bar", vec3.zero(), new vec3(k * 0.72, k, 0.8), metal, null)
        bar.getTransform().setLocalRotation(quat.angleAxis(a, vec3.up()))
      }
      this.part(o, "Base", new vec3(0, -k * 0.45, 0), new vec3(k * 0.75, k * 0.06, k * 0.75), metal, null)
      this.part(o, "Ring", new vec3(0, k * 0.55, 0), new vec3(k * 0.15, k * 0.15, 1), metal, null)
    }
    return o
  }

  // ---------------- the end ----------------

  /** A green apple flies straight into your face. Black. The weird world is gone. */
  theEnd(): void {
    if (this.ending) return
    this.ending = true
    Prompts.focusOn(null)
    if (this.stonePigeonPrefab && !this.monumentDone) {
      // The last place: a stone pigeon, the monument. "This stone is for us..." Then the apple.
      this.showMonument()
      return
    }
    this.throwApple()
  }

  private monument: SceneObject | null = null
  private monumentT = 0
  private monumentDone = false
  private monumentSquish: SquishThing | null = null

  private showMonument(): void {
    let at = Head.inFront(150, -30, 0)
    // Not inside the man: if he stands there, the monument goes beside him.
    if (this.big && !isNull(this.big.root)) {
      const m = this.big.root.getTransform().getWorldPosition()
      const dx = m.x - at.x
      const dz = m.z - at.z
      if (Math.sqrt(dx * dx + dz * dz) < 110) at = Head.inFront(150, -30, 120)
    }
    const o = global.scene.createSceneObject("StonePigeon")
    const model = global.scene.createSceneObject("Model")
    model.setParent(o)
    this.fit(model, this.stonePigeonPrefab, 60, false)
    o.getTransform().setWorldPosition(new vec3(at.x, Floor.y() + 30, at.z))
    const to = Head.position().sub(at)
    o.getTransform().setWorldRotation(quat.lookAt(new vec3(to.x, 0, to.z).normalize(), vec3.up()))
    o.getTransform().setLocalScale(new vec3(0.01, 0.01, 0.01))
    this.monument = o
    this.monumentT = 0
    Sounds.play("memory_open", at)
    Prompts.show("Au Pigeon Soldat", "To the pigeon soldier. Your dove flies home now")
    GameBus.doveAway.invoke()
    StoryVoice.say(23, () => this.later(1.2, () => this.throwApple()))
    print("[WeirdReality] the monument: a stone pigeon")
  }

  private updateMonument(dt: number): void {
    if (!this.monument) return
    this.monumentT += dt
    const g = Math.min(1, this.monumentT / 1.5)
    const k = 1 - Math.pow(1 - g, 3)
    if (!this.monumentSquish) this.monument.getTransform().setLocalScale(new vec3(k, k, k))
    if (g >= 1 && !this.monumentSquish) {
      const m = this.monument
      this.monumentSquish = new SquishThing(m, 30, m.getChild(0), this.sphereMesh)
      this.squish.push(this.monumentSquish)
    }
  }

  private throwApple(): void {
    this.monumentDone = true
    if (this.monument) {
      if (this.monumentSquish) {
        this.squish = this.squish.filter((q) => q !== this.monumentSquish)
        this.monumentSquish.destroy()
        this.monumentSquish = null
      }
      this.monument.destroy()
      this.monument = null
    }
    Prompts.hide()
    const a = global.scene.createSceneObject("TheApple")
    if (this.applePrefab) {
      const holder = global.scene.createSceneObject("Model")
      holder.setParent(a)
      this.fit(holder, this.applePrefab, 14, false)
    } else {
      this.root = this.root || global.scene.createSceneObject("WeirdReality")
      const k = 14
      this.part(a, "Apple", vec3.zero(), new vec3(k, k * 0.92, k), new vec4(0.35, 0.65, 0.15, 1), null)
      this.part(a, "Leaf", new vec3(2, k * 0.55, 0), new vec3(5, 1, 3), new vec4(0.15, 0.4, 0.1, 1), null)
    }
    this.appleFrom = Head.inFront(320, 10, 40)
    a.getTransform().setWorldPosition(this.appleFrom)
    this.apple = a
    this.appleT = 0
    Sounds.play("egg_place", this.appleFrom)
    print("[WeirdReality] the end: a green apple flies at you")
  }

  private updateEnd(dt: number): void {
    if (this.apple && this.appleT >= 0) {
      this.appleT += dt
      const u = Math.min(1, this.appleT / 1.8)
      const e = u * u * u
      const face = Head.position().add(Head.forward().uniformScale(6))
      const p = vec3.lerp(this.appleFrom, face, e)
      const tr = this.apple.getTransform()
      tr.setWorldPosition(p)
      tr.setWorldRotation(quat.angleAxis(this.appleT * 9, new vec3(0.3, 1, 0.2).normalize()))
      if (u >= 1) {
        // Hit: black.
        Sounds.play("egg_crack", Head.position())
        this.apple.destroy()
        this.apple = null
        this.appleT = -1
        this.clear()
        this.blackOut()
      }
    }
    if (this.dark && this.darkT >= 0) {
      this.darkT += dt
      this.dark.getTransform().setWorldPosition(Head.position())
      // Black for 3 s, then the normal world fades back in over 2.5 s.
      const a = this.darkT < 3 ? 1 : Math.max(0, 1 - (this.darkT - 3) / 2.5)
      if (this.darkMat) this.darkMat.mainPass.baseColor = new vec4(0, 0, 0, a)
      if (this.darkT > 5.5) {
        this.dark.destroy()
        this.dark = null
        this.darkT = -1
        this.wakeUp()
      }
    }
  }

  private blackOut(): void {
    const o = global.scene.createSceneObject("BlackOut")
    const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = this.sphereMesh
    const m = this.material.clone()
    try {
      m.mainPass.baseColor = new vec4(0, 0, 0, 1)
      m.mainPass.blendMode = BlendMode.Normal
      m.mainPass.twoSided = true
      m.mainPass.depthTest = false
      m.mainPass.depthWrite = false
    } catch (e) {}
    v.mainMaterial = m
    try {
      v.setRenderOrder(30000)
    } catch (e) {}
    const k = 40 / (2 * this.meshR)
    o.getTransform().setWorldScale(new vec3(k, k, k))
    o.getTransform().setWorldPosition(Head.position())
    this.dark = o
    this.darkMat = m
    this.darkT = 0
    print("[WeirdReality] black")
  }

  private wakeUp(): void {
    GameBus.photoToBird = false
    Sounds.play("memory_open", Head.position())
    Prompts.show("Ceci n'est pas une l'eau!", "That was not the water!")
    this.later(4, () => StoryVoice.say(24))
    print("[WeirdReality] awake in the normal world: the end")
  }

  /** Clouds made of other pictures, high up and away from the path. Poke one: the next picture. */
  private buildClouds(center: vec3): void {
    const pics: Texture[] = []
    if (this.cloudTextures) for (const t of this.cloudTextures) if (t) pics.push(t)
    if (this.skyTexture) pics.push(this.skyTexture)
    if (pics.length === 0 || !this.material) return
    this.cloudMats = pics.map((t) => SkyWater.skyMaterial(this.material, t))
    const head = Head.position()
    for (let i = 0; i < CLOUDS; i++) {
      const side = i === 0 ? -1 : 1
      const home = new vec3(center.x, head.y + 55 + i * 15, center.z).add(Head.flatRight().uniformScale(side * 150)).add(Head.flatForward().uniformScale(60))
      const root = global.scene.createSceneObject("PictureCloud")
      root.setParent(this.root)
      root.getTransform().setWorldPosition(home)
      const pic = (i * 2) % this.cloudMats.length
      const puffs: RenderMeshVisual[] = []
      if (this.cloudPrefab) {
        // The cloud model, dressed in the picture.
        const holder = global.scene.createSceneObject("Model")
        holder.setParent(root)
        this.fit(holder, this.cloudPrefab, 90, false)
        this.collectVisuals(holder, puffs)
        for (const v of puffs) v.mainMaterial = this.cloudMats[pic]
      }
      const shape = puffs.length > 0 ? [] : [[0, 0, 0, 46], [-26, -6, 4, 34], [27, -5, -3, 36], [8, 12, -6, 30], [-12, 8, 10, 26]]
      for (const q of shape) {
        const o = this.part(root, "Puff", new vec3(q[0], q[1], q[2]), new vec3(q[3], q[3] * 0.82, q[3] * 0.85), new vec4(1, 1, 1, 1), this.cloudMats[pic])
        puffs.push(o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual)
      }
      const c: PictureCloud = { root, puffs, home, pic, phase: Math.random() * 6, pop: 0 }
      const q = new SquishThing(root, 40, root.getChildrenCount() === 1 ? root.getChild(0) : root, this.sphereMesh)
      q.onPoke = () => this.nextPicture(c)
      this.squish.push(q)
      this.clouds.push(c)
    }
  }

  private nextPicture(c: PictureCloud): void {
    if (this.cloudMats.length < 2) return
    c.pic = (c.pic + 1) % this.cloudMats.length
    for (const v of c.puffs) if (v && !isNull(v)) v.mainMaterial = this.cloudMats[c.pic]
    c.pop = 1
    Sounds.play("hatch_pop", c.home)
    if (!this.told.cloud) {
      this.told.cloud = true
      Prompts.flash("The cloud is made of something else now", "", 3)
    }
  }

  private updateClouds(dt: number, now: number): void {
    for (const c of this.clouds) {
      if (isNull(c.root)) continue
      c.pop = Math.max(0, c.pop - dt * 2.5)
      const tr = c.root.getTransform()
      tr.setWorldPosition(c.home.add(new vec3(Math.sin(now * 0.15 + c.phase) * 12, Math.sin(now * 0.4 + c.phase) * 3, 0)))
    }
  }

  private eye(parent: SceneObject, sizeCm: number): SceneObject {
    const o = global.scene.createSceneObject("WatchingEye")
    o.setParent(parent)
    if (this.eyePrefab) {
      const holder = global.scene.createSceneObject("Model")
      holder.setParent(o)
      this.fit(holder, this.eyePrefab, sizeCm, false)
    } else {
      this.eyeParts(o, sizeCm)
    }
    return o
  }

  private eyeParts(o: SceneObject, k: number): void {
    this.part(o, "White", vec3.zero(), new vec3(k, k, k), new vec4(0.93, 0.92, 0.88, 1), null)
    this.part(o, "Iris", new vec3(0, 0, k * 0.44), new vec3(k * 0.45, k * 0.45, k * 0.14), new vec4(0.45, 0.62, 0.75, 1), null)
    this.part(o, "Pupil", new vec3(0, 0, k * 0.5), new vec3(k * 0.2, k * 0.2, k * 0.06), new vec4(0.02, 0.02, 0.02, 1), null)
  }

  /** Turns an object so its +Z (the iris, the face) looks straight at the wearer. */
  private watch(o: SceneObject, p: vec3): void {
    const to = Head.position().sub(p)
    if (to.length < 0.01) return
    o.getTransform().setWorldRotation(quat.lookAt(to.normalize(), vec3.up()))
  }

  private grabbable(o: SceneObject, radius: number): Interactable {
    const collider = o.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = radius
    collider.shape = shape
    const inter = o.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]
    return inter
  }

  private handPoint(e: any): vec3 | null {
    const it = e && e.interactor
    if (!it) return null
    if (it.planecastPoint) return it.planecastPoint
    if (it.endPoint) return it.endPoint
    if (it.targetHitInfo && it.targetHitInfo.hit) return it.targetHitInfo.hit.position
    return null
  }

  private part(parent: SceneObject, name: string, localPos: vec3, sizeCm: vec3, color: vec4, mat: Material | null): SceneObject {
    const o = global.scene.createSceneObject(name)
    o.setParent(parent)
    const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = this.sphereMesh
    if (mat) {
      v.mainMaterial = mat
    } else {
      const m = this.material.clone()
      try {
        m.mainPass.baseColor = color
      } catch (e) {}
      v.mainMaterial = m
    }
    const k = 1 / (2 * this.meshR)
    o.getTransform().setLocalPosition(localPos)
    o.getTransform().setLocalScale(new vec3(sizeCm.x * k, sizeCm.y * k, sizeCm.z * k))
    return o
  }

  private collectVisuals(o: SceneObject, out: RenderMeshVisual[]): void {
    const vs = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (const v of vs) out.push(v)
    for (let i = 0; i < o.getChildrenCount(); i++) this.collectVisuals(o.getChild(i), out)
  }

  private findAnim(o: SceneObject): AnimationPlayer | null {
    const a = o.getComponent("Component.AnimationPlayer") as AnimationPlayer
    if (a) return a
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const f = this.findAnim(o.getChild(i))
      if (f) return f
    }
    return null
  }

  /** Puts a model in the holder, scaled so its largest side (or its height, when standing) is sizeCm, centred (or feet at 0). */
  private fit(holder: SceneObject, prefab: ObjectPrefab, sizeCm: number, standing: boolean): void {
    const wrap = global.scene.createSceneObject("Fit")
    wrap.setParent(holder)
    const inst = prefab.instantiate(wrap)
    let lo = new vec3(1e9, 1e9, 1e9)
    let hi = new vec3(-1e9, -1e9, -1e9)
    const inv = wrap.getTransform().getInvertedWorldTransform()
    const visit = (o: SceneObject) => {
      const comps = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      const skins = o.getComponents("Component.BaseMeshVisual") as any[]
      const all = comps.length > 0 ? comps : skins
      for (const v of all) {
        if (!v || !v.mesh) continue
        const m = inv.mult(o.getTransform().getWorldTransform())
        const a = v.mesh.aabbMin
        const b = v.mesh.aabbMax
        for (let k = 0; k < 8; k++) {
          const c = m.multiplyPoint(new vec3(k & 1 ? b.x : a.x, k & 2 ? b.y : a.y, k & 4 ? b.z : a.z))
          lo = new vec3(Math.min(lo.x, c.x), Math.min(lo.y, c.y), Math.min(lo.z, c.z))
          hi = new vec3(Math.max(hi.x, c.x), Math.max(hi.y, c.y), Math.max(hi.z, c.z))
        }
      }
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    const joints = (o: SceneObject) => {
      // A skinned (rigged) model is drawn by its bones: measure the bones, not the mesh's own box.
      const c = inv.multiplyPoint(o.getTransform().getWorldPosition())
      lo = new vec3(Math.min(lo.x, c.x), Math.min(lo.y, c.y), Math.min(lo.z, c.z))
      hi = new vec3(Math.max(hi.x, c.x), Math.max(hi.y, c.y), Math.max(hi.z, c.z))
      for (let i = 0; i < o.getChildrenCount(); i++) joints(o.getChild(i))
    }
    if (this.findAnim(inst)) {
      const n = inst.getChildrenCount()
      for (let i = 0; i < n; i++) {
        const ch = inst.getChild(i)
        if (!ch.getComponent("Component.RenderMeshVisual")) joints(ch)
      }
      // The joints run from the ankles to about the collar: the model is a little taller.
      sizeCm = sizeCm * 0.93
    } else {
      visit(inst)
    }
    if (lo.x > hi.x) return
    const ext = hi.sub(lo)
    const s = sizeCm / Math.max(0.001, standing ? ext.y : Math.max(ext.x, ext.y, ext.z))
    wrap.getTransform().setLocalScale(new vec3(s, s, s))
    const c = lo.add(hi).uniformScale(0.5)
    inst.getTransform().setLocalPosition(new vec3(-c.x, standing ? -lo.y : -c.y, -c.z))
  }

  // ---------------- test ----------------

  /** Starts it in front of you, catches a man, grows him, pops the cloud and gives him an eye. */
  private runTest(): void {
    this.testMode = true
    const ev = this.createEvent("DelayedCallbackEvent")
    let step = 0
    let waited = 0
    ev.bind(() => {
      step++
      if (step === 1) {
        this.begin(Floor.below(Head.inFront(150, 0, 0)))
        ev.reset(3)
      } else if (step === 2) {
        const m = this.men.find((x) => x.state === "fall") || null
        if (!m) {
          ev.reset(1)
          step--
          return
        }
        this.pressMan(m, null)
        ev.reset(1)
      } else if (step === 3) {
        // A long press, like holding the mouse button down: a poke, then he grows.
        if (this.held) this.pressMan(this.held, null)
        if (this.clouds.length > 0) this.nextPicture(this.clouds[0])
        ev.reset(3.5)
      } else if (step === 4) {
        if (this.big && this.big.state !== "stand" && waited < 12) {
          waited += 0.5
          step--
          ev.reset(0.5)
          return
        }
        print("[WeirdReality] TEST: after the long press: " + (this.big ? "a big man, " + this.big.state + ", " + this.big.h.toFixed(0) + " cm" : "no big man"))
        ev.reset(0.5)
      } else if (step === 5) {
        print("[WeirdReality] TEST: big man " + (this.big ? this.big.state + " " + this.big.h.toFixed(0) + " cm" : "missing"))
        this.popWrongHead()
        ev.reset(1.5)
      } else if (step === 6) {
        const eye = this.heads.find((h) => h.kind === "eye")
        if (eye) this.putOnNeck(eye)
        // Squish: a head held still stretches until it bursts, then grows back.
        const hat = this.heads.find((h) => h.kind === "hat")
        if (hat && hat.squish) {
          hat.squish.poke()
          hat.squish.holdStill(3)
          print("[WeirdReality] TEST: squish " + this.squish.length + " things, hat burst " + hat.squish.isBurst())
          this.later(3.5, () => print("[WeirdReality] TEST: hat grew back " + !hat.squish!.isBurst() + ", enabled " + (hat.root.getChildrenCount() > 0 && hat.root.getChild(0).enabled)))
        }
        // The picture of him: the end.
        GameBus.onCourierDeparted.invoke({ photoId: "test" })
        print("[WeirdReality] TEST: done, heads " + this.heads.length + ", on neck " + (this.neckThing ? this.neckThing.kind : "none"))
      }
    })
    ev.reset(2)
  }
}
