// DovePetSkyHole.ts
// Steps 2-4 of the walk-up: a spotlight on the floor at the hatch spot; when the floor opens
// (B's FloorCrack draws the crack, the hole and the sky, and sends GameBus.floorOpened), an
// adult dove rises out of the hole carrying the egg, flies up over the wearer, drops the egg
// from above their head onto the floor at the rim, and flies away over them.
//
// Owns: the spotlight and the adult-bird flight, created under this object at runtime.
// The crack, hole and sky are NOT drawn here: there is one of each, in FloorCrack.
// API (DovePetMain drives it):
//   begin(spot, rotation, viewer)  spotlight; opens when GameBus.floorOpened arrives
//   deliver(egg, restPos)           the adult bird carries the egg up out of the hole and drops it
//                                   from above the wearer onto restPos (world, cm)
//   reset(), isOpen(), isBusy()
//   events: onOpened, onEggDelivered
// Must NOT: pick eggs, hatch, touch UI or audio.

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { GameBus } from "../../Core/Scripts/GameBus"
import { Pigeon, Pigeons } from "../../Core/Scripts/Pigeons"
import { Head } from "../../Core/Scripts/Head"
import { Prompts } from "../../Core/Scripts/Prompts"

const OPEN_SEC = 1.6
// Bird: it flies INSIDE the sky under the floor (seen only through the hole): in from one side,
// under the hole, where it lets the egg go, then on and away down into the sky.
const BIRD_RISE_SEC = 1.8 // in, to under the hole (the egg is let go here)
const BIRD_GLIDE_SEC = 1.6 // on, out the other side
const BIRD_EXIT_SEC = 1.4 // away, down into the sky
const BIRD_DEPTH_CM = 55
// Everything here happens only while the wearer is looking: out of view, the show pauses.
const WATCH_DEG = 28
const LOOK_PROMPT_EVERY_SEC = 6 // how far below the floor it crosses under the hole
// The egg "falls" upwards: out of the hole, slowing down until it floats at its rest spot.
const EGG_RISE_SEC = 1.8
const EGG_BOUNCE_SEC = 0.6
const EGG_CLEAR_CM = 30 // no bird: how far above the floor the egg rises before it glides to the wearer
const SKY_DEPTH_CM = 40

const enum Phase {
  Hidden = 0,
  Crack = 1,
  Opening = 2,
  Open = 3,
  Delivering = 4,
  Delivered = 5
}

type Vert = number[]

@component
export class DovePetSkyHole extends BaseScriptComponent {
  @input
  @hint("Plain white material to tint (e.g. DoveEffects); cloned per part")
  baseMaterial: Material

  @input
  @allowUndefined
  @hint("The adult dove (child of this object, disabled). Its front faces +Z.")
  adultBird: SceneObject

  @input
  @hint("Length (cm) of the adult pigeon that carries the egg (the shared animated pigeon replaces the old mesh)")
  adultLengthCm: number = 34

  @input
  @hint("Hole radius (cm), sizes the spotlight")
  holeRadiusCm: number = 35

  @input
  @hint("Spotlight height above the floor (cm)")
  spotlightHeightCm: number = 230

  private onOpenedEvent = new Event<void>()
  readonly onOpened: PublicApi<void> = this.onOpenedEvent.publicApi()
  private onEggDeliveredEvent = new Event<void>()
  readonly onEggDelivered: PublicApi<void> = this.onEggDeliveredEvent.publicApi()

  @input
  @hint("Off: no bird; the egg rises out of the hole on its own (on its cloud), slowly")
  withBird: boolean = false

  @input
  @hint("Seconds the egg on its cloud takes to rise from deep in the sky to just above the floor (no bird)")
  eggRiseSeconds: number = 9

  @input
  @hint("How deep below the floor (cm) the egg on its cloud starts, far down in the sky under the hole (no bird)")
  eggStartDepthCm: number = 320

  @input
  @hint("Seconds the egg then takes to glide from above the hole to its spot in front of the wearer (no bird)")
  eggGlideSeconds: number = 3

  @input
  @hint("The opening: one sky bird flies out of the hole, toward the wearer and past them over a shoulder, then the egg rises (no bird carrying it)")
  launchEgg: boolean = true

  @input
  @hint("Length of that sky bird, in cm (not too large)")
  skyBirdLengthCm: number = 26

  private phase: Phase = Phase.Hidden
  // The opening (launchEgg): one sky bird out of the hole and over the wearer's shoulder.
  private skyBird: { obj: SceneObject; from: vec3; start: number; prev: vec3; side: number } | null = null
  private phaseStart = 0
  private spot: vec3 = vec3.zero()
  private rotation: quat = quat.quatIdentity()
  private viewer: Transform | null = null

  private root: SceneObject | null = null
  private floorOpen = false
  private spotlight: SceneObject | null = null
  private lightPool: SceneObject | null = null

  private egg: SceneObject | null = null
  private eggRest: vec3 = vec3.zero()
  private eggBaseScale: vec3 = vec3.one()
  private birdBaseScale: vec3 = vec3.one()
  // Flight path: start in the sky, above the hole, the drop point, gone over the wearer.
  private birdPath: vec3[] = []
  private pigeon: Pigeon | null = null
  private birdActive = false
  private birdStart = 0
  private birdPrevPos: vec3 = vec3.zero()
  private eggDropped = false
  private eggDropTime = 0
  private eggDropY = 0
  private eggDropFrom: vec3 | null = null
  private eggLanded = false
  private eggLandTime = 0
  private lastFrame = -1
  private lookPromptAt = -100

  onAwake(): void {
    if (this.adultBird && !isNull(this.adultBird)) {
      this.birdBaseScale = this.adultBird.getTransform().getLocalScale()
      this.adultBird.enabled = false
    }
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => {
      GameBus.floorOpened.remove(this.onFloorOpened)
      this.clearVisuals()
    })
    GameBus.floorOpened.add(this.onFloorOpened)
  }

  private onFloorOpened = (): void => {
    this.floorOpen = true
  }

  isOpen(): boolean {
    return this.phase >= Phase.Open
  }

  /** True once the floor has started opening (the spot should no longer move). */
  isBusy(): boolean {
    return this.phase >= Phase.Opening
  }

  /** Marks the spot (no light on SPECS). Can be called again to move it until the floor opens. */
  begin(spot: vec3, rotation: quat, viewer: Transform | null): void {
    if (this.isBusy()) return
    this.spot = spot
    this.rotation = rotation
    this.viewer = viewer
    if (this.root === null) this.buildVisuals()
    const t = this.root!.getTransform()
    t.setWorldPosition(spot)
    t.setWorldRotation(rotation)
    if (this.phase !== Phase.Crack) {
      this.phase = Phase.Crack
      this.phaseStart = getTime()
      // No spotlight: its cone from above is cut off at the edge of the view on SPECS, and its
      // pool of light on the floor drew a milky disc over the sky in the hole.
      this.spotlight!.enabled = false
      this.lightPool!.enabled = false
    }
  }

  /** The adult bird carries the egg up out of the hole and drops it from above the wearer onto restPos. */
  deliver(egg: SceneObject, restPos: vec3): void {
    if (this.phase < Phase.Open) return
    this.egg = egg
    this.eggRest = restPos
    this.eggBaseScale = egg.getTransform().getLocalScale()
    this.eggDropped = false
    this.eggLanded = false
    this.eggDropFrom = null

    // Towards the wearer along the floor (falls back to the spot's own front).
    let toViewer = this.rotation.multiplyVec3(vec3.forward())
    let headY = this.spot.y + 160
    if (this.viewer !== null && !isNull(this.viewer)) {
      const v = this.viewer.getWorldPosition()
      const flat = new vec3(v.x - this.spot.x, 0, v.z - this.spot.z)
      if (flat.length > 1) toViewer = flat.normalize()
      headY = v.y
    }
    toViewer = new vec3(toViewer.x, 0, toViewer.z).normalize()
    const side = vec3.up().cross(toViewer).normalize()
    const under = new vec3(0, -BIRD_DEPTH_CM, 0)
    this.birdPath = [
      // In from one side, under the floor.
      this.spot.add(under).add(side.uniformScale(-170)).add(new vec3(0, -25, 0)),
      // Right under the hole: the egg is let go here.
      this.spot.add(under),
      // On to the other side,
      this.spot.add(under).add(side.uniformScale(170)).add(new vec3(0, -20, 0)),
      // and away, deeper into the sky.
      this.spot.add(under).add(side.uniformScale(320)).add(toViewer.uniformScale(-150)).add(new vec3(0, -90, 0))
    ]
    egg.enabled = true
    this.birdActive = this.withBird && this.adultBird !== undefined && this.adultBird !== null && !isNull(this.adultBird)
    if (!this.withBird) {
      if (this.launchEgg) this.releaseSkyBird()
      // No bird carrying it: the egg starts deep in the sky, on the wearer's line of sight
      // through the middle of the hole (straight below the hole it would be hidden by the floor
      // unless they stand right over it), and rises back up along that line.
      this.eggDropped = true
      this.eggDropTime = getTime()
      const depth = Math.max(30, this.eggStartDepthCm)
      let start = this.spot.add(new vec3(0, -depth, 0))
      if (this.viewer !== null && !isNull(this.viewer)) {
        const sight = this.spot.sub(this.viewer.getWorldPosition())
        if (sight.y < -20) {
          const k = depth / -sight.y
          let side = new vec3(sight.x * k, 0, sight.z * k)
          if (side.length > 260) side = side.normalize().uniformScale(260)
          start = this.spot.add(side).add(new vec3(0, -depth, 0))
        }
      }
      this.eggDropFrom = start
      print("[DovePetSkyHole] the egg rises from " + start.toString() + " to " + restPos.toString())
      egg.getTransform().setWorldPosition(this.eggDropFrom)
      if (this.adultBird && !isNull(this.adultBird)) this.adultBird.enabled = false
    }
    if (this.birdActive) {
      this.adultBird.enabled = true
      this.adultBird.getTransform().setLocalScale(this.birdBaseScale)
      if (this.pigeon === null) this.pigeon = Pigeons.dress(this.adultBird, { lengthCm: this.adultLengthCm || 34, growth: 1, clip: "Flap", name: "AdultPigeon" })
      if (this.pigeon) this.pigeon.play("Flap")
    }
    this.birdStart = getTime()
    this.birdPrevPos = this.birdPath[0]
    this.phase = Phase.Delivering
    this.phaseStart = getTime()
  }

  /** Hides everything; the next begin() starts from a closed floor again. */
  reset(): void {
    this.clearLaunch()
    this.phase = Phase.Hidden
    this.floorOpen = false
    this.egg = null
    this.birdActive = false
    if (this.root !== null) this.setAllEnabled(false)
    if (this.adultBird && !isNull(this.adultBird)) this.adultBird.enabled = false
  }

  // --- Timeline ------------------------------------------------------------------

  private onUpdate(): void {
    if (this.phase === Phase.Hidden || this.root === null) return
    const now = getTime()
    const dt = this.lastFrame < 0 ? 0 : now - this.lastFrame
    this.lastFrame = now
    if (!this.watched()) {
      // Out of view: hold the whole show still (shift every clock by this frame) and ask for a look.
      this.phaseStart += dt
      this.birdStart += dt
      this.eggDropTime += dt
      this.eggLandTime += dt
      if (now - this.lookPromptAt > LOOK_PROMPT_EVERY_SEC) {
        this.lookPromptAt = now
        Prompts.flash("Look down", "Something is coming through the floor.", 3)
      }
      return
    }
    const t = now - this.phaseStart

    // The spotlight breathes so it draws the eye.
    if (this.spotlight!.enabled) {
      const pulse = 1 + 0.06 * Math.sin(now * 2.4)
      this.spotlight!.getTransform().setLocalScale(new vec3(pulse, 1, pulse))
    }

    switch (this.phase) {
      case Phase.Crack: {
        // Waits for the floor to open (FloorCrack, when the wearer walks up).
        if (this.floorOpen) {
          this.phase = Phase.Opening
          this.phaseStart = now
        }
        break
      }
      case Phase.Opening: {
        const u = Math.min(1, t / OPEN_SEC)
        const e = 1 - Math.pow(1 - u, 3)
        // The spotlight dims as the sky's own light takes over.
        this.spotlight!.getTransform().setLocalScale(new vec3(1, 1 - 0.85 * e, 1))
        if (u >= 1) {
          this.phase = Phase.Open
          this.phaseStart = now
          this.spotlight!.enabled = false
          // The light pool would draw across the open sky.
          this.lightPool!.enabled = false
          this.onOpenedEvent.invoke()
        }
        break
      }
      case Phase.Delivering:
        this.updateEgg(now)
        break
    }
    // The bird keeps flying off after the egg has landed.
    if (this.birdActive) this.updateBird(now - this.birdStart)
    this.updateSkyBird(now)
  }

  /** Whether the wearer can see what matters now (the hole, or the egg on its way up). */
  private watched(): boolean {
    if (this.phase !== Phase.Opening && this.phase !== Phase.Delivering) return true
    if (this.phase === Phase.Delivering && this.eggDropped && this.egg !== null && !isNull(this.egg)) {
      const e = this.egg.getTransform().getWorldPosition()
      return Head.sees(e, WATCH_DEG) || Head.sees(this.spot, WATCH_DEG)
    }
    return Head.sees(this.spot, WATCH_DEG)
  }

  private birdPosition(t: number): vec3 {
    const p = this.birdPath
    if (t < BIRD_RISE_SEC) {
      // Glides in under the hole, slowing a little as it drops the egg.
      const u = t / BIRD_RISE_SEC
      return vec3.lerp(p[0], p[1], 1 - Math.pow(1 - u, 1.6))
    }
    t -= BIRD_RISE_SEC
    if (t < BIRD_GLIDE_SEC) {
      // On and out the other side, picking up speed.
      const u = t / BIRD_GLIDE_SEC
      return vec3.lerp(p[1], p[2], u * u)
    }
    t -= BIRD_GLIDE_SEC
    // Flies off over the wearer, speeding up.
    const u = Math.min(1, t / BIRD_EXIT_SEC)
    return vec3.lerp(p[2], p[3], u * u)
  }

  private updateBird(t: number): void {
    if (!this.adultBird || isNull(this.adultBird)) {
      this.birdActive = false
      return
    }
    const bt = this.adultBird.getTransform()
    const flapRate = t < BIRD_RISE_SEC ? 18 : 11
    const flap = Math.sin(t * flapRate)
    const pos = this.birdPosition(t).add(new vec3(0, 2.5 * flap, 0))
    const vel = pos.sub(this.birdPrevPos)
    this.birdPrevPos = pos
    bt.setWorldPosition(pos)
    if (vel.length > 0.05) {
      // Face where it flies: yaw from the horizontal motion, nose up or down with the climb.
      const flat = Math.sqrt(vel.x * vel.x + vel.z * vel.z)
      const yaw = flat > 0.01 ? Math.atan2(vel.x, vel.z) : 0
      const pitch = Math.max(-0.6, Math.min(1.0, Math.atan2(vel.y, Math.max(flat, 0.001))))
      bt.setWorldRotation(
        quat.angleAxis(yaw, vec3.up()).multiply(quat.angleAxis(-pitch, vec3.right())).multiply(quat.angleAxis(0.12 * flap, vec3.forward()))
      )
    }
    // The pigeon flaps its own wings; the old mesh gets a squash as a stand-in.
    const b = this.birdBaseScale
    if (this.pigeon === null) bt.setLocalScale(new vec3(b.x * (1 + 0.1 * flap), b.y * (1 - 0.04 * flap), b.z))
    if (t >= BIRD_RISE_SEC + BIRD_GLIDE_SEC + BIRD_EXIT_SEC) {
      this.birdActive = false
      this.adultBird.enabled = false
    }
  }

  private updateEgg(now: number): void {
    if (this.egg === null || isNull(this.egg)) return
    const et = this.egg.getTransform()
    const t = now - this.birdStart
    const dropAt = BIRD_RISE_SEC // right under the hole
    if (!this.eggDropped) {
      // Carried under the bird, swinging a little.
      const carry = this.birdActive ? this.adultBird.getTransform().getWorldPosition() : this.birdPosition(t)
      et.setWorldPosition(carry.add(new vec3(0, -11, 0)))
      et.setLocalRotation(quat.angleAxis(0.15 * Math.sin(t * 5), vec3.forward()))
      et.setLocalScale(this.eggBaseScale)
      if (t >= dropAt) {
        this.eggDropped = true
        this.eggDropTime = now
        this.eggDropY = et.getWorldPosition().y
      }
      return
    }
    if (!this.eggLanded && !this.withBird) {
      this.floatUpOnCloud(et, now)
      return
    }
    if (!this.eggLanded) {
      // "Falls" upwards: out of the hole and up, slowing down into its rest spot in front of the
      // wearer, turning slowly.
      const ft = now - this.eggDropTime
      const u = Math.min(1, ft / (this.withBird ? EGG_RISE_SEC : Math.max(0.5, this.eggRiseSeconds)))
      // Without the bird: a slow, smooth float (eases in and out), no rush.
      const e = this.withBird ? 1 - Math.pow(1 - u, 3) : u * u * (3 - 2 * u)
      if (this.eggDropFrom === null) this.eggDropFrom = et.getWorldPosition()
      const from = this.eggDropFrom
      const p = vec3.lerp(from, this.eggRest, e)
      // Straight up through the hole first, then over towards the wearer.
      const upFirst = Math.min(1, e * 1.6)
      et.setWorldPosition(new vec3(from.x + (p.x - from.x) * e, from.y + (this.eggRest.y - from.y) * upFirst, from.z + (p.z - from.z) * e))
      et.setLocalRotation(quat.angleAxis((1 - e) * 4, vec3.up()))
      et.setLocalScale(this.eggBaseScale)
      if (u < 1) return
      this.eggLanded = true
      this.eggLandTime = now
    }
    // Small bounce and squash, then rest.
    const v = Math.min(1, (now - this.eggLandTime) / EGG_BOUNCE_SEC)
    const hop = 5 * Math.sin(v * Math.PI) * (1 - v)
    et.setWorldPosition(this.eggRest.add(new vec3(0, hop, 0)))
    et.setLocalRotation(quat.quatIdentity())
    const squash = v < 0.3 ? 1 - 0.18 * Math.sin((v / 0.3) * Math.PI) : 1
    et.setLocalScale(new vec3(this.eggBaseScale.x / Math.sqrt(squash), this.eggBaseScale.y * squash, this.eggBaseScale.z / Math.sqrt(squash)))
    if (v >= 1) {
      et.setWorldPosition(this.eggRest)
      et.setLocalScale(this.eggBaseScale)
      this.phase = Phase.Delivered
      this.onEggDeliveredEvent.invoke()
    }
  }

  // --- The opening: one sky bird, free at last -------------------------------------

  private static readonly SKY_BIRD_SEC = 3.2 // out of the hole, over the shoulder, gone

  /** One sky bird flies up out of the hole, toward the wearer and past them over a shoulder. */
  private releaseSkyBird(): void {
    this.clearLaunch()
    const o = global.scene.createSceneObject("SkyBird")
    o.setParent(this.root!)
    const p = Pigeons.dress(o, { lengthCm: this.skyBirdLengthCm || 26, growth: 1, clip: "Flap", name: "SkyBird", sky: true })
    if (!p) {
      o.destroy()
      return
    }
    p.play("Flap")
    const from = this.spot.add(new vec3(0, -25, 0)) // just under the floor, in the hole
    o.getTransform().setWorldPosition(from)
    o.getTransform().setLocalScale(vec3.one().uniformScale(0.01))
    this.skyBird = { obj: o, from, start: getTime(), prev: from, side: Math.random() < 0.5 ? -1 : 1 }
    print("[DovePetSkyHole] the opening: one sky bird flies out over the wearer's shoulder, then the egg")
  }

  private updateSkyBird(now: number): void {
    const b = this.skyBird
    if (b === null) return
    if (isNull(b.obj)) {
      this.skyBird = null
      return
    }
    const u = Math.min(1, (now - b.start) / DovePetSkyHole.SKY_BIRD_SEC)
    // Aim just past the wearer's head, over one shoulder, a little behind them (they may move).
    const head = this.viewer !== null && !isNull(this.viewer) ? this.viewer.getWorldPosition() : this.spot.add(new vec3(0, 160, 120))
    let toHead = new vec3(head.x - this.spot.x, 0, head.z - this.spot.z)
    toHead = toHead.length > 1 ? toHead.normalize() : vec3.forward()
    const side = vec3.up().cross(toHead).normalize().uniformScale(b.side)
    const to = head.add(side.uniformScale(40)).add(toHead.uniformScale(70)).add(new vec3(0, 12, 0))
    // Up out of the hole first, then a long swoop toward the wearer.
    const ctrl = this.spot.add(new vec3(0, 120, 0)).add(toHead.uniformScale(0.3 * head.sub(this.spot).length))
    const e = u * u * (3 - 2 * u)
    const pos = vec3.lerp(vec3.lerp(b.from, ctrl, e), vec3.lerp(ctrl, to, e), e)
    const tr = b.obj.getTransform()
    tr.setWorldPosition(pos)
    const d = pos.sub(b.prev)
    if (d.length > 0.01) tr.setWorldRotation(quat.lookAt(d.normalize(), vec3.up()))
    b.prev = pos
    // Grows in out of the hole; once past the wearer it shrinks away to nothing.
    const k = u < 0.12 ? u / 0.12 : u > 0.82 ? (1 - u) / 0.18 : 1
    tr.setLocalScale(vec3.one().uniformScale(Math.max(0.01, k)))
    if (u >= 1) this.clearLaunch()
  }

  private clearLaunch(): void {
    if (this.skyBird !== null && !isNull(this.skyBird.obj)) this.skyBird.obj.destroy()
    this.skyBird = null
  }

  /**
   * No bird carrying it: the egg starts deep in the sky and rises very slowly, straight up
   * the middle of the hole (so it stays in view through it), easing in as it nears the floor.
   * Then it glides softly over to its spot in front of the wearer and settles there, with no hop.
   */
  private floatUpOnCloud(et: Transform, now: number): void {
    const ft = now - this.eggDropTime
    const riseT = Math.max(1, this.eggRiseSeconds)
    const glideT = Math.max(0.5, this.eggGlideSeconds)
    if (this.eggDropFrom === null) this.eggDropFrom = et.getWorldPosition()
    const from = this.eggDropFrom
    // Up toward the middle of the hole: from where it started, on the wearer's line of sight, this
    // keeps it in view through the hole all the way up.
    const top = new vec3(this.spot.x, this.spot.y + EGG_CLEAR_CM, this.spot.z)
    let p: vec3
    if (ft < riseT) {
      // Steady at first, slowing down for the last part, like something buoyant.
      const u = ft / riseT
      p = vec3.lerp(from, top, 1 - Math.pow(1 - u, 2.2))
    } else {
      const u = Math.min(1, (ft - riseT) / glideT)
      p = vec3.lerp(top, this.eggRest, u * u * (3 - 2 * u))
    }
    // A soft drift, as a cloud floats; it fades out as the egg arrives.
    const left = Math.min(1, Math.max(0, (riseT + glideT - ft) / glideT))
    const drift = new vec3(Math.sin(now * 0.8) * 1.5, Math.sin(now * 1.1) * 0.8, Math.cos(now * 0.6) * 1.5).uniformScale(left)
    et.setWorldPosition(p.add(drift))
    et.setLocalRotation(quat.angleAxis(0.35 * Math.sin(now * 0.4) * left, vec3.up()))
    et.setLocalScale(this.eggBaseScale)
    if (ft < riseT + glideT) return
    et.setWorldPosition(this.eggRest)
    et.setLocalRotation(quat.quatIdentity())
    this.eggLanded = true
    this.eggLandTime = now
    this.phase = Phase.Delivered
    this.onEggDeliveredEvent.invoke()
  }

  // --- Visuals -----------------------------------------------------------------

  private buildVisuals(): void {
    const root = global.scene.createSceneObject("DoveSkyHole")
    root.setParent(this.getSceneObject())
    this.root = root

    // Spotlight: a soft additive cone from high above, and a warm pool of light on the floor.
    const coneMat = this.tinted(new vec4(0.32, 0.3, 0.22, 1))
    this.makeAdditive(coneMat)
    this.spotlight = this.makeObject("Spotlight", root, this.coneMesh(this.spotlightHeightCm, this.holeRadiusCm * 1.5, 28), coneMat)
    const poolMat = this.tinted(new vec4(0.45, 0.42, 0.3, 1))
    this.makeAdditive(poolMat)
    this.lightPool = this.makeObject("LightPool", root, this.discMesh(this.holeRadiusCm * 1.6, 0.1, 40), poolMat)

    this.setAllEnabled(false)
  }

  private setAllEnabled(on: boolean): void {
    const parts = [this.spotlight, this.lightPool]
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] !== null && !isNull(parts[i])) parts[i]!.enabled = on
    }
  }

  private clearVisuals(): void {
    if (this.root !== null && !isNull(this.root)) this.root.destroy()
    this.root = null
  }

  private tinted(color: vec4): Material {
    const m = this.baseMaterial.clone()
    m.mainPass.baseColor = color
    return m
  }

  private makeAdditive(m: Material): void {
    try {
      m.mainPass.blendMode = BlendMode.Add
      m.mainPass.depthWrite = false
      m.mainPass.twoSided = true
    } catch (e) {
      print("[DovePetSkyHole] Could not make the spotlight see-through: " + e)
    }
  }

  private makeObject(name: string, parent: SceneObject, mesh: RenderMesh, material: Material): SceneObject {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(parent)
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mesh
    rmv.mainMaterial = material
    return obj
  }

  private meshFrom(verts: number[], idx: number[]): RenderMesh {
    const mb = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3, normalized: true },
      { name: "texture0", components: 2 }
    ])
    mb.topology = MeshTopology.Triangles
    mb.indexType = MeshIndexType.UInt16
    mb.appendVerticesInterleaved(verts)
    mb.appendIndices(idx)
    mb.updateMesh()
    return mb.getMesh()
  }

  private build(quads: (cb: (v: Vert[]) => void) => void): RenderMesh {
    const verts: number[] = []
    const idx: number[] = []
    quads((q: Vert[]) => {
      const base = verts.length / 8
      for (let i = 0; i < q.length; i++) verts.push(...q[i])
      if (q.length === 4) idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
      else idx.push(base, base + 1, base + 2)
    })
    return this.meshFrom(verts, idx)
  }

  /** A flat disc at height y. */
  private discMesh(radius: number, y: number, segs: number): RenderMesh {
    return this.build((tri) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2
        const a1 = ((i + 1) / segs) * Math.PI * 2
        tri([
          [0, y, 0, 0, 1, 0, 0.5, 0.5],
          [Math.cos(a1) * radius, y, Math.sin(a1) * radius, 0, 1, 0, 1, 1],
          [Math.cos(a0) * radius, y, Math.sin(a0) * radius, 0, 1, 0, 0, 0]
        ])
      }
    })
  }

  /** An open cone from a point high above down to a circle on the floor. */
  private coneMesh(height: number, radius: number, segs: number): RenderMesh {
    return this.build((tri) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2
        const a1 = ((i + 1) / segs) * Math.PI * 2
        tri([
          [0, height, 0, 0, 1, 0, 0.5, 1],
          [Math.cos(a0) * radius, 0.3, Math.sin(a0) * radius, Math.cos(a0), 0.2, Math.sin(a0), 0, 0],
          [Math.cos(a1) * radius, 0.3, Math.sin(a1) * radius, Math.cos(a1), 0.2, Math.sin(a1), 1, 0]
        ])
      }
    })
  }
}
