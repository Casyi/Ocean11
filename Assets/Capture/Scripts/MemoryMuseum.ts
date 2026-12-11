// MemoryMuseum.ts
// Area C: the memory museum. Poke Museum on the left hand: every photo the birds ate hangs in front
// of you like a painting on an invisible wall, with a line under it saying whether its memory (the
// splat made in the background) is ready. Point at a ready painting and pinch (or poke it): it comes
// toward you and grows until you are "in" it, then the memory stands around you at room size.
// Poke Museum again to step out (back to the wall), and once more to close the museum.
// The walking part never shows splats; only the museum does.
//
// @inputs: courier (the photos and their memories), cardTemplate (the photo card to copy for the
// paintings), labelTemplate (a Text to copy for the status lines), splatMaterial.

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { GameBus } from "../../Core/Scripts/GameBus"
import { Head } from "../../Core/Scripts/Head"
import { Prompts } from "../../Core/Scripts/Prompts"
import { Sounds } from "../../Core/Scripts/Sounds"
import { MemoryCourier } from "./MemoryCourier"
import { Floor } from "../../Core/Scripts/Floor"

const PER_ROW = 4
const MAX_PAINTINGS = 8
const GAP_CM = 12
const SPLAT_GROW_SEC = 1.4

interface Painting {
  id: string
  root: SceneObject
  label: Text | null
  home: vec3
  homeScale: vec3
}

@component
export class MemoryMuseum extends BaseScriptComponent {
  @input
  @hint("MemoryCourier: the photos and their memories")
  courier: MemoryCourier

  @input
  @hint("The photo card root to copy for each painting (CaptureFlow's card)")
  cardTemplate: SceneObject

  @input
  @hint("Name of the mesh inside the card that shows the photo")
  photoFaceName: string = "CardPhotoFace"

  @input
  @allowUndefined
  @hint("A Text to copy for the line under each painting")
  labelTemplate: Text

  @input
  @allowUndefined
  @hint("Splat material (SplatNearFade.mat). Empty: the courier's splat drop material")
  splatMaterial: Material

  @input
  @hint("Width of each painting, cm")
  paintingWidthCm: number = 36

  @input
  @hint("How far in front of you the wall stands, cm")
  wallDistanceCm: number = 150

  @input
  @hint("Longest side of a memory you step into, cm")
  roomSizeCm: number = 320

  @input
  @hint("Seconds the painting takes to come to you before the memory opens")
  enterSeconds: number = 1.3

  @input
  @hint("Size of the status text, times the template's size")
  labelScale: number = 2.5

  @input
  @hint("Pinch a painting: drop = its memory pours out as particles, carry and let go, the memory grows there; enter = step into it")
  paintingAction: string = "drop"

  @input
  @allowUndefined
  @hint("Editor only: the memory to use when the server made none (to test without the server)")
  editorMemory: GaussianSplattingAsset

  @input
  @hint("Self-test: a photo goes into the museum, which opens, and its memory is pulled out and dropped")
  testAtStart: boolean = false

  @input
  @allowUndefined
  testPhoto: Texture

  private phase = "closed" // closed | wall | entering | inside
  private wall: SceneObject | null = null
  private paintings: Painting[] = []
  private entering: Painting | null = null
  private enterT = 0
  private splatRoot: SceneObject | null = null
  private splatGrow = 0
  private lastPokeAt = -10
  // Drop: the memory pulled out of a painting as particles.
  private pullId = ""
  private pullPoint: vec3 | null = null
  private pullT = 0
  private pullMem: GaussianSplattingAsset | null = null
  private dropped = 0
  private editor = false
  // Memories let go before the server finished them: they grow at their spot when they arrive.
  private waiting: { id: string; anchor: SceneObject }[] = []

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      if (this.testAtStart) this.runTest()
      GameBus.museumToggle.add(() => this.toggle())
      print("[MemoryMuseum] ready: poke Museum on the left hand")
    })
    this.createEvent("UpdateEvent").bind(() => this.update())
    try {
      this.editor = global.deviceInfoSystem.isEditor()
    } catch (e) {}
  }

  private isDrop(): boolean {
    return (this.paintingAction || "drop") !== "enter" && !!this.courier && !!this.courier.particles && !!this.courier.splatDrop
  }

  private wallHint(): void {
    if (this.isDrop()) Prompts.show("Memory museum", "Pinch a painting and pull: carry its memory, let go where it should live")
    else Prompts.show("Memory museum", "Pinch a painting to step into it")
  }

  /** Museum button: closed -> wall -> closed; inside a memory -> back to the wall. */
  toggle(): void {
    if (this.phase === "closed") this.open()
    else if (this.phase === "wall") this.close()
    else this.stepOut()
  }

  private open(): void {
    const photos = this.courier ? this.courier.museumPhotos() : []
    if (photos.length === 0) {
      Prompts.flash("Your museum is empty", "Take a photo first", 3)
      return
    }
    if (!this.cardTemplate) {
      print("[MemoryMuseum] no cardTemplate, no museum")
      return
    }
    const wall = global.scene.createSceneObject("MemoryMuseumWall")
    wall.setParent(this.getSceneObject())
    const at = Head.inFront(this.wallDistanceCm || 150, -8)
    wall.getTransform().setWorldPosition(at)
    wall.getTransform().setWorldRotation(Head.faceUser(at))
    this.wall = wall
    this.paintings = []

    const list = photos.slice(Math.max(0, photos.length - MAX_PAINTINGS))
    const w = this.paintingWidthCm || 36
    const rows = Math.ceil(list.length / PER_ROW)
    for (let i = 0; i < list.length; i++) {
      const row = Math.floor(i / PER_ROW)
      const inRow = Math.min(PER_ROW, list.length - row * PER_ROW)
      const col = i % PER_ROW
      const x = (col - (inRow - 1) / 2) * (w + GAP_CM)
      const y = ((rows - 1) / 2 - row) * (w * 1.25 + GAP_CM)
      this.paintings.push(this.makePainting(wall, list[i].id, list[i].photo, new vec3(x, y, 0)))
    }
    this.phase = "wall"
    this.muteBlockers()
    this.refreshLabels()
    this.wallHint()
    Sounds.play("memory_open", at)
    print("[MemoryMuseum] open, " + list.length + " paintings")
  }

  // Invisible pinch targets left in the room (the egg picker's "...EggHit" boxes stay on after the hatch,
  // at chest height in front of you) swallow the pinch meant for a painting. Off while the museum is open.
  private muted: SceneObject[] = []

  private muteAt = 0

  private muteBlockers(): void {
    const before = this.muted.length
    const visit = (o: SceneObject) => {
      if (!o.enabled) return
      if (o.name.endsWith("EggHit")) {
        o.enabled = false
        this.muted.push(o)
        return
      }
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) visit(global.scene.getRootObject(i))
    if (this.muted.length > before) print("[MemoryMuseum] muted " + (this.muted.length - before) + " hidden pinch targets in front of the wall")
  }

  private unmuteBlockers(): void {
    for (const o of this.muted) if (!isNull(o)) o.enabled = true
    this.muted = []
  }

  private close(): void {
    this.clearSplat()
    if (this.wall && !isNull(this.wall)) this.wall.destroy()
    this.wall = null
    this.paintings = []
    this.entering = null
    this.phase = "closed"
    this.unmuteBlockers()
    Prompts.hide()
    print("[MemoryMuseum] closed")
  }

  private stepOut(): void {
    this.clearSplat()
    this.entering = null
    // Put the wall back in front of you, every painting home again.
    if (this.wall && !isNull(this.wall)) {
      this.wall.enabled = true
      const at = Head.inFront(this.wallDistanceCm || 150, -8)
      this.wall.getTransform().setWorldPosition(at)
      this.wall.getTransform().setWorldRotation(Head.faceUser(at))
      for (const p of this.paintings) {
        p.root.enabled = true
        p.root.getTransform().setLocalPosition(p.home)
        p.root.getTransform().setLocalScale(p.homeScale)
      }
      this.phase = "wall"
      this.refreshLabels()
      this.wallHint()
    } else {
      this.phase = "closed"
      Prompts.hide()
    }
    print("[MemoryMuseum] stepped out of the memory")
  }

  private makePainting(wall: SceneObject, id: string, photo: Texture | null, pos: vec3): Painting {
    const root = global.scene.createSceneObject("Painting_" + id)
    root.setParent(wall)
    root.getTransform().setLocalPosition(pos)
    const card = root.copyWholeHierarchy(this.cardTemplate)
    card.name = "PaintingCard"
    card.enabled = true
    const ct = card.getTransform()
    ct.setLocalPosition(vec3.zero())
    ct.setLocalRotation(quat.quatIdentity())
    ct.setWorldScale(this.cardTemplate.getTransform().getWorldScale())
    const width = this.worldWidth(card)
    if (width > 0.001) ct.setWorldScale(ct.getWorldScale().uniformScale((this.paintingWidthCm || 36) / width))
    const face = this.findNamed(card, this.photoFaceName)
    const visual = face ? (face.getComponent("Component.RenderMeshVisual") as RenderMeshVisual) : null
    if (visual && photo) {
      const mat = visual.mainMaterial.clone()
      mat.mainPass.baseTex = photo
      visual.mainMaterial = mat
    }
    this.removeInteraction(card)

    // Touch: pinch from afar or poke.
    const collider = root.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    const w = this.paintingWidthCm || 36
    shape.size = new vec3(w, w * 1.3, 6)
    collider.shape = shape
    const inter = root.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]
    inter.onTriggerStart.add((e: any) => {
      this.pullPoint = this.pointOf(e)
      this.onPainting(id)
    })
    inter.onTriggerUpdate.add((e: any) => {
      if (this.pullId !== id) return
      const p = this.pointOf(e)
      if (p) this.pullPoint = p
    })
    const let_go = () => {
      if (this.pullId === id) this.letGo()
    }
    inter.onTriggerEnd.add(let_go)
    inter.onTriggerCanceled.add(let_go)

    let label: Text | null = null
    if (this.labelTemplate) {
      const t = root.copySceneObject(this.labelTemplate.getSceneObject())
      t.name = "PaintingLabel"
      t.enabled = true
      t.getTransform().setLocalPosition(new vec3(0, -w * 0.75 - 4, 0))
      t.getTransform().setLocalRotation(quat.quatIdentity())
      t.getTransform().setWorldScale(this.labelTemplate.getSceneObject().getTransform().getWorldScale().uniformScale(this.labelScale || 2.5))
      label = t.getComponent("Component.Text") as Text
    }
    return { id, root, label, home: pos, homeScale: root.getTransform().getLocalScale() }
  }

  private onPainting(id: string): void {
    if (this.phase !== "wall") return
    const now = getTime()
    if (now - this.lastPokeAt < 0.6) return // one poke can fire twice
    this.lastPokeAt = now
    const entry = this.entry(id)
    const p = this.paintingOf(id)
    if (!entry || !p) return
    const mem = entry.memory ? entry.memory : this.editor && this.editorMemory ? this.editorMemory : null
    if (this.isDrop()) {
      // Always pour out: if the server hasn't made the memory yet, it grows where it lands once it arrives.
      this.pullOut(p, mem)
      return
    }
    if (!entry.memory) {
      if (entry.state === "photo") return // a picture only: nothing to step into
      Prompts.flash(entry.state === "failed" ? "This photo has no memory" : "This memory isn't ready yet",
        entry.state === "failed" ? "The server could not make it" : "It is still being made", 3)
      return
    }
    print("[MemoryMuseum] stepping into " + id)
    Sounds.play("memory_open", p.root.getTransform().getWorldPosition())
    Prompts.hide()
    for (const o of this.paintings) if (o !== p) o.root.enabled = false
    this.entering = p
    this.enterT = 0
    this.phase = "entering"
  }

  // ---- drop: the painting's memory pours out as particles; let go and it grows there ----

  private pullOut(p: Painting, mem: GaussianSplattingAsset | null): void {
    const card = this.findNamed(p.root, "PaintingCard")
    const faceObj = card ? this.findNamed(card, this.photoFaceName) : null
    const face = faceObj ? (faceObj.getComponent("Component.RenderMeshVisual") as RenderMeshVisual) : null
    const cam = Head.object()
    if (!card || !face || !cam) return
    const entry = this.entry(p.id)
    this.pullId = p.id
    this.pullT = 0
    this.pullMem = mem
    this.courier.particles.pullFrom(card, face, entry ? entry.photo : null, cam)
    Sounds.play("memory_open", card.getTransform().getWorldPosition())
    Prompts.focusOn(null)
    Prompts.show("Its memory pours out", "Carry it, and let go where it should live")
    print("[MemoryMuseum] pulling the memory out of " + p.id)
  }

  private updatePull(dt: number): void {
    this.pullT += dt
    let at = this.pullPoint
    // A click in the editor (or a pinch with no movement): the cloud drifts toward you, then drops.
    if (!at || (this.editor && this.pullT > 0.3)) at = Head.inFront(70, -25)
    this.courier.particles.setTarget(at)
    if (this.pullT > 12) this.letGo()
  }

  private letGo(): void {
    const id = this.pullId
    if (!id) return
    this.pullId = ""
    const mem = this.pullMem
    const at = this.pullPoint && !this.editor ? this.pullPoint : Head.inFront(70, -25)
    this.courier.particles.release("floor", at, Floor.y(), (spot: vec3) => {
      const anchor = global.scene.createSceneObject("MuseumMemoryAnchor_" + id)
      anchor.setParent(this.getSceneObject())
      anchor.getTransform().setWorldPosition(spot)
      const to = Head.position().sub(spot)
      const flat = new vec3(to.x, 0, to.z)
      anchor.getTransform().setWorldRotation(quat.lookAt(flat.length > 0.01 ? flat.normalize() : new vec3(0, 0, 1), vec3.up()))
      Sounds.play("memory_open", spot)
      this.dropped++
      const entry = this.entry(id)
      if (mem) {
        this.courier.splatDrop.show(mem, anchor, "floor", "museum_" + id)
        this.courier.particles.fadeOut(0.4, 1.4)
        Prompts.flash("A memory, standing in your room", this.dropped < 2 ? "Pinch another painting, or poke Museum to close" : "Poke Museum to close", 5)
        print("[MemoryMuseum] memory " + id + " landed at " + spot.toString())
      } else if (entry && entry.state === "failed") {
        this.courier.particles.fadeOut(0.4, 2.5)
        Prompts.flash("This memory could not be made", "The server could not make it; try another painting", 4)
        print("[MemoryMuseum] memory " + id + " landed, but the server failed it")
      } else {
        // Not made yet: the particles stay on the floor until it arrives.
        this.waiting.push({ id, anchor })
        Prompts.flash("Its memory settles here", "It grows here as soon as it is made", 5)
        print("[MemoryMuseum] memory " + id + " landed at " + spot.toString() + ", waiting for the server")
      }
    })
  }

  private pointOf(e: any): vec3 | null {
    const it = e && e.interactor
    if (!it) return null
    if (it.planecastPoint) return it.planecastPoint
    if (it.endPoint) return it.endPoint
    return null
  }

  private runTest(): void {
    const steps: [number, () => void][] = [
      [3, () => this.courier.addPhoto("museumtest", this.testPhoto || null, 60, Head.inFront(60))],
      [5, () => { this.toggle(); print("[MemoryMuseum] TEST: open " + this.phase) }],
      [7, () => print("[MemoryMuseum] TEST: pulling " + this.testDrop())],
      [9, () => this.letGo()],
    ]
    for (const [t, fn] of steps) {
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(fn)
      ev.reset(t)
    }
  }

  private checkWaiting(): void {
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const w = this.waiting[i]
      const entry = this.entry(w.id)
      if (!entry || isNull(w.anchor)) {
        this.waiting.splice(i, 1)
        continue
      }
      if (entry.memory) {
        this.waiting.splice(i, 1)
        Sounds.play("memory_open", w.anchor.getTransform().getWorldPosition())
        this.courier.splatDrop.show(entry.memory, w.anchor, "floor", "museum_" + w.id)
        if (!this.pullId) this.courier.particles.fadeOut(0.4, 1.4)
        Prompts.flash("A memory, standing in your room", "It was made, and it grew where you left it", 5)
        print("[MemoryMuseum] memory " + w.id + " arrived and grew at its spot")
      } else if (entry.state === "failed") {
        this.waiting.splice(i, 1)
        if (!this.pullId) this.courier.particles.fadeOut(0.4, 2.5)
        print("[MemoryMuseum] memory " + w.id + " failed on the server")
      }
    }
  }

  /** Test hook: pull the first painting's memory out and drop it. */
  testDrop(): boolean {
    if (this.phase !== "wall" || this.paintings.length === 0) return false
    this.onPainting(this.paintings[this.paintings.length - 1].id)
    return this.pullId !== ""
  }

  private update(): void {
    if (this.pullId) this.updatePull(getDeltaTime())
    if (this.waiting.length > 0) this.checkWaiting()
    if (this.phase !== "closed" && getTime() > this.muteAt) {
      this.muteAt = getTime() + 0.5
      this.muteBlockers()
    }
    if (this.phase === "wall") this.refreshLabels()
    if (this.phase === "entering" && this.entering && this.wall) {
      const dt = getDeltaTime()
      this.enterT += dt / Math.max(0.2, this.enterSeconds || 1.3)
      const k = Math.min(1, this.enterT)
      const e = k * k * (3 - 2 * k)
      // From its place on the wall to right in front of the eyes, growing as it comes.
      const t = this.entering.root.getTransform()
      const wallT = this.wall.getTransform()
      const homeWorld = wallT.getWorldTransform().multiplyPoint(this.entering.home)
      const target = Head.position().add(Head.forward().uniformScale(30))
      t.setWorldPosition(vec3.lerp(homeWorld, target, e))
      t.setLocalScale(this.entering.homeScale.uniformScale(1 + e * 1.6))
      if (k >= 1) {
        const entry = this.entry(this.entering.id)
        this.wall.enabled = false
        if (entry && entry.memory) this.showSplat(entry.memory)
        this.phase = "inside"
        Prompts.flash("Inside your memory", "Poke Museum on your left hand to step out", 5)
        print("[MemoryMuseum] inside the memory " + this.entering.id)
      }
    }
    if (this.splatRoot && this.splatGrow < 1) {
      this.splatGrow = Math.min(1, this.splatGrow + getDeltaTime() / SPLAT_GROW_SEC)
      const g = this.splatGrow * this.splatGrow * (3 - 2 * this.splatGrow)
      const s = Math.max(0.01, g)
      this.splatRoot.getTransform().setLocalScale(new vec3(s, s, s))
    }
  }

  /** The memory stands around the wearer: centred a little ahead, at about chest height. */
  private showSplat(asset: GaussianSplattingAsset): void {
    this.clearSplat()
    const root = global.scene.createSceneObject("MuseumMemoryRoot")
    root.setParent(this.getSceneObject())
    const fwd = Head.flatForward()
    root.getTransform().setWorldPosition(Head.position())
    root.getTransform().setWorldRotation(quat.lookAt(fwd.uniformScale(-1), vec3.up()))
    const splatObj = global.scene.createSceneObject("MuseumMemory")
    splatObj.setParent(root)
    let visual: GaussianSplattingVisual
    try {
      visual = splatObj.createComponent("Component.GaussianSplattingVisual") as GaussianSplattingVisual
      const mat = this.splatMaterial ? this.splatMaterial : this.courier && this.courier.splatDrop ? this.courier.splatDrop.splatMaterial : null
      if (mat) visual.mainMaterial = mat
      visual.asset = asset
    } catch (e) {
      print("[MemoryMuseum] could not create the splat: " + e)
      root.destroy()
      return
    }
    let mn = new vec3(-50, -50, -50)
    let mx = new vec3(50, 50, 50)
    try {
      mn = visual.localAabbMin()
      mx = visual.localAabbMax()
    } catch (e) {}
    const size = mx.sub(mn)
    const s = (this.roomSizeCm || 320) / Math.max(size.x, size.y, size.z, 0.001)
    const center = mn.add(mx).uniformScale(0.5)
    const st = splatObj.getTransform()
    st.setLocalScale(new vec3(s, s, s))
    // The middle of the memory a third of its depth ahead and a little below the eyes, so you stand in its front part.
    st.setLocalPosition(new vec3(-center.x * s, -center.y * s - 20, -center.z * s - size.z * s * 0.2))
    root.getTransform().setLocalScale(new vec3(0.01, 0.01, 0.01))
    this.splatRoot = root
    this.splatGrow = 0
    print("[MemoryMuseum] memory around you, " + (size.x * s).toFixed(0) + " x " + (size.y * s).toFixed(0) + " x " + (size.z * s).toFixed(0) + " cm")
  }

  private clearSplat(): void {
    if (this.splatRoot && !isNull(this.splatRoot)) this.splatRoot.destroy()
    this.splatRoot = null
  }

  private refreshLabels(): void {
    for (const p of this.paintings) {
      if (!p.label) continue
      const e = this.entry(p.id)
      const text = !e ? "" : e.state === "photo" ? "" : e.memory ? (this.isDrop() ? "Ready: pinch and pull it out" : "Ready: pinch to step in") : e.state === "failed" ? "No memory" : "Making the memory" + (e.note ? " (" + e.note + ")" : "...")
      if (p.label.text !== text) p.label.text = text
    }
  }

  private entry(id: string) {
    const list = this.courier ? this.courier.museumPhotos() : []
    for (const e of list) if (e.id === id) return e
    return null
  }

  private paintingOf(id: string): Painting | null {
    for (const p of this.paintings) if (p.id === id) return p
    return null
  }

  private findNamed(obj: SceneObject, name: string): SceneObject | null {
    if (obj.name === name) return obj
    for (let i = 0; i < obj.getChildrenCount(); i++) {
      const f = this.findNamed(obj.getChild(i), name)
      if (f) return f
    }
    return null
  }

  private worldWidth(obj: SceneObject): number {
    let w = 0
    const rmv = obj.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (rmv && rmv.mesh) {
      const size = rmv.mesh.aabbMax.sub(rmv.mesh.aabbMin)
      w = Math.max(size.x, size.y) * obj.getTransform().getWorldScale().x
    }
    for (let i = 0; i < obj.getChildrenCount(); i++) w = Math.max(w, this.worldWidth(obj.getChild(i)))
    return w
  }

  private removeInteraction(obj: SceneObject): void {
    const its = obj.getComponents(Interactable.getTypeName()) as Interactable[]
    for (const it of its) it.enabled = false
    for (let i = 0; i < obj.getChildrenCount(); i++) this.removeInteraction(obj.getChild(i))
  }
}
