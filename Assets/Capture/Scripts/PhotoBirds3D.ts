// PhotoBirds3D.ts
// Area C, M7: one 3D dove per photo, with the photo projected across its body and wings (like a
// slide projector shining the photo onto the model), so it reads as a bird cut out of the memory.
//
// The dove's shape is read once from the courier dove model (modelVisual) and split into a left
// and a right half that beat like wings. All birds share these two meshes; each bird only has its
// own material (its photo). Birds circle a centre point given by setCenter(); poke or pinch one and
// the touch listeners get its photo id.
//
// Public API: addBird(id, photo, from), removeBird(id, away), setCenter(c), birdPosition(id),
// hasBird(id), count(), addTouchListener(fn), removeTouchListener(fn).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"

interface PhotoBird {
  id: string
  root: SceneObject
  left: SceneObject
  right: SceneObject
  material: Material
  pos: vec3
  angle: number
  height: number
  phase: number
  scale: number
  leaving: boolean
  away: vec3
  leaveLeft: number
}

@component
export class PhotoBirds3D extends BaseScriptComponent {
  @input
  @allowUndefined
  @hint("Bird shape: a mesh asset (e.g. the adult dove). If empty, the Model Visual below is used")
  modelMesh: RenderMesh

  @input
  @hint("Rotation applied to Model Mesh so its head points +Z and its back +Y (degrees)")
  modelRotation: vec3 = new vec3(0, 0, 0)

  @input
  @allowUndefined
  @hint("Fallback shape: the dove model's mesh visual in the scene, e.g. the courier dove's mesh")
  modelVisual: RenderMeshVisual

  @input
  @hint("The dove model's root object (its forward is +Z, up is +Y)")
  modelRoot: SceneObject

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
    for (const b of this.birds) if (!b.leaving) n++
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
    if (!this.built) this.build()
    if (!this.leftMesh || !this.rightMesh) {
      print("[PhotoBirds3D] no dove shape, bird not shown")
      return
    }
    this.removeBird(id, null)
    const root = global.scene.createSceneObject("PhotoBird_" + id)
    root.setParent(this.getSceneObject())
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

    // Touch: a sphere around the whole bird.
    const touch = global.scene.createSceneObject("PhotoBirdTouch")
    touch.setParent(root)
    const collider = touch.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createSphereShape()
    shape.radius = this.touchRadius
    collider.shape = shape
    const inter = touch.createComponent(Interactable.getTypeName()) as Interactable
    inter.targetingMode = 7 // direct, indirect and poke
    inter.colliders = [collider]
    inter.onTriggerStart.add(() => {
      const b = this.find(id)
      if (!b || b.leaving) return
      print("[PhotoBirds3D] bird " + id + " touched")
      const list = this.listeners.slice()
      for (let k = 0; k < list.length; k++) list[k](id)
    })

    root.getTransform().setWorldPosition(from)
    this.birds.push({
      id,
      root,
      left,
      right,
      material,
      pos: from,
      angle: Math.random() * Math.PI * 2,
      height: (Math.random() - 0.5) * 16,
      phase: Math.random() * Math.PI * 2,
      scale: 0.3,
      leaving: false,
      away: from,
      leaveLeft: 0
    })
    print("[PhotoBirds3D] bird " + id + " arriving (" + this.count() + " circling)")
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

  private find(id: string): PhotoBird | null {
    for (const b of this.birds) if (b.id === id) return b
    return null
  }

  // ------------------------------------------------------------ shape

  /** Copies the dove's triangles, scales them to birdSize, projects the photo, splits L/R. */
  private build(): void {
    if (this.built) return
    this.built = true
    const useMesh = !!this.modelMesh
    const mesh: RenderMesh | null = useMesh ? this.modelMesh : this.modelVisual ? this.modelVisual.mesh : null
    if (!mesh) {
      print("[PhotoBirds3D] WARNING: no model mesh or visual set")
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
    // Vertex positions in the model root's space (keeps the model's import rotation and scale).
    let m: mat4
    if (useMesh) {
      const r = this.modelRotation || vec3.zero()
      const q = quat.fromEulerAngles(r.x * MathUtils.DegToRad, r.y * MathUtils.DegToRad, r.z * MathUtils.DegToRad)
      m = mat4.compose(vec3.zero(), q, vec3.one())
    } else {
      const visualWorld = this.modelVisual.getSceneObject().getTransform().getWorldTransform()
      const rootInv = this.modelRoot
        ? this.modelRoot.getTransform().getInvertedWorldTransform()
        : this.modelVisual.getSceneObject().getTransform().getInvertedWorldTransform()
      m = rootInv.mult(visualWorld)
    }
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
      const want = b.leaving ? 0.2 : 1
      b.scale += (want - b.scale) * Math.min(1, dt * 1.5)

      const t = b.root.getTransform()
      t.setWorldPosition(b.pos)
      t.setLocalScale(new vec3(b.scale, b.scale, b.scale))
      // Face the way it flies (model forward is +Z), with a little bank.
      let dir = b.pos.sub(prev)
      if (dir.length < 0.001) dir = target.sub(b.pos)
      if (dir.length > 0.001) {
        const look = quat.lookAt(dir.normalize(), vec3.up())
        const bank = quat.angleAxis(0.25 * Math.sin(this.time * 0.8 + b.phase), vec3.forward())
        const cur = t.getWorldRotation()
        t.setWorldRotation(quat.slerp(cur, look.multiply(bank), Math.min(1, dt * 4)))
      }
      // Wings: each half rolls around the body's long axis.
      const beat = Math.sin(this.time * this.flapRate * Math.PI * 2 + b.phase)
      const w = 0.55 * beat
      b.left.getTransform().setLocalRotation(quat.angleAxis(w, vec3.forward()))
      b.right.getTransform().setLocalRotation(quat.angleAxis(-w, vec3.forward()))
    }
    for (const b of gone) {
      if (!isNull(b.root)) b.root.destroy()
      this.birds.splice(this.birds.indexOf(b), 1)
    }
  }
}
