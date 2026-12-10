// MemoryHandle.ts
// Sits on MemoryGrab, the handle of a memory. Interaction Kit's InteractableManipulation on the same
// object does the work: pinch with one hand to move the memory, pinch with two hands and pull apart
// to resize it. This script keeps the corner markers the same size in the world while the memory is
// stretched, and lights them up while the memory is hovered or held.

import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractableManipulation} from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"

@component
export class MemoryHandle extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Corner markers, children of this object")
  corners: SceneObject[] = []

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
