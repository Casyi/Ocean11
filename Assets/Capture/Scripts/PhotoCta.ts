// PhotoCta.ts
// Area C: a short call to take a photo, shown with icons instead of words:
//   [open palm] -> [finger tap] -> [camera]
// (turn your left palm to you, tap the Photo button, the photo is taken). The steps light up one
// after another, so it teaches the gesture. The row floats a little below eye level and lazily
// follows the wearer's view, like the prompt panel, so it is never lost.
//
//   PhotoCta.show()   show the row (also from other scripts: it is a module-level API)
//   PhotoCta.hide()
//
// One PhotoCtaPanel component in the scene draws it (on CaptureAndCourier).
// @inputs: iconMaterial (an unlit material with baseTex, cloned per icon), palmIcon, tapIcon,
//   cameraIcon, arrowIcon, iconSizeCm, distanceCm, belowEyesCm.

import { Head } from "../../Core/Scripts/Head"

let panel: PhotoCtaPanel | null = null
let wanted = false

export const PhotoCta = {
  show(): void {
    wanted = true
    if (panel && !isNull(panel)) panel.setShown(true)
  },
  hide(): void {
    wanted = false
    if (panel && !isNull(panel)) panel.setShown(false)
  },
  isShown(): boolean {
    return wanted
  }
}

const STEP_SEC = 0.9

@component
export class PhotoCtaPanel extends BaseScriptComponent {
  @input
  @hint("Unlit material with a baseTex (cloned per icon, made transparent)")
  iconMaterial: Material

  @input
  palmIcon: Texture

  @input
  tapIcon: Texture

  @input
  cameraIcon: Texture

  @input
  @allowUndefined
  arrowIcon: Texture

  @input
  @hint("Icon size, cm")
  iconSizeCm: number = 5

  @input
  @hint("Distance in front of the eyes, cm")
  distanceCm: number = 55

  @input
  @hint("How far below eye level, cm")
  belowEyesCm: number = 6

  @input
  @hint("Seconds the row takes to catch up when the wearer turns")
  followSeconds: number = 0.5

  @input
  @hint("Testing only: show the row from the start")
  showAtStart: boolean = false

  private root: SceneObject | null = null
  private steps: { obj: SceneObject; mat: Material; base: number }[] = []
  private shown = 0
  private on = false
  private time = 0

  onAwake() {
    panel = this
    this.createEvent("OnStartEvent").bind(() => {
      this.build()
      if (this.showAtStart) wanted = true
      this.setShown(wanted)
    })
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  setShown(on: boolean) {
    if (on && !this.on) this.time = 0
    this.on = on
  }

  private build() {
    const root = global.scene.createSceneObject("PhotoCta")
    root.setParent(this.getSceneObject())
    this.root = root
    const s = this.iconSizeCm || 5
    const gap = s * 0.35
    const arrowS = s * 0.5
    const items: { tex: Texture; size: number; isStep: boolean }[] = []
    const icons = [this.palmIcon, this.tapIcon, this.cameraIcon]
    for (let i = 0; i < icons.length; i++) {
      items.push({ tex: icons[i], size: s, isStep: true })
      if (i < icons.length - 1 && this.arrowIcon) items.push({ tex: this.arrowIcon, size: arrowS, isStep: false })
    }
    let width = 0
    for (const it of items) width += it.size
    width += gap * (items.length - 1)
    let x = -width / 2
    for (const it of items) {
      const o = global.scene.createSceneObject(it.isStep ? "CtaStep" : "CtaArrow")
      o.setParent(root)
      o.getTransform().setLocalPosition(new vec3(x + it.size / 2, 0, 0))
      const mat = this.quad(o, it.tex, it.size)
      if (it.isStep) this.steps.push({ obj: o, mat, base: it.size })
      else this.tint(mat, 0.7)
      x += it.size + gap
    }
    root.enabled = false
  }

  /** A square quad of `size` cm showing `tex`, facing +Z. */
  private quad(o: SceneObject, tex: Texture, size: number): Material {
    const mb = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "normal", components: 3 },
      { name: "texture0", components: 2 }
    ])
    mb.topology = MeshTopology.Triangles
    mb.indexType = MeshIndexType.UInt16
    const h = size / 2
    mb.appendVerticesInterleaved([
      -h, -h, 0, 0, 0, 1, 0, 0,
      h, -h, 0, 0, 0, 1, 1, 0,
      h, h, 0, 0, 0, 1, 1, 1,
      -h, h, 0, 0, 0, 1, 0, 1
    ])
    mb.appendIndices([0, 1, 2, 0, 2, 3])
    mb.updateMesh()
    const rmv = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = mb.getMesh()
    const mat = this.iconMaterial.clone()
    try {
      mat.mainPass.baseTex = tex
      mat.mainPass.blendMode = BlendMode.Normal
      mat.mainPass.depthWrite = false
      mat.mainPass.twoSided = true
    } catch (e) {}
    rmv.mainMaterial = mat
    return mat
  }

  private tint(mat: Material, a: number) {
    try {
      mat.mainPass.baseColor = new vec4(1, 1, 1, a)
    } catch (e) {}
  }

  private update() {
    if (!this.root) return
    const dt = getDeltaTime()
    this.shown += ((this.on ? 1 : 0) - this.shown) * Math.min(1, dt * 6)
    this.root.enabled = this.shown > 0.02
    if (!this.root.enabled) return
    this.time += dt

    // Lazy follow: in front of the eyes, a little low, turned to the wearer.
    const cam = Head.object()
    if (!cam) return
    const ct = cam.getTransform()
    const eye = ct.getWorldPosition()
    const b = ct.back
    let f = new vec3(b.x, 0, b.z)
    f = f.length > 0.01 ? f.normalize() : new vec3(0, 0, -1)
    const target = eye.add(f.uniformScale(this.distanceCm)).add(new vec3(0, -this.belowEyesCm, 0))
    const t = this.root.getTransform()
    const k = this.shown < 0.1 ? 1 : 1 - Math.exp(-dt / Math.max(0.05, this.followSeconds))
    t.setWorldPosition(vec3.lerp(t.getWorldPosition(), target, k))
    const look = eye.sub(t.getWorldPosition())
    if (look.length > 0.01) t.setWorldRotation(quat.lookAt(look.normalize(), vec3.up()))
    t.setLocalScale(vec3.one().uniformScale(Math.max(0.01, this.shown)))

    // The steps light up in turn: palm, tap, camera, then a short pause on all three.
    const cycle = this.steps.length + 1
    const active = Math.floor(this.time / STEP_SEC) % cycle
    for (let i = 0; i < this.steps.length; i++) {
      const st = this.steps[i]
      const lit = active === i || active === this.steps.length
      const pulse = active === i ? 1.25 + 0.05 * Math.sin(this.time * 10) : 1
      st.obj.getTransform().setLocalScale(vec3.one().uniformScale(pulse))
      this.tint(st.mat, lit ? 1 : 0.4)
    }
  }
}
