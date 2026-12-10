// MemorySplatDrop.ts
// Area C, M6: where the memory particles land, the splat memory grows out of them. On the floor it
// can be grabbed and moved (one hand) and scaled (two hands); in the hand it rides above the palm.
// A new memory replaces the old one. CaptureFlow calls show(asset, anchor, landing) and clear().
//
// The splat's size comes from the visual's own bounds, so any GaussianSplattingAsset works: a live
// memory from the memory server or a prepared one.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { InteractableManipulation } from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"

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

  private root: SceneObject | null = null
  private follow: SceneObject | null = null
  private growLeft = 0
  private growTotal = 1

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  /**
   * Shows `asset` at `anchor`. "floor": stands on the anchor (its bottom on the floor), grabbable.
   * "hand": a small memory floating just above the anchor, which C moves with the palm.
   */
  show(asset: GaussianSplattingAsset, anchor: SceneObject, landing: string): void {
    this.clear()
    if (!asset || !anchor) return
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

    this.root = root
    this.follow = hand ? anchor : null
    this.growTotal = Math.max(0.1, this.growSeconds)
    this.growLeft = this.growTotal
    rt.setLocalScale(new vec3(0.01, 0.01, 0.01))
    print("[MemorySplatDrop] memory " + (hand ? "in the hand" : "on the floor") + ", " +
      (size.x * s).toFixed(0) + " x " + (size.y * s).toFixed(0) + " x " + (size.z * s).toFixed(0) + " cm")
  }

  clear(): void {
    if (this.root && !isNull(this.root)) this.root.destroy()
    this.root = null
    this.follow = null
  }

  hasMemory(): boolean {
    return this.root !== null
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
    if (!this.root || isNull(this.root)) return
    const dt = getDeltaTime()
    const t = this.root.getTransform()
    if (this.follow && !isNull(this.follow)) {
      const target = this.follow.getTransform().getWorldPosition()
      t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, Math.min(1, dt * 12)))
    }
    if (this.growLeft > 0) {
      this.growLeft -= dt
      const x = 1 - Math.max(0, this.growLeft) / this.growTotal
      const k = 1 - Math.pow(1 - x, 3) // ease out
      const v = Math.max(0.01, k)
      t.setLocalScale(new vec3(v, v, v))
    }
  }
}
