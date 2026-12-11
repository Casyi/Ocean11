// WalkCloudArrow.ts
// The walk's guide: an arrow made of painted cloud puffs that floats about 1 m in front of the
// wearer, a little low, and points to the next place. Straight ahead shows as up, behind as down,
// left and right as left and right. PlaceCourier shows it during the walk and hides it on arrival.
// Not a component: PlaceCourier makes one and calls point() every frame.
//
// The puffs are the walk area's cloud arrow (CloudSigns, branch walk-in-scene) and DovePet's
// PillowCloud puff: camera-facing quads with DovePet/Textures/PillowCloudPuff.png on a see-through
// unlit material (a clone of FloorOpening/Materials/FW_Concrete). Sizes in cm. They breathe slowly.

// x, y in the arrow's plane (y is where it points), width, squash, tilt (deg), shade, mirrored, lift.
const ARROW: number[][] = [
  [-5.6, -3.0, 4.4, 1.35, -8, 2, 0, -0.6],
  [5.6, -3.0, 4.4, 1.35, 8, 2, 1, -0.6],
  [0.0, -7.3, 4.6, 1.5, 3, 2, 0, -0.4],
  [0.0, -5.4, 4.9, 1.5, -3, 1, 1, -0.2],
  [0.0, -3.4, 5.0, 1.5, 2, 1, 0, 0.0],
  [-3.5, -0.9, 5.8, 1.35, -5, 1, 0, 0.2],
  [3.5, -0.9, 5.8, 1.35, 5, 1, 1, 0.2],
  [0.0, 4.6, 4.3, 1.35, 0, 1, 0, 0.2],
  [-1.9, 2.4, 5.1, 1.35, -4, 0, 0, 0.5],
  [1.9, 2.4, 5.1, 1.35, 4, 0, 1, 0.5],
  [0.0, 0.5, 7.0, 1.3, 1, 0, 0, 0.9]
]
const LAYOUT_WIDTH_CM = 15
const SHADES: number[][] = [
  [1.0, 1.0],
  [0.6, 0.97],
  [0.15, 0.93]
]
const WARM = [1.0, 0.985, 0.95]
const COOL = [0.8, 0.85, 0.94]
const DRIFT = 0.035
const TURN_DEG = 1.5
const SWELL = 0.015
const AHEAD_CM = 90
// Always in view: it follows the gaze (up and down too), a little below its middle.
const BELOW_GAZE_CM = 9
const FOLLOW = 8
const RENDER_ORDER = 3000 // after the room, the splats and the birds

interface Puff {
  t: Transform
  x: number
  y: number
  z: number
  w: number
  h: number
  tilt: number
  speeds: number[]
  phases: number[]
}

let quadCache: RenderMesh | null = null

export class WalkCloudArrow {
  private root: SceneObject | null = null
  private rootT: Transform | null = null
  private puffs: Puff[] = []
  private scale = 1
  private shown = false
  private grow = 0
  private at: vec3 | null = null

  /** Builds the arrow under parent. False when the puff texture or material can't be found. */
  build(parent: SceneObject, sizeCm: number): boolean {
    let tex: Texture | null = null
    let base: Material | null = null
    try {
      tex = requireAsset("../../DovePet/Textures/PillowCloudPuff.png") as Texture
      base = requireAsset("../../FloorOpening/Materials/FW_Concrete.mat") as Material
    } catch (e) {
      print("WalkCloudArrow: puff texture or material missing (" + e + ")")
      return false
    }
    if (!tex || !base) return false
    const mats: Material[] = []
    const mat = (shade: number): Material => {
      const i = Math.max(0, Math.min(SHADES.length - 1, Math.round(shade)))
      if (!mats[i]) {
        const [warmth, bright] = SHADES[i]
        const m = base!.clone()
        const pass = m.mainPass
        pass.baseTex = tex!
        pass.baseColor = new vec4(
          (COOL[0] + (WARM[0] - COOL[0]) * warmth) * bright,
          (COOL[1] + (WARM[1] - COOL[1]) * warmth) * bright,
          (COOL[2] + (WARM[2] - COOL[2]) * warmth) * bright,
          1
        )
        pass.blendMode = BlendMode.Normal
        pass.depthWrite = false
        pass.depthTest = false // drawn over everything, so nothing in the room hides it
        pass.twoSided = true
        mats[i] = m
      }
      return mats[i]
    }
    this.scale = sizeCm / LAYOUT_WIDTH_CM
    const root = global.scene.createSceneObject("WalkCloudArrow")
    root.setParent(parent)
    root.layer = parent.layer
    this.root = root
    this.rootT = root.getTransform()
    this.rootT.setWorldScale(vec3.one())
    for (let i = 0; i < ARROW.length; i++) {
      const [x, y, w, squash, tilt, shade, mirror, lift] = ARROW[i]
      const o = global.scene.createSceneObject("Puff" + i)
      o.setParent(root)
      o.layer = parent.layer
      const v = o.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
      v.mesh = quad()
      v.mainMaterial = mat(shade)
      v.setRenderOrder(RENDER_ORDER + i)
      const s = i * 1.618
      this.puffs.push({
        t: o.getTransform(),
        x: x,
        y: y,
        z: lift,
        w: w * (mirror > 0 ? -1 : 1),
        h: w * squash,
        tilt: tilt,
        speeds: [0.55 + 0.016 * ((i * 5) % 7), 0.45 + 0.026 * ((i * 3) % 5), 0.42 + 0.022 * (i % 4)],
        phases: [s, s * 2.3 + 1, s * 1.9 + 3]
      })
    }
    root.enabled = false
    return true
  }

  show(on: boolean): void {
    this.shown = on
  }

  /** Every frame: floats in front of the wearer and points to target (world). */
  update(head: Transform, target: vec3 | null): void {
    if (!this.root || !this.rootT) return
    const dt = getDeltaTime()
    this.grow = Math.max(0, Math.min(1, this.grow + (this.shown ? dt : -dt) * 3))
    const on = this.grow > 0.01 && target !== null
    if (this.root.enabled !== on) this.root.enabled = on
    if (!on) return
    const eye = head.getWorldPosition()
    const camRot = head.getWorldRotation()
    const look = head.back
    let flat = new vec3(look.x, 0, look.z)
    flat = flat.length > 0.01 ? flat.normalize() : new vec3(0, 0, -1)
    const to = new vec3(target!.x - eye.x, 0, target!.z - eye.z)
    // Signed angle from the way the wearer faces to the place (positive: to the left).
    const a = to.length > 1 ? Math.atan2(flat.cross(to).y, flat.dot(to)) : 0
    // In the wearer's view (x right, y up): ahead is up, left is left, behind is down.
    const tip = new vec3(-Math.sin(a), Math.cos(a), 0)
    const side = new vec3(Math.cos(a), Math.sin(a), 0)
    const gaze = head.back
    const goal = eye.add(gaze.uniformScale(AHEAD_CM)).add(head.up.uniformScale(-BELOW_GAZE_CM))
    // Follows the gaze quickly (smoothed, so it doesn't shake with the head).
    this.at = this.at === null || this.grow < 0.05 ? goal : vec3.lerp(this.at, goal, Math.min(1, dt * FOLLOW))
    this.rootT.setWorldPosition(this.at)
    this.rootT.setWorldRotation(camRot)
    const k = this.scale * (0.6 + 0.4 * this.grow)
    const now = getTime()
    const roll = Math.atan2(tip.y, tip.x) * MathUtils.RadToDeg - 90
    for (const p of this.puffs) {
      const drift = Math.abs(p.w) * DRIFT
      const x = p.x + Math.sin(now * p.speeds[0] + p.phases[0]) * drift
      const y = p.y + Math.sin(now * p.speeds[1] + p.phases[1]) * drift * 0.7
      p.t.setLocalPosition(new vec3((side.x * x + tip.x * y) * k, (side.y * x + tip.y * y) * k, p.z * k))
      const swell = (1 + Math.sin(now * p.speeds[2] * 0.8 + p.phases[2]) * SWELL) * k
      p.t.setLocalScale(new vec3(p.w * swell, p.h * swell, 1))
      const tilt = (roll + p.tilt + Math.sin(now * p.speeds[2] + p.phases[0]) * TURN_DEG) * MathUtils.DegToRad
      p.t.setLocalRotation(quat.angleAxis(tilt, vec3.forward()))
    }
  }
}

/** A 1 x 1 quad facing +z, uv 0..1. */
function quad(): RenderMesh {
  if (quadCache !== null) return quadCache
  const b = new MeshBuilder([
    {name: "position", components: 3},
    {name: "normal", components: 3},
    {name: "texture0", components: 2}
  ])
  b.topology = MeshTopology.Triangles
  b.indexType = MeshIndexType.UInt16
  b.appendVerticesInterleaved([-0.5, -0.5, 0, 0, 0, 1, 0, 0, 0.5, -0.5, 0, 0, 0, 1, 1, 0, 0.5, 0.5, 0, 0, 0, 1, 1, 1, -0.5, 0.5, 0, 0, 0, 1, 0, 1])
  b.appendIndices([0, 1, 2, 0, 2, 3])
  b.updateMesh()
  quadCache = b.getMesh()
  return quadCache
}
