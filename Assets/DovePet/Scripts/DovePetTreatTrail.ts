// DovePetTreatTrail.ts
// After the dove hatches, every step the wearer takes leaves a little pile of seeds on the
// floor. The dove runs after them along the path and pecks each one up. Every stepsPerStage
// steps it grows one stage bigger.
//
// Steps come from B Behaviour's FootstepTrail on GameBus.stepTaken (one print = one step,
// the same count its step counter shows), so A Dove imports nothing from B. Until a footprint
// arrives, this counts a step every strideCm the head moves.
//
// Owns: the treat visuals (created under this object at runtime, prefab-safe), the step count
//   since hatching and the growth stage.
// API (DovePetMain drives it):
//   start(hatch, floorY, viewer)   begin after the hatch; floorY is the dove's floor (cm)
//   stop()                          clear treats, forget the count (Start Over)
//   events: onProgress({steps, stepsPerStage, stage, maxStages}), onGrew(stage)
// Must NOT: touch UI or audio, or move the dove itself (it asks the hatch controller).

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { GameBus } from "../../Core/Scripts/GameBus"
import { setAdditive } from "./DovePetHandSeeds"
import { DovePetHatchController } from "./DovePetHatchController"
import { sphere } from "./DovePetHatchEffects"
import { Prompts } from "../../Core/Scripts/Prompts"

export type TreatProgress = { steps: number; stepsPerStage: number; stage: number; maxStages: number }

type Treat = { obj: SceneObject; pos: vec3; born: number; eatenAt: number }

const TREAT_AHEAD_CM = 90 // treats land this far ahead of the wearer's step
const WATCH_DEG = 22 // the chick counts as watched within this angle of the gaze
const POP_IN_SEC = 0.35
const EATEN_SEC = 0.3

@component
export class DovePetTreatTrail extends BaseScriptComponent {
  @input
  @hint("Plain white material to tint for the seeds (e.g. DoveEffects); cloned once")
  baseMaterial: Material

  @input
  @hint("Steps the wearer walks for the dove to grow one stage. 3000 for the real thing; 10 for a demo.")
  stepsPerStage: number = 3000

  @input
  @hint("How many times the dove can grow")
  maxStages: number = 3

  @input
  @hint("Size added per stage, as a fraction of the hatchling (0.35 = 35% bigger each stage)")
  growthPerStage: number = 0.35

  @input
  @hint("Treats waiting on the floor at most; the oldest uneaten one is dropped beyond this")
  maxTreats: number = 8

  @input
  @hint("Without B Behaviour's footprints: head travel (cm) that counts as one step")
  strideCm: number = 65

  @input
  @widget(new ColorWidget())
  seedColor: vec4 = new vec4(1.0, 0.72, 0.1, 1)

  private onProgressEvent = new Event<TreatProgress>()
  readonly onProgress: PublicApi<TreatProgress> = this.onProgressEvent.publicApi()
  private onGrewEvent = new Event<number>()
  readonly onGrew: PublicApi<number> = this.onGrewEvent.publicApi()

  private active = false
  private hatch: DovePetHatchController | null = null
  private viewer: Transform | null = null
  private floorY = 0
  private steps = 0
  private stage = 0 // the stage the chick shows
  private earned = 0 // the stage the steps have earned (shown when the wearer looks)
  private lookHintAt = -100
  private treats: Treat[] = []
  private eating: Treat | null = null
  private root: SceneObject | null = null
  private seedMesh: RenderMesh | null = null
  private seedMat: Material | null = null
  private trailHooked = false
  private trailFound = false
  private lastHead: vec3 | null = null
  private travelled = 0
  private foot = 1
  private ateHooked = false

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => this.clearTreats())
  }

  /** Begin after the hatch: steps from now on leave treats and count toward growing. */
  start(hatch: DovePetHatchController, floorY: number, viewer: Transform | null): void {
    this.hatch = hatch
    this.floorY = floorY
    this.viewer = viewer
    this.steps = 0
    this.stage = 0
    this.earned = 0
    this.lastHead = null
    this.travelled = 0
    this.clearTreats()
    this.active = true
    if (!this.ateHooked) {
      this.ateHooked = true
      hatch.onAte.add(() => this.handleAte())
    }
    this.hookTrail()
    this.emitProgress()
  }

  /** Clear the treats and forget the count. */
  stop(): void {
    this.active = false
    this.clearTreats()
    if (this.hatch !== null) this.hatch.setFoodTarget(null)
  }

  getSteps(): number {
    return this.steps
  }

  getStage(): number {
    return this.stage
  }

  // --- Steps --------------------------------------------------------------------

  /** B's footprints: steps arrive on GameBus.stepTaken. Listens once for the session. */
  private hookTrail(): void {
    if (this.trailHooked) return
    this.trailHooked = true
    GameBus.stepTaken.add((a) => {
      this.trailFound = true // footprints are coming: stop counting from the head
      if (this.active) this.addStep(a.position)
    })
    // Act 5: a visit to the dove's place earns a stage too (shown when the wearer looks at the chick).
    GameBus.placeVisited.add(() => {
      if (!this.active) return
      this.earned = Math.min(this.maxStages, Math.max(this.earned, this.stage) + 1)
      this.emitProgress()
    })
  }

  /** Fallback step counter: a step every strideCm of head travel along the floor. */
  private trackHead(): void {
    if (this.trailFound || this.viewer === null || isNull(this.viewer)) return
    const head = this.viewer.getWorldPosition()
    if (this.lastHead === null) {
      this.lastHead = head
      return
    }
    const d = new vec3(head.x - this.lastHead.x, 0, head.z - this.lastHead.z)
    this.travelled += d.length
    if (this.travelled >= this.strideCm && d.length > 0.01) {
      this.travelled = 0
      // Under the head, a little to one side, like a foot.
      const side = vec3.up().cross(d.normalize()).uniformScale(9 * this.foot)
      this.foot = -this.foot
      this.addStep(new vec3(head.x, this.floorY, head.z).add(side))
    }
    this.lastHead = head
  }

  private addStep(position: vec3): void {
    this.steps++
    // The treat lands a little ahead of the wearer, not at their feet: the glasses' field of view
    // is small, so the chick stays in sight and out from under the wearer's legs.
    const ahead = this.aheadOfViewer()
    this.dropTreat(new vec3(position.x + ahead.x * TREAT_AHEAD_CM, this.floorY, position.z + ahead.z * TREAT_AHEAD_CM))
    while (this.earned < this.maxStages && this.steps >= this.stepsPerStage * (this.earned + 1)) this.earned++
    this.emitProgress()
  }

  /** A stage that was earned is shown only while the wearer looks at the chick, so they see it grow. */
  private growIfWatched(): void {
    if (this.stage >= this.earned || this.hatch === null || this.viewer === null || isNull(this.viewer)) return
    const chick = this.hatch.getSoundPosition()
    if (chick === null) return
    const eye = this.viewer.getWorldPosition()
    const to = chick.sub(eye)
    const look = this.viewer.back
    const inView = to.length < 500 && to.length > 1 && to.normalize().dot(look) > Math.cos(WATCH_DEG * Math.PI / 180)
    if (!inView) {
      if (getTime() - this.lookHintAt > 8) {
        this.lookHintAt = getTime()
        Prompts.flash("Your chick is changing", "Look at it!", 3)
      }
      return
    }
    this.stage++
    this.hatch.growUp(this.stage, this.growthPerStage, this.maxStages)
    print("[DovePetTreatTrail] Grew to stage " + this.stage + " after " + this.steps + " steps, watched")
    this.onGrewEvent.invoke(this.stage)
    this.emitProgress()
  }

  private aheadOfViewer(): vec3 {
    if (this.viewer === null || isNull(this.viewer)) return vec3.zero()
    const b = this.viewer.back
    const f = new vec3(b.x, 0, b.z)
    return f.length > 0.05 ? f.normalize() : vec3.zero()
  }

  private emitProgress(): void {
    this.onProgressEvent.invoke({
      steps: this.steps,
      stepsPerStage: Math.max(1, this.stepsPerStage),
      stage: this.stage,
      maxStages: this.maxStages
    })
  }

  // --- Treats -------------------------------------------------------------------

  private dropTreat(pos: vec3): void {
    if (this.root === null) this.buildAssets()
    const obj = global.scene.createSceneObject("Treat")
    obj.setParent(this.root)
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = this.seedMesh
    rmv.mainMaterial = this.seedMat
    const t = obj.getTransform()
    t.setWorldPosition(pos)
    t.setWorldRotation(quat.angleAxis(Math.random() * Math.PI * 2, vec3.up()))
    t.setLocalScale(vec3.one().uniformScale(0.01))
    this.treats.push({ obj: obj, pos: pos, born: getTime(), eatenAt: -1 })
    // Too many waiting: the oldest one (not the one being eaten) goes.
    const waiting = this.treats.filter((x) => x.eatenAt < 0)
    if (waiting.length > this.maxTreats) {
      const old = waiting.find((x) => x !== this.eating)
      if (old) old.eatenAt = getTime()
    }
  }

  private handleAte(): void {
    if (this.eating === null) return
    this.eating.eatenAt = getTime()
    this.eating = null
  }

  private onUpdate(): void {
    if (!this.active) return
    this.trackHead()
    this.growIfWatched()
    const now = getTime()

    // Animate: pop in, shrink away when eaten.
    for (let i = this.treats.length - 1; i >= 0; i--) {
      const tr = this.treats[i]
      const t = tr.obj.getTransform()
      if (tr.eatenAt >= 0) {
        const u = (now - tr.eatenAt) / EATEN_SEC
        if (u >= 1) {
          tr.obj.destroy()
          this.treats.splice(i, 1)
          continue
        }
        t.setLocalScale(vec3.one().uniformScale(Math.max(0.01, 1 - u)))
      } else {
        const u = Math.min(1, (now - tr.born) / POP_IN_SEC)
        const s = u < 1 ? Math.sin(u * Math.PI * 0.5) * (1 + 0.25 * Math.sin(u * Math.PI)) : 1
        t.setLocalScale(vec3.one().uniformScale(Math.max(0.01, s)))
      }
    }

    // Send the dove to the oldest waiting treat, so it follows the path.
    const hatch = this.hatch
    if (hatch === null) return
    if (this.eating !== null && this.eating.eatenAt >= 0) this.eating = null
    if (this.eating === null && hatch.canWalk() && !hatch.isChasingFood()) {
      const next = this.treats.find((x) => x.eatenAt < 0)
      if (next) {
        this.eating = next
        hatch.setFoodTarget(next.pos)
      }
    }
  }

  private buildAssets(): void {
    this.root = global.scene.createSceneObject("DoveTreats")
    this.root.setParent(this.getSceneObject())
    // A small pile of seeds: a few squashed beads around a bigger one.
    const [sv, si] = sphere(5, 8)
    const verts: number[] = []
    const idx: number[] = []
    const beads: number[][] = [
      [0, 0.9, 0, 1.0],
      [1.4, 0.6, 0.3, 0.75],
      [-1.2, 0.6, 0.8, 0.7],
      [0.3, 0.6, -1.4, 0.75],
      [-0.6, 1.7, -0.3, 0.65],
      [0.9, 1.5, 0.9, 0.6]
    ]
    for (const [bx, by, bz, r] of beads) {
      const base = verts.length / 8
      for (let i = 0; i < sv.length; i += 8) {
        const k = 1.4 // pile size
        verts.push((sv[i] * r * 1.1 + bx) * k, (sv[i + 1] * r * 0.75 + by) * k, (sv[i + 2] * r + bz) * k, sv[i + 3], sv[i + 4], sv[i + 5], sv[i + 6], sv[i + 7])
      }
      for (let i = 0; i < si.length; i++) idx.push(si[i] + base)
    }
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
    this.seedMesh = mb.getMesh()
    this.seedMat = this.baseMaterial.clone()
    this.seedMat.mainPass.baseColor = this.seedColor
    setAdditive(this.seedMat)
  }

  private clearTreats(): void {
    for (const tr of this.treats) {
      if (!isNull(tr.obj)) tr.obj.destroy()
    }
    this.treats = []
    this.eating = null
  }
}
