// BreadTable.ts
// The first place (stop 1): a table with a bottle of sky and a glass that a floating square of sky
// fills forever. The wearer picks up the glass and drinks the sky (bring it to the mouth). Then
// (showBread) a round bread appears: STRETCH it (pinch and pull) into a baguette, POKE it: crumbs,
// and sky pigeons fly in to eat (onCrumbs: the world turns Magritte). Then it is ready for a picture.
//
// Placeholder look until the 3D bread / baguette / table arrive: spheres squashed into shapes.
//
//   table.begin(spot, viewer, { onBaguette, onEating })   build it at spot (cm, world), facing viewer
//   table.doveSpot()                                       where the pet dove stands on the table
//   table.clear()                                          everything goes
//
// @inputs: sphereMesh, material (cloned and coloured per part).

import { SquishThing } from "./Squish"
import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Floor } from "../Core/Scripts/Floor"
import { Head } from "../Core/Scripts/Head"
import { Pigeons, Pigeon } from "../Core/Scripts/Pigeons"
import { Sounds } from "../Core/Scripts/Sounds"
import { SkyStream, SkyWater } from "./SkyWater"

const TABLE_TOP_CM = 75 // table height above the floor
const TOP_W = 90
const TOP_D = 55
const BREAD = new vec3(16, 9, 12) // round loaf (cm)
const BAGUETTE = new vec3(58, 7, 8)
const STRETCH_TO_BAGUETTE_CM = 18 // pull this far and it becomes a baguette
const CRUMBS = 16
const BIRDS = 3
const BIRD_FLY_SEC = 2.6
const EAT_BEFORE_READY_SEC = 5
// Side profiles ([radius, y] cm, bottom up), after Magritte's bottle and wine glass.
const BOTTLE_GLASS = [[0, 0], [3.9, 0], [4.3, 0.5], [4.4, 2], [4.4, 19.5], [4.2, 21.5], [3.4, 24], [2.1, 26.2], [1.5, 27.8], [1.4, 31.2], [1.75, 31.6], [1.75, 32.6], [1.3, 33], [0, 33]]
const BOTTLE_SKY = [[0, 0.6], [3.9, 0.6], [4.05, 2], [4.05, 19.5], [3.85, 21.4], [3.1, 23.8], [1.9, 26], [1.2, 27.8], [1.1, 32.4], [0, 32.4]]
const BOTTLE_TOP = 33
const PORTAL_CM = 26 // the floating square of sky
const GLASS_SHELL = [[0, 0], [3.4, 0], [3.4, 0.35], [0.7, 0.7], [0.45, 2], [0.45, 5.6], [1.0, 6.3], [2.9, 7.6], [3.7, 9.6], [3.9, 12], [3.95, 15], [3.95, 15.2]]
const GLASS_SKY_BASE = 7.0
const GLASS_SKY = [[0, 0], [2.0, 0.4], [3.2, 2.2], [3.6, 4.6], [3.65, 6.4], [0, 6.4]]
const GLASS_SKY_TOP = 6.4

interface Bird {
  obj: SceneObject
  pigeon: Pigeon
  from: vec3
  ctrl: vec3
  to: vec3
  delay: number
  landed: boolean
  phase: number
}

interface Crumb {
  obj: SceneObject
  pos: vec3
  vel: vec3
  rest: boolean
}

@component
export class BreadTable extends BaseScriptComponent {
  @input
  @hint("Sphere mesh (placeholder shapes)")
  sphereMesh: RenderMesh

  @input
  @hint("A material to clone and colour per part")
  material: Material

  @input
  @allowUndefined
  @hint("The table model (a GLB prefab); placeholder boxes when empty")
  tablePrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("The round bread model; a squashed sphere when empty")
  breadPrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("The baguette model; a long sphere when empty")
  baguettePrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("The wine glass model (see-through glass is put on it)")
  glassPrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("The bottle model")
  bottlePrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("A gilded picture frame around the floating square of sky")
  framePrefab: ObjectPrefab

  @input
  @allowUndefined
  @hint("Sky picture for the water in the bottle and the glass")
  skyTexture: Texture

  @input
  @allowUndefined
  @hint("A Text to copy for the line above the bread")
  labelTemplate: Text

  @input
  @hint("TEST: build the table in front of you 2 s after start and play it through by itself")
  testAtStart: boolean = false

  private root: SceneObject | null = null
  private bread: SceneObject | null = null
  private breadBody: SceneObject | null = null
  private stage = 0 // 0 none, 1 bread (stretch it), 2 turning into a baguette, 3 baguette (poke it), 4 crumbs and birds, 5 ready
  private stageT = 0
  private held = false
  private grab: vec3 | null = null
  private pull = 0
  private wobble = 0
  private wobbleVel = 0
  private side = new vec3(1, 0, 0)
  private toViewer = new vec3(0, 0, 1)
  private topCenter = vec3.zero()
  private birds: Bird[] = []
  private crumbs: Crumb[] = []
  private meshR = 1
  private onBaguette: (() => void) | null = null
  private onEating: (() => void) | null = null
  private lastPoke = -10
  private label: SceneObject | null = null
  private loafModel: SceneObject | null = null
  private baguetteShown = false
  private onDrank: (() => void) | null = null
  private onCrumbs: (() => void) | null = null
  private breadShown = false
  private holdT = 0
  private autoDrink = false
  private editor = global.deviceInfoSystem.isEditor()
  private breadAppear = 1
  private glass: SceneObject | null = null
  private glassWater: SceneObject | null = null
  private glassHome = vec3.zero()
  private glassHeld = false
  private glassAt: vec3 | null = null
  private drinkT = 0
  private heldT = 0
  private drank = false
  private glassBack = -1 // 0..1 while it glides back to the table
  private glassBackFrom = vec3.zero()
  private bottle: SceneObject | null = null
  private portal: SceneObject | null = null
  private stream: SkyStream | null = null
  private level = 1

  /** The callbacks for when the wearer is at the table (the table itself is already standing there). */
  arm(cb: { onBaguette?: () => void; onEating?: () => void; onDrank?: () => void; onCrumbs?: () => void }): void {
    this.onCrumbs = cb.onCrumbs || null
    this.onBaguette = cb.onBaguette || null
    this.onEating = cb.onEating || null
    this.onDrank = cb.onDrank || null
  }

  /** A bottle of sky floating tipped over the glass, pouring sky water into it forever (Magritte),
   *  and a wine glass of sky (grabbable; drink = bring it to the mouth). */
  private buildDrinks(root: SceneObject): void {
    const sky = SkyWater.skyMaterial(this.material, this.skyTexture || null)
    const glassMat = SkyWater.glassMaterial(this.material)
    const mesh = (parent: SceneObject, name: string, m: RenderMesh, mat: Material): SceneObject => {
      const o = global.scene.createSceneObject(name)
      o.setParent(parent)
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = m
      v.mainMaterial = mat
      return o
    }
    // The bottle (a wine bottle, 33 cm): a glass shell with sky inside.
    const bottle = global.scene.createSceneObject("SkyBottle")
    bottle.setParent(root)
    mesh(bottle, "BottleSky", SkyWater.lathe(BOTTLE_SKY), sky)
    if (this.bottlePrefab) this.glassModel(bottle, this.bottlePrefab, new vec3(9, BOTTLE_TOP, 9), glassMat)
    else mesh(bottle, "BottleGlass", SkyWater.lathe(BOTTLE_GLASS), glassMat)
    bottle.getTransform().setLocalPosition(new vec3(TOP_W * 0.32, TABLE_TOP_CM, -TOP_D * 0.22))
    this.bottle = bottle
    // The portal: a floating square of sky above the glass; sky water pours out of its lower corner.
    const portal = global.scene.createSceneObject("SkyPortal")
    portal.setParent(root)
    mesh(portal, "PortalSky", SkyWater.square(PORTAL_CM), sky)
    if (this.framePrefab) {
      // A gilded picture frame around the square of sky: a painting that pours.
      const f = global.scene.createSceneObject("PortalFrame")
      f.setParent(portal)
      this.fitFlat(f, this.framePrefab, PORTAL_CM * 1.32)
    }
    this.portal = portal
    // The glass, at the front right of the table, nearer the wearer.
    const glass = global.scene.createSceneObject("SkyGlass")
    glass.setParent(root)
    glass.getTransform().setLocalPosition(new vec3(TOP_W * 0.14, TABLE_TOP_CM, TOP_D * 0.18))
    const water = mesh(glass, "GlassSky", SkyWater.lathe(GLASS_SKY), sky)
    water.getTransform().setLocalPosition(new vec3(0, GLASS_SKY_BASE, 0))
    if (this.glassPrefab) this.glassModel(glass, this.glassPrefab, new vec3(8, 15.2, 8), glassMat)
    else mesh(glass, "GlassShell", SkyWater.lathe(GLASS_SHELL), glassMat)
    const col = glass.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    shape.size = new vec3(14, 22, 14)
    col.shape = shape
    const inter = glass.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7
    inter.colliders = [col]
    inter.onTriggerStart.add((e) => {
      if (this.drank) return
      this.glassHeld = true
      this.glassBack = -1
      this.heldT = 0
      Sounds.play("egg_select", glass.getTransform().getWorldPosition())
      // Mouse in the editor: one click and the glass rises to the mouth and drinks by itself.
      if (this.editor) this.autoDrink = true
      const p = this.handPoint(e)
      this.glassAt = p && !this.editor ? p : glass.getTransform().getWorldPosition().add(new vec3(0, 10, 0))
    })
    inter.onTriggerUpdate.add((e) => {
      if (!this.glassHeld || this.autoDrink) return
      const p = this.handPoint(e)
      if (p) this.glassAt = p
    })
    const letGo = () => {
      if (!this.glassHeld || this.autoDrink) return
      this.glassHeld = false
      this.glassBack = 0
      this.glassBackFrom = glass.getTransform().getWorldPosition()
    }
    inter.onTriggerEnd.add(letGo)
    inter.onTriggerCanceled.add(letGo)
    this.glass = glass
    this.glassWater = water
    this.glassHome = glass.getTransform().getWorldPosition()
    this.stream = new SkyStream(root, sky)
  }

  /** The bottle floats tipped above the glass's place and pours; the stream lands in the glass
   *  (or on the table while the glass is away), and the glass slowly fills up again. */
  private updatePour(dt: number, now: number): void {
    if (!this.portal || isNull(this.portal) || !this.stream) return
    // The portal hangs tilted (a diamond) above and a little behind the glass, gently swaying;
    // its lowest corner is where the sky water comes out.
    const tilt = 0.75 + 0.03 * Math.sin(now * 0.8)
    const rot = quat.angleAxis(tilt, this.toViewer).multiply(quat.lookAt(this.toViewer, vec3.up()))
    // The corner nearest the floor hangs right above the glass, so the sky falls straight in.
    const h = PORTAL_CM / 2
    let low = new vec3(h, h, 0)
    for (const c of [new vec3(h, h, 0), new vec3(-h, h, 0), new vec3(h, -h, 0), new vec3(-h, -h, 0)]) {
      if (rot.multiplyVec3(c).y < rot.multiplyVec3(low).y) low = c
    }
    const spoutAt = this.glassHome.add(new vec3(0, GLASS_SKY_BASE + 26 + 1.2 * Math.sin(now * 1.1), 0))
    const centre = spoutAt.sub(rot.multiplyVec3(low))
    this.portal.getTransform().setWorldPosition(centre)
    this.portal.getTransform().setWorldRotation(rot)
    const dir = vec3.down()
    const g = this.glass && !isNull(this.glass) ? this.glass.getTransform().getWorldPosition() : this.glassHome
    const glassHere = g.distance(this.glassHome) < 4
    // It pours only into the glass: while the glass is taken away to drink, the portal waits.
    this.stream.obj.enabled = glassHere
    if (glassHere) this.stream.update(spoutAt, dir, g.add(new vec3(0, GLASS_SKY_BASE + GLASS_SKY_TOP * this.level, 0)), now)
    // The glass fills up again while it stands under the bottle.
    if (glassHere && this.level < 1 && !this.glassHeld) this.level = Math.min(1, this.level + dt * 0.25)
    this.setLevel(this.level)
  }

  private setLevel(k: number): void {
    if (!this.glassWater || isNull(this.glassWater)) return
    this.glassWater.enabled = k > 0.03
    this.glassWater.getTransform().setLocalScale(new vec3(1, Math.max(0.03, k), 1))
  }

  /** Glass held: follows the hand; near the mouth the sky drains, then the trip starts. */
  private updateGlass(dt: number): void {
    if (!this.glass || isNull(this.glass)) return
    const tr = this.glass.getTransform()
    if (this.glassHeld && this.glassAt) {
      // The hand holds the bowl: the glass's foot hangs below it.
      tr.setWorldPosition(vec3.lerp(tr.getWorldPosition(), this.glassAt.add(new vec3(0, -10, 0)), Math.min(1, dt * 14)))
      this.heldT += dt
      const mouth = Head.position().add(new vec3(0, -9, 0))
      // Mouse in the editor: a held glass lifts itself to the mouth.
      if (this.autoDrink && this.heldT > 0.2) this.glassAt = mouth.add(Head.forward().uniformScale(12)).add(new vec3(0, -6, 0))
      const d = tr.getWorldPosition().add(new vec3(0, 10, 0)).distance(mouth)
      // At the lips (or held up close a while, in case the hand cannot reach): it drinks.
      if (!this.drank && (d < 24 || (d < 45 && this.heldT > 4))) {
        this.drinkT += dt
        const tip = Math.min(1, this.drinkT / 0.4)
        tr.setWorldRotation(quat.lookAt(this.toViewer, vec3.up()).multiply(quat.angleAxis(-tip * 1.1, vec3.right())))
        this.level = Math.max(0, 1 - this.drinkT / 1.4)
        if (this.drinkT >= 1.4) this.drink()
      }
    } else if (this.glassBack >= 0) {
      this.glassBack = Math.min(1, this.glassBack + dt / 0.8)
      const e = this.glassBack * this.glassBack * (3 - 2 * this.glassBack)
      tr.setWorldPosition(vec3.lerp(this.glassBackFrom, this.glassHome, e))
      tr.setWorldRotation(quat.lookAt(this.toViewer, vec3.up()))
      if (this.glassBack >= 1) this.glassBack = -1
    }
  }

  /** The sky is drunk: the glass goes back empty, the baguette crumbles, the sky birds come. */
  private drink(): void {
    if (this.drank) return
    this.drank = true
    this.autoDrink = false
    this.glassHeld = false
    this.glassBack = 0
    this.glassBackFrom = this.glass ? this.glass.getTransform().getWorldPosition() : this.glassHome
    this.level = 0
    Sounds.play("memory_open", Head.position())
    print("[BreadTable] the wearer drank the sky")
    this.say("")
    if (this.onDrank) this.onDrank()
  }

  /** After the drink: a round bread appears on the table, to stretch. */
  showBread(): void {
    if (this.breadShown || !this.bread || isNull(this.bread)) return
    this.breadShown = true
    this.bread.enabled = true
    this.breadAppear = 0
    Sounds.play("hatch_pop", this.topCenter)
    this.say("Pinch the bread and pull")
    print("[BreadTable] a bread appears")
  }

  isBreadShown(): boolean {
    return this.breadShown
  }


  private say(text: string): void {
    if (!this.label || isNull(this.label)) return
    this.label.enabled = text !== ""
    const t = this.label.getComponent("Component.Text") as Text
    if (t) t.text = text
  }

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      if (this.sphereMesh) {
        const s = this.sphereMesh.aabbMax.sub(this.sphereMesh.aabbMin)
        this.meshR = Math.max(0.0001, Math.max(s.x, s.y, s.z) / 2)
      }
      print("[BreadTable] ready")
      if (this.testAtStart) this.runTest()
    })
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  /** Builds the table at `spot` (on the floor), its long side across the wearer's view. */
  begin(spot: vec3, viewer: vec3, cb: { onBaguette?: () => void; onEating?: () => void; onDrank?: () => void; onCrumbs?: () => void } = {}): void {
    this.clear()
    if (!this.sphereMesh || !this.material) {
      print("[BreadTable] no mesh or material")
      return
    }
    this.onBaguette = cb.onBaguette || null
    this.onEating = cb.onEating || null
    this.onDrank = cb.onDrank || null
    this.onCrumbs = cb.onCrumbs || null
    let tv = new vec3(viewer.x - spot.x, 0, viewer.z - spot.z)
    tv = tv.length > 1 ? tv.normalize() : new vec3(0, 0, 1)
    this.toViewer = tv
    this.side = vec3.up().cross(tv).normalize()
    const floorY = Floor.below(spot).y
    const root = global.scene.createSceneObject("BreadTable")
    root.setParent(this.getSceneObject())
    root.getTransform().setWorldPosition(new vec3(spot.x, floorY, spot.z))
    // Long side across the view: local X = side, local Z = toward the wearer.
    root.getTransform().setWorldRotation(quat.lookAt(tv, vec3.up()))
    this.root = root
    const wood = new vec4(0.62, 0.45, 0.3, 1)
    if (this.tablePrefab) {
      const t = global.scene.createSceneObject("TableModel")
      t.setParent(root)
      this.fitModel(t, this.tablePrefab, new vec3(TOP_W, TABLE_TOP_CM, TOP_D), true)
    } else {
    this.part(root, "TableTop", new vec3(0, TABLE_TOP_CM - 2, 0), new vec3(TOP_W, 4, TOP_D), wood)
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      this.part(root, "Leg", new vec3(x * (TOP_W / 2 - 8), (TABLE_TOP_CM - 4) / 2, z * (TOP_D / 2 - 8)), new vec3(4, TABLE_TOP_CM - 4, 4), wood.uniformScale(0.85))
    }
    }
    this.topCenter = new vec3(spot.x, floorY + TABLE_TOP_CM, spot.z)
    // The bread: a round loaf on the middle of the table, poke- and pinch-able.
    const bread = global.scene.createSceneObject("Bread")
    bread.setParent(root)
    bread.getTransform().setLocalPosition(new vec3(0, TABLE_TOP_CM + BREAD.y / 2, 0))
    if (this.breadPrefab) {
      // The holder is sized like the placeholder sphere, so the stretch works the same on the model.
      const h = global.scene.createSceneObject("BreadBody")
      h.setParent(bread)
      h.getTransform().setLocalScale(this.scaleFor(BREAD))
      this.loafModel = global.scene.createSceneObject("Loaf")
      this.loafModel.setParent(h)
      this.fitModel(this.loafModel, this.breadPrefab, new vec3(2 * this.meshR, 2 * this.meshR, 2 * this.meshR), false)
      this.breadBody = h
    } else {
      this.breadBody = this.part(bread, "BreadBody", vec3.zero(), BREAD, new vec4(0.85, 0.6, 0.3, 1))
    }
    const col = bread.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    shape.size = new vec3(BAGUETTE.x + 6, 16, 16)
    col.shape = shape
    const inter = bread.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [col]
    inter.onTriggerStart.add((e) => this.press(e))
    inter.onTriggerUpdate.add((e) => {
      if (!this.held || this.stage !== 1) return
      const p = this.handPoint(e)
      if (p && this.grab) this.pull = Math.abs(p.sub(this.grab).dot(this.side)) + 0.5 * p.sub(this.grab).length
    })
    const release = () => {
      if (!this.held) return
      this.held = false
      if (this.stage === 1) {
        this.wobble = this.pull
        this.wobbleVel = 0
        this.pull = 0
      }
    }
    inter.onTriggerEnd.add(release)
    inter.onTriggerCanceled.add(release)
    this.bread = bread
    if (this.labelTemplate) {
      // The line above the bread: seen from afar, so the wearer knows what the table is for.
      const l = root.copySceneObject(this.labelTemplate.getSceneObject())
      l.name = "BreadLabel"
      l.getTransform().setLocalPosition(new vec3(-TOP_W * 0.25, TABLE_TOP_CM + 20, 0))
      l.getTransform().setWorldScale(this.labelTemplate.getSceneObject().getTransform().getWorldScale().uniformScale(2.2))
      this.label = l
      this.say("Pick up the glass and drink")
    }
    // No bread yet: it comes after the drink.
    bread.enabled = false
    this.breadShown = false
    this.buildDrinks(root)
    this.stage = 1
    this.stageT = 0
    print("[BreadTable] a table with a bread at " + this.topCenter.toString())
  }

  /** Where the pet dove stands: on the table, at the end near the wearer's left. */
  doveSpot(): vec3 {
    return this.topCenter.add(this.side.uniformScale(-TOP_W * 0.32)).add(this.toViewer.uniformScale(6))
  }

  isReady(): boolean {
    return this.stage >= 5
  }

  isActive(): boolean {
    return this.stage > 0
  }

  clear(): void {
    if (this.root && !isNull(this.root)) this.root.destroy()
    this.root = null
    this.bread = null
    this.breadBody = null
    this.label = null
    this.loafModel = null
    this.baguetteShown = false
    this.glass = null
    this.glassWater = null
    this.bottle = null
    this.portal = null
    this.stream = null
    this.level = 1
    this.glassHeld = false
    this.drank = false
    this.drinkT = 0
    this.glassBack = -1
    this.birds = []
    for (const q of this.squish) q.destroy()
    this.squish = []
    this.crumbs = []
    this.stage = 0
    this.held = false
  }

  /** A pinch (stretch) on the bread, or a poke on the baguette. */
  private press(e: any): void {
    const now = getTime()
    if (this.stage === 1 && this.breadShown) {
      this.held = true
      this.grab = this.handPoint(e) || (this.bread ? this.bread.getTransform().getWorldPosition() : null)
      this.pull = 0
      Sounds.play("egg_select", this.topCenter)
      return
    }
    if (this.stage === 3) {
      if (now - this.lastPoke < 0.4) return
      this.lastPoke = now
      this.dropCrumbs()
      if (this.onCrumbs) this.onCrumbs()
    }
  }

  /** Stretched far enough: the loaf becomes a baguette. */
  private becomeBaguette(): void {
    this.stage = 2
    this.stageT = 0
    this.held = false
    Sounds.play("hatch_pop", this.topCenter)
    print("[BreadTable] the bread is a baguette now")
  }

  private dropCrumbs(): void {
    this.say("")
    this.stage = 4
    this.stageT = 0
    Sounds.play("egg_crack", this.topCenter)
    const top = this.topCenter.y
    for (let i = 0; i < CRUMBS; i++) {
      const along = (Math.random() - 0.5) * BAGUETTE.x
      const p = this.topCenter.add(this.side.uniformScale(along)).add(new vec3(0, BAGUETTE.y, 0))
      const out = this.toViewer.uniformScale((Math.random() - 0.3) * 60).add(this.side.uniformScale((Math.random() - 0.5) * 40))
      const size = new vec3(1.6, 1.2, 1.4).uniformScale(0.8 + Math.random() * 0.6)
      let o: SceneObject
      if (this.breadPrefab) {
        // A crumb is a tiny piece of the bread model.
        o = global.scene.createSceneObject("Crumb")
        o.setParent(this.root!)
        this.fitModel(o, this.breadPrefab, size, false)
        o.getTransform().setLocalRotation(quat.angleAxis(Math.random() * 6.28, new vec3(Math.random(), 1, Math.random()).normalize()))
      } else {
        o = this.part(this.root!, "Crumb", vec3.zero(), size, new vec4(0.9, 0.7, 0.4, 1))
      }
      o.getTransform().setWorldPosition(p)
      this.crumbs.push({ obj: o, pos: p, vel: out.add(new vec3(0, 60 + Math.random() * 40, 0)), rest: false })
    }
    // Sky birds come to eat: from up and away, landing around the crumbs.
    for (let i = 0; i < BIRDS; i++) {
      const o = global.scene.createSceneObject("TableBird" + i)
      o.setParent(this.root!)
      const p = Pigeons.dress(o, { lengthCm: 24 + 4 * Math.random(), growth: 1, clip: "Flap", name: "TableBird", sky: true })
      if (!p) {
        o.destroy()
        continue
      }
      const s = i - (BIRDS - 1) / 2
      const to = new vec3(this.topCenter.x, top, this.topCenter.z)
        .add(this.side.uniformScale(s * 22 + 8))
        .add(this.toViewer.uniformScale(i % 2 === 0 ? 12 : -10))
      const from = to.add(this.side.uniformScale((s >= 0 ? 1 : -1) * 260)).add(this.toViewer.uniformScale(-200)).add(new vec3(0, 180, 0))
      const ctrl = vec3.lerp(from, to, 0.5).add(new vec3(0, 60, 0))
      o.getTransform().setWorldPosition(from)
      this.birds.push({ obj: o, pigeon: p, from, ctrl, to, delay: 0.5 + 0.45 * i, landed: false, phase: Math.random() * 6 })
      // Poke a bird: it squashes. Pull it: it stretches, and bursts into crumbs of itself.
      this.squish.push(new SquishThing(o, 13, o, this.sphereMesh))
    }
    print("[BreadTable] crumbs, and " + this.birds.length + " sky birds come to eat")
  }

  private squish: SquishThing[] = []

  private update(): void {
    if (this.stage === 0 || !this.root || isNull(this.root)) return
    const dt = Math.min(0.05, getDeltaTime())
    const now = getTime()
    for (const q of this.squish) q.update(dt)
    this.stageT += dt
    this.updateGlass(dt)
    this.updatePour(dt, now)
    if (this.breadAppear < 1 && this.bread && !isNull(this.bread)) {
      this.breadAppear = Math.min(1, this.breadAppear + dt / 0.6)
      const u = this.breadAppear
      const k = Math.max(0.01, 1 + 1.2 * Math.pow(u - 1, 3) + 0.2 * Math.pow(u - 1, 2))
      this.bread.getTransform().setLocalScale(new vec3(k, k, k))
    }
    if (this.label && !isNull(this.label)) this.label.getTransform().setWorldRotation(Head.faceUser(this.label.getTransform().getWorldPosition()))
    const bt = this.breadBody ? this.breadBody.getTransform() : null
    // Mouse in the editor: holding the button down on the bread keeps stretching it.
    if (this.stage === 1 && this.held) {
      this.holdT += dt
      if (this.editor) this.pull = Math.max(this.pull, this.holdT * 12)
    } else {
      this.holdT = 0
    }
    if (this.stage === 1 && bt) {
      // Stretch: longer along the table while pulled, a springy wobble back when let go.
      let len = 0
      if (this.held) len = Math.min(STRETCH_TO_BAGUETTE_CM * 1.2, this.pull)
      else {
        this.wobbleVel += (-90 * this.wobble) * dt
        this.wobbleVel *= 1 - 5 * dt
        this.wobble += this.wobbleVel * dt
        len = this.wobble
      }
      const k = 1 + len / BREAD.x
      bt.setLocalScale(this.scaleFor(new vec3(BREAD.x * k, BREAD.y / Math.sqrt(k), BREAD.z / Math.sqrt(k))))
      if (this.held && this.pull >= STRETCH_TO_BAGUETTE_CM) this.becomeBaguette()
    } else if (this.stage === 2 && bt) {
      // Loaf -> baguette, with a little overshoot.
      const u = Math.min(1, this.stageT / 0.6)
      const e = 1 + 1.15 * Math.pow(u - 1, 3) + 0.15 * Math.pow(u - 1, 2)
      const sz = vec3.lerp(BREAD, BAGUETTE, Math.min(1.08, e))
      bt.setLocalScale(this.scaleFor(sz))
      if (this.bread) this.bread.getTransform().setLocalPosition(new vec3(0, TABLE_TOP_CM + sz.y / 2, 0))
      if (u >= 0.45 && this.baguettePrefab && this.loafModel && !this.baguetteShown) {
        // Halfway through the stretch the loaf is a baguette.
        this.baguetteShown = true
        this.loafModel.enabled = false
        const b = global.scene.createSceneObject("Baguette")
        b.setParent(this.breadBody!)
        this.fitModel(b, this.baguettePrefab, new vec3(2 * this.meshR, 2 * this.meshR, 2 * this.meshR), false)
      }
      if (u >= 1) {
        bt.setLocalScale(this.scaleFor(BAGUETTE))
        this.stage = 3
        this.stageT = 0
        this.say("Poke it")
        if (this.onBaguette) this.onBaguette()
      }
    }
    // Crumbs fall and settle on the table (or the floor past its edge).
    const top = this.topCenter.y
    for (const c of this.crumbs) {
      if (c.rest || isNull(c.obj)) continue
      c.vel = c.vel.add(new vec3(0, -600 * dt, 0)).uniformScale(1 - 1.2 * dt)
      c.pos = c.pos.add(c.vel.uniformScale(dt))
      const off = c.pos.sub(this.topCenter)
      const onTable = Math.abs(off.dot(this.side)) < TOP_W / 2 && Math.abs(off.dot(this.toViewer)) < TOP_D / 2
      const restY = onTable ? top + 0.6 : Floor.below(c.pos).y + 0.6
      if (c.pos.y <= restY && c.vel.y < 0) {
        c.pos = new vec3(c.pos.x, restY, c.pos.z)
        c.vel = new vec3(c.vel.x * 0.4, -c.vel.y * 0.25, c.vel.z * 0.4)
        if (Math.abs(c.vel.y) < 8) c.rest = true
      }
      c.obj.getTransform().setWorldPosition(c.pos)
    }
    // Birds: fly in, land, then peck at the crumbs.
    let landed = 0
    for (const b of this.birds) {
      if (isNull(b.obj)) continue
      const t = this.stageT - b.delay
      const tr = b.obj.getTransform()
      if (t < 0) continue
      if (!b.landed) {
        const u = Math.min(1, t / BIRD_FLY_SEC)
        const e = u * u * (3 - 2 * u)
        const a = vec3.lerp(b.from, b.ctrl, e)
        const p = vec3.lerp(a, vec3.lerp(b.ctrl, b.to, e), e)
        const dir = p.sub(tr.getWorldPosition())
        tr.setWorldPosition(p)
        if (dir.length > 0.01) tr.setWorldRotation(quat.lookAt(new vec3(dir.x, 0, dir.z).length > 0.01 ? new vec3(dir.x, 0, dir.z).normalize() : this.side, vec3.up()))
        if (u >= 1) {
          b.landed = true
          b.pigeon.play("Idle")
          Sounds.play("chick_chirp", b.to)
        }
      } else {
        landed++
        // Peck: a quick dip forward now and then, turning a little toward the crumbs.
        const k = Math.max(0, Math.sin(now * 5 + b.phase))
        const dip = Math.pow(k, 6)
        const yaw = Math.sin(now * 0.7 + b.phase) * 0.8
        const face = quat.angleAxis(yaw, vec3.up()).multiplyVec3(this.toViewer.uniformScale(-1))
        tr.setWorldRotation(quat.lookAt(face, vec3.up()).multiply(quat.angleAxis(dip * 0.7, vec3.right())))
        tr.setWorldPosition(b.to.add(new vec3(0, -dip * 1.2, 0)))
      }
    }
    if (this.stage === 4 && this.birds.length > 0 && landed === this.birds.length) {
      if (this.stageT > BIRD_FLY_SEC + 0.5 * BIRDS + EAT_BEFORE_READY_SEC) {
        this.stage = 5
        print("[BreadTable] the birds are eating: ready for the picture")
        if (this.onEating) this.onEating()
      }
    } else if (this.stage === 4 && this.birds.length === 0 && this.stageT > 2) {
      this.stage = 5
      if (this.onEating) this.onEating()
    }
  }

  /** Puts the prefab inside `holder`, stretched to fill a box of `size` (holder space; centred, or
   *  standing on y = 0 when `standing`). Long axis of the model goes along X. */
  /** A glass model (the wine glass, the bottle), standing in `size`, in see-through glass. */
  private glassModel(parent: SceneObject, prefab: ObjectPrefab, size: vec3, mat: Material): void {
    const h = global.scene.createSceneObject("GlassModel")
    h.setParent(parent)
    this.fitModel(h, prefab, size, true)
    const visit = (o: SceneObject) => {
      const vs = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      for (const v of vs) v.mainMaterial = mat
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    visit(h)
  }

  /** A flat model (the picture frame) turned to lie in the XY plane, facing +Z, sizeCm across. */
  private fitFlat(holder: SceneObject, prefab: ObjectPrefab, sizeCm: number): void {
    const wrap = global.scene.createSceneObject("Flat")
    wrap.setParent(holder)
    const inst = prefab.instantiate(wrap)
    const box = (): vec3[] => {
      let lo = new vec3(1e9, 1e9, 1e9)
      let hi = new vec3(-1e9, -1e9, -1e9)
      const inv = holder.getTransform().getInvertedWorldTransform()
      const visit = (o: SceneObject) => {
        const vs = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
        for (const v of vs) {
          if (!v.mesh) continue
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
      return [lo, hi]
    }
    let [lo, hi] = box()
    if (lo.x > hi.x) return
    let e = hi.sub(lo)
    // Thinnest side is its depth: turn it so the depth runs along Z.
    if (e.y < e.z && e.y < e.x) wrap.getTransform().setLocalRotation(quat.angleAxis(Math.PI / 2, vec3.right()))
    else if (e.x < e.z && e.x < e.y) wrap.getTransform().setLocalRotation(quat.angleAxis(Math.PI / 2, vec3.up()))
    ;[lo, hi] = box()
    e = hi.sub(lo)
    const k = sizeCm / Math.max(0.001, Math.max(e.x, e.y))
    holder.getTransform().setLocalScale(new vec3(k, k, k))
    const c = lo.add(hi).uniformScale(0.5)
    wrap.getTransform().setLocalPosition(c.uniformScale(-1))
  }

  private fitModel(holder: SceneObject, prefab: ObjectPrefab, size: vec3, standing: boolean): void {
    const wrap = global.scene.createSceneObject("Fit")
    wrap.setParent(holder)
    const turn = global.scene.createSceneObject("Turn")
    turn.setParent(wrap)
    const inst = prefab.instantiate(turn)
    let lo = vec3.zero()
    let hi = vec3.zero()
    const measure = () => {
      lo = new vec3(1e9, 1e9, 1e9)
      hi = new vec3(-1e9, -1e9, -1e9)
      const inv = wrap.getTransform().getInvertedWorldTransform()
      const visit = (o: SceneObject) => {
        const n = o.getComponentCount("Component.RenderMeshVisual")
        for (let i = 0; i < n; i++) {
          const v = o.getComponentByIndex("Component.RenderMeshVisual", i) as RenderMeshVisual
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
    }
    measure()
    if (lo.x > hi.x) return
    // Long side along X (the baguette lies across the table).
    if (hi.z - lo.z > (hi.x - lo.x) * 1.3) {
      turn.getTransform().setLocalRotation(quat.angleAxis(Math.PI / 2, vec3.up()))
      measure()
    }
    const ext = hi.sub(lo)
    const sc = new vec3(size.x / Math.max(0.001, ext.x), size.y / Math.max(0.001, ext.y), size.z / Math.max(0.001, ext.z))
    wrap.getTransform().setLocalScale(sc)
    const c = lo.add(hi).uniformScale(0.5)
    const y = standing ? -lo.y * sc.y : -c.y * sc.y
    wrap.getTransform().setLocalPosition(new vec3(-c.x * sc.x, y, -c.z * sc.z))
  }

  /** A local scale that makes the sphere mesh this size in cm. */
  private scaleFor(sizeCm: vec3): vec3 {
    const k = 1 / (2 * this.meshR)
    return new vec3(sizeCm.x * k, sizeCm.y * k, sizeCm.z * k)
  }

  private part(parent: SceneObject, name: string, localPos: vec3, sizeCm: vec3, color: vec4): SceneObject {
    const o = global.scene.createSceneObject(name)
    o.setParent(parent)
    const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = this.sphereMesh
    const m = this.material.clone()
    try {
      m.mainPass.baseColor = color
    } catch (e) {}
    v.mainMaterial = m
    o.getTransform().setLocalPosition(localPos)
    o.getTransform().setLocalScale(this.scaleFor(sizeCm))
    return o
  }

  private handPoint(e: any): vec3 | null {
    const it = e && e.interactor
    if (!it) return null
    if (it.planecastPoint) return it.planecastPoint
    if (it.endPoint) return it.endPoint
    if (it.targetHitInfo && it.targetHitInfo.hit) return it.targetHitInfo.hit.position
    return null
  }

  /** Builds the table in front, stretches the bread, pokes the baguette: all by itself. */
  private runTest(): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    let step = 0
    ev.bind(() => {
      step++
      if (step === 1) {
        this.begin(Floor.below(Head.inFront(130, 0, 0)), Head.position(), {
          onBaguette: () => print("[BreadTable] TEST: baguette"),
          onDrank: () => print("[BreadTable] TEST: drank"),
          onCrumbs: () => print("[BreadTable] TEST: crumbs"),
          onEating: () => print("[BreadTable] TEST: eating, ready"),
        })
        ev.reset(1.5)
      } else if (step === 2) {
        // Exactly what a click on the glass does in the editor.
        if (this.glass) {
          this.glassHeld = true
          this.glassBack = -1
          this.heldT = 0
          this.autoDrink = true
          this.glassAt = this.glass.getTransform().getWorldPosition().add(new vec3(0, 10, 0))
        }
        ev.reset(3.5)
      } else if (step === 3) {
        this.showBread()
        ev.reset(1.5)
      } else if (step === 4) {
        this.held = true
        this.pull = STRETCH_TO_BAGUETTE_CM + 1
        ev.reset(2)
      } else if (step === 5) {
        this.press(null)
      }
    })
    ev.reset(2)
  }
}
