// DovePetHandSeeds.ts
// The first feeding: a small pile of glowing seeds on the floor next to the newly hatched dove.
// The wearer pinches it (up close or with the hand ray) and the seeds stay in that hand until
// the dove has eaten them.
//
// Owns: the seed visuals and their pinch target (created under this object at runtime,
//   prefab-safe).
// API (DovePetMain drives it):
//   show(position)          glowing pile on the floor at position (world, cm), pinchable
//   getSeedPosition()       where the seeds are now (in the hand once picked up), or null
//   isHeld()
//   eat()                   the seeds shrink away with a sparkle
//   hide()
//   event: onPickedUp
// Must NOT: move the dove, touch UI or audio.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Interactor, InteractorInputType } from "InteractionKit.lspkg/Core/Interactor/Interactor"
import { HandInputData } from "InteractionKit.lspkg/Providers/HandInputData/HandInputData"
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event"
import { sphere } from "./DovePetHatchEffects"

const POP_IN_SEC = 0.4
const EAT_SEC = 0.6
const PINCH_RADIUS_CM = 9

@component
export class DovePetHandSeeds extends BaseScriptComponent {
  @input
  @hint("Plain white material to tint (e.g. DoveEffects); cloned and made to glow")
  baseMaterial: Material

  @input
  @hint("Same gold as B Behaviour's footprints, so the glows match")
  @widget(new ColorWidget())
  glowColor: vec4 = new vec4(1.0, 0.72, 0.1, 1)

  private onPickedUpEvent = new Event<void>()
  readonly onPickedUp: PublicApi<void> = this.onPickedUpEvent.publicApi()

  private root: SceneObject | null = null
  private pile: SceneObject | null = null
  private halo: SceneObject | null = null
  private interactable: Interactable | null = null
  private shownAt = 0
  private visible = false
  private held = false
  private hand: "left" | "right" | null = null
  private carrier: Interactor | null = null
  private eatenAt = -1
  private pos: vec3 = vec3.zero()

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => {
      if (this.root !== null && !isNull(this.root)) this.root.destroy()
    })
  }

  /** A glowing pile of seeds on the floor at `position`, ready to be pinched. */
  show(position: vec3): void {
    if (this.root === null) this.build()
    this.pos = position
    this.root!.getTransform().setWorldPosition(position)
    this.root!.getTransform().setLocalScale(vec3.one())
    this.root!.enabled = true
    this.interactable!.enabled = true
    this.visible = true
    this.held = false
    this.hand = null
    this.carrier = null
    this.eatenAt = -1
    this.shownAt = getTime()
  }

  hide(): void {
    this.visible = false
    this.held = false
    this.carrier = null
    if (this.root !== null) this.root.enabled = false
  }

  isHeld(): boolean {
    return this.visible && this.held && this.eatenAt < 0
  }

  getSeedPosition(): vec3 | null {
    return this.visible ? this.pos : null
  }

  /** The dove has eaten them: they shrink away. */
  eat(): void {
    if (!this.visible || this.eatenAt >= 0) return
    this.eatenAt = getTime()
    this.interactable!.enabled = false
  }

  // ---------------------------------------------------------------------------

  private pickUp(interactor: Interactor): void {
    if (!this.visible || this.held || this.eatenAt >= 0) return
    this.held = true
    this.carrier = interactor
    const t = interactor.inputType
    this.hand = (t & InteractorInputType.LeftHand) !== 0 ? "left" : (t & InteractorInputType.RightHand) !== 0 ? "right" : null
    // Nothing more to pinch: the seeds now live in the hand.
    this.interactable!.enabled = false
    print("[DovePetHandSeeds] Picked up" + (this.hand ? " with the " + this.hand + " hand" : ""))
    this.onPickedUpEvent.invoke()
  }

  /** Between thumb and index of the hand holding the seeds, a little above the palm. */
  private handHoldPoint(): vec3 | null {
    if (this.hand !== null) {
      try {
        const hand = HandInputData.getInstance().getHand(this.hand)
        if (hand && hand.isTracked()) {
          if (hand.thumbTip && hand.indexTip) {
            return hand.thumbTip.position.add(hand.indexTip.position).uniformScale(0.5)
          }
          const palm = hand.getPalmCenter()
          if (palm) return palm.add(new vec3(0, 3, 0))
        }
      } catch (e) {
        // No hand tracking here (Preview): use the interactor below.
      }
    }
    if (this.carrier !== null && this.carrier.startPoint) {
      // The Preview's hand: a little in front of where its ray starts.
      const dir = this.carrier.direction ? this.carrier.direction.normalize() : vec3.zero()
      return this.carrier.startPoint.add(dir.uniformScale(8))
    }
    return null
  }

  private onUpdate(): void {
    if (!this.visible || this.root === null) return
    const now = getTime()
    const rt = this.root.getTransform()

    if (this.held && this.eatenAt < 0) {
      const p = this.handHoldPoint()
      if (p !== null) {
        this.pos = vec3.lerp(this.pos, p, 0.5)
        rt.setWorldPosition(this.pos)
      }
    }

    // Glow: pop in, then a soft pulse; the halo breathes.
    const pop = Math.min(1, (now - this.shownAt) / POP_IN_SEC)
    const pulse = 1 + 0.08 * Math.sin(now * 5)
    let s = (pop < 1 ? Math.sin(pop * Math.PI * 0.5) * (1 + 0.3 * Math.sin(pop * Math.PI)) : 1) * pulse
    if (this.eatenAt >= 0) {
      const u = (now - this.eatenAt) / EAT_SEC
      if (u >= 1) {
        this.hide()
        return
      }
      s *= 1 - u
    }
    rt.setLocalScale(vec3.one().uniformScale(Math.max(0.01, s)))
    if (this.halo) {
      const h = 1 + 0.25 * Math.sin(now * 3)
      this.halo.getTransform().setLocalScale(vec3.one().uniformScale(6 * h))
    }
    if (this.pile) {
      this.pile.getTransform().setLocalRotation(quat.angleAxis(now * 0.8, vec3.up()))
    }
  }

  private build(): void {
    const root = global.scene.createSceneObject("HandSeeds")
    root.setParent(this.getSceneObject())
    this.root = root

    const glow = this.baseMaterial.clone()
    glow.mainPass.baseColor = this.glowColor
    setAdditive(glow)
    const haloMat = this.baseMaterial.clone()
    const k = 0.3
    haloMat.mainPass.baseColor = new vec4(this.glowColor.x * k, this.glowColor.y * k, this.glowColor.z * k, 1)
    setAdditive(haloMat)

    // The pile: a few bright beads.
    const [sv, si] = sphere(5, 8)
    const verts: number[] = []
    const idx: number[] = []
    const beads: number[][] = [
      [0, 1.2, 0, 1.1],
      [1.6, 0.8, 0.4, 0.85],
      [-1.4, 0.8, 0.9, 0.8],
      [0.4, 0.8, -1.6, 0.85],
      [-0.7, 2.2, -0.4, 0.75],
      [1.0, 2.0, 1.0, 0.7],
      [-1.6, 0.8, -1.0, 0.7]
    ]
    for (const [bx, by, bz, r] of beads) {
      const base = verts.length / 8
      for (let i = 0; i < sv.length; i += 8) {
        verts.push(sv[i] * r * 1.1 + bx, sv[i + 1] * r * 0.8 + by, sv[i + 2] * r + bz, sv[i + 3], sv[i + 4], sv[i + 5], sv[i + 6], sv[i + 7])
      }
      for (let i = 0; i < si.length; i++) idx.push(si[i] + base)
    }
    this.pile = global.scene.createSceneObject("SeedPile")
    this.pile.setParent(root)
    const rmv = this.pile.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = meshFrom(verts, idx)
    rmv.mainMaterial = glow

    // A soft glow around it.
    this.halo = global.scene.createSceneObject("SeedGlow")
    this.halo.setParent(root)
    this.halo.getTransform().setLocalPosition(new vec3(0, 1.5, 0))
    const hv = this.halo.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    const [hsv, hsi] = sphere(8, 12)
    hv.mesh = meshFrom(hsv, hsi)
    hv.mainMaterial = haloMat

    // Pinch target: a sphere a bit bigger than the pile, reachable with the hand ray too.
    const hit = global.scene.createSceneObject("SeedHit")
    hit.setParent(root)
    hit.getTransform().setLocalPosition(new vec3(0, 2, 0))
    const col = hit.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = PINCH_RADIUS_CM
    col.shape = shape
    const it = hit.createComponent(Interactable.getTypeName()) as Interactable
    it.onTriggerStart.add((e) => this.pickUp(e.interactor))
    this.interactable = it
    root.enabled = false
  }
}

/** Additive like B Behaviour's FootprintGlow, so it glows the same way on the glasses. */
export function setAdditive(mat: Material): void {
  try {
    mat.mainPass.blendMode = BlendMode.Add
    mat.mainPass.depthWrite = false
  } catch (e) {
    // Opaque is fine too.
  }
}

function meshFrom(verts: number[], idx: number[]): RenderMesh {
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
