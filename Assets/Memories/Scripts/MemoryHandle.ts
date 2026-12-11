// MemoryHandle.ts
// Sits on MemoryGrab, the handle of a memory. Interaction Kit's InteractableManipulation on the same
// object does the work: pinch with one hand to move the memory, pinch with two hands and pull apart
// to resize it. This script keeps the corner markers the same size in the world while the memory is
// stretched, and lights them up while the memory is hovered or held.

import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractableManipulation} from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"
import {MemoryBounds} from "./MemorySplatDecoder"

@component
export class MemoryHandle extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Corner markers, children of this object")
  corners: SceneObject[] = []

  @input
  @allowUndefined
  @hint("MemorySplat, the child with the Gaussian Splatting component that shows the memory")
  splatObject: SceneObject

  @input
  @hint("A new memory is scaled so its longest side is this long, in cm")
  targetSizeCm: number = 60

  @input
  @widget(new ColorWidget())
  @hint("Corner colour. The display only adds light, so keep it bright.")
  cornerColor: vec4 = new vec4(0.75, 0.95, 1.0, 1.0)

  @input
  @hint("Corner brightness when nobody touches the memory, 0 to 1")
  idleBrightness: number = 0.45

  @input
  @hint("Corner brightness while the memory is hovered or held, 0 to 1")
  activeBrightness: number = 1.0

  private baseScales: vec3[] = []
  private startWorldScale = 1
  private cornerMaterial: Material | null = null
  private hovered = false
  private held = false

  onAwake(): void {
    const transform = this.getTransform()
    this.startWorldScale = transform.getWorldScale().x
    this.baseScales = (this.corners ?? []).map((c) => c.getTransform().getLocalScale())

    // One material copy per memory, so lighting one memory's corners leaves the others alone.
    for (const corner of this.corners ?? []) {
      const visual = corner.getComponent("Component.RenderMeshVisual")
      if (!visual || !visual.mainMaterial) continue
      if (!this.cornerMaterial) this.cornerMaterial = visual.mainMaterial.clone()
      visual.mainMaterial = this.cornerMaterial
    }
    this.applyBrightness()

    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("LateUpdateEvent").bind(() => this.keepCornerSize())
  }

  private onStart(): void {
    const interactable = this.sceneObject.getComponent(Interactable.getTypeName()) as Interactable
    const manipulation = this.sceneObject.getComponent(
      InteractableManipulation.getTypeName()
    ) as InteractableManipulation
    if (!interactable || !manipulation) {
      print("MemoryHandle: add Interactable and InteractableManipulation to this object.")
      return
    }
    interactable.onHoverEnter.add(() => {
      this.hovered = true
      this.applyBrightness()
    })
    interactable.onHoverExit.add(() => {
      this.hovered = false
      this.applyBrightness()
    })
    manipulation.onManipulationStart.add(() => {
      this.held = true
      this.applyBrightness()
      print("MemoryHandle: grabbed")
    })
    manipulation.onManipulationEnd.add(() => {
      this.held = false
      this.applyBrightness()
      const t = this.getTransform()
      const scale = t.getWorldScale().x / this.startWorldScale
      print(`MemoryHandle: placed at ${t.getWorldPosition()}, size x${scale.toFixed(2)}`)
    })
  }

  /**
   * Shows a new memory in this handle: puts the asset on MemorySplat, centres it on the handle,
   * scales it so its longest side is targetSizeCm, and fits the grab box and corners to its shape.
   * bounds are in the memory's own units (cm), as MemorySplatDecoder.bounds() returns them.
   */
  public showMemory(asset: GaussianSplattingAsset, bounds: MemoryBounds): void {
    if (!this.splatObject) {
      print("MemoryHandle: wire Splat Object to show new memories.")
      return
    }
    const visual = this.splatObject.getComponent("Component.GaussianSplattingVisual") as GaussianSplattingVisual
    if (!visual) {
      print("MemoryHandle: MemorySplat has no Gaussian Splatting component.")
      return
    }
    this.endFade(visual)
    const longest = Math.max(bounds.size.x, bounds.size.y, bounds.size.z, 0.001)
    const s = this.targetSizeCm / longest
    visual.asset = asset
    const t = this.splatObject.getTransform()
    t.setLocalScale(new vec3(s, s, s))
    t.setLocalPosition(bounds.center.uniformScale(-s))

    const half = bounds.size.uniformScale(s * 0.5)
    const collider = this.sceneObject.getComponent("Physics.ColliderComponent") as ColliderComponent
    if (collider) {
      const box = Shape.createBoxShape()
      box.size = bounds.size.uniformScale(s * 1.05).add(new vec3(2, 2, 2))
      collider.shape = box
    }
    // Corners on the front face (towards the viewer), just outside the memory.
    const spots = [new vec2(-1, 1), new vec2(1, 1), new vec2(-1, -1), new vec2(1, -1)]
    for (let i = 0; i < this.corners.length && i < spots.length; i++) {
      this.corners[i].getTransform().setLocalPosition(
        new vec3(spots[i].x * (half.x + 1), spots[i].y * (half.y + 1), half.z)
      )
    }
    print(`MemoryHandle: showing a memory of ${(bounds.size.x * s).toFixed(0)} x ${(bounds.size.y * s).toFixed(0)} x ${(bounds.size.z * s).toFixed(0)} cm`)
  }

  // ---- Fading the memory away (the place view is over) ----
  private fadeMat: Material | null = null
  private fade0: number[] = [] // the material's hiddenWithinCm and fadeStartCm before a fade
  private fadeStart = -1
  private fadeSeconds = 3
  private fadeScale0: vec3 | null = null
  private fadeEvent: SceneEvent | null = null

  /** Fades the shown memory away slowly: it dissolves from the nearest splats to the farthest. */
  public fadeOut(seconds: number = 3): void {
    if (!this.splatObject || this.fadeStart >= 0) return
    const visual = this.splatObject.getComponent("Component.GaussianSplattingVisual") as GaussianSplattingVisual
    if (!visual || !visual.enabled || !visual.asset) return
    if (!this.fadeMat && visual.mainMaterial) {
      this.fadeMat = visual.mainMaterial.clone()
      visual.mainMaterial = this.fadeMat
    }
    try {
      const p = this.fadeMat!.mainPass as any
      this.fade0 = [p.hiddenWithinCm as number, p.fadeStartCm as number]
      if (typeof this.fade0[0] !== "number" || typeof this.fade0[1] !== "number") this.fade0 = []
    } catch (e) {
      this.fade0 = []
    }
    this.fadeScale0 = this.splatObject.getTransform().getLocalScale()
    this.fadeSeconds = Math.max(0.5, seconds)
    this.fadeStart = getTime()
    if (!this.fadeEvent) this.fadeEvent = this.createEvent("UpdateEvent")
    this.fadeEvent.bind(() => this.updateFade(visual))
    this.fadeEvent.enabled = true
    print("MemoryHandle: the memory fades away")
  }

  private updateFade(visual: GaussianSplattingVisual): void {
    if (this.fadeStart < 0) return
    const u = Math.min(1, (getTime() - this.fadeStart) / this.fadeSeconds)
    const e = u * u * (3 - 2 * u)
    if (this.fade0.length === 2) {
      // Push the "hidden near the eye" distance out past the whole memory, softly.
      const cam = this.findCameraDistance()
      const reach = cam + this.targetSizeCm * 1.5
      const p = this.fadeMat!.mainPass as any
      const soft = Math.max(10, this.fade0[1] - this.fade0[0])
      p.hiddenWithinCm = this.fade0[0] + (reach - this.fade0[0]) * e
      p.fadeStartCm = p.hiddenWithinCm + soft * (1 + 2 * e)
    } else if (this.fadeScale0) {
      this.splatObject.getTransform().setLocalScale(this.fadeScale0.uniformScale(Math.max(0.0001, 1 - e)))
    }
    for (const c of this.corners) c.enabled = u < 0.5
    if (u >= 1) {
      visual.enabled = false
      this.fadeStart = -1
      if (this.fadeEvent) this.fadeEvent.enabled = false
    }
  }

  /** Undoes a fade (a new memory is shown). */
  private endFade(visual: GaussianSplattingVisual): void {
    this.fadeStart = -1
    if (this.fadeEvent) this.fadeEvent.enabled = false
    if (this.fadeMat && this.fade0.length === 2) {
      const p = this.fadeMat.mainPass as any
      p.hiddenWithinCm = this.fade0[0]
      p.fadeStartCm = this.fade0[1]
    }
    visual.enabled = true
    for (const c of this.corners) c.enabled = true
  }

  private findCameraDistance(): number {
    const n = global.scene.getRootObjectsCount()
    for (let i = 0; i < n; i++) {
      const o = global.scene.getRootObject(i)
      if (o.getComponent("Component.Camera")) {
        return o.getTransform().getWorldPosition().distance(this.splatObject.getTransform().getWorldPosition())
      }
    }
    return 200
  }

  /** Counter the memory's scale on each corner so markers stay the same size in the world. */
  private keepCornerSize(): void {
    const current = this.getTransform().getWorldScale().x
    if (current <= 0.000001) return
    const k = this.startWorldScale / current
    for (let i = 0; i < this.baseScales.length; i++) {
      this.corners[i].getTransform().setLocalScale(this.baseScales[i].uniformScale(k))
    }
  }

  private applyBrightness(): void {
    if (!this.cornerMaterial) return
    const b = this.hovered || this.held ? this.activeBrightness : this.idleBrightness
    const c = this.cornerColor
    this.cornerMaterial.mainPass.baseColor = new vec4(c.r * b, c.g * b, c.b * b, 1.0)
  }
}
