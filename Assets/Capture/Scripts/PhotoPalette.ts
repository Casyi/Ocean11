// PhotoPalette.ts
// Area C, M7: the photos the birds brought back live on the LEFT hand, like a painter's palette.
// Open palm facing you: the photos fan out above the palm. Fist (or the hand out of view): they
// hide. Pinch a photo with the other hand and the pick listeners get its id, so the memory can be
// pulled out of it. Photos stay in the palette after use.
//
// Each palette card copies the look of the capture card (cardTemplate: frame + photo face), with
// its own material for its photo. In the editor Preview (no tracked hand) the palette floats
// low on the left, so it can be tested.
//
// Public API: add(id, photo, from), has(id), setHidden(id, on), cardOf(id), faceOf(id),
// interactorOf(id), isOpen(), addPickListener(fn), addReleaseListener(fn), removeListeners().

import { IK } from "InteractionKit.lspkg/IK"
import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"

interface PaletteCard {
  id: string
  obj: SceneObject
  face: RenderMeshVisual | null
  interactor: any
  hidden: boolean
  flyFrom: vec3 | null
  flyT: number
}

@component
export class PhotoPalette extends BaseScriptComponent {
  @input
  @hint("The capture card to copy the look from (PhotoCard: frame + photo face)")
  cardTemplate: SceneObject

  @input
  @hint("The card's photo face inside the template (CardPhotoFace)")
  templateFace: RenderMeshVisual

  @input
  @hint("Size of a palette photo compared with the capture card")
  cardScale: number = 0.42

  @input
  @hint("Most photos kept in the palette; the oldest leaves first")
  maxPhotos: number = 8

  @input
  @hint("Height of the fan above the palm, cm")
  aboveSign: number = 9

  @input
  @hint("Touch sphere radius of a palette photo, cm")
  touchRadius: number = 4.5

  private cards: PaletteCard[] = []
  private open = false
  private shown = 0 // 0..1 fade/scale of the whole palette
  private camera: SceneObject | null = null
  private baseScale = new vec3(1, 1, 1)
  private pickFns: ((id: string) => void)[] = []
  private releaseFns: ((id: string) => void)[] = []
  private isEditor = false
  private lastPalm: vec3 | null = null
  private containerObj: SceneObject | null = null

  /** Parent of every palette photo (UI: kept out of photos). */
  container(): SceneObject {
    if (!this.containerObj) {
      this.containerObj = global.scene.createSceneObject("PhotoPaletteCards")
      this.containerObj.setParent(this.getSceneObject())
    }
    return this.containerObj
  }

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  addPickListener(fn: (id: string) => void): void {
    this.pickFns.push(fn)
  }

  addReleaseListener(fn: (id: string) => void): void {
    this.releaseFns.push(fn)
  }

  removeListeners(): void {
    this.pickFns = []
    this.releaseFns = []
  }

  has(id: string): boolean {
    return this.find(id) !== null
  }

  isOpen(): boolean {
    return this.shown > 0.5
  }

  cardOf(id: string): SceneObject | null {
    const c = this.find(id)
    return c ? c.obj : null
  }

  faceOf(id: string): RenderMeshVisual | null {
    const c = this.find(id)
    return c ? c.face : null
  }

  interactorOf(id: string): any {
    const c = this.find(id)
    return c ? c.interactor : null
  }

  /** Hide one photo's picture (while its memory is being carried); the card keeps its collider. */
  setHidden(id: string, on: boolean): void {
    const c = this.find(id)
    if (!c) return
    c.hidden = on
    this.setVisuals(c.obj, !on)
  }

  /** A new photo flies from `from` into the palette. */
  add(id: string, photo: Texture | null, from: vec3): void {
    if (this.find(id)) return
    const limit = Math.max(1, this.maxPhotos || 8)
    while (this.cards.length >= limit) {
      const old = this.cards.shift()
      if (old && !isNull(old.obj)) old.obj.destroy()
    }
    const obj = global.scene.createSceneObject("PalettePhoto_" + id)
    obj.setParent(this.container())
    let face: RenderMeshVisual | null = null
    // Copy every visual of the template, keeping their local layout.
    const copy = (src: SceneObject, dst: SceneObject) => {
      const vis = src.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
      for (const v of vis) {
        const r = dst.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
        r.mesh = v.mesh
        if (v === this.templateFace || (this.templateFace && v.mesh === this.templateFace.mesh && src.name === this.templateFace.getSceneObject().name)) {
          const m = v.mainMaterial.clone()
          try {
            if (photo) m.mainPass.baseTex = photo
          } catch (e) {}
          r.mainMaterial = m
          face = r
        } else {
          r.mainMaterial = v.mainMaterial
        }
      }
      for (let i = 0; i < src.getChildrenCount(); i++) {
        const s = src.getChild(i)
        const d = global.scene.createSceneObject(s.name)
        d.setParent(dst)
        const st = s.getTransform()
        const dt = d.getTransform()
        dt.setLocalPosition(st.getLocalPosition())
        dt.setLocalRotation(st.getLocalRotation())
        dt.setLocalScale(st.getLocalScale())
        copy(s, d)
      }
    }
    if (this.cardTemplate) copy(this.cardTemplate, obj)

    const collider = obj.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = this.touchRadius / Math.max(0.01, this.cardScale)
    collider.shape = shape
    const inter = obj.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7
    inter.colliders = [collider]
    const card: PaletteCard = { id, obj, face, interactor: null, hidden: false, flyFrom: from, flyT: 0 }
    inter.onTriggerStart.add((e) => {
      card.interactor = e && e.interactor ? e.interactor : null
      if (card.hidden || !this.isOpen()) return
      print("[PhotoPalette] photo " + id + " picked")
      const list = this.pickFns.slice()
      for (const fn of list) fn(id)
    })
    const release = () => {
      const list = this.releaseFns.slice()
      for (const fn of list) fn(id)
    }
    inter.onTriggerEnd.add(release)
    inter.onTriggerCanceled.add(release)

    obj.getTransform().setWorldPosition(from)
    obj.getTransform().setLocalScale(this.baseScale.uniformScale(this.cardScale))
    this.cards.push(card)
    print("[PhotoPalette] photo " + id + " added (" + this.cards.length + " in the palette)")
  }

  private find(id: string): PaletteCard | null {
    for (const c of this.cards) if (c.id === id) return c
    return null
  }

  private onStart(): void {
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const o = global.scene.getRootObject(i)
      if (o.getComponent("Component.Camera")) {
        this.camera = o
        break
      }
    }
    if (this.cardTemplate) this.baseScale = this.cardTemplate.getTransform().getLocalScale()
    try {
      this.isEditor = global.deviceInfoSystem.isEditor()
    } catch (e) {}
  }

  private setVisuals(o: SceneObject, on: boolean): void {
    const vis = o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]
    for (const v of vis) v.enabled = on
    for (let i = 0; i < o.getChildrenCount(); i++) this.setVisuals(o.getChild(i), on)
  }

  /** Open palm toward the eyes: the palm centre; fist or no hand: null. */
  private openPalm(): vec3 | null {
    try {
      const h: any = IK.HandInputData.getHand("left" as any)
      if (!h || !h.isTracked()) return null
      const palm: vec3 | null = h.getPalmCenter()
      if (!palm) return null
      const tips = [h.indexTip, h.middleTip, h.ringTip, h.pinkyTip]
      let d = 0
      for (const t of tips) d += t.position.distance(palm)
      d /= tips.length
      // Hysteresis: open above 7.5 cm, fist below 5.5 cm.
      const facing = h.isFacingCamera ? h.isFacingCamera() : true
      if (!this.open && d > 7.5 && facing) this.open = true
      else if (this.open && (d < 5.5 || !facing)) this.open = false
      return this.open ? palm : null
    } catch (e) {
      return null
    }
  }

  private update(): void {
    if (this.cards.length === 0 || !this.camera) return
    const dt = getDeltaTime()
    const camT = this.camera.getTransform()
    const camPos = camT.getWorldPosition()
    let palm = this.openPalm()
    let anchorUp = this.aboveSign
    if (!palm && this.isEditor) {
      // Preview has no tracked left hand: float low on the left so the palette can be tested.
      const rot = camT.getWorldRotation()
      palm = camPos
        .add(rot.multiplyVec3(new vec3(0, 0, -1)).uniformScale(42))
        .add(rot.multiplyVec3(new vec3(-1, 0, 0)).uniformScale(16))
        .add(vec3.up().uniformScale(-20))
      anchorUp = 4
    }
    const want = palm ? 1 : 0
    this.shown += (want - this.shown) * Math.min(1, dt * 8)
    if (palm) this.lastPalm = palm
    const base = this.lastPalm ? this.lastPalm.add(vec3.up().uniformScale(anchorUp)) : camPos

    // Fan: a gentle arc facing the eyes.
    const toCam = camPos.sub(base)
    const fwd = toCam.length > 0.01 ? toCam.normalize() : new vec3(0, 0, 1)
    let right = vec3.up().cross(fwd)
    right = right.length > 0.01 ? right.normalize() : vec3.right()
    const n = this.cards.length
    const spacing = 7.5 * (this.cardScale / 0.42)
    for (let i = 0; i < n; i++) {
      const c = this.cards[i]
      if (isNull(c.obj)) continue
      const x = (i - (n - 1) / 2) * spacing
      const lift = -Math.abs(x) * 0.12
      const slot = base.add(right.uniformScale(x)).add(vec3.up().uniformScale(lift)).add(fwd.uniformScale(-Math.abs(x) * 0.1))
      const t = c.obj.getTransform()
      if (c.flyFrom) {
        // Arriving from the bird: a short arc, always visible.
        c.flyT = Math.min(1, c.flyT + dt / 0.9)
        const e = 1 - Math.pow(1 - c.flyT, 3)
        const mid = vec3.lerp(c.flyFrom, slot, 0.5).add(new vec3(0, 8, 0))
        const p = vec3.lerp(vec3.lerp(c.flyFrom, mid, e), vec3.lerp(mid, slot, e), e)
        t.setWorldPosition(p)
        if (c.flyT >= 1) c.flyFrom = null
        this.setVisuals(c.obj, !c.hidden)
      } else {
        t.setWorldPosition(vec3.lerp(t.getWorldPosition(), slot, Math.min(1, dt * 14)))
        const s = this.cardScale * Math.max(0.01, this.shown)
        t.setLocalScale(this.baseScale.uniformScale(s))
        const visible = this.shown > 0.05 && !c.hidden
        this.setVisuals(c.obj, visible)
      }
      const look = camPos.sub(t.getWorldPosition())
      if (look.length > 0.01) t.setWorldRotation(quat.lookAt(look.normalize(), vec3.up()))
    }
  }
}
