// DovePetHatchEffects.ts
// Owns: the procedural hatch effects - shell pieces that burst off the egg, a sparkle burst,
// floating hearts, and the baby dove's smile and blush. Every mesh is built at runtime with
// MeshBuilder, so the effects need no extra assets. Everything it creates sits under the parent
// it is given and is destroyed by clear(), so a restart (or destroying the area) starts clean.
// Plain class (not a component): DovePetHatchController creates it and calls update() each frame.
// Materials: one material is cloned per colour (baseColor set). Give an Unlit material for the
// brightest colours; otherwise the egg's or dove's own material is cloned.
// Must NOT: play audio, touch UI, or move the egg or dove (the controller does that).

const GRAVITY_CM = 300
const SPARKLE_GRAVITY_CM = 40
const SPARKLE_DRAG = 3

type Particle = {
  obj: SceneObject
  t: Transform
  pos: vec3
  vel: vec3
  spinAxis: vec3
  spinSpeed: number
  angle: number
  age: number
  life: number
  scale: vec3
  kind: "shell" | "sparkle" | "heart" | "drop" | "ripple" | "flame" | "bubble" | "leaf"
  /** Leaves: the point they circle around, and the circle radius. */
  orbit?: vec3
  radius?: number
  floorY: number
  swayPhase: number
}

export class DovePetHatchEffects {
  private parent: SceneObject
  private baseMaterial: Material | null
  private materials: { [key: string]: Material } = {}
  private particles: Particle[] = []
  private sparkleMesh: RenderMesh | null = null
  private heartMesh: RenderMesh | null = null
  private smileMesh: RenderMesh | null = null
  private discMesh: RenderMesh | null = null
  private dropMesh: RenderMesh | null = null
  private ringMesh: RenderMesh | null = null
  private leafMesh: RenderMesh | null = null

  constructor(parent: SceneObject, baseMaterial: Material | null) {
    this.parent = parent
    this.baseMaterial = baseMaterial
  }

  /** Material to clone when no effect material was given (first one found wins). */
  setFallbackMaterial(material: Material | null): void {
    if ((this.baseMaterial === null || isNull(this.baseMaterial)) && material && !isNull(material)) {
      this.baseMaterial = material
    }
  }

  // --- Bursts ------------------------------------------------------------------

  /** Shell pieces fly off the egg, tumble, bounce on the surface at floorY and fade. */
  burstShell(eggVisual: RenderMeshVisual | null, center: vec3, floorY: number, count: number): void {
    if (!eggVisual || isNull(eggVisual) || isNull(eggVisual.mesh)) {
      return
    }
    const eggScale = eggVisual.getSceneObject().getTransform().getWorldScale()
    for (let i = 0; i < count; i++) {
      const obj = this.makeObject("DoveShellPiece")
      const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = eggVisual.mesh
      rmv.mainMaterial = eggVisual.mainMaterial
      const a = (i / count) * Math.PI * 2 + rand(-0.3, 0.3)
      const out = new vec3(Math.sin(a), 0, Math.cos(a))
      const s = rand(0.26, 0.4)
      this.particles.push({
        obj,
        t: obj.getTransform(),
        pos: center.add(out.uniformScale(1.5)).add(new vec3(0, rand(0, 2.5), 0)),
        vel: out.uniformScale(rand(22, 42)).add(new vec3(0, rand(45, 75), 0)),
        spinAxis: new vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(),
        spinSpeed: rand(6, 14),
        angle: 0,
        age: 0,
        life: rand(1.4, 1.9),
        scale: new vec3(eggScale.x * s, eggScale.y * s * 0.45, eggScale.z * s),
        kind: "shell",
        floorY,
        swayPhase: 0
      })
    }
  }

  /** A few tiny shell chips flick off the egg at `at` (outward), then fall and fade. */
  burstChips(eggVisual: RenderMeshVisual | null, at: vec3, outward: vec3, floorY: number, count: number): void {
    if (!eggVisual || isNull(eggVisual) || isNull(eggVisual.mesh)) {
      return
    }
    const eggScale = eggVisual.getSceneObject().getTransform().getWorldScale()
    for (let i = 0; i < count; i++) {
      const obj = this.makeObject("DoveShellChip")
      const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = eggVisual.mesh
      rmv.mainMaterial = eggVisual.mainMaterial
      const dir = outward.add(new vec3(rand(-0.6, 0.6), rand(-0.1, 0.5), rand(-0.6, 0.6))).normalize()
      const s = rand(0.06, 0.09)
      this.particles.push({
        obj,
        t: obj.getTransform(),
        pos: at.add(dir.uniformScale(0.3)),
        vel: dir.uniformScale(rand(14, 24)).add(new vec3(0, rand(16, 28), 0)),
        spinAxis: new vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(),
        spinSpeed: rand(10, 18),
        angle: rand(0, 6.28),
        age: 0,
        life: rand(0.9, 1.3),
        scale: new vec3(eggScale.x * s, eggScale.y * s * 0.4, eggScale.z * s),
        kind: "shell",
        floorY,
        swayPhase: 0
      })
    }
  }

  /** A burst of little star sparkles in white, gold, pink and the element's tint. */
  burstSparkles(center: vec3, tint: vec4, count: number): void {
    const colors = [new vec4(1, 1, 1, 1), new vec4(1, 0.85, 0.3, 1), new vec4(1, 0.62, 0.78, 1), tint]
    for (let i = 0; i < count; i++) {
      const obj = this.makeObject("DoveSparkle")
      const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = this.getSparkleMesh()
      this.applyColor(rmv, colors[i % colors.length])
      const dir = new vec3(rand(-1, 1), rand(0.2, 1.3), rand(-1, 1)).normalize()
      const s = rand(0.45, 0.9)
      this.particles.push({
        obj,
        t: obj.getTransform(),
        pos: center,
        vel: dir.uniformScale(rand(35, 70)),
        spinAxis: new vec3(rand(-1, 1), 1, rand(-1, 1)).normalize(),
        spinSpeed: rand(5, 11),
        angle: rand(0, 6.28),
        age: 0,
        life: rand(0.8, 1.3),
        scale: new vec3(s, s, s),
        kind: "sparkle",
        floorY: -1e9,
        swayPhase: 0
      })
    }
  }

  /** One pink heart that floats up from `from`, sways, and turns to face the user. */
  spawnHeart(from: vec3, sizeCm: number): void {
    const obj = this.makeObject("DoveHeart")
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = this.getHeartMesh()
    this.applyColor(rmv, new vec4(1, 0.42, 0.62, 1))
    this.particles.push({
      obj,
      t: obj.getTransform(),
      pos: from.add(new vec3(rand(-1.5, 1.5), 0, rand(-1.5, 1.5))),
      vel: new vec3(0, rand(5, 7), 0),
      spinAxis: vec3.up(),
      spinSpeed: 0,
      angle: 0,
      age: 0,
      life: rand(1.8, 2.3),
      scale: new vec3(sizeCm, sizeCm, sizeCm),
      kind: "heart",
      floorY: -1e9,
      swayPhase: rand(0, 6.28)
    })
  }

  /**
   * A splash where the dove comes out: a crown of droplets that shoots up and out and falls
   * back, a thin jet straight up, and ripple rings that spread over the surface at floorY.
   * `strength` scales the whole splash (1 = the hatch, smaller for a landing).
   */
  burstSplash(center: vec3, floorY: number, tint: vec4, strength: number = 1): void {
    const light = new vec4(
      tint.x + (1 - tint.x) * 0.55, tint.y + (1 - tint.y) * 0.55, tint.z + (1 - tint.z) * 0.55, 1)
    const colors = [tint, light, new vec4(1, 1, 1, 1)]
    const base = new vec3(center.x, floorY + 0.3, center.z)

    // Crown: droplets leave a ring around the spot, steeply up and outward.
    const crown = Math.round(22 * strength)
    for (let i = 0; i < crown; i++) {
      const a = (i / crown) * Math.PI * 2 + rand(-0.12, 0.12)
      const out = new vec3(Math.sin(a), 0, Math.cos(a))
      const s = rand(0.45, 0.85) * (0.6 + 0.4 * strength)
      this.spawnDrop(
        base.add(out.uniformScale(2.2 * strength)),
        out.uniformScale(rand(16, 30) * strength).add(new vec3(0, rand(55, 85) * Math.sqrt(strength), 0)),
        s, colors[i % colors.length], floorY, rand(0.9, 1.3))
    }
    // Jet: a few smaller drops straight up from the middle.
    const jet = Math.round(6 * strength)
    for (let i = 0; i < jet; i++) {
      const dir = new vec3(rand(-0.15, 0.15), 1, rand(-0.15, 0.15)).normalize()
      this.spawnDrop(base, dir.uniformScale(rand(70, 105) * Math.sqrt(strength)),
        rand(0.35, 0.6) * (0.6 + 0.4 * strength), colors[(i + 1) % colors.length], floorY, rand(1.0, 1.4))
    }
    // Ripples spreading over the surface, the second one a moment later.
    const rings = strength >= 0.75 ? 2 : 1
    for (let i = 0; i < rings; i++) {
      const obj = this.makeObject("DoveSplashRipple")
      const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      rmv.mesh = this.getRingMesh()
      this.applyColor(rmv, i === 0 ? light : new vec4(1, 1, 1, 1))
      const r = (11 + i * 4) * strength
      this.particles.push({
        obj,
        t: obj.getTransform(),
        pos: new vec3(center.x, floorY + 0.15 + i * 0.05, center.z),
        vel: vec3.zero(),
        spinAxis: vec3.up(),
        spinSpeed: 0,
        angle: 0,
        age: -0.18 * i, // starts later; hidden until its age reaches 0
        life: 0.85,
        scale: new vec3(r, 1, r),
        kind: "ripple",
        floorY,
        swayPhase: 0
      })
    }
  }

  /**
   * One particle of the element's aura around the dove, whose feet are at `feet`:
   * fire - a flickering flame rising around it; water - a bubble that drifts up and pops;
   * grass - a leaf that circles it, tumbling. Call it every so often while the dove idles.
   */
  spawnAura(element: string, feet: vec3): void {
    const obj = this.makeObject("DoveAura")
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    const a = rand(0, Math.PI * 2)
    const out = new vec3(Math.sin(a), 0, Math.cos(a))
    if (element === "fire") {
      const colors = [new vec4(1.5, 1.2, 0.35, 1), new vec4(1.5, 0.7, 0.15, 1), new vec4(1.3, 0.3, 0.1, 1)]
      rmv.mesh = this.getSparkleMesh()
      this.applyColor(rmv, colors[Math.floor(rand(0, 3)) % 3])
      const s = rand(1.1, 1.9)
      this.particles.push({
        obj, t: obj.getTransform(),
        pos: feet.add(out.uniformScale(rand(3, 5.5))).add(new vec3(0, rand(0, 2.5), 0)),
        vel: new vec3(0, rand(12, 20), 0).add(out.uniformScale(rand(-1, 1))),
        spinAxis: vec3.up(), spinSpeed: rand(-4, 4), angle: a,
        age: 0, life: rand(0.6, 0.95),
        scale: new vec3(s * 0.7, s * 1.6, s * 0.7),
        kind: "flame", floorY: -1e9, swayPhase: rand(0, 6.28)
      })
    } else if (element === "water") {
      const colors = [new vec4(0.6, 0.95, 1.4, 1), new vec4(0.9, 1.2, 1.4, 1), new vec4(1.25, 1.3, 1.4, 1)]
      rmv.mesh = this.getDropMesh()
      this.applyColor(rmv, colors[Math.floor(rand(0, 3)) % 3])
      const s = rand(0.6, 1.2)
      this.particles.push({
        obj, t: obj.getTransform(),
        pos: feet.add(out.uniformScale(rand(3, 6))).add(new vec3(0, rand(1, 5), 0)),
        vel: new vec3(0, rand(4, 7), 0),
        spinAxis: vec3.up(), spinSpeed: 0, angle: 0,
        age: 0, life: rand(1.4, 2.2),
        scale: new vec3(s, s, s),
        kind: "bubble", floorY: -1e9, swayPhase: rand(0, 6.28)
      })
    } else {
      const colors = [new vec4(0.4, 1.1, 0.3, 1), new vec4(0.65, 1.25, 0.35, 1), new vec4(0.3, 0.85, 0.25, 1)]
      rmv.mesh = this.getLeafMesh()
      this.applyColor(rmv, colors[Math.floor(rand(0, 3)) % 3])
      const s = rand(2.0, 3.0)
      this.particles.push({
        obj, t: obj.getTransform(),
        pos: feet,
        vel: new vec3(0, rand(2, 3.5), 0),
        spinAxis: new vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(),
        spinSpeed: rand(2, 5) * (Math.random() < 0.5 ? -1 : 1),
        angle: a,
        age: 0, life: rand(1.8, 2.6),
        scale: new vec3(s, s, s),
        kind: "leaf", floorY: -1e9, swayPhase: rand(0.9, 1.6),
        orbit: feet.add(new vec3(0, rand(1, 4), 0)),
        radius: rand(5.5, 8)
      })
    }
  }

  private spawnDrop(pos: vec3, vel: vec3, size: number, color: vec4, floorY: number, life: number): void {
    const obj = this.makeObject("DoveSplashDrop")
    const rmv = obj.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = this.getDropMesh()
    this.applyColor(rmv, color)
    this.particles.push({
      obj,
      t: obj.getTransform(),
      pos,
      vel,
      spinAxis: vec3.up(),
      spinSpeed: 0,
      angle: 0,
      age: 0,
      life,
      scale: new vec3(size, size, size),
      kind: "drop",
      floorY,
      swayPhase: 0
    })
  }

  // --- Face ----------------------------------------------------------------------

  /**
   * Builds a smile (and two blush cheeks) as children of the dove's mesh object, in that mesh's
   * own units. Returns the smile's object so the controller can animate it.
   */
  buildFace(meshObject: SceneObject, smileOffset: vec3, smileWidth: number, blush: boolean,
            blushOffset: vec3, blushSize: number): SceneObject {
    const smile = global.scene.createSceneObject("DoveSmile")
    smile.setParent(meshObject)
    const st = smile.getTransform()
    st.setLocalPosition(smileOffset)
    st.setLocalRotation(quat.quatIdentity())
    st.setLocalScale(new vec3(smileWidth * 0.5, smileWidth * 0.5, smileWidth * 0.5))
    const rmv = smile.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    rmv.mesh = this.getSmileMesh()
    this.applyColor(rmv, new vec4(0.2, 0.08, 0.08, 1))

    if (blush) {
      for (const side of [-1, 1]) {
        const cheek = global.scene.createSceneObject("DoveBlush")
        cheek.setParent(meshObject)
        const ct = cheek.getTransform()
        ct.setLocalPosition(new vec3(blushOffset.x * side, blushOffset.y, blushOffset.z))
        ct.setLocalRotation(quat.angleAxis(side * 50 * MathUtils.DegToRad, vec3.up()))
        ct.setLocalScale(new vec3(blushSize, blushSize * 0.6, blushSize))
        const cv = cheek.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
        cv.mesh = this.getDiscMesh()
        this.applyColor(cv, new vec4(1, 0.55, 0.65, 1))
      }
    }
    return smile
  }

  // --- Frame update --------------------------------------------------------------------

  update(dt: number, viewerPos: vec3 | null): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]
      if (isNull(p.obj)) {
        this.particles.splice(i, 1)
        continue
      }
      p.age += dt
      if (p.age >= p.life) {
        p.obj.destroy()
        this.particles.splice(i, 1)
        continue
      }
      if (p.age < 0) {
        p.t.setWorldScale(new vec3(0.001, 0.001, 0.001))
        continue
      }
      const u = p.age / p.life
      let scaleK = 1
      let rot: quat

      if (p.kind === "shell") {
        p.vel = p.vel.add(new vec3(0, -GRAVITY_CM * dt, 0))
        p.pos = p.pos.add(p.vel.uniformScale(dt))
        if (p.pos.y < p.floorY) {
          p.pos = new vec3(p.pos.x, p.floorY, p.pos.z)
          p.vel = new vec3(p.vel.x * 0.55, Math.abs(p.vel.y) * 0.35, p.vel.z * 0.55)
          p.spinSpeed *= 0.5
        }
        p.angle += p.spinSpeed * dt
        rot = quat.angleAxis(p.angle, p.spinAxis)
        scaleK = u > 0.75 ? 1 - (u - 0.75) / 0.25 : 1
      } else if (p.kind === "drop") {
        p.vel = p.vel.add(new vec3(0, -GRAVITY_CM * dt, 0))
        p.pos = p.pos.add(p.vel.uniformScale(dt))
        if (p.pos.y < p.floorY && p.vel.y < 0) {
          // Back on the surface: gone.
          p.obj.destroy()
          this.particles.splice(i, 1)
          continue
        }
        // Stretch along the direction of travel, like a flying drop.
        const speed = p.vel.length
        rot = speed > 0.001 ? quat.rotationFromTo(vec3.up(), p.vel.uniformScale(1 / speed)) : quat.quatIdentity()
        const stretch = 1 + Math.min(1.2, speed * 0.012)
        const popIn = Math.min(1, p.age / 0.06)
        const fade = u > 0.8 ? 1 - (u - 0.8) / 0.2 : 1
        const k = Math.max(0.001, popIn * fade)
        p.t.setWorldPosition(p.pos)
        p.t.setWorldRotation(rot)
        p.t.setWorldScale(new vec3(p.scale.x * k / Math.sqrt(stretch), p.scale.y * k * stretch, p.scale.z * k / Math.sqrt(stretch)))
        continue
      } else if (p.kind === "flame") {
        // Rises, flickers, sways and shrinks to a point.
        p.pos = p.pos.add(p.vel.uniformScale(dt))
        const sway = Math.sin(p.age * 9 + p.swayPhase) * 0.6
        const flicker = 0.75 + 0.25 * Math.sin(p.age * 38 + p.swayPhase)
        const k = Math.max(0.001, Math.min(1, p.age / 0.1) * (1 - u) * flicker)
        p.angle += p.spinSpeed * dt
        p.t.setWorldPosition(p.pos.add(new vec3(sway, 0, 0)))
        p.t.setWorldRotation(quat.angleAxis(p.angle, vec3.up()))
        p.t.setWorldScale(new vec3(p.scale.x * k, p.scale.y * k * (0.8 + 0.4 * u), p.scale.z * k))
        continue
      } else if (p.kind === "bubble") {
        // Drifts up wobbling, then swells a little and pops.
        p.pos = p.pos.add(p.vel.uniformScale(dt))
        const wob = new vec3(Math.sin(p.age * 4 + p.swayPhase) * 0.8, 0, Math.cos(p.age * 3 + p.swayPhase) * 0.8)
        const popIn = Math.min(1, p.age / 0.15)
        const swell = u > 0.85 ? 1 + (u - 0.85) * 2 : 1
        const k = Math.max(0.001, u > 0.95 ? 0.001 : popIn * swell)
        p.t.setWorldPosition(p.pos.add(wob))
        p.t.setWorldRotation(quat.quatIdentity())
        p.t.setWorldScale(p.scale.uniformScale(k))
        continue
      } else if (p.kind === "leaf") {
        // Circles the dove while it slowly rises, tumbling.
        p.angle += p.swayPhase * dt
        const c = p.orbit ? p.orbit : p.pos
        const r = p.radius ? p.radius : 6
        const pos = c.add(new vec3(Math.sin(p.angle) * r, p.vel.y * p.age + Math.sin(p.age * 2.5) * 0.8, Math.cos(p.angle) * r))
        const spin = quat.angleAxis(p.age * p.spinSpeed, p.spinAxis)
        const k = Math.max(0.001, Math.min(1, p.age / 0.3) * (u > 0.75 ? 1 - (u - 0.75) / 0.25 : 1))
        p.t.setWorldPosition(pos)
        p.t.setWorldRotation(quat.angleAxis(p.angle, vec3.up()).multiply(spin))
        p.t.setWorldScale(p.scale.uniformScale(k))
        continue
      } else if (p.kind === "ripple") {
        // Spreads fast, then slows; the ring thins away at the end.
        const grow = 0.15 + 0.85 * (1 - Math.pow(1 - u, 3))
        const thin = u > 0.7 ? Math.max(0.001, 1 - (u - 0.7) / 0.3) : 1
        p.t.setWorldPosition(p.pos)
        p.t.setWorldRotation(quat.quatIdentity())
        p.t.setWorldScale(new vec3(p.scale.x * grow, thin, p.scale.z * grow))
        continue
      } else if (p.kind === "sparkle") {
        const drag = Math.max(0, 1 - SPARKLE_DRAG * dt)
        p.vel = p.vel.uniformScale(drag).add(new vec3(0, -SPARKLE_GRAVITY_CM * dt, 0))
        p.pos = p.pos.add(p.vel.uniformScale(dt))
        p.angle += p.spinSpeed * dt
        rot = quat.angleAxis(p.angle, p.spinAxis)
        // Pop in, twinkle, shrink away.
        const popIn = Math.min(1, p.age / 0.08)
        const twinkle = 0.8 + 0.2 * Math.sin(p.age * 30)
        scaleK = popIn * twinkle * (1 - u * u)
      } else {
        p.pos = p.pos.add(p.vel.uniformScale(dt))
        const sway = Math.sin(p.age * 3 + p.swayPhase) * 1.2
        const yaw = viewerPos ? Math.atan2(viewerPos.x - p.pos.x, viewerPos.z - p.pos.z) : 0
        rot = quat.angleAxis(yaw, vec3.up()).multiply(quat.angleAxis(sway * 0.12, vec3.forward()))
        // Grow in with a little overshoot, then fade out at the top.
        scaleK = (u < 0.2 ? easeOutBack(u / 0.2) : 1) * (u > 0.7 ? 1 - (u - 0.7) / 0.3 : 1)
        p.t.setWorldPosition(p.pos.add(new vec3(sway, 0, 0)))
        p.t.setWorldRotation(rot)
        p.t.setWorldScale(p.scale.uniformScale(Math.max(0.001, scaleK)))
        continue
      }
      p.t.setWorldPosition(p.pos)
      p.t.setWorldRotation(rot)
      p.t.setWorldScale(p.scale.uniformScale(Math.max(0.001, scaleK)))
    }
  }

  /** Destroys every live particle. Built face objects belong to the dove and stay. */
  clear(): void {
    for (let i = 0; i < this.particles.length; i++) {
      if (!isNull(this.particles[i].obj)) {
        this.particles[i].obj.destroy()
      }
    }
    this.particles = []
  }

  // --- Helpers ---------------------------------------------------------------------------

  private makeObject(name: string): SceneObject {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(this.parent)
    return obj
  }

  private applyColor(rmv: RenderMeshVisual, color: vec4): void {
    const mat = this.materialFor(color)
    if (mat) {
      rmv.mainMaterial = mat
    }
  }

  private materialFor(color: vec4): Material | null {
    if (this.baseMaterial === null || isNull(this.baseMaterial)) {
      return null
    }
    const key = color.x.toFixed(2) + "," + color.y.toFixed(2) + "," + color.z.toFixed(2)
    let mat = this.materials[key]
    if (!mat) {
      try {
        mat = this.baseMaterial.clone()
        mat.mainPass.baseColor = color
      } catch (e) {
        print("[DovePetHatchEffects] Could not colour effect material: " + e)
        mat = this.baseMaterial
      }
      this.materials[key] = mat
    }
    return mat
  }

  /** A small eight-sided star (octahedron, stretched tall), radius 1. */
  private getSparkleMesh(): RenderMesh {
    if (this.sparkleMesh) return this.sparkleMesh
    const pts = [
      new vec3(0, 1.4, 0), new vec3(0, -1.4, 0),
      new vec3(1, 0, 0), new vec3(0, 0, 1), new vec3(-1, 0, 0), new vec3(0, 0, -1)
    ]
    const tris = [
      [0, 3, 2], [0, 4, 3], [0, 5, 4], [0, 2, 5],
      [1, 2, 3], [1, 3, 4], [1, 4, 5], [1, 5, 2]
    ]
    const mb = newBuilder()
    let n = 0
    const verts: number[] = []
    const idx: number[] = []
    for (const t of tris) {
      const a = pts[t[0]], b = pts[t[1]], c = pts[t[2]]
      const nrm = b.sub(a).cross(c.sub(a)).normalize()
      for (const p of [a, b, c]) {
        verts.push(p.x, p.y, p.z, nrm.x, nrm.y, nrm.z, 0.5, 0.5)
      }
      idx.push(n, n + 1, n + 2)
      n += 3
    }
    this.sparkleMesh = finish(mb, verts, idx)
    return this.sparkleMesh
  }

  /** A flat heart in the XY plane, about 1 unit tall, visible from both sides. */
  private getHeartMesh(): RenderMesh {
    if (this.heartMesh) return this.heartMesh
    const outline: vec3[] = []
    const steps = 32
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * Math.PI * 2
      const x = 16 * Math.pow(Math.sin(t), 3)
      const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
      outline.push(new vec3(x / 32, (y + 2) / 32, 0))
    }
    this.heartMesh = finish(newBuilder(), ...doubleSidedFan(new vec3(0, 0, 0), outline))
    return this.heartMesh
  }

  /** A smile: a curved ribbon from x = -1 to 1, lowest in the middle, facing +Z. */
  private getSmileMesh(): RenderMesh {
    if (this.smileMesh) return this.smileMesh
    const verts: number[] = []
    const idx: number[] = []
    const segs = 16
    const half = 0.13
    for (let side = 0; side < 2; side++) {
      const nz = side === 0 ? 1 : -1
      const base = verts.length / 8
      for (let i = 0; i <= segs; i++) {
        const x = -1 + (2 * i) / segs
        const y = 0.5 * x * x - 0.5
        // Thinner at the corners of the mouth.
        const w = half * (0.55 + 0.45 * (1 - Math.abs(x)))
        verts.push(x, y + w, 0, 0, 0, nz, 0.5, 0.5)
        verts.push(x, y - w, 0, 0, 0, nz, 0.5, 0.5)
      }
      for (let i = 0; i < segs; i++) {
        const a = base + i * 2
        if (side === 0) {
          idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
        } else {
          idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1)
        }
      }
    }
    this.smileMesh = finish(newBuilder(), verts, idx)
    return this.smileMesh
  }

  /** A leaf: a pointed oval about 1 unit long in the XY plane, visible from both sides. */
  private getLeafMesh(): RenderMesh {
    if (this.leafMesh) return this.leafMesh
    const outline: vec3[] = []
    const steps = 20
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * Math.PI * 2
      const sn = Math.sin(t)
      // Narrower towards the tips than an ellipse, so the ends come to a point.
      outline.push(new vec3(0.32 * sn * Math.sqrt(Math.abs(sn)), 0.5 * Math.cos(t), 0))
    }
    this.leafMesh = finish(newBuilder(), ...doubleSidedFan(new vec3(0, 0, 0), outline))
    return this.leafMesh
  }

  /** A smooth round drop: a low-poly sphere of radius 1. */
  private getDropMesh(): RenderMesh {
    if (this.dropMesh) return this.dropMesh
    this.dropMesh = finish(newBuilder(), ...sphere(8, 12))
    return this.dropMesh
  }

  /** A thin flat ring in the XZ plane (outer radius 1, inner 0.86), seen from above and below. */
  private getRingMesh(): RenderMesh {
    if (this.ringMesh) return this.ringMesh
    const verts: number[] = []
    const idx: number[] = []
    const segs = 40
    const rIn = 0.86
    const h = 0.12
    for (let side = 0; side < 2; side++) {
      const ny = side === 0 ? 1 : -1
      const y = side === 0 ? h : 0
      const base = verts.length / 8
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2
        const c = Math.cos(a)
        const sn = Math.sin(a)
        verts.push(c, y, sn, 0, ny, 0, 0.5, 0.5)
        verts.push(c * rIn, y, sn * rIn, 0, ny, 0, 0.5, 0.5)
      }
      for (let i = 0; i < segs; i++) {
        const o = base + i * 2
        if (side === 0) {
          idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3)
        } else {
          idx.push(o, o + 2, o + 1, o + 2, o + 3, o + 1)
        }
      }
    }
    this.ringMesh = finish(newBuilder(), verts, idx)
    return this.ringMesh
  }

  /** A flat round disc of radius 1 in the XY plane, visible from both sides. */
  private getDiscMesh(): RenderMesh {
    if (this.discMesh) return this.discMesh
    const outline: vec3[] = []
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2
      outline.push(new vec3(Math.cos(a), Math.sin(a), 0))
    }
    this.discMesh = finish(newBuilder(), ...doubleSidedFan(new vec3(0, 0, 0), outline))
    return this.discMesh
  }
}

// --- Mesh building -----------------------------------------------------------------------------

function newBuilder(): MeshBuilder {
  const mb = new MeshBuilder([
    { name: "position", components: 3 },
    { name: "normal", components: 3, normalized: true },
    { name: "texture0", components: 2 }
  ])
  mb.topology = MeshTopology.Triangles
  mb.indexType = MeshIndexType.UInt16
  return mb
}

function finish(mb: MeshBuilder, verts: number[], idx: number[]): RenderMesh {
  mb.appendVerticesInterleaved(verts)
  mb.appendIndices(idx)
  mb.updateMesh()
  return mb.getMesh()
}

/** Triangle fan around `center` over a closed outline in the XY plane, front (+Z) and back. */
function doubleSidedFan(center: vec3, outline: vec3[]): [number[], number[]] {
  const verts: number[] = []
  const idx: number[] = []
  for (let side = 0; side < 2; side++) {
    const nz = side === 0 ? 1 : -1
    const base = verts.length / 8
    verts.push(center.x, center.y, center.z, 0, 0, nz, 0.5, 0.5)
    for (const p of outline) {
      verts.push(p.x, p.y, p.z, 0, 0, nz, 0.5, 0.5)
    }
    for (let i = 0; i < outline.length; i++) {
      const a = base + 1 + i
      const b = base + 1 + ((i + 1) % outline.length)
      if (side === 0) {
        idx.push(base, b, a)
      } else {
        idx.push(base, a, b)
      }
    }
  }
  return [verts, idx]
}

/** A UV sphere of radius 1 (rings x segments), as interleaved verts and indices. */
export function sphere(rings: number, segs: number): [number[], number[]] {
  const verts: number[] = []
  const idx: number[] = []
  for (let r = 0; r <= rings; r++) {
    const v = r / rings
    const phi = v * Math.PI
    for (let k = 0; k <= segs; k++) {
      const u = k / segs
      const th = u * Math.PI * 2
      const x = Math.sin(phi) * Math.cos(th)
      const y = Math.cos(phi)
      const z = Math.sin(phi) * Math.sin(th)
      verts.push(x, y, z, x, y, z, u, v)
    }
  }
  const row = segs + 1
  for (let r = 0; r < rings; r++) {
    for (let k = 0; k < segs; k++) {
      const a = r * row + k
      const b = a + row
      idx.push(a, a + 1, b, a + 1, b + 1, b)
    }
  }
  return [verts, idx]
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

export function easeOutBack(x: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  const p = x - 1
  return 1 + c3 * p * p * p + c1 * p * p
}
