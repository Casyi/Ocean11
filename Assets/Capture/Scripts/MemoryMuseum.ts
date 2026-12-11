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
import { SpatialMemoryArea } from "../../Memories/Scripts/SpatialMemoryArea"

// Spatial Image on a picture of the ending: height (cm), focal plane (0 = on the card), depth.
const SPATIAL_HEIGHT_CM = 38
const SPATIAL_FOCUS_CM = 0
const SPATIAL_DEPTH = 40
const ARC_STEP_DEG = 40 // between two pictures of the half circle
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

  /** No instruction over the pictures (Justin, 11 Dec): the ending speaks for itself. */
  private wallHint(): void {}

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
    // The pictures stand in a half circle around the wearer, at eye height, each turned to them.
    const at = this.placeArc(wall)
    this.wall = wall
    this.paintings = []

    const list = photos.slice(Math.max(0, photos.length - MAX_PAINTINGS))
    const w = this.paintingWidthCm || 36
    const r = this.wallDistanceCm || 150
    // Up to a full half circle: a few pictures sit closer together, around the middle.
    const span = Math.min(180, Math.max(0, list.length - 1) * ARC_STEP_DEG) * MathUtils.DegToRad
    for (let i = 0; i < list.length; i++) {
      const a = list.length > 1 ? -span / 2 + (span * i) / (list.length - 1) : 0
      const pos = new vec3(r * Math.sin(a), 0, -r * Math.cos(a))
      const painting = this.makePainting(wall, list[i].id, list[i].photo, pos)
      // Turned to the middle of the circle (the wearer).
      painting.root.getTransform().setLocalRotation(quat.lookAt(new vec3(-Math.sin(a), 0, Math.cos(a)), vec3.up()))
      this.paintings.push(painting)
    }
    this.phase = "wall"
    this.refreshLabels()
    this.wallHint()
    Sounds.play("memory_open", at)
    print("[MemoryMuseum] open, " + list.length + " paintings")
  }

  private addSpatialImage(root: SceneObject, photo: Texture): void {
    // The template's own area (PlaceView) is switched off, so its script never sets it: find it by name.
    let template = SpatialMemoryArea.template
    if (!template || isNull(template)) template = findByName("SpatialImage")
    if (!template || isNull(template)) {
      print("[MemoryMuseum] no SpatialImage template in the scene: the pictures stay flat")
      return
    }
    if (!SpatialMemoryArea.hasToken()) {
      print("[MemoryMuseum] no Snap token: the pictures stay flat")
      return
    }
    try {
      const sp = root.copyWholeHierarchy(template)
      sp.name = "PaintingSpatialImage"
      sp.enabled = true
      const t = sp.getTransform()
      t.setLocalPosition(new vec3(0, 0, 3))
      t.setLocalRotation(quat.quatIdentity())
      t.setLocalScale(vec3.one()) // not the template's stretched scale: the picture keeps its own shape
      const scripts = sp.getComponents("Component.ScriptComponent") as any[]
      for (const sc of scripts) {
        if (sc && "camera" in sc && Head.object()) sc.camera = Head.object()
      }
      for (const sc of scripts) {
        if (sc && typeof sc.setImage === "function" && typeof sc.getLoadStatus === "function") {
          // On the card, not 120 cm behind it (the template's focal offset is for a lone image):
          // the picture's own size, its focal plane on the card, gentle depth.
          if (typeof sc.setMaterialProperties === "function") sc.setMaterialProperties(SPATIAL_HEIGHT_CM, SPATIAL_FOCUS_CM, SPATIAL_DEPTH)
          // Once the 3D picture is in, the flat photo card steps aside so it is what you see.
          if (sc.onLoaded && typeof sc.onLoaded.add === "function") {
            sc.onLoaded.add((status: number) => {
              if (status !== 1) return
              const card = root.getChild(0)
              if (card && card.name === "PaintingCard") card.enabled = false
              print("[MemoryMuseum] a picture is spatial now")
            })
          }
          sc.setImage(photo)
          print("[MemoryMuseum] spatializing a picture")
          return
        }
      }
      print("[MemoryMuseum] no Spatial Image component on the template")
    } catch (e) {
      print("[MemoryMuseum] Spatial Image failed: " + e)
    }
  }

  /** The half circle's middle is the wearer, a little below the eyes; its front is where they look. Returns its front point. */
  private placeArc(wall: SceneObject): vec3 {
    const fwd = Head.flatForward()
    const centre = Head.position().add(new vec3(0, -8, 0))
    wall.getTransform().setWorldPosition(centre)
    wall.getTransform().setWorldRotation(quat.lookAt(fwd.uniformScale(-1), vec3.up()))
    return centre.add(fwd.uniformScale(this.wallDistanceCm || 150))
  }

  private close(): void {
    this.clearSplat()
    if (this.wall && !isNull(this.wall)) this.wall.destroy()
    this.wall = null
    this.paintings = []
    this.entering = null
    this.phase = "closed"
    Prompts.hide()
    print("[MemoryMuseum] closed")
  }

  private stepOut(): void {
    this.clearSplat()
    this.entering = null
    // Put the wall back in front of you, every painting home again.
    if (this.wall && !isNull(this.wall)) {
      this.wall.enabled = true
      this.placeArc(this.wall)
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
    // With a Snap token (SPECS): the picture also becomes a Spatial Image, just in front of the card.
    if (photo) this.addSpatialImage(root, photo)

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
    if (mem && this.isDrop()) {
      this.pullOut(p, mem)
      return
    }
    if (!entry.memory) {
      // A picture without its memory (yet): nothing to step into, and nothing said about it.
      return
    }
    print("[MemoryMuseum] stepping into " + id)
    // (no sound: Justin, 11 Dec)
    Prompts.hide()
    for (const o of this.paintings) if (o !== p) o.root.enabled = false
    this.entering = p
    this.enterT = 0
    this.phase = "entering"
  }

  // ---- drop: the painting's memory pours out as particles; let go and it grows there ----

  private pullOut(p: Painting, mem: GaussianSplattingAsset): void {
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
    // (no sound: Justin, 11 Dec)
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
      // (no sound: Justin, 11 Dec)
      if (mem) this.courier.splatDrop.show(mem, anchor, "floor", "museum_" + id)
      this.courier.particles.fadeOut(0.4, 1.4)
      this.dropped++
      Prompts.flash("A memory, standing in your room", this.dropped < 2 ? "Pinch another painting, or poke Museum to close" : "Poke Museum to close", 5)
      print("[MemoryMuseum] memory " + id + " landed at " + spot.toString())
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

  /** Test hook: pull the first painting's memory out and drop it. */
  testDrop(): boolean {
    if (this.phase !== "wall" || this.paintings.length === 0) return false
    this.onPainting(this.paintings[this.paintings.length - 1].id)
    return this.pullId !== ""
  }

  private update(): void {
    if (this.pullId) this.updatePull(getDeltaTime())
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
      // Under each picture: the name of the place where it was taken (Justin, 11 Dec).
      const text = e && e.place ? e.place : ""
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

/** The first scene object with this name, searching the whole scene (enabled or not). */
function findByName(name: string): SceneObject | null {
  const walk = (o: SceneObject): SceneObject | null => {
    if (o.name === name) return o
    for (let i = 0; i < o.getChildrenCount(); i++) {
      const f = walk(o.getChild(i))
      if (f) return f
    }
    return null
  }
  for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
    const f = walk(global.scene.getRootObject(i))
    if (f) return f
  }
  return null
}
