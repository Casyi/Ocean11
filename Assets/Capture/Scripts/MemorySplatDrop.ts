// MemorySplatDrop.ts
// Area C, M6: where the memory particles land, the splat memory grows out of them. On the floor it
// can be grabbed and moved (one hand) and scaled (two hands); in the hand it rides above the palm.
// Several memories can stand in the room (maxSplats, oldest goes); showing a memory again with the
// same key moves it. Callers use show(asset, anchor, landing, key) and clear(key?).
//
// The splat's size comes from the visual's own bounds, so any GaussianSplattingAsset works: a live
// memory from the memory server or a prepared one.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Sounds } from "../../Core/Scripts/Sounds"
import { InteractableManipulation } from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"

interface SplatEntry {
  key: string
  root: SceneObject
  follow: SceneObject | null
  growLeft: number
  growTotal: number
}

@component
export class MemorySplatDrop extends BaseScriptComponent {
  @input
  @hint("Material for the splat (SplatNearFade.mat from the Memories area)")
  splatMaterial: Material

  @input
  @hint("Longest side of the memory when it lands on the floor, cm")
  @widget(new SliderWidget(30, 250, 5))
  floorSizeCm: number = 80

  @input
  @hint("Longest side of the memory when it sits on the hand, cm")
  @widget(new SliderWidget(8, 60, 1))
  handSizeCm: number = 20

  @input
  @hint("Seconds the memory takes to grow out of the particles")
  growSeconds: number = 1.6

  @input
  @hint("How many memories can stand in the room at once; the oldest goes first")
  @widget(new SliderWidget(1, 6, 1))
  maxSplats: number = 3

  private splats: SplatEntry[] = []

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  /**
   * Shows `asset` at `anchor`. "floor": stands on the anchor (its bottom on the floor), grabbable.
   * "hand": a small memory floating just above the anchor, which C moves with the palm.
   */
  show(asset: GaussianSplattingAsset, anchor: SceneObject, landing: string, key: string = "default"): void {
    this.clear(key)
    if (!asset || !anchor) return
    Sounds.play("splat_grow", anchor)
    const limit = Math.max(1, this.maxSplats || 3)
    while (this.splats.length >= limit) {
      const old = this.splats.shift()
      if (old && !isNull(old.root)) old.root.destroy()
    }
    const hand = landing === "hand"

    const root = global.scene.createSceneObject("MemorySplatRoot")
    root.setParent(this.getSceneObject())
    const rt = root.getTransform()
    rt.setWorldPosition(anchor.getTransform().getWorldPosition())
    rt.setWorldRotation(anchor.getTransform().getWorldRotation())

    const splatObj = global.scene.createSceneObject("MemorySplat")
    splatObj.setParent(root)
    let visual: GaussianSplattingVisual
    try {
      visual = splatObj.createComponent("Component.GaussianSplattingVisual") as GaussianSplattingVisual
      if (this.splatMaterial) visual.mainMaterial = this.splatMaterial
      visual.asset = asset
    } catch (e) {
      print("[MemorySplatDrop] could not create the splat: " + e)
      root.destroy()
      return
    }

    // Fit: longest side = target size; bottom on the anchor (floor) or centred just above it (hand).
    let mn = new vec3(-50, -50, -50)
    let mx = new vec3(50, 50, 50)
    try {
      mn = visual.localAabbMin()
      mx = visual.localAabbMax()
    } catch (e) {}
    const size = mx.sub(mn)
    const longest = Math.max(size.x, size.y, size.z, 0.001)
    const s = (hand ? this.handSizeCm : this.floorSizeCm) / longest
    const center = mn.add(mx).uniformScale(0.5)
    const st = splatObj.getTransform()
    st.setLocalScale(new vec3(s, s, s))
    // Centre on the anchor horizontally; bottom on the floor, or a little above the palm.
    const lift = hand ? size.y * s * 0.5 + 2 : size.y * s * 0.5
    st.setLocalPosition(new vec3(-center.x * s, -center.y * s + lift, -center.z * s))

    if (!hand) this.makeGrabbable(root, size.uniformScale(s), new vec3(0, lift, 0))

    const grow = Math.max(0.1, this.growSeconds || 1.6)
    this.splats.push({ key, root, follow: hand ? anchor : null, growLeft: grow, growTotal: grow })
    rt.setLocalScale(new vec3(0.01, 0.01, 0.01))
    print("[MemorySplatDrop] memory " + (hand ? "in the hand" : "on the floor") + ", " +
      (size.x * s).toFixed(0) + " x " + (size.y * s).toFixed(0) + " x " + (size.z * s).toFixed(0) + " cm")
  }

  /** Removes the memory with this key, or every memory when no key is given. */
  clear(key?: string): void {
    const keep: SplatEntry[] = []
    for (const s of this.splats) {
      if (key === undefined || s.key === key) {
        if (!isNull(s.root)) s.root.destroy()
      } else keep.push(s)
    }
    this.splats = keep
  }

  hasMemory(key?: string): boolean {
    if (key === undefined) return this.splats.length > 0
    for (const s of this.splats) if (s.key === key) return true
    return false
  }

  /** One hand moves it, two hands scale it; no rotation (it stays upright, facing the user). */
  private makeGrabbable(root: SceneObject, size: vec3, center: vec3): void {
    try {
      const box = global.scene.createSceneObject("MemoryGrabBox")
      box.setParent(root)
      box.getTransform().setLocalPosition(center)
      // The box sits at the splat's middle (a child), the Interactable on the root that moves.
      const collider = box.createComponent("Physics.ColliderComponent") as ColliderComponent
      const shape = Shape.createBoxShape()
      shape.size = size.add(new vec3(4, 4, 4))
      collider.shape = shape
      const inter = root.createComponent(Interactable.getTypeName()) as Interactable
      inter.targetingMode = 3 // direct and indirect
      inter.colliders = [collider]
      const manip = root.createComponent(InteractableManipulation.getTypeName()) as InteractableManipulation
      manip.setCanRotate(false)
      manip.setCanScale(true)
      manip.setCanTranslate(true)
      manip.onManipulationEnd.add(() => {
        const t = root.getTransform()
        print("[MemorySplatDrop] memory placed, size x" + t.getWorldScale().x.toFixed(2))
      })
    } catch (e) {
      print("[MemorySplatDrop] grab setup failed: " + e)
    }
  }

  private update(): void {
    const dt = getDeltaTime()
    for (const s of this.splats) this.updateOne(s, dt)
  }

  private updateOne(s: SplatEntry, dt: number): void {
    if (isNull(s.root)) return
    const t = s.root.getTransform()
    if (s.follow && !isNull(s.follow)) {
      const target = s.follow.getTransform().getWorldPosition()
      t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, Math.min(1, dt * 12)))
    }
    if (s.growLeft > 0) {
      s.growLeft -= dt
      const x = 1 - Math.max(0, s.growLeft) / s.growTotal
      const k = 1 - Math.pow(1 - x, 3) // ease out
      const v = Math.max(0.01, k)
      t.setLocalScale(new vec3(v, v, v))
    }
  }
}
