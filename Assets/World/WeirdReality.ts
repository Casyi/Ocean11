// After the desk the dove stops leading: the wearer explores a weird reality and takes pictures.
//  - Eyes float around and turn to watch the wearer.
//  - It rains tiny men in bowler hats (Golconda). Hold out a palm to CATCH one; he stands on the hand.
//    POKE him: he tips his hat. PINCH his hat and PULL up: he grows, jumps down and becomes life-size.
//  - The life-size man has the wrong head (a cloud). POKE it off. Floating heads drift around him
//    (apple, eye, face sphere, bowler hat, birdcage): PINCH one, carry it to his neck, let go: it snaps on.
// Placeholder shapes from the sphere mesh until the models are set (the *Prefab inputs).
// begin(center) starts it; clear() removes everything.
import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import { Floor } from "../Core/Scripts/Floor"
import { Head } from "../Core/Scripts/Head"
import { Prompts } from "../Core/Scripts/Prompts"
import { Sounds } from "../Core/Scripts/Sounds"
import { SkyWater } from "./SkyWater"

const TINY_CM = 9 // a caught man, standing on the palm
const FULL_CM = 180 // a grown man
const GROW_PULL_CM = 22 // pull the hat this far up: he jumps down and grows
const RAIN_EVERY = 0.55
const RAIN_MAX = 14
const FLOOR_MEN_MAX = 18
const FALL_SPEED = 22
const EYES = 3
const NECK_SNAP_CM = 28

type ManState = "fall" | "floor" | "held" | "jump" | "grow" | "stand"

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

  onAwake(): void {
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
  }

  isActive(): boolean {
    return this.active
  }

  /** The weird reality begins around this point (the desk). */
  begin(center: vec3): void {
    if (this.active) return
    this.active = true
    this.center = center
    this.root = global.scene.createSceneObject("WeirdReality")
    for (let i = 0; i < EYES; i++) {
      const a = (i / EYES) * Math.PI * 2 + 0.6
      const p = center.add(new vec3(Math.cos(a) * 170, Floor.y() + 150 + i * 25 - center.y, Math.sin(a) * 170))
      const e = this.eye(this.root, 18)
      e.getTransform().setWorldPosition(p)
      this.eyes.push(e)
    }
    this.rainT = 0
    Prompts.flash("It is raining men", "Hold out your palm, and catch one", 6)
    print("[WeirdReality] begins at " + center.toString())
  }

  clear(): void {
    this.active = false
    if (this.root && !isNull(this.root)) this.root.destroy()
    this.root = null
    this.men = []
    this.eyes = []
    this.heads = []
    this.held = null
    this.big = null
    this.wrongHead = null
    this.neckThing = null
  }

  // ---------------- per frame ----------------

  private update(): void {
    if (!this.active || !this.root) return
    const dt = Math.min(0.1, getDeltaTime())
    const now = getTime()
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
    // Rain (lighter once a big man stands).
    this.rainT -= dt
    const falling = this.men.filter((m) => m.state === "fall").length
    if (this.rainT <= 0 && falling < RAIN_MAX) {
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
        m.state = "stand"
        m.t = 0
        this.standUp(m)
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
    if (!palm && !this.testMode) {
      m.lostT += dt
      if (m.lostT > 1) {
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
    } else if (m.h > TINY_CM) {
      m.h = Math.max(TINY_CM, m.h - dt * 40)
    }
  }

  private pokeMan(m: Man): void {
    m.lastPoke = getTime()
    m.hatT = getTime()
    Sounds.play("chick_chirp", m.pos)
    if (!this.told.poked) {
      this.told.poked = true
      Prompts.show("He tips his hat", "Now pinch his hat and pull up, to make him grow")
    }
  }

  private stretchMan(m: Man, pullCm: number): void {
    m.h = TINY_CM * (1 + Math.max(0, pullCm) / 6)
    if (pullCm >= GROW_PULL_CM) this.jumpDown(m)
  }

  /** He jumps off the hand to the floor in front of the wearer and grows to life size. */
  private jumpDown(m: Man): void {
    m.pinchY = null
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
      Prompts.show("You caught one!", "Poke him with your other hand")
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
    Prompts.show("Something is wrong with his head", "Poke it off")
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
    const kinds = ["apple", "eye", "face", "hat", "cage"]
    const neck = this.neck(this.big)
    const toMe = Head.position().sub(neck)
    const flat = new vec3(toMe.x, 0, toMe.z).normalize()
    const side = flat.cross(vec3.up()).normalize()
    for (let i = 0; i < kinds.length; i++) {
      const u = i / (kinds.length - 1) - 0.5
      const home = neck.add(side.uniformScale(u * 140)).add(flat.uniformScale(45 + Math.abs(u) * -20)).add(new vec3(0, -15 + Math.abs(u) * 30, 0))
      const size = kinds[i] === "hat" ? 26 : kinds[i] === "cage" ? 28 : 22
      const o = this.makeThing(kinds[i], size)
      o.getTransform().setWorldPosition(home)
      const ht: HeadThing = { kind: kinds[i], root: o, home, pos: home, held: false, onNeck: false, phase: Math.random() * 6, watches: kinds[i] === "eye" || kinds[i] === "face" }
      const inter = this.grabbable(o, size * 0.6)
      inter.onTriggerStart.add(() => {
        ht.held = true
        if (ht.onNeck) {
          ht.onNeck = false
          this.neckThing = null
        }
        Sounds.play("egg_select", ht.pos)
      })
      inter.onTriggerUpdate.add((e) => {
        const p = this.handPoint(e)
        if (p && ht.held) ht.pos = p
      })
      const release = () => {
        if (!ht.held) return
        ht.held = false
        this.dropHead(ht)
      }
      inter.onTriggerEnd.add(release)
      inter.onTriggerCanceled.add(release)
      this.heads.push(ht)
    }
    Prompts.show("Give him a new head", "Pinch one of the floating things, and put it on his neck")
  }

  private dropHead(ht: HeadThing): void {
    if (!this.big) return
    const neck = this.neck(this.big)
    if (ht.pos.distance(neck) < NECK_SNAP_CM) {
      // The old one floats back home.
      if (this.neckThing && this.neckThing !== ht) {
        this.neckThing.onNeck = false
        this.neckThing.pos = this.neckThing.home
      }
      ht.onNeck = true
      this.neckThing = ht
      Sounds.play("hatch_pop", neck)
      Prompts.focusOn(null)
      Prompts.show("A new man!", "Take his picture: make a frame with both hands")
      print("[WeirdReality] the man has a " + ht.kind + " for a head")
    } else {
      ht.home = ht.pos
    }
  }

  private updateHeads(dt: number, now: number): void {
    for (const ht of this.heads) {
      if (isNull(ht.root)) continue
      const tr = ht.root.getTransform()
      let p = ht.pos
      if (ht.onNeck && this.big) {
        p = this.neck(this.big)
        ht.pos = p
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
    if (this.manPrefab) {
      const holder = global.scene.createSceneObject("Model")
      holder.setParent(root)
      this.fit(holder, this.manPrefab, 158, true)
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
    const m: Man = {
      root, legs, arms, hat, h: heightCm, state: "fall", pos: at, t: 0, phase: Math.random() * 6.28,
      hand: null, lostT: 0, hatT: 0, lastPoke: -10, pinchY: null, jumpFrom: at, jumpTo: at,
    }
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
    if (!isNull(m.root)) m.root.destroy()
  }

  /** A floating thing (a possible head), about sizeCm across. Its +Z looks at the wearer. */
  private makeThing(kind: string, sizeCm: number): SceneObject {
    const o = global.scene.createSceneObject("Thing_" + kind)
    o.setParent(this.root)
    const prefab = kind === "eye" ? this.eyePrefab : kind === "face" ? this.faceSpherePrefab : kind === "hat" ? this.hatPrefab : kind === "cloud" ? this.cloudPrefab : kind === "cage" ? this.cagePrefab : null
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
    visit(inst)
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
        this.catchMan(m, "right")
        m.pos = Head.inFront(35, -25, 0)
        ev.reset(1)
      } else if (step === 3) {
        if (this.held) this.pokeMan(this.held)
        ev.reset(1.2)
      } else if (step === 4) {
        if (this.held) this.stretchMan(this.held, GROW_PULL_CM + 1)
        ev.reset(3.5)
      } else if (step === 5) {
        print("[WeirdReality] TEST: big man " + (this.big ? this.big.state + " " + this.big.h.toFixed(0) + " cm" : "missing"))
        this.popWrongHead()
        ev.reset(1.5)
      } else if (step === 6) {
        const eye = this.heads.find((h) => h.kind === "eye")
        if (eye) {
          eye.pos = this.big ? this.neck(this.big) : eye.pos
          this.dropHead(eye)
        }
        print("[WeirdReality] TEST: done, heads " + this.heads.length + ", on neck " + (this.neckThing ? this.neckThing.kind : "none"))
      }
    })
    ev.reset(2)
  }
}
