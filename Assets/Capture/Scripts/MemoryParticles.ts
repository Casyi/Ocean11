// MemoryParticles.ts
// Area C, M5 "magic memory": the caught photo dissolves into glowing particles that keep the
// photo's colours. They follow the pinch, and on release they either fall to the floor or settle
// on the hand. CaptureFlow drives it; area D grows the splat where the particles land.
//
// One dynamic mesh (one draw call): every particle is a small camera-facing diamond whose four UVs
// point at the same spot of the photo, so it shows that pixel's colour, added as light.
//
// Public API: pullFrom(card, face, photo, camera), setTarget(p), release(mode, point, floorY, onLanded),
// setAnchor(p), hide(), isActive().

const MAX_PARTICLES = 600

type Mode = "off" | "pull" | "fall" | "hand" | "rest"

interface Particle {
  pos: vec3
  vel: vec3
  start: vec3
  delay: number
  speed: number
  size: number
  angle: number
  radius: number
  height: number
  land: vec3
  landed: boolean
  u: number
  v: number
}

@component
export class MemoryParticles extends BaseScriptComponent {
  @input
  @hint("Unlit material to copy (MagritteBird.mat); the photo becomes its base texture")
  baseMaterial: Material

  @input
  @allowUndefined
  @hint("Plain white texture (WhiteMask): replaces the material's dove-shape mask")
  maskTexture: Texture

  @input
  @hint("Particles across the photo (rows follow the photo's shape)")
  @widget(new SliderWidget(8, 30, 1))
  columns: number = 22

  @input
  @hint("Size of one particle, cm")
  particleSize: number = 1.3

  @input
  @hint("Radius of the swirling cloud around the pinch, cm")
  cloudRadius: number = 6

  @input
  @hint("Radius of the patch the particles cover on the floor, cm")
  floorRadius: number = 30

  private mode: Mode = "off"
  private particles: Particle[] = []
  private count = 0
  private time = 0
  private modeTime = 0
  private target: vec3 = vec3.zero()
  private anchor: vec3 = vec3.zero()
  private material: Material | null = null
  private meshObject: SceneObject | null = null
  private builder: MeshBuilder | null = null
  private camera: SceneObject | null = null
  private verts: number[] = []
  private onLanded: ((spot: vec3) => void) | null = null
  private landedSent = false
  private landSpot: vec3 = vec3.zero()
  private fadeDelay = 0
  private fadeTotal = 1
  private fadeLeft = -1
  private sizeScale = 1

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.build())
    this.createEvent("UpdateEvent").bind(() => this.update())
  }

  // ------------------------------------------------------------------ public API

  /** The photo on `face` turns into particles that start exactly where its pixels are. */
  pullFrom(card: SceneObject, face: RenderMeshVisual, photo: Texture | null, camera: SceneObject): void {
    if (!this.builder || !this.meshObject) return
    this.camera = camera
    if (this.material && this.material.mainPass && photo) this.material.mainPass.baseTex = photo
    const cols = Math.max(4, Math.round(this.columns))
    let w = 4
    let h = 3
    if (photo && photo.getWidth() > 0 && photo.getHeight() > 0) {
      w = photo.getWidth()
      h = photo.getHeight()
    }
    const rows = Math.max(3, Math.min(Math.floor(MAX_PARTICLES / cols), Math.round((cols * h) / w)))
    this.count = Math.min(MAX_PARTICLES, cols * rows)

    // Card face corners in world space (front of the face's bounding box).
    const t = face.getSceneObject().getTransform()
    const toWorld = t.getWorldTransform()
    let mn = new vec3(-0.5, -0.5, 0)
    let mx = new vec3(0.5, 0.5, 0)
    try {
      if (face.mesh) {
        mn = face.mesh.aabbMin
        mx = face.mesh.aabbMax
      }
    } catch (e) {}
    const zFront = mx.z
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i
        if (k >= this.count) break
        const u = (i + 0.5) / cols
        const v = (j + 0.5) / rows
        const local = new vec3(mn.x + (mx.x - mn.x) * u, mn.y + (mx.y - mn.y) * v, zFront)
        const p = toWorld.multiplyPoint(local)
        const pt = this.particles[k]
        pt.pos = p
        pt.start = p
        pt.vel = vec3.zero()
        // Pixels near where the pinch grabs leave first: a stream pouring out of the photo.
        pt.delay = 0.05 + Math.random() * 0.7
        pt.speed = 4 + Math.random() * 5
        pt.size = this.particleSize * (0.6 + Math.random() * 0.8)
        pt.angle = Math.random() * Math.PI * 2
        pt.radius = this.cloudRadius * Math.sqrt(Math.random())
        pt.height = (Math.random() - 0.5) * this.cloudRadius * 1.2
        pt.landed = false
        pt.u = u
        pt.v = v
      }
    }
    this.writeUVs()
    this.target = card.getTransform().getWorldPosition()
    this.mode = "pull"
    this.modeTime = 0
    this.landedSent = false
    this.onLanded = null
    this.meshObject.enabled = true
  }

  /** Where the pinch is while the particles are held. */
  setTarget(p: vec3): void {
    this.target = p
  }

  /**
   * Let go. "floor": they rain down onto the floor below the release point; "hand": they settle in
   * a small swirl on `point` and follow setAnchor(). onLanded gets the landing spot once.
   */
  release(mode: string, point: vec3, floorY: number, onLanded: (spot: vec3) => void): void {
    if (this.mode !== "pull") return
    this.onLanded = onLanded
    this.modeTime = 0
    if (mode === "hand") {
      this.mode = "hand"
      this.anchor = point
      this.landSpot = point
      this.sendLanded()
      return
    }
    this.mode = "fall"
    const c = new vec3(point.x, floorY, point.z)
    this.landSpot = c
    for (let i = 0; i < this.count; i++) {
      const p = this.particles[i]
      const a = Math.random() * Math.PI * 2
      const r = this.floorRadius * Math.sqrt(Math.random())
      p.land = c.add(new vec3(Math.cos(a) * r, 0.5 + Math.random() * 2, Math.sin(a) * r))
      p.vel = new vec3((Math.random() - 0.5) * 20, 20 + Math.random() * 40, (Math.random() - 0.5) * 20)
      p.landed = false
    }
  }

  /** Hand mode: the swirl follows this point (the palm). */
  setAnchor(p: vec3): void {
    this.anchor = p
  }

  /** After `delay` s, shrink away over `seconds` (the splat takes over), then hide. */
  fadeOut(delay: number, seconds: number): void {
    if (this.mode === "off") return
    this.fadeDelay = Math.max(0, delay)
    this.fadeTotal = Math.max(0.1, seconds)
    this.fadeLeft = this.fadeTotal
  }

  hide(): void {
    this.fadeLeft = -1
    this.mode = "off"
    this.onLanded = null
    if (this.meshObject) this.meshObject.enabled = false
  }

  isActive(): boolean {
    return this.mode !== "off"
  }

  // ------------------------------------------------------------------ internals

  private build(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        pos: vec3.zero(),
        vel: vec3.zero(),
        start: vec3.zero(),
        delay: 0,
        speed: 5,
        size: 1,
        angle: 0,
        radius: 0,
        height: 0,
        land: vec3.zero(),
        landed: false,
        u: 0.5,
        v: 0.5
      })
    }
    if (this.baseMaterial) {
      this.material = this.baseMaterial.clone()
      try {
        const pass = this.material.mainPass
        if (this.maskTexture) pass.opacityTex = this.maskTexture
        pass.blendMode = BlendMode.Add
        pass.depthWrite = false
        pass.twoSided = true
      } catch (e) {
        print("[MemoryParticles] material setup: " + e)
      }
    } else {
      print("[MemoryParticles] WARNING: no base material set")
    }

    this.meshObject = global.scene.createSceneObject("MemoryParticlesMesh")
    this.meshObject.setParent(this.getSceneObject())
    const rmv = this.meshObject.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    const b = new MeshBuilder([
      { name: "position", components: 3 },
      { name: "texture0", components: 2 }
    ])
    b.topology = MeshTopology.Triangles
    b.indexType = MeshIndexType.UInt16
    const verts: number[] = []
    const idx: number[] = []
    for (let i = 0; i < MAX_PARTICLES; i++) {
      for (let k = 0; k < 4; k++) verts.push(0, 0, 0, 0.5, 0.5)
      const a = i * 4
      idx.push(a, a + 1, a + 2, a, a + 2, a + 3)
    }
    b.appendVerticesInterleaved(verts)
    b.appendIndices(idx)
    rmv.mesh = b.getMesh()
    if (this.material) rmv.mainMaterial = this.material
    b.updateMesh()
    this.builder = b
    this.verts = verts
    this.meshObject.enabled = false
  }

  /** All four corners of a particle point at its pixel of the photo. */
  private writeUVs(): void {
    const e = 0.0005
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]
      const o = i * 4 * 5
      const uv = [
        [p.u - e, p.v - e],
        [p.u + e, p.v - e],
        [p.u + e, p.v + e],
        [p.u - e, p.v + e]
      ]
      for (let k = 0; k < 4; k++) {
        this.verts[o + k * 5 + 3] = uv[k][0]
        this.verts[o + k * 5 + 4] = uv[k][1]
      }
    }
  }

  private sendLanded(): void {
    if (this.landedSent) return
    this.landedSent = true
    const fn = this.onLanded
    this.onLanded = null
    if (fn) fn(this.landSpot)
  }

  private update(): void {
    if (this.mode === "off" || !this.builder || !this.meshObject) return
    const dt = Math.min(0.05, getDeltaTime())
    this.time += dt
    this.modeTime += dt
    this.sizeScale = 1
    if (this.fadeLeft >= 0) {
      if (this.fadeDelay > 0) {
        this.fadeDelay -= dt
      } else {
        this.fadeLeft -= dt
        if (this.fadeLeft <= 0) {
          this.hide()
          return
        }
        this.sizeScale = this.fadeLeft / this.fadeTotal
      }
    }

    let fallingLeft = 0
    for (let i = 0; i < this.count; i++) {
      const p = this.particles[i]
      if (this.mode === "pull") {
        if (this.modeTime < p.delay) continue
        const a = p.angle + this.time * (1.5 + p.radius * 0.05)
        const goal = this.target.add(new vec3(Math.cos(a) * p.radius, p.height + Math.sin(this.time * 2 + p.angle) * 1.5, Math.sin(a) * p.radius))
        p.pos = vec3.lerp(p.pos, goal, Math.min(1, dt * p.speed))
      } else if (this.mode === "hand") {
        const a = p.angle + this.time * 1.2
        const r = p.radius * 0.7
        const goal = this.anchor.add(new vec3(Math.cos(a) * r, 3 + p.height * 0.4 + Math.sin(this.time * 2 + p.angle), Math.sin(a) * r))
        p.pos = vec3.lerp(p.pos, goal, Math.min(1, dt * p.speed))
      } else if (this.mode === "fall") {
        if (p.landed) continue
        fallingLeft++
        p.vel = p.vel.add(new vec3(0, -500 * dt, 0))
        // Drift toward its spot on the floor patch while falling.
        const flat = new vec3(p.land.x - p.pos.x, 0, p.land.z - p.pos.z)
        p.pos = p.pos.add(p.vel.uniformScale(dt)).add(flat.uniformScale(Math.min(1, dt * 2.5)))
        if (p.pos.y <= p.land.y) {
          p.pos = new vec3(p.pos.x, p.land.y, p.pos.z)
          p.landed = true
        }
      } else if (this.mode === "rest") {
        // A soft glow on the floor: a gentle shimmer.
        const k = 0.3 * Math.sin(this.time * 3 + p.angle)
        p.pos = new vec3(p.pos.x, p.land.y + k, p.pos.z)
      }
    }
    if (this.mode === "fall" && (fallingLeft < this.count * 0.1 || this.modeTime > 3)) {
      this.mode = "rest"
      this.modeTime = 0
      this.sendLanded()
    }
    this.writePositions()
  }

  private writePositions(): void {
    const b = this.builder as MeshBuilder
    const toLocal = (this.meshObject as SceneObject).getTransform().getInvertedWorldTransform()
    let right = vec3.right()
    let up = vec3.up()
    if (this.camera) {
      const r = this.camera.getTransform().getWorldRotation()
      right = r.multiplyVec3(vec3.right())
      up = r.multiplyVec3(vec3.up())
    }
    const v = this.verts
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const o = i * 20
      if (i >= this.count) {
        for (let k = 0; k < 4; k++) {
          v[o + k * 5] = 0
          v[o + k * 5 + 1] = 0
          v[o + k * 5 + 2] = 0
        }
        continue
      }
      const p = this.particles[i]
      const twinkle = 0.75 + 0.25 * Math.sin(this.time * 5 + p.angle * 3)
      const h = p.size * 0.5 * twinkle * this.sizeScale
      const rx = right.uniformScale(h)
      const uy = up.uniformScale(h)
      // A diamond reads as a sparkle; a square would look like a pixel.
      const corners = [p.pos.sub(uy), p.pos.add(rx), p.pos.add(uy), p.pos.sub(rx)]
      for (let k = 0; k < 4; k++) {
        const q = toLocal.multiplyPoint(corners[k])
        v[o + k * 5] = q.x
        v[o + k * 5 + 1] = q.y
        v[o + k * 5 + 2] = q.z
      }
    }
    for (let k = 0; k < MAX_PARTICLES * 4; k++) {
      const o = k * 5
      b.setVertexInterleaved(k, [v[o], v[o + 1], v[o + 2], v[o + 3], v[o + 4]])
    }
    b.updateMesh()
  }
}
