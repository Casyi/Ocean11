// DovePetEggShell.ts
// Cracks and opens the egg with the model's own blend shape. The new egg (NewEgg/Egg.fbx) is six
// shell pieces, and its one blend shape ("Key 1") pushes each piece straight out from the middle:
// at 1 they fly about two egg heights apart and the bottom cup drops one egg height.
// - The taps open the seams a little (setSeams). A warm light inside the egg shows through them:
//   on the additive SPECS display a plain gap would only show the floor.
// - burst() throws the real pieces apart (the bottom cup stays on the floor) and fades them out,
//   then hides the egg and puts it back as it was (weight 0, its own material), ready for a
//   restart.
// Plain class (not a component): DovePetHatchController makes one with DovePetEggShell.from(),
// adds liftCm() to the egg's height while it waits, and calls update() every frame.

import { Head } from "../../Core/Scripts/Head"
import { meshFrom, softGlowTexture } from "./DovePetHandSeeds"

const BOTTOM_DROP = 0.873 // the shape moves the bottom cup down this share of the egg's height (Egg.fbx)
const SEAM_SEC = 0.16 // a tap opens the seams this fast
const OPEN_TO = 0.5 // how far the pieces fly when it bursts (of the full shape)
const OPEN_SEC = 0.55
const FADE_START_SEC = 0.28
const FADE_SEC = 0.55
const GLOW_COLOR = new vec3(1.0, 0.72, 0.3)
const GLOW_SIZE = 0.8 // of the egg's width; smaller than the egg, so it only shows through the seams
const GLOW_FULL_AT = 0.03 // seams this open show the full glow

function easeOutCubic(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return 1 - Math.pow(1 - t, 3)
}

export class DovePetEggShell {
  private egg: SceneObject
  private eggT: Transform
  private visual: RenderMeshVisual
  private shape: string
  private ownMaterial: Material
  private fadeMaterial: Material | null = null
  private heightMesh: number
  private widthMesh: number
  private centerMesh: vec3
  private glow: SceneObject | null = null
  private glowT: Transform | null = null
  private glowMat: Material | null = null

  private weight = 0
  private from = 0
  private to = 0
  private seamStart = -10
  private glowBoost = 1
  private pulseStart = -10
  private burstStart = -1
  private burstFrom = 0
  private burstBase = vec3.zero()
  private finished = false

  /** A shell for this egg, or null when its mesh has no blend shape (the old procedural cracks are used then). */
  static from(egg: SceneObject, visual: RenderMeshVisual | null): DovePetEggShell | null {
    if (!egg || isNull(egg) || !visual || isNull(visual) || isNull(visual.mesh)) return null
    let names: string[] = []
    try {
      names = visual.getBlendShapeNames()
    } catch (e) {
      names = []
    }
    if (!names || names.length === 0) return null
    return new DovePetEggShell(egg, visual, names[0])
  }

  private constructor(egg: SceneObject, visual: RenderMeshVisual, shape: string) {
    this.egg = egg
    this.eggT = egg.getTransform()
    this.visual = visual
    this.shape = shape
    this.ownMaterial = visual.mainMaterial
    const mn = visual.mesh.aabbMin
    const mx = visual.mesh.aabbMax
    this.heightMesh = mx.y - mn.y
    this.widthMesh = Math.max(mx.x - mn.x, mx.z - mn.z)
    this.centerMesh = mn.add(mx).uniformScale(0.5)
    this.setWeight(0)
    this.makeGlow()
    print("[DovePetEggShell] the egg cracks with its blend shape '" + shape + "'")
  }

  /** Opens the seams to `w` of the full shape, quickly (a tap). */
  setSeams(w: number): void {
    if (this.burstStart >= 0) return
    this.from = this.weight
    this.to = w
    this.seamStart = getTime()
  }

  /** The light inside: 1 is normal, more while it builds up to the burst. */
  setGlow(k: number): void {
    this.glowBoost = k
  }

  /** A soft flash of the inner light (when nothing happened for a while). */
  pulse(): void {
    this.pulseStart = getTime()
  }

  /** How far the egg must be lifted (world cm) so the bottom cup stays on the floor. */
  liftCm(): number {
    return BOTTOM_DROP * this.weight * this.heightMesh * this.eggT.getWorldScale().y
  }

  /** A point on the front of the shell (toward the wearer) and the way out, for little chips. */
  frontPoint(): { at: vec3; out: vec3 } {
    const c = this.centerWorld()
    let out = Head.position().sub(c)
    out = new vec3(out.x, 0, out.z)
    out = out.length > 0.001 ? out.normalize() : new vec3(0, 0, 1)
    const r = 0.5 * this.widthMesh * this.eggT.getWorldScale().x
    return { at: c.add(out.uniformScale(r)).add(new vec3(0, 0.15 * this.heightMesh * this.eggT.getWorldScale().y, 0)), out }
  }

  /** The middle of the egg in the world. */
  centerWorld(): vec3 {
    return this.eggT.getWorldTransform().multiplyPoint(this.centerMesh)
  }

  /** The shell bursts: the pieces fly apart and fade. `restPos` is where the egg stands on the floor. */
  burst(restPos: vec3): void {
    if (this.burstStart >= 0) return
    this.burstStart = getTime()
    this.burstFrom = this.weight
    this.burstBase = restPos
    try {
      this.fadeMaterial = this.ownMaterial.clone()
      this.visual.mainMaterial = this.fadeMaterial
    } catch (e) {
      this.fadeMaterial = null
    }
  }

  eggObject(): SceneObject {
    return this.egg
  }

  isBursting(): boolean {
    return this.burstStart >= 0
  }

  /** True once the burst is over and the egg is hidden and put back. */
  isDone(): boolean {
    return this.finished
  }

  /** Call every frame. */
  update(): void {
    if (this.finished || isNull(this.egg)) return
    const now = getTime()
    if (this.burstStart >= 0) {
      this.updateBurst(now)
      return
    }
    const u = (now - this.seamStart) / SEAM_SEC
    // A tap pops the seams open with a tiny overshoot.
    const k = u >= 1 ? 1 : easeOutCubic(u) + 0.25 * Math.sin(Math.min(1, u) * Math.PI)
    this.setWeight(this.from + (this.to - this.from) * k)
    this.updateGlow(now, 1)
  }

  /** Puts the egg back as it was (weight 0, own material) and removes the light. */
  restore(): void {
    if (!isNull(this.visual)) {
      this.setWeight(0)
      if (!isNull(this.ownMaterial)) this.visual.mainMaterial = this.ownMaterial
    }
    if (this.glow && !isNull(this.glow)) this.glow.destroy()
    this.glow = null
    this.glowT = null
    this.finished = true
  }

  private updateBurst(now: number): void {
    const t = now - this.burstStart
    const w = this.burstFrom + (OPEN_TO - this.burstFrom) * easeOutCubic(t / OPEN_SEC)
    this.setWeight(w)
    this.eggT.setWorldPosition(this.burstBase.add(new vec3(0, this.liftCm(), 0)))
    const fade = Math.min(1, Math.max(0, (t - FADE_START_SEC) / FADE_SEC))
    if (this.fadeMaterial) {
      try {
        this.fadeMaterial.mainPass.Opacity = 1 - fade * fade
      } catch (e) {
        // No Opacity on this material: the pieces just vanish at the end.
      }
    }
    // The light flares as the shell opens, then goes out quickly.
    this.updateGlow(now, Math.max(0, 1.8 * (1 - t / 0.35)))
    if (fade >= 1) {
      this.egg.enabled = false
      this.restore()
    }
  }

  private setWeight(w: number): void {
    this.weight = Math.max(0, w)
    try {
      this.visual.setBlendShapeWeight(this.shape, this.weight)
    } catch (e) {}
  }

  private makeGlow(): void {
    let base: Material | null = null
    try {
      base = requireAsset("../../Behaviour/Materials/FootprintGlow.mat") as Material
    } catch (e) {
      base = null
    }
    if (!base || isNull(base)) return
    this.glowMat = base.clone()
    try {
      this.glowMat.mainPass.baseTex = softGlowTexture()
      this.glowMat.mainPass.depthWrite = false
      this.glowMat.mainPass.twoSided = true
    } catch (e) {}
    this.glow = global.scene.createSceneObject("EggInnerLight")
    this.glowT = this.glow.getTransform()
    const rmv = this.glow.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = meshFrom(
      [-0.5, -0.5, 0, 0, 0, 1, 0, 0, 0.5, -0.5, 0, 0, 0, 1, 1, 0, 0.5, 0.5, 0, 0, 0, 1, 1, 1, -0.5, 0.5, 0, 0, 0, 1, 0, 1],
      [0, 1, 2, 0, 2, 3]
    )
    rmv.mainMaterial = this.glowMat
    this.setGlowLevel(0)
  }

  /** Keeps the light in the middle of the egg, turned to the wearer, as bright as the seams are open. */
  private updateGlow(now: number, k: number): void {
    if (!this.glowT || isNull(this.glowT)) return
    const c = this.centerWorld()
    this.glowT.setWorldPosition(c)
    const toHead = Head.position().sub(c)
    if (toHead.length > 0.001) this.glowT.setWorldRotation(quat.lookAt(toHead.normalize(), vec3.up()))
    const size = GLOW_SIZE * this.widthMesh * this.eggT.getWorldScale().x
    this.glowT.setWorldScale(new vec3(size, size, size))
    const open = Math.min(1, this.weight / GLOW_FULL_AT)
    const breathe = 0.85 + 0.15 * Math.sin(now * 4.4)
    const p = now - this.pulseStart
    const flash = p >= 0 && p < 0.9 ? 0.8 * Math.sin((p / 0.9) * Math.PI) : 0
    this.setGlowLevel(open * (breathe * this.glowBoost + flash) * k)
  }

  private setGlowLevel(level: number): void {
    if (!this.glowMat) return
    const a = Math.min(1, Math.max(0, level))
    try {
      // Additive, like the old glowing cracks: the colour itself is how much it lights up.
      const c = GLOW_COLOR.uniformScale(a)
      this.glowMat.mainPass.baseColor = new vec4(c.x, c.y, c.z, 1)
    } catch (e) {}
    if (this.glow && !isNull(this.glow)) this.glow.enabled = a > 0.002
  }
}
