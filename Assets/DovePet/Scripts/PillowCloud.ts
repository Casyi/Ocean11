// PillowCloud.ts
// A small painted cloud pillow for the egg to rest on, in the style of Magritte's skies.
// Nine soft puffs (camera-facing quads) form a flat cushion with a dished top; the egg sits in
// the dish and the front puffs hide its lowest few centimetres from any viewing angle. The
// puffs drift and turn very slowly, so the cloud breathes.
//
// API:
//   makePillowCloud(parent, texture, baseMaterial, widthCm, name)
//     Builds the cloud under `parent` (e.g. the egg slot) and returns its root.
//     widthCm is in world centimetres, whatever the parent's scale (17 suits the 10 cm egg).
//     The cloud's base is at its root's y = 0; the root starts placed so the parent's origin
//     (the egg's base) sits in the dish, PILLOW_SEAT x widthCm above the base.
//     The parent and the egg are never moved, turned or tilted; only the puffs turn.
//   texture: DovePet/Textures/PillowCloudPuff.png. Null builds the same puff at runtime
//     (slow: about 2 s in the editor), so pass the PNG.
//   baseMaterial: an unlit material with a base texture, e.g. FloorOpening/Materials/FW_Concrete.
//     Cloned per puff and made see-through (Normal blend, no depth write, depth test on).
//   reshapePillowCloud(cloud, true, seconds = 2)
//     Reforms a built pillow into a little hand-sized cumulus (about 16 x 9 cm for a 17 cm pillow, flat
//     base at the root): the pillow's puffs dissolve while a new cumulus condenses in place,
//     under the same root. Sizes stay in world cm (the root is set to world scale 1).

import { Head } from "../../Core/Scripts/Head"

/** Height of the dish (where the egg's base sits) above the cloud's base, as a share of its width. */
export const PILLOW_SEAT = 0.235

const LAYOUT_WIDTH_CM = 17
// Body puffs, in cm for a 17 cm cloud, around the cloud's base centre. +z points to the viewer
// (the layout turns to face them), y is up. Back to front, which is also the drawing order.
// x, z, bottom (where the puff's flat base sits), width, squash (height / width),
// tilt (degrees), warmth (0 blue-grey .. 1 warm white), brightness, mirrored (0/1).
const BODY: number[][] = [
  [0.3, -6.4, 3.2, 9.0, 1.0, 3, 1.0, 1.0, 0], // behind the egg
  [-4.0, -5.4, 2.6, 9.6, 1.0, -6, 1.0, 1.0, 0], // back left
  [4.2, -5.2, 2.4, 9.2, 0.95, 7, 0.95, 0.99, 1], // back right
  [-5.0, -1.0, 1.0, 7.6, 1.0, -9, 0.65, 0.97, 0], // left side
  [5.1, -0.6, 0.8, 7.2, 1.0, 8, 0.6, 0.96, 1], // right side
  [0.0, 0.5, 0.0, 10.2, 0.6, 1, 0.0, 0.93, 0] // a flat blue-grey base under the egg
]
// Front puffs rise from the cloud's base to just over the egg's lowest few cm. They are placed
// as the viewer sees them, around the egg's base: x right, bottom (cm on screen, from the
// seat), then pushed towards the viewer just past the egg's front, so they never cut into it.
// x, bottom, extra depth, width, squash, tilt, warmth, brightness, mirrored.
const FRONT: number[][] = [
  [-3.2, -4.0, 0.0, 10.0, 1.4, -4, 0.85, 1.0, 0],
  [3.4, -3.8, 0.4, 9.6, 1.35, 5, 0.8, 0.99, 1],
  [0.2, -4.1, 0.8, 8.4, 1.18, -1, 0.45, 0.96, 0]
]
// The cumulus that condenses where the pillow was, in cm for a 17 cm pillow, around the base
// centre, in the level frame, back to front: a tall rounded crown, shoulders, a flat blue-grey
// base, and the front filled in.
// x, z, bottom, width, squash, tilt, warmth, brightness.
// CUMULUS_SIZE shrinks it to a hand-sized cloud: about 16 x 9 cm (the layout alone is 25 x 14).
const CUMULUS_SIZE = 0.64
const CUMULUS: number[][] = [
  [0.5, -3.0, 5.5, 12.0, 1.15, 2, 1.0, 1.0], // crown
  [-4.5, -2.0, 4.0, 10.5, 1.0, -5, 1.0, 1.0], // upper left
  [5.0, -2.5, 3.6, 10.0, 1.0, 6, 0.95, 0.99], // upper right
  [-8.5, 0.0, 0.6, 8.4, 0.95, -6, 0.7, 0.97], // left shoulder
  [8.8, 0.5, 0.5, 8.0, 0.95, 6, 0.65, 0.96], // right shoulder
  [0.0, 1.5, 0.0, 14.0, 0.55, 0, 0.0, 0.92], // flat base
  [-3.2, 3.5, 1.0, 10.0, 1.0, -3, 0.6, 0.98], // front left
  [3.6, 3.8, 0.8, 9.6, 1.0, 4, 0.55, 0.97], // front right
  [0.3, 4.5, 1.2, 10.4, 1.1, -1, 0.5, 0.96] // front middle, fills the dish
]
// The reform (for a 2 s reshape): the pillow dissolves, staggered; the cumulus condenses from
// the centre outward, starting a little later.
const RESHAPE_SEC = 2.0
const OUT_SEC = 0.6
const OUT_SPREAD_SEC = 0.5
const IN_DELAY_SEC = 0.3
const IN_SEC = 0.75
const IN_SPREAD_SEC = 0.65
// Which cumulus puffs are mirrored (the right-hand ones), for variety.
const MIRROR_CUMULUS = [0, 0, 1, 0, 1, 0, 0, 1, 0]

// How far the egg's front reaches towards the viewer near its base (cm, 10 cm egg), straight on
// and per degree of looking down; plus a margin.
const FRONT_DEPTH_CM = 4.4
const FRONT_DEPTH_PER_DEG = 0.13
const FRONT_MARGIN_CM = 1.0
const MAX_PITCH_DEG = 55
// Where the puff's flat base sits in the texture (0 bottom .. 1 top).
const TEX_BASE_V = 0.22
const WARM = [1.0, 0.985, 0.95]
const COOL = [0.8, 0.85, 0.94]
// The breathing: how far each puff drifts (cm, 17 cm cloud), turns (degrees) and swells.
const DRIFT_CM = 0.28
const TURN_DEG = 1.6
const SWELL = 0.012

let puffTexture: Texture | null = null
let quadMeshCache: RenderMesh | null = null

/** The puff texture built at runtime (cached). Slow; prefer DovePet/Textures/PillowCloudPuff.png. */
export function makePillowCloudTexture(): Texture {
  if (puffTexture === null) {
    const N = 256
    puffTexture = ProceduralTextureProvider.createWithFormat(N, N, TextureFormat.RGBA8Unorm)
    ;(puffTexture.control as ProceduralTextureProvider).setPixels(0, 0, N, N, puffPixels(N))
  }
  return puffTexture
}

/** Builds the cloud pillow under `parent` (see the top of this file). */
export function makePillowCloud(
  parent: SceneObject,
  texture: Texture | null,
  baseMaterial: Material,
  widthCm: number,
  name: string
): SceneObject {
  const root = global.scene.createSceneObject(name)
  root.setParent(parent)
  root.layer = parent.layer
  // Undo the parent's scale, so the sizes below are world centimetres.
  const ps = parent.getTransform().getWorldScale().x
  const k = ps > 0.001 ? 1 / ps : 1
  const rt = root.getTransform()
  rt.setLocalRotation(quat.quatIdentity())
  rt.setLocalScale(new vec3(k, k, k))
  rt.setLocalPosition(new vec3(0, -PILLOW_SEAT * widthCm * k, 0))

  const tex = texture ? texture : makePillowCloudTexture()
  const f = widthCm / LAYOUT_WIDTH_CM
  const bb = root.createComponent(PillowCloudBillboards.getTypeName()) as PillowCloudBillboards
  bb.seatCm = PILLOW_SEAT * widthCm
  bb.scale = f
  const all = BODY.concat(FRONT)
  for (let i = 0; i < all.length; i++) {
    const front = i >= BODY.length
    const [x, a, b, w, squash, tilt, warmth, bright, mirror] = all[i]
    const h = w * squash
    const mat = baseMaterial.clone()
    const pass = mat.mainPass
    pass.baseTex = tex
    const col = tint(warmth, bright)
    pass.baseColor = col
    pass.blendMode = BlendMode.Normal
    pass.depthWrite = false
    pass.depthTest = true
    pass.twoSided = true
    const o = global.scene.createSceneObject("Puff" + i)
    o.setParent(root)
    o.layer = parent.layer
    const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
    v.mesh = quadMesh()
    v.mainMaterial = mat
    // Fixed phases, so every cloud breathes the same calm way.
    bb.addPuff(o.getTransform(), {
      front: front,
      x: x * f,
      // Body: centre above the cloud's base. Front: centre on screen above the seat.
      y: ((front ? a : b) + h * (0.5 - TEX_BASE_V)) * f,
      // Body: towards the viewer. Front: extra depth past the egg's front.
      z: front ? b * f : a * f,
      w: w * f * (mirror > 0 ? -1 : 1),
      h: h * f,
      tilt: tilt,
      mat: mat,
      col: col,
      speeds: puffSpeeds(i),
      phases: puffPhases(i)
    })
  }
  return root
}

/**
 * Reforms the pillow into a little cumulus: the pillow's puffs dissolve while a new cumulus
 * condenses in the same place, under the same root (which is returned to callers unchanged).
 * `toCumulus` false does nothing (the pillow does not come back). `seconds` is the whole reform.
 */
export function reshapePillowCloud(cloud: SceneObject, toCumulus: boolean, seconds: number = RESHAPE_SEC): void {
  if (!cloud || isNull(cloud)) return
  const bb = cloud.getComponent(PillowCloudBillboards.getTypeName()) as PillowCloudBillboards
  if (bb) bb.reshape(toCumulus, seconds)
}

function tint(warmth: number, bright: number): vec4 {
  return new vec4(
    (COOL[0] + (WARM[0] - COOL[0]) * warmth) * bright,
    (COOL[1] + (WARM[1] - COOL[1]) * warmth) * bright,
    (COOL[2] + (WARM[2] - COOL[2]) * warmth) * bright,
    1
  )
}

function puffSpeeds(i: number): number[] {
  return [0.55 + 0.016 * ((i * 5) % 7), 0.45 + 0.026 * ((i * 3) % 5), 0.5 + 0.033 * ((i * 2) % 3), 0.42 + 0.022 * (i % 4)]
}

function puffPhases(i: number): number[] {
  const s = i * 1.618
  return [s, s * 2.3 + 1, s * 0.7 + 2, s * 1.9 + 3]
}

interface PuffSpec {
  front: boolean
  x: number
  y: number
  z: number
  w: number
  h: number
  tilt: number
  mat: Material
  col: vec4
  speeds: number[]
  phases: number[]
}

interface Puff {
  t: Transform
  p: PuffSpec
  // Reform, in seconds after it starts (-1: not part of it).
  outAt: number // starts dissolving
  inAt: number // starts condensing
  away: vec3 // where it drifts as it dissolves (cm, in its own frame)
  done: boolean
}

/** Turns the cloud's front to the viewer, keeps every puff facing them, breathes, and reforms. */
@component
export class PillowCloudBillboards extends BaseScriptComponent {
  /** Dish height above the cloud's base, world cm. */
  seatCm = 4
  /** Layout scale (widthCm / 17). */
  scale = 1

  private puffs: Puff[] = []
  private reformStart = -1
  private reformK = 1 // timeline stretch (seconds / RESHAPE_SEC)
  private cumulus = false

  onAwake(): void {
    this.createEvent("LateUpdateEvent").bind(() => this.onLate())
  }

  addPuff(t: Transform, p: PuffSpec): void {
    this.puffs.push({t: t, p: p, outAt: -1, inAt: -1, away: vec3.zero(), done: false})
    // Until the first frame: a plain layout, front puffs just in front.
    const z = p.front ? (FRONT_DEPTH_CM + FRONT_MARGIN_CM) * this.scale + p.z : p.z
    const y = p.front ? p.y + this.seatCm : p.y
    t.setLocalPosition(new vec3(p.x, y, z))
    t.setLocalScale(new vec3(p.w, p.h, 1))
    t.setLocalRotation(quat.angleAxis(p.tilt * MathUtils.DegToRad, vec3.forward()))
  }

  /** Reform into the cumulus (see reshapePillowCloud). */
  reshape(toCumulus: boolean, seconds: number = RESHAPE_SEC): void {
    if (!toCumulus || this.cumulus || this.puffs.length === 0) return
    this.cumulus = true
    // Sizes are world cm: keep the root at world scale 1 wherever it now hangs.
    this.getTransform().setWorldScale(vec3.one())
    this.reformStart = getTime()
    this.reformK = Math.max(0.1, seconds / RESHAPE_SEC)
    const f = this.scale
    // The pillow thins out, front puffs first, each drifting a little apart and up.
    const old = this.puffs.slice()
    for (let i = 0; i < old.length; i++) {
      const pf = old[i]
      const rank = old.length - 1 - i
      pf.outAt = (rank / Math.max(1, old.length - 1)) * (OUT_SPREAD_SEC)
      const sx = pf.p.x >= 0 ? 1 : -1
      pf.away = new vec3(sx * (0.8 + Math.abs(pf.p.x) * 0.25), 1.6, pf.p.front ? 0.8 : -0.6).uniformScale(f)
    }
    // A fresh cumulus condenses in the same place, from the centre outward.
    const src = old[0].p.mat
    const layer = this.getSceneObject().layer
    const order = CUMULUS.map((r, i) => ({i: i, d: Math.sqrt(r[0] * r[0] + Math.pow(r[2] + r[3] * r[4] * 0.33 - 6, 2))}))
    order.sort((u, v) => u.d - v.d)
    const rankOf: number[] = []
    for (let r = 0; r < order.length; r++) rankOf[order[r].i] = r
    for (let i = 0; i < CUMULUS.length; i++) {
      const [x, z, bottom, w, squash, tilt, warmth, bright] = CUMULUS[i]
      const h = w * squash
      const mat = src.clone()
      const col = tint(warmth, bright)
      mat.mainPass.baseColor = new vec4(col.x, col.y, col.z, 0)
      const o = global.scene.createSceneObject("Cumulus" + i)
      o.setParent(this.getSceneObject())
      o.layer = layer
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = quadMesh()
      v.mainMaterial = mat
      const mirror = MIRROR_CUMULUS[i] > 0
      // A small, cute cloud, about as large as an open hand.
      const c = f * CUMULUS_SIZE
      this.addPuff(o.getTransform(), {
        front: false,
        x: x * c,
        y: (bottom + h * (0.5 - TEX_BASE_V)) * c,
        z: z * c,
        w: w * c * (mirror ? -1 : 1),
        h: h * c,
        tilt: tilt,
        mat: mat,
        col: col,
        speeds: puffSpeeds(i + 9),
        phases: puffPhases(i + 9)
      })
      const pf = this.puffs[this.puffs.length - 1]
      pf.inAt = IN_DELAY_SEC + (rankOf[i] / Math.max(1, CUMULUS.length - 1)) * IN_SPREAD_SEC
      pf.t.setLocalScale(new vec3(0.001, 0.001, 1))
    }
  }

  isCumulus(): boolean {
    return this.cumulus
  }

  /** Draw all puffs at this render order (they keep their back-to-front order among themselves). */
  setRenderOrder(order: number): void {
    for (let i = 0; i < this.puffs.length; i++) {
      const v = this.puffs[i].t.getSceneObject().getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (v) v.setRenderOrder(order)
    }
  }

  private onLate(): void {
    if (this.puffs.length === 0) return
    const head = Head.transform()
    if (!head) return
    const cam = head.getWorldPosition()
    const rt = this.getTransform()
    const sr = rt.getWorldScale().x
    const base = rt.getWorldPosition()
    const up = rt.up.normalize()
    const seat = base.add(up.uniformScale(this.seatCm * sr))
    const toCam = cam.sub(seat)
    if (toCam.lengthSquared < 0.01) return
    // Level frame for the body: its front turned towards the viewer.
    let fwd = toCam.sub(up.uniformScale(toCam.dot(up)))
    fwd = fwd.lengthSquared < 0.0001 ? rt.forward : fwd.normalize()
    const right = up.cross(fwd).normalize()
    // Viewer's frame for the front puffs.
    const c = toCam.normalize()
    let cRight = vec3.up().cross(c)
    cRight = cRight.lengthSquared < 0.0001 ? right : cRight.normalize()
    const cUp = c.cross(cRight)
    const pitch = Math.max(0, Math.min(MAX_PITCH_DEG, Math.asin(Math.max(-1, Math.min(1, c.y))) * MathUtils.RadToDeg))
    const frontDepth = (FRONT_DEPTH_CM + FRONT_DEPTH_PER_DEG * pitch + FRONT_MARGIN_CM) * this.scale
    const drift = DRIFT_CM * this.scale
    const t = getTime()
    const rtime = this.reformStart >= 0 ? (t - this.reformStart) / this.reformK : -1
    let reforming = false
    for (let i = 0; i < this.puffs.length; i++) {
      const pf = this.puffs[i]
      const p = pf.p
      const a = p.speeds
      const ph = p.phases
      let x = p.x + Math.sin(t * a[0] + ph[0]) * drift
      let y = p.y + Math.sin(t * a[1] + ph[1]) * drift * 0.7
      let z = p.z + Math.sin(t * a[2] + ph[2]) * drift
      let size = 1
      let alpha = -1 // -1: leave the material alone
      if (rtime >= 0 && pf.outAt >= 0 && !pf.done) {
        // Dissolving: fade, drift apart and up, swell a little.
        const u = Math.max(0, Math.min(1, (rtime - pf.outAt) / OUT_SEC))
        const e = u * u * (3 - 2 * u)
        x += pf.away.x * e
        y += pf.away.y * e
        z += pf.away.z * e
        size = 1 + 0.1 * e
        alpha = 1 - e
        if (u >= 1) pf.done = true
        else reforming = true
      } else if (rtime >= 0 && pf.inAt >= 0 && !pf.done) {
        // Condensing: fade in and grow from 40%, easing out.
        const u = Math.max(0, Math.min(1, (rtime - pf.inAt) / IN_SEC))
        const e = 1 - Math.pow(1 - u, 3)
        size = 0.4 + 0.6 * e
        alpha = e
        if (u >= 1) pf.done = true
        else reforming = true
      }
      if (alpha >= 0) p.mat.mainPass.baseColor = new vec4(p.col.x, p.col.y, p.col.z, alpha)
      let pos: vec3
      if (p.front) {
        pos = seat.add(cRight.uniformScale(x * sr)).add(cUp.uniformScale(y * sr)).add(c.uniformScale((frontDepth + z) * sr))
      } else {
        pos = base.add(right.uniformScale(x * sr)).add(up.uniformScale(y * sr)).add(fwd.uniformScale(z * sr))
      }
      pf.t.setWorldPosition(pos)
      const swell = (1 + Math.sin(t * a[3] * 0.8 + ph[3]) * SWELL) * size
      pf.t.setLocalScale(new vec3(p.w * swell, p.h * swell, 1))
      // Face the viewer, with the puff's flat base kept level.
      const to = cam.sub(pos)
      if (to.lengthSquared < 0.0001) continue
      const dir = to.normalize()
      const lookUp = Math.abs(dir.y) > 0.97 ? fwd : vec3.up()
      const tilt = (p.tilt + Math.sin(t * a[3] + ph[0]) * TURN_DEG) * MathUtils.DegToRad
      pf.t.setWorldRotation(quat.lookAt(dir, lookUp).multiply(quat.angleAxis(tilt, vec3.forward())))
    }
    if (rtime >= 0 && !reforming) this.finishReform()
  }

  /** The pillow's puffs are gone: remove them; the cumulus stays. */
  private finishReform(): void {
    this.reformStart = -1
    const keep: Puff[] = []
    for (const pf of this.puffs) {
      if (pf.outAt >= 0) pf.t.getSceneObject().destroy()
      else {
        pf.inAt = -1
        pf.done = false
        keep.push(pf)
      }
    }
    this.puffs = keep
  }
}

/** A 1 x 1 quad facing +z, uv 0..1. */
function quadMesh(): RenderMesh {
  if (quadMeshCache !== null) return quadMeshCache
  const b = new MeshBuilder([
    {name: "position", components: 3},
    {name: "normal", components: 3},
    {name: "texture0", components: 2}
  ])
  b.topology = MeshTopology.Triangles
  b.indexType = MeshIndexType.UInt16
  b.appendVerticesInterleaved([
    -0.5, -0.5, 0, 0, 0, 1, 0, 0,
    0.5, -0.5, 0, 0, 0, 1, 1, 0,
    0.5, 0.5, 0, 0, 0, 1, 1, 1,
    -0.5, 0.5, 0, 0, 0, 1, 0, 1
  ])
  b.appendIndices([0, 1, 2, 0, 2, 3])
  b.updateMesh()
  quadMeshCache = b.getMesh()
  return quadMeshCache
}

// PUFF PIXELS START (the PNG was baked from this function)
/**
 * One painted cumulus puff, N x N RGBA, first row at the bottom: rounded lobes lit from above,
 * a soft cooler flat base, slanted brush strokes, edges fading to fully transparent.
 */
function puffPixels(N: number): Uint8Array {
  const sm = (a: number, b: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  // Seeded value noise.
  const perm = new Uint8Array(512)
  let seed = 1234567
  for (let i = 0; i < 256; i++) perm[i] = i
  for (let i = 255; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const j = seed % (i + 1)
    const tmp = perm[i]
    perm[i] = perm[j]
    perm[j] = tmp
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i]
  const vn = (x: number, y: number): number => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const xf = x - xi
    const yf = y - yi
    const u = xf * xf * (3 - 2 * xf)
    const v = yf * yf * (3 - 2 * yf)
    const X = xi & 255
    const Y = yi & 255
    const a = perm[perm[X] + Y]
    const b = perm[perm[X + 1] + Y]
    const c = perm[perm[X] + Y + 1]
    const d = perm[perm[X + 1] + Y + 1]
    return ((a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v) / 255
  }
  // Billowy noise: round puffs with soft creases, for a fluffy edge.
  const billow = (x: number, y: number): number => {
    let s = 0
    let amp = 0.5
    let n = 0
    for (let o = 0; o < 3; o++) {
      s += amp * Math.abs(vn(x, y) * 2 - 1)
      n += amp
      x = x * 2.03 + 17.1
      y = y * 2.03 + 5.3
      amp *= 0.5
    }
    return s / n
  }
  // The lobes: u, v (up), radius, depth.
  const P = [
    [0.5, 0.42, 0.235, 0.0], [0.28, 0.42, 0.17, 0.02], [0.72, 0.41, 0.16, 0.02],
    [0.4, 0.58, 0.16, -0.03], [0.61, 0.57, 0.15, -0.04], [0.14, 0.38, 0.09, 0.03],
    [0.86, 0.37, 0.085, 0.03]
  ]
  const SOFT = 28
  const H = new Float32Array(N * N)
  const A = new Float32Array(N * N)
  const C = new Float32Array(N * N)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const u0 = (i + 0.5) / N
      const v0 = (j + 0.5) / N
      // A gentle warp so the lobes are not perfect circles.
      const u = u0 + (vn(u0 * 6 + 3.1, v0 * 6) - 0.5) * 0.045
      const v = v0 + (vn(u0 * 6, v0 * 6 + 9.7) - 0.5) * 0.045
      let esum = 0
      let hmax = -9
      let sum = 0
      for (let k = 0; k < P.length; k++) {
        const dx = u - P[k][0]
        const dy = v - P[k][1]
        const r = P[k][2]
        const d2 = dx * dx + dy * dy
        esum += Math.exp(60 * (r - Math.sqrt(d2)))
        const hk = P[k][3] + r * (1 - d2 / (r * r)) * 0.9
        if (hk > hmax) hmax = hk
        sum += Math.exp(SOFT * hk)
      }
      const o = j * N + i
      const ed = Math.log(esum) / 60 // distance inside the outline, notches rounded
      const b = billow(u0 * 10, v0 * 10)
      const h = Math.log(sum) / SOFT // smooth union of the lobes
      C[o] = Math.min(1, (h - hmax) * SOFT * 1.2) // creases between lobes
      H[o] = Math.max(h, 0) + (b - 0.3) * 0.004
      const base = sm(0.19, 0.29, v0 + (vn(u0 * 8, 2.5) - 0.5) * 0.03)
      const edge = Math.min(u0, 1 - u0, v0, 1 - v0)
      A[o] = sm(-0.03, 0.05, ed + (b - 0.35) * 0.03) * base * sm(0, 0.06, edge)
    }
  }
  // Light from above, a little left and in front.
  const lx = -0.35
  const ly = 0.85
  const lz = 0.38
  const ll = Math.sqrt(lx * lx + ly * ly + lz * lz)
  const inv = N / 2
  const data = new Uint8Array(N * N * 4)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const o = j * N + i
      const il = i > 0 ? o - 1 : o
      const ir = i < N - 1 ? o + 1 : o
      const jd = j > 0 ? o - N : o
      const ju = j < N - 1 ? o + N : o
      const nx = -(H[ir] - H[il]) * inv
      const ny = -(H[ju] - H[jd]) * inv
      const nl = Math.sqrt(nx * nx + ny * ny + 1)
      const lit = Math.max(0, ((nx * lx + ny * ly + lz) / (nl * ll) + 0.3) / 1.3)
      const u0 = (i + 0.5) / N
      const v0 = (j + 0.5) / N
      // Brighter at the top, a little cooler at the flat base.
      let s = lit * 0.8 + sm(0.3, 0.75, v0) * 0.2 + 0.05
      s *= 1 - C[o] * 0.25
      s *= 0.8 + 0.2 * sm(0.2, 0.42, v0)
      // Short slanted brush strokes and a fine canvas grain.
      const ru = u0 * 0.94 + v0 * 0.34
      const rv = v0 * 0.94 - u0 * 0.34
      s += (vn(ru * 10, rv * 60) - 0.5) * 0.07 + (vn(u0 * 130, v0 * 130) - 0.5) * 0.035
      // Keep the faint fringe light, so the edge never looks dirty.
      s = 0.64 + (s - 0.64) * sm(0, 0.7, A[o])
      s = Math.max(0, Math.min(1, s))
      // Blue-grey shadow, soft grey, warm cream light.
      let r: number
      let g: number
      let bl: number
      if (s < 0.5) {
        const t = s / 0.5
        r = 0.58 + 0.25 * t
        g = 0.64 + 0.21 * t
        bl = 0.75 + 0.13 * t
      } else {
        const t = (s - 0.5) / 0.5
        r = 0.83 + 0.17 * t
        g = 0.85 + 0.13 * t
        bl = 0.88 + 0.04 * t
      }
      const p = o * 4
      data[p] = Math.round(Math.min(1, r) * 255)
      data[p + 1] = Math.round(Math.min(1, g) * 255)
      data[p + 2] = Math.round(Math.min(1, bl) * 255)
      data[p + 3] = Math.round(A[o] * 255)
    }
  }
  return data
}
// PUFF PIXELS END
