// PhotoBirds3D.ts
// Area C, M7: one 3D dove per photo, with the photo projected across its body and wings (like a
// slide projector shining the photo onto the model), so it reads as a bird cut out of the memory.
//
// Each bird is Casyi's rigged pigeon (Pigeons.dress, its own Flap animation) carrying a copy of the
// photo card under it, turned to the wearer: the way the pigeon was made to be used.
// Fallback (riggedPigeon off, or no pigeon prefab): the old dove mesh, split into a left and a right
// half that beat like wings, with the photo projected across it.
// Birds circle a centre point given by setCenter(); poke or pinch one and the touch listeners get
// its photo id.
//
// Public API: addBird(id, photo, from), removeBird(id, away), setCenter(c), birdPosition(id),
// hasBird(id), count(), addTouchListener(fn), removeTouchListener(fn).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import { Head } from "../../Core/Scripts/Head"
import { Pigeon, Pigeons } from "../../Core/Scripts/Pigeons"

interface PhotoBird {
  id: string
  root: SceneObject
  left: SceneObject | null
  right: SceneObject | null
  pigeon: Pigeon | null
  card: SceneObject | null
  material: Material
  pos: vec3
  angle: number
  height: number
  phase: number
  scale: number
  leaving: boolean
  away: vec3
  leaveLeft: number
  preview: boolean
}

@component
export class PhotoBirds3D extends BaseScriptComponent {
  @input
  @hint("On: each bird is the rigged, animated pigeon carrying the photo card. Off: the old split dove mesh with the photo on it.")
  riggedPigeon: boolean = true

  @input
  @allowUndefined
  @hint("CaptureFlow's photo card root: copied under each pigeon to carry the photo")
  cardTemplate: SceneObject

  @input
  @hint("Name of the mesh inside the card that shows the photo")
  photoFaceName: string = "CardPhotoFace"

  @input
  @hint("Pigeon length, beak to tail, cm")
  pigeonLengthCm: number = 30

  @input
  @hint("On: each bird is a sky bird whose body shows the photo (no card under it); touching it turns it into the photo and back")
  photoSkin: boolean = true

  @input
  @hint("On: the photo is painted on the bird's body. Off (team's choice): the bird keeps its Magritte sky; touch it to see the photo.")
  photoOnBody: boolean = false

  @input
  @hint("Width of the photo when a bird turns into it, cm")
  previewWidthCm: number = 32

  @input
  @hint("Width of the carried photo card, cm")
  cardWidthCm: number = 14

  @input
  @hint("Bird shape: a mesh asset (the adult dove, Capture/Models)")
  modelMesh: RenderMesh

  @input
  @hint("Rotation applied to Model Mesh so its head points +Z and its back +Y (degrees)")
  modelRotation: vec3 = new vec3(0, 0, 0)

  @input
  @hint("Unlit material to copy for each bird; its Base Texture becomes the photo (the card photo material)")
  photoMaterial: Material

  @input
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("From above (wings show the photo)", "top"),
      new ComboBoxItem("From the side (profile shows the photo)", "side"),
      new ComboBoxItem("From the front", "front")
    ])
  )
  @hint("Which way the photo is projected onto the dove")
  projection: string = "top"

  @input
  @hint("Bird length (longest side), cm")
  birdSize: number = 20

  @input
  @hint("Circle radius around the centre, cm")
  spread: number = 30

  @input
  @hint("Wing beats per second")
  flapRate: number = 2.4

  @input
  @hint("Touch sphere radius, cm")
  touchRadius: number = 11

  private leftMesh: RenderMesh | null = null
  private rightMesh: RenderMesh | null = null
  private birds: PhotoBird[] = []
  private center = new vec3(0, 0, -70)
  private time = 0
  private listeners: ((id: string) => void)[] = []
  private built = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  private lastTouchAt = -10

  addTouchListener(fn: (id: string) => void): void {
    this.listeners.push(fn)
  }

  removeTouchListener(fn: (id: string) => void): void {
    const i = this.listeners.indexOf(fn)
    if (i >= 0) this.listeners.splice(i, 1)
  }

  setCenter(c: vec3): void {
    this.center = c
  }

  count(): number {
    let n = 0
    for (const b of this.birds) if (!b.leaving && !b.preview) n++
    return n
  }

  hasBird(id: string): boolean {
    return this.find(id) !== null
  }

  birdPosition(id: string): vec3 | null {
    const b = this.find(id)
    return b ? b.pos : null
  }

  /** A new bird carrying `photo` flies in from `from` and joins the circle. */
  addBird(id: string, photo: Texture | null, from: vec3): void {
    this.removeBird(id, null)
    const root = global.scene.createSceneObject("PhotoBird_" + id)
    root.setParent(this.getSceneObject())
    let pigeon: Pigeon | null = null
    let card: SceneObject | null = null
    if (this.riggedPigeon) {
      const body = global.scene.createSceneObject("Pigeon")
      body.setParent(root)
      pigeon = Pigeons.dress(body, { lengthCm: this.pigeonLengthCm || 30, growth: 1, clip: "Flap", name: "PhotoPigeon", sky: this.photoSkin })
      if (!pigeon) body.destroy()
      else {
        card = this.makeCard(root, photo)
        if (this.photoSkin) {
          // The bird is the photo: its body shows it; the card only comes out when touched.
          if (photo && this.photoOnBody) pigeon.setPicture(photo)
          if (card) card.enabled = false
        }
      }
    }
    if (pigeon && this.photoSkin) {
      this.addTouch(root, id, 0, this.touchRadius + 2)
      root.getTransform().setWorldPosition(from)
      this.birds.push({
        id, root, left: null, right: null, pigeon, card, material: null as any, pos: from,
        angle: Math.random() * Math.PI * 2, height: (Math.random() - 0.5) * 16, phase: Math.random() * Math.PI * 2,
        scale: 1, leaving: false, away: from, leaveLeft: 0, preview: false
      })
      print("[PhotoBirds3D] photo bird " + id + " (the photo is its body), " + this.count() + " circling")
      return
    }
    if (pigeon) {
      this.addTouch(root, id, card ? -8 : 0, card ? this.touchRadius + 4 : this.touchRadius)
      root.getTransform().setWorldPosition(from)
      this.birds.push({
        id, root, left: null, right: null, pigeon, card, material: null as any, pos: from,
        angle: Math.random() * Math.PI * 2, height: (Math.random() - 0.5) * 16, phase: Math.random() * Math.PI * 2,
        scale: 0.3, leaving: false, away: from, leaveLeft: 0, preview: false
      })
      print("[PhotoBirds3D] pigeon " + id + " arriving with the photo (" + this.count() + " circling)")
      return
    }
    // Fallback: the split dove mesh.
    if (!this.built) this.build()
    if (!this.leftMesh || !this.rightMesh) {
      print("[PhotoBirds3D] no pigeon and no dove shape, bird not shown")
      root.destroy()
      return
    }
    let material: Material
    if (this.photoMaterial) {
      material = this.photoMaterial.clone()
      try {
        if (photo) material.mainPass.baseTex = photo
        material.mainPass.twoSided = true
      } catch (e) {}
    } else {
      material = null as any
    }
    const half = (name: string, mesh: RenderMesh) => {
      const o = global.scene.createSceneObject(name)
      o.setParent(root)
      const rmv = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = mesh
      if (material) rmv.mainMaterial = material
      return o
    }
    const left = half("Left", this.leftMesh)
    const right = half("Right", this.rightMesh)
    this.addTouch(root, id, 0, this.touchRadius)

    root.getTransform().setWorldPosition(from)
    this.birds.push({
      id,
      root,
      left,
      right,
      pigeon: null,
      card: null,
      material,
      pos: from,
      angle: Math.random() * Math.PI * 2,
      height: (Math.random() - 0.5) * 16,
      phase: Math.random() * Math.PI * 2,
      scale: 0.3,
      leaving: false,
      away: from,
      leaveLeft: 0,
      preview: false
    })
    print("[PhotoBirds3D] bird " + id + " arriving (" + this.count() + " circling)")
  }

  /** Photo birds: the bird turns into its photo in front of the wearer, or back into the bird. */
  togglePreview(id: string): boolean {
    const b = this.find(id)
    if (!b || b.leaving || !b.card) return false
    b.preview = !b.preview
    if (b.pigeon) b.pigeon.root.enabled = !b.preview
    b.card.enabled = b.preview
    b.card.getTransform().setLocalPosition(new vec3(0, b.preview ? 0 : -14, 0))
    print("[PhotoBirds3D] bird " + id + (b.preview ? " shows its photo" : " is a bird again"))
    return b.preview
  }

  /** The bird flies off toward `away` and disappears; with no `away` it vanishes at once. */
  removeBird(id: string, away: vec3 | null): void {
    const b = this.find(id)
    if (!b) return
    if (!away) {
      if (!isNull(b.root)) b.root.destroy()
      this.birds.splice(this.birds.indexOf(b), 1)
      return
    }
    b.leaving = true
    b.away = away
    b.leaveLeft = 3
  }

  /** Touch: a sphere around the bird (and its card); a poke or pinch tells the listeners. */
  private addTouch(root: SceneObject, id: string, y: number, radius: number): void {
    const touch = global.scene.createSceneObject("PhotoBirdTouch")
    touch.setParent(root)
    touch.getTransform().setLocalPosition(new vec3(0, y, 0))
    const collider = touch.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = radius
    collider.shape = shape
    const inter = touch.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]
    inter.onTriggerStart.add(() => {
      const b = this.find(id)
      if (!b || b.leaving) return
      const now = getTime()
      if (now - this.lastTouchAt < 0.6) return // one poke can fire twice (poke + pinch)
      this.lastTouchAt = now
      print("[PhotoBirds3D] bird " + id + " touched")
      const list = this.listeners.slice()
      for (let k = 0; k < list.length; k++) list[k](id)
    })
  }

  /** A copy of the photo card, showing `photo`, hanging under the pigeon. */
  private makeCard(root: SceneObject, photo: Texture | null): SceneObject | null {
    if (!this.cardTemplate) return null
    const card = root.copyWholeHierarchy(this.cardTemplate)
    card.name = "CarriedCard"
    card.setParent(root)
    card.enabled = true
    card.getTransform().setLocalPosition(new vec3(0, -14, 0))
    // Size it to cardWidthCm: measure its frame mesh in the world and scale to fit.
    const ct = card.getTransform()
    ct.setWorldScale(this.cardTemplate.getTransform().getWorldScale())
    const width = this.worldWidth(card)
    if (width > 0.001) ct.setWorldScale(ct.getWorldScale().uniformScale((this.cardWidthCm || 14) / width))
    const face = this.findNamed(card, this.photoFaceName)
    const visual = face ? (face.getComponent("Component.RenderMeshVisual") as RenderMeshVisual) : null
    if (visual && photo) {
      const mat = visual.mainMaterial.clone()
      mat.mainPass.baseTex = photo
      visual.mainMaterial = mat
    }
    // The copy must not react to touches itself: the bird's touch sphere does that.
    this.removeInteraction(card)
    return card
  }

  /** Widest world-space x size of the meshes in obj (cm). */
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

  private findNamed(obj: SceneObject, name: string): SceneObject | null {
    if (obj.name === name) return obj
    for (let i = 0; i < obj.getChildrenCount(); i++) {
      const f = this.findNamed(obj.getChild(i), name)
      if (f) return f
    }
    return null
  }

  private find(id: string): PhotoBird | null {
    for (const b of this.birds) if (b.id === id) return b
    return null
  }

  // ------------------------------------------------------------ shape

  /** Copies the dove's triangles, scales them to birdSize, projects the photo, splits L/R. */
  private build(): void {
    if (this.built) return
    if (this.riggedPigeon) return // the split mesh is only built when a bird needs the fallback
    this.built = true
    const mesh: RenderMesh | null = this.modelMesh ? this.modelMesh : null
    if (!mesh) {
      print("[PhotoBirds3D] WARNING: no model mesh set")
      return
    }
    let pos: number[] = []
    let idx: number[] = []
    try {
      pos = mesh.extractVerticesForAttribute("position")
      idx = mesh.extractIndices()
    } catch (e) {
      print("[PhotoBirds3D] could not read the dove mesh: " + e)
      return
    }
    const n = Math.floor(pos.length / 3)
    if (n > 65000) {
      print("[PhotoBirds3D] dove mesh too big (" + n + " vertices); simplify it below 65k")
      return
    }
    if (n < 3 || idx.length < 3) {
      print("[PhotoBirds3D] dove mesh is empty")
      return
    }
    // The model's rotation fix, so its head points +Z and its back +Y.
    const r = this.modelRotation || vec3.zero()
    const q = quat.fromEulerAngles(r.x * MathUtils.DegToRad, r.y * MathUtils.DegToRad, r.z * MathUtils.DegToRad)
    const m = mat4.compose(vec3.zero(), q, vec3.one())
    const pts: vec3[] = []
    let mn = new vec3(1e9, 1e9, 1e9)
    let mx = new vec3(-1e9, -1e9, -1e9)
    for (let i = 0; i < n; i++) {
      const p = m.multiplyPoint(new vec3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]))
      pts.push(p)
      mn = new vec3(Math.min(mn.x, p.x), Math.min(mn.y, p.y), Math.min(mn.z, p.z))
      mx = new vec3(Math.max(mx.x, p.x), Math.max(mx.y, p.y), Math.max(mx.z, p.z))
    }
    const size = mx.sub(mn)
    const longest = Math.max(size.x, size.y, size.z, 0.0001)
    const k = Math.max(1, this.birdSize) / longest
    const c = mn.add(mx).uniformScale(0.5)

    // Projection: which two model axes become the photo's u and v.
    const proj = this.projection
    const uv = (p: vec3): number[] => {
      const nx = (p.x - mn.x) / Math.max(0.0001, size.x)
      const ny = (p.y - mn.y) / Math.max(0.0001, size.y)
      const nz = (p.z - mn.z) / Math.max(0.0001, size.z)
      if (proj === "side") return [nz, ny]
      if (proj === "front") return [nx, ny]
      return [nx, nz] // top: wings left-right, head-tail up-down
    }

    const makeBuilder = () => {
      const b = new MeshBuilder([
        { name: "position", components: 3 },
        { name: "texture0", components: 2 }
      ])
      b.topology = MeshTopology.Triangles
      b.indexType = MeshIndexType.UInt16
      return b
    }
    const lb = makeBuilder()
    const rb = makeBuilder()
    const verts: number[] = []
    for (let i = 0; i < n; i++) {
      const p = pts[i].sub(c).uniformScale(k)
      const t = uv(pts[i])
      verts.push(p.x, p.y, p.z, t[0], t[1])
    }
    lb.appendVerticesInterleaved(verts)
    rb.appendVerticesInterleaved(verts)
    const li: number[] = []
    const ri: number[] = []
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const cx = (pts[idx[i]].x + pts[idx[i + 1]].x + pts[idx[i + 2]].x) / 3
      if (cx < c.x) li.push(idx[i], idx[i + 1], idx[i + 2])
      else ri.push(idx[i], idx[i + 1], idx[i + 2])
    }
    lb.appendIndices(li)
    rb.appendIndices(ri)
    lb.updateMesh()
    rb.updateMesh()
    this.leftMesh = lb.getMesh()
    this.rightMesh = rb.getMesh()
    print(
      "[PhotoBirds3D] dove shape ready: " + n + " vertices, " + idx.length / 3 + " triangles, " +
        (size.x * k).toFixed(0) + " x " + (size.y * k).toFixed(0) + " x " + (size.z * k).toFixed(0) + " cm, projection " + proj
    )
  }

  // ------------------------------------------------------------ per frame

  private update(): void {
    if (this.birds.length === 0) return
    const dt = getDeltaTime()
    this.time += dt
    const gone: PhotoBird[] = []
    let slot = 0
    const active = Math.max(1, this.count())
    for (const b of this.birds) {
      let target: vec3
      if (b.leaving) {
        target = b.away
        b.leaveLeft -= dt
        if (b.leaveLeft <= 0) gone.push(b)
      } else if (b.preview) {
        // Shown as its photo: in front of the wearer, large, facing them.
        target = Head.inFront(55, -4)
      } else {
        // Evenly spread on the circle, drifting around it together.
        const a = this.time * 0.35 + (slot / active) * Math.PI * 2
        b.angle = a
        target = this.center.add(
          new vec3(Math.cos(a) * this.spread, b.height + Math.sin(a * 2 + b.phase) * 5, Math.sin(a) * this.spread * 0.6)
        )
        slot++
      }
      const prev = b.pos
      const follow = b.leaving ? 1.2 : 2.2
      b.pos = prev.add(target.sub(prev).uniformScale(Math.min(1, dt * follow)))
      const big = (this.previewWidthCm || 32) / Math.max(1, this.cardWidthCm || 14)
      const want = b.leaving ? 0.2 : b.preview ? big : 1
      b.scale += (want - b.scale) * Math.min(1, dt * 1.5)

      const t = b.root.getTransform()
      t.setWorldPosition(b.pos)
      t.setLocalScale(new vec3(b.scale, b.scale, b.scale))
      // Face the way it flies (model forward is +Z), with a little bank.
      let dir = b.pos.sub(prev)
      if (dir.length < 0.001) dir = target.sub(b.pos)
      if (b.preview) {
        t.setWorldRotation(Head.faceUser(b.pos))
      } else if (dir.length > 0.001) {
        const look = quat.lookAt(dir.normalize(), vec3.up())
        const bank = quat.angleAxis(0.25 * Math.sin(this.time * 0.8 + b.phase), vec3.forward())
        const cur = t.getWorldRotation()
        t.setWorldRotation(quat.slerp(cur, look.multiply(bank), Math.min(1, dt * 4)))
      }
      if (b.card && !isNull(b.card)) {
        // The carried photo always turns to the wearer, so it can be seen.
        const ct = b.card.getTransform()
        const to = Head.position().sub(ct.getWorldPosition())
        if (to.length > 1) ct.setWorldRotation(quat.angleAxis(Math.atan2(to.x, to.z), vec3.up()))
      }
      if (b.left && b.right) {
        // Fallback mesh wings: each half rolls around the body's long axis.
        const beat = Math.sin(this.time * this.flapRate * Math.PI * 2 + b.phase)
        const w = 0.55 * beat
        b.left.getTransform().setLocalRotation(quat.angleAxis(w, vec3.forward()))
        b.right.getTransform().setLocalRotation(quat.angleAxis(-w, vec3.forward()))
      }
    }
    for (const b of gone) {
      if (!isNull(b.root)) b.root.destroy()
      this.birds.splice(this.birds.indexOf(b), 1)
    }
  }
}
