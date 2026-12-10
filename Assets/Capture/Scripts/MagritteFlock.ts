// MagritteFlock - area C (capture and courier), milestone M3.
//
// The returning birds: 1-7 dove silhouettes cut out of the user's photo (Magritte's sky-dove).
// All birds share ONE dynamic mesh and ONE material, so the whole flock is a single draw call.
// Each bird is two wing halves that fold toward the viewer to flap.
//
// Bird 0 is the carrier: it follows the centre given by setCenter() exactly (CaptureFlow keeps
// that point within arm's reach). The others orbit around it. Every bird can be poked or
// pinched (Interaction Kit): listeners get the bird index.
//
// Public API: setPhoto(tex), launch(from), setCenter(c), scatter(away), hideAll(),
// carrierObject(), activeCount(), addTouchListener(fn), removeTouchListener(fn).

import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"

const MAX_BIRDS = 7
const VERTS_PER_BIRD = 8 // two wings x four corners
const FLOATS_PER_VERT = 5 // position xyz + uv

interface Bird {
  pos: vec3
  target: vec3
  angle: number // orbit angle around the centre
  radius: number
  height: number
  phase: number // flap phase
  scale: number // 0..1, grows in and shrinks out
  touch: SceneObject // collider + Interactable, moved every frame
}

@component
export class MagritteFlock extends BaseScriptComponent {
  @input
  @hint("Material that shows the photo inside the dove shape (MagritteBird.mat)")
  birdMaterial: Material

  @input
  @hint("Photo on the wings (Magritte look) or plain glowing white doves")
  @widget(new ComboBoxWidget([new ComboBoxItem("Photo on the wings", "photo"), new ComboBoxItem("Plain white doves", "plain")]))
  birdLook: string = "photo"

  @input
  @hint("How many birds come back (1-7). Bird 0 carries the photo.")
  @widget(new SliderWidget(1, 7, 1))
  birdCount: number = 5

  @input
  @hint("Wingspan of one bird, cm")
  birdSize: number = 22

  @input
  @hint("How far the other birds orbit around the carrier, cm")
  spread: number = 28

  @input
  @hint("Wing beats per second")
  flapRate: number = 2.2

  @input
  @hint("Touch radius around each bird, cm")
  touchRadius: number = 10

  private material: Material | null = null
  private builder: MeshBuilder
  private meshObject: SceneObject
  private cameraObject: SceneObject | null = null
  private birds: Bird[] = []
  private count = 0
  private center: vec3 = vec3.zero()
  private flying = false
  private leaving = false
  private leaveTimer = 0
  private listeners: ((index: number) => void)[] = []
  private verts: number[] = []
  private time = 0

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    this.createEvent("OnDestroyEvent").bind(() => {
      this.listeners = []
      this.flying = false
    })
  }

  // ---------------------------------------------------------------- public API

  setPhoto(tex: Texture | null): void {
    if (!this.material || !this.material.mainPass) return
    if (this.birdLook === "plain") {
      // The dove-shape mask is white inside: as the base texture it gives a plain white dove.
      const mask = this.material.mainPass.opacityTex
      if (mask) this.material.mainPass.baseTex = mask
      return
    }
    if (tex) this.material.mainPass.baseTex = tex
  }

  /** The touch object of bird i (moves with that bird), or null. */
  birdObject(i: number): SceneObject | null {
    return i >= 0 && i < this.birds.length ? this.birds[i].touch : null
  }

  /** Birds appear at `from` (far away) and fly to the current centre. */
  launch(from: vec3): void {
    if (!this.meshObject) return
    this.count = Math.max(1, Math.min(MAX_BIRDS, Math.round(this.birdCount)))
    this.flying = true
    this.leaving = false
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i]
      const on = i < this.count
      b.touch.enabled = on
      if (!on) continue
      const jitter = new vec3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).uniformScale(40)
      b.pos = from.add(jitter)
      b.target = b.pos
      b.scale = 0.3
      b.angle = (i / Math.max(1, this.count - 1)) * Math.PI * 2
      b.radius = this.spread * (0.7 + 0.5 * Math.random())
      b.height = (Math.random() - 0.3) * this.spread * 0.8
      b.phase = Math.random() * Math.PI * 2
    }
    this.meshObject.enabled = true
  }

  /** The carrier (bird 0) flies here; the rest orbit around it. */
  setCenter(c: vec3): void {
    this.center = c
  }

  /** Everyone flies off toward `away`, then the flock hides. */
  scatter(away: vec3): void {
    if (!this.flying) return
    this.leaving = true
    this.leaveTimer = 4
    for (let i = 0; i < this.count; i++) {
      const b = this.birds[i]
      b.touch.enabled = false
      const jitter = new vec3(Math.random() - 0.5, Math.random(), Math.random() - 0.5).uniformScale(80)
      b.target = away.add(jitter)
    }
  }

  hideAll(): void {
    this.flying = false
    this.leaving = false
    if (this.meshObject) this.meshObject.enabled = false
    for (let i = 0; i < this.birds.length; i++) this.birds[i].touch.enabled = false
  }

  /** The object the photo card should hang under (moves with bird 0). */
  carrierObject(): SceneObject | null {
    return this.birds.length > 0 ? this.birds[0].touch : null
  }

  activeCount(): number {
    return this.flying ? this.count : 0
  }

  addTouchListener(fn: (index: number) => void): void {
    this.listeners.push(fn)
  }

  removeTouchListener(fn: (index: number) => void): void {
    const i = this.listeners.indexOf(fn)
    if (i >= 0) this.listeners.splice(i, 1)
  }

  // ---------------------------------------------------------------- setup

  private onStart(): void {
    for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
      const obj = global.scene.getRootObject(i)
      if (obj.getComponent("Component.Camera")) {
        this.cameraObject = obj
        break
      }
    }
    if (this.birdMaterial) this.material = this.birdMaterial.clone()
    else print("[MagritteFlock] WARNING: no bird material set")

    // One mesh for the whole flock, child of this object so it dies with the prefab.
    this.meshObject = global.scene.createSceneObject("MagritteFlockMesh")
    this.meshObject.setParent(this.getSceneObject())
    const rmv = this.meshObject.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    this.builder = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "texture0", components: 2 }
    ])
    this.builder.topology = MeshTopology.Triangles
    this.builder.indexType = MeshIndexType.UInt16
    const verts: number[] = []
    const idx: number[] = []
    for (let b = 0; b < MAX_BIRDS; b++) {
      for (let w = 0; w < 2; w++) {
        // Left wing covers u 0..0.5, right wing u 0.5..1. Corners: inner-bottom, outer-bottom,
        // outer-top, inner-top.
        const uIn = 0.5
        const uOut = w === 0 ? 0 : 1
        verts.push(0, 0, 0, uIn, 0, 0, 0, 0, uOut, 0, 0, 0, 0, uOut, 1, 0, 0, 0, uIn, 1)
        const a = b * VERTS_PER_BIRD + w * 4
        idx.push(a, a + 1, a + 2, a, a + 2, a + 3)
      }
    }
    this.verts = verts
    this.builder.appendVerticesInterleaved(verts)
    this.builder.appendIndices(idx)
    rmv.mesh = this.builder.getMesh()
    if (this.material) rmv.mainMaterial = this.material
    this.builder.updateMesh()
    this.meshObject.enabled = false

    for (let i = 0; i < MAX_BIRDS; i++) {
      const touch = global.scene.createSceneObject("MagritteBirdTouch_" + i)
      touch.setParent(this.getSceneObject())
      const collider = touch.createComponent("Physics.ColliderComponent") as ColliderComponent
      const shape = Shape.createSphereShape()
      const sc = touch.getTransform().getWorldScale()
      shape.radius = this.touchRadius / Math.max(0.0001, Math.max(sc.x, sc.y, sc.z))
      collider.shape = shape
      const inter = touch.createComponent(Interactable.getTypeName()) as Interactable
      inter.targetingMode = 7 // direct, indirect and poke
      inter.colliders = [collider]
      const index = i
      inter.onTriggerStart.add(() => {
        if (!this.flying || this.leaving) return
        print("[MagritteFlock] bird " + index + " touched")
        const list = this.listeners.slice()
        for (let k = 0; k < list.length; k++) list[k](index)
      })
      touch.enabled = false
      this.birds.push({
        pos: vec3.zero(),
        target: vec3.zero(),
        angle: 0,
        radius: this.spread,
        height: 0,
        phase: 0,
        scale: 0,
        touch: touch
      })
    }
  }

  // ---------------------------------------------------------------- per frame

  private onUpdate(): void {
    if (!this.flying || !this.meshObject) return
    const dt = getDeltaTime()
    this.time += dt

    if (this.leaving) {
      this.leaveTimer -= dt
      if (this.leaveTimer <= 0) {
        this.hideAll()
        return
      }
    }

    const camPos = this.cameraObject ? this.cameraObject.getTransform().getWorldPosition() : vec3.zero()
    const toLocal = this.meshObject.getTransform().getInvertedWorldTransform()
    const v = this.verts

    for (let i = 0; i < MAX_BIRDS; i++) {
      const b = this.birds[i]
      const base = i * VERTS_PER_BIRD * FLOATS_PER_VERT
      if (i >= this.count) {
        for (let k = 0; k < VERTS_PER_BIRD; k++) {
          const o = base + k * FLOATS_PER_VERT
          v[o] = 0
          v[o + 1] = 0
          v[o + 2] = 0
        }
        continue
      }

      // Where this bird wants to be.
      if (!this.leaving) {
        if (i === 0) {
          b.target = this.center
        } else {
          b.angle += dt * (0.3 + 0.04 * i)
          b.target = this.center.add(
            new vec3(
              Math.cos(b.angle) * b.radius,
              b.height + Math.sin(b.angle * 2 + i) * 6,
              Math.sin(b.angle) * b.radius * 0.6
            )
          )
        }
      }
      const follow = this.leaving ? 0.8 : i === 0 ? 6 : 2.5
      b.pos = b.pos.add(b.target.sub(b.pos).uniformScale(Math.min(1, dt * follow)))
      const want = this.leaving ? 0.15 : 1
      b.scale += (want - b.scale) * Math.min(1, dt * (this.leaving ? 0.8 : 2))
      b.touch.getTransform().setWorldPosition(b.pos)

      // Facing the viewer, head up; wings fold toward the viewer as they beat.
      let fwd = camPos.sub(b.pos)
      if (fwd.length < 0.01) fwd = vec3.forward()
      fwd = fwd.normalize()
      let right = vec3.up().cross(fwd)
      if (right.length < 0.01) right = vec3.right()
      right = right.normalize()
      const up = fwd.cross(right).normalize()
      const s = this.birdSize * b.scale
      const beat = Math.sin(this.time * this.flapRate * Math.PI * 2 + b.phase)
      const a = 0.25 + 0.75 * (0.5 + 0.5 * beat) // 14..57 degrees
      const half = s * 0.5
      for (let w = 0; w < 2; w++) {
        const side = w === 0 ? -1 : 1
        const wingDir = right.uniformScale(side * Math.cos(a)).add(fwd.uniformScale(Math.sin(a)))
        const inB = b.pos.add(up.uniformScale(-half))
        const inT = b.pos.add(up.uniformScale(half))
        const outB = inB.add(wingDir.uniformScale(half))
        const outT = inT.add(wingDir.uniformScale(half))
        const pts = [inB, outB, outT, inT]
        for (let k = 0; k < 4; k++) {
          const p = toLocal.multiplyPoint(pts[k])
          const o = base + (w * 4 + k) * FLOATS_PER_VERT
          v[o] = p.x
          v[o + 1] = p.y
          v[o + 2] = p.z
        }
      }
    }

    for (let k = 0; k < MAX_BIRDS * VERTS_PER_BIRD; k++) {
      const o = k * FLOATS_PER_VERT
      this.builder.setVertexInterleaved(k, [v[o], v[o + 1], v[o + 2], v[o + 3], v[o + 4]])
    }
    this.builder.updateMesh()
  }
}
